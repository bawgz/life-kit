import { createHmac, randomBytes } from "node:crypto";
import { config } from "../config.js";
import { db } from "../db/index.js";

// Login sessions live in SQLite so they survive restarts and deploys.
// Only a keyed hash of each token is stored, so a copy of the database can't
// be used to log in. The key is the password hash, so changing the password
// signs every browser out.
const hashToken = (token: string) =>
  createHmac("sha256", config.adminPasswordHash).update(token).digest("hex");

export function createSession(): string {
  const token = randomBytes(32).toString("hex");
  db.prepare("DELETE FROM login_sessions WHERE expires_at <= ?").run(Date.now());
  db.prepare("INSERT INTO login_sessions (token_hash, expires_at) VALUES (?, ?)").run(
    hashToken(token),
    Date.now() + config.sessionTtlMs
  );
  return token;
}

export function isValidSession(token: string | undefined): boolean {
  if (!token) return false;
  return !!db
    .prepare("SELECT 1 FROM login_sessions WHERE token_hash = ? AND expires_at > ?")
    .get(hashToken(token), Date.now());
}

export function destroySession(token: string | undefined): void {
  if (token) db.prepare("DELETE FROM login_sessions WHERE token_hash = ?").run(hashToken(token));
}
