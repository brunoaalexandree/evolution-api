import { Logger } from '@config/logger.config';
import { ROOT_DIR } from '@config/path.config';
import { readFileSync } from 'fs';
import { join } from 'path';

const PATCHED_FILE = join(ROOT_DIR, 'node_modules', 'baileys', 'lib', 'Socket', 'messages-recv.js');
const PATCH_MARKER = "ws.on('CB:status'";

export function isBaileysStatusAckPatchApplied(file = PATCHED_FILE) {
  try {
    return readFileSync(file, 'utf8').includes(PATCH_MARKER);
  } catch {
    return false;
  }
}

export function reportBaileysStatusAckPatch(logger: Logger) {
  if (isBaileysStatusAckPatchApplied()) {
    logger.info('Baileys status ack patch: active');
    return;
  }
  logger.error(
    'Baileys status ack patch: MISSING — statuses will be NACKed and WhatsApp will hold the delivery queue. Run patch-package.',
  );
}
