import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");
const db = new Database("./db/gcims_offline.db");
const r = db.prepare("SELECT COUNT(*) AS cnt FROM inventory_items").get();
console.log("inventory_items count:", r.cnt);
db.close();
