export function resolveSqliteDbPath(env, label = 'DB_PATH') {
  const dbPath = env[label] ?? './db/gcims_offline.db';
  if (!dbPath || typeof dbPath !== 'string') {
    throw new Error(`${label} harus diatur ke path file SQLite.`);
  }
  return dbPath;
}
