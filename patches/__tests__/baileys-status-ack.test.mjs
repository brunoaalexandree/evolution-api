import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import makeWASocket, { decodeBinaryNode, initAuthCreds, isJidBroadcast, isJidGroup } from 'baileys';
import pino from 'pino';

const OPEN = 1;

function createSocket({ ignoreBroadcast }) {
  const creds = initAuthCreds();
  creds.me = { id: '5511999999999:1@s.whatsapp.net', lid: '123456789:1@lid', name: 'Loja' };
  const keys = { get: async () => ({}), set: async () => {} };
  const sock = makeWASocket({
    auth: { creds, keys },
    logger: pino({ level: 'silent' }),
    waWebSocketUrl: 'ws://127.0.0.1:9',
    shouldIgnoreJid: (jid) => isJidGroup(jid) || (ignoreBroadcast && isJidBroadcast(jid)),
    retryRequestDelayMs: 0,
    markOnlineOnConnect: false,
  });
  const frames = [];
  const realSocket = sock.ws.socket;
  realSocket?.removeAllListeners();
  realSocket?.on('error', () => {});
  realSocket?.terminate();
  sock.ws.socket = {
    readyState: OPEN,
    send: (data, cb) => {
      frames.push(Buffer.from(data));
      cb?.();
    },
    close: () => {},
    removeAllListeners: () => {},
  };
  return { sock, frames };
}

async function sentNodes(frames) {
  const nodes = [];
  for (const frame of frames) {
    const offset = frame[0] === 0x57 && frame[1] === 0x41 ? 4 : 0;
    const size = (frame[offset] << 16) | frame.readUInt16BE(offset + 1);
    nodes.push(await decodeBinaryNode(frame.subarray(offset + 3, offset + 3 + size)));
  }
  return nodes;
}

async function ackFor(frames, id) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const ack = (await sentNodes(frames)).find((node) => node.tag === 'ack' && node.attrs.id === id);
    if (ack) return ack;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return null;
}

function statusMessage(id) {
  return {
    tag: 'message',
    attrs: { id, from: 'status@broadcast', participant: '987654321@lid', type: 'media', t: String(Math.floor(Date.now() / 1000)) },
    content: [{ tag: 'enc', attrs: { v: '2', type: 'skmsg' }, content: Buffer.from('not-a-valid-sender-key-message') }],
  };
}

describe('Baileys acks contacts statuses so WhatsApp does not hold the delivery queue', () => {
  const sockets = [];
  const open = (options) => {
    const created = createSocket(options);
    sockets.push(created.sock);
    return created;
  };

  before(() => {
    process.on('unhandledRejection', () => {});
  });

  after(() => {
    for (const sock of sockets) sock.ws.removeAllListeners();
  });

  it('acks an ignored status without an error code', async () => {
    const { sock, frames } = open({ ignoreBroadcast: true });
    sock.ws.emit('CB:message', statusMessage('IGNORED-STATUS'));

    const ack = await ackFor(frames, 'IGNORED-STATUS');
    assert.ok(ack, 'no ack was sent');
    assert.equal(ack.attrs.class, 'message');
    assert.equal(ack.attrs.error, undefined, `status was NACKed with error=${ack.attrs.error}`);
  });

  it('acks a status that fails to decrypt without an error code', async () => {
    const { sock, frames } = open({ ignoreBroadcast: false });
    sock.ws.emit('CB:message', statusMessage('UNDECRYPTABLE-STATUS'));

    const ack = await ackFor(frames, 'UNDECRYPTABLE-STATUS');
    assert.ok(ack, 'no ack was sent');
    assert.equal(ack.attrs.error, undefined, `status was NACKed with error=${ack.attrs.error}`);
  });

  it('acks a top-level status stanza', async () => {
    const { sock, frames } = open({ ignoreBroadcast: true });
    sock.ws.emit('CB:status', { tag: 'status', attrs: { id: 'TOP-LEVEL-STATUS', from: '5511777777777@s.whatsapp.net', type: 'media' } });

    const ack = await ackFor(frames, 'TOP-LEVEL-STATUS');
    assert.ok(ack, 'the <status> stanza was never acked');
    assert.equal(ack.attrs.class, 'status');
    assert.equal(ack.attrs.error, undefined);
  });

  it('still NACKs an ignored group message', async () => {
    const { sock, frames } = open({ ignoreBroadcast: true });
    sock.ws.emit('CB:message', {
      tag: 'message',
      attrs: { id: 'IGNORED-GROUP', from: '120363000000000000@g.us', participant: '5511888888888@s.whatsapp.net', type: 'text', t: '1' },
      content: [],
    });

    const ack = await ackFor(frames, 'IGNORED-GROUP');
    assert.ok(ack, 'no ack was sent');
    assert.equal(ack.attrs.error, '500');
  });
});
