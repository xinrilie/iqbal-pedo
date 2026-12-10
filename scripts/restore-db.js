import 'dotenv/config';
import { createDecipheriv } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAGIC = Buffer.from('GCIMSBK1');

function getEncryptionKey() {
  const encoded = process.env.GCIMS_BACKUP_KEY;
  if (!encoded) throw new Error('GCIMS_BACKUP_KEY belum diatur. Kunci yang sama harus dipakai saat backup dibuat.');
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32) throw new Error('GCIMS_BACKUP_KEY harus berupa Base64 dari tepat 32 byte.');
  return key;
}

const backupPath = process.argv[2];
if (!backupPath) throw new Error('Gunakan: npm.cmd run db:restore -- <file-backup.gcims.enc>');

const currentDbPath = path.resolve(process.env.DB_PATH ?? './db/gcims_offline.db');
const targetPath = process.env.GCIMS_RESTORE_DB_PATH;
if (!targetPath) throw new Error('GCIMS_RESTORE_DB_PATH belum diatur (file SQLite target drill, mis. ./db/gcims_restore.db).');
const resolvedTarget = path.resolve(targetPath);
if (!/(_restore|_drill)\.db$/i.test(resolvedTarget)) {
  throw new Error('Target restore harus berakhiran _restore.db atau _drill.db.');
}
if (resolvedTarget === currentDbPath) {
  throw new Error('Target restore tidak boleh sama dengan database aktif (DB_PATH).');
}

const key = getEncryptionKey();
const raw = fs.readFileSync(backupPath);
if (raw.length < MAGIC.length + 12 + 16 || !raw.subarray(0, MAGIC.length).equals(MAGIC)) {
  throw new Error('Format backup tidak dikenali atau file rusak.');
}
const iv = raw.subarray(MAGIC.length, MAGIC.length + 12);
const tag = raw.subarray(raw.length - 16);
const decipher = createDecipheriv('aes-256-gcm', key, iv);
decipher.setAuthTag(tag);
let plain;
try {
  plain = Buffer.concat([decipher.update(raw.subarray(MAGIC.length + 12, raw.length - 16)), decipher.final()]);
} catch {
  throw new Error('Verifikasi backup gagal. Kunci salah atau file rusak.');
}

fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true });
fs.writeFileSync(resolvedTarget, plain);
console.log(`Restore berhasil ke ${resolvedTarget} (${plain.length} byte).`);
console.log('Jalankan aplikasi dengan DB_PATH menunjuk file tersebut untuk memverifikasi hasil restore.');
