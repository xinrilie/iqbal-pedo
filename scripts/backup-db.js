import 'dotenv/config';
import { createCipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAGIC = Buffer.from('GCIMSBK1');

function getEncryptionKey() {
  const encoded = process.env.GCIMS_BACKUP_KEY;
  if (!encoded) throw new Error('GCIMS_BACKUP_KEY belum diatur. Simpan kunci acak 32 byte di luar repo.');
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32) throw new Error('GCIMS_BACKUP_KEY harus berupa Base64 dari tepat 32 byte.');
  return key;
}

const key = getEncryptionKey();
const dbPath = path.resolve(process.env.DB_PATH ?? './db/gcims_offline.db');
if (!fs.existsSync(dbPath)) throw new Error(`File database tidak ditemukan: ${dbPath}`);

const directory = path.resolve(process.env.GCIMS_BACKUP_DIR || path.join(process.cwd(), 'backups'));
fs.mkdirSync(directory, { recursive: true });
const timestamp = new Date().toISOString().replace(/[-:.]/g, '');
const outputPath = path.join(directory, `gcims-sqlite-${timestamp}.gcims.enc`);

const iv = randomBytes(12);
const cipher = createCipheriv('aes-256-gcm', key, iv);
const encrypted = Buffer.concat([cipher.update(fs.readFileSync(dbPath)), cipher.final()]);
fs.writeFileSync(outputPath, Buffer.concat([MAGIC, iv, encrypted, cipher.getAuthTag()]), { flag: 'wx', mode: 0o600 });
console.log(`Backup terenkripsi berhasil: ${outputPath}`);
console.log(`Ukuran: ${fs.statSync(outputPath).size} byte`);
