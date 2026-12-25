// =============================================================
// Shared by backup-db.ts and restore-db.ts: the encrypted file format.
//   "RHBK1" (5 bytes, so a wrong file is spotted at once)
//   + AES-256-GCM box (IV + auth tag + ciphertext) of the gzipped SQL text
// The auth tag means a wrong key or a changed byte fails loudly, instead
// of restoring garbage.
// =============================================================

import { gunzipSync, gzipSync } from "node:zlib";
import { decrypt, encrypt, parseKey } from "../src/lib/crypto";

const MAGIC = Buffer.from("RHBK1");

function backupKey() {
  const value = process.env.BACKUP_ENCRYPTION_KEY;
  if (!value) throw new Error("BACKUP_ENCRYPTION_KEY is not set (see DEPLOY.md → Optional services setup → Backups).");
  return parseKey(value, "BACKUP_ENCRYPTION_KEY");
}

export function sealBackup(sql: string) {
  return Buffer.concat([MAGIC, encrypt(gzipSync(Buffer.from(sql, "utf8")), backupKey())]);
}

export function openBackup(file: Buffer) {
  if (!file.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("This isn't a ResearchHub backup file.");
  try {
    return gunzipSync(decrypt(file.subarray(MAGIC.length), backupKey())).toString("utf8");
  } catch {
    throw new Error("Could not decrypt the backup: wrong BACKUP_ENCRYPTION_KEY, or the file is damaged.");
  }
}
