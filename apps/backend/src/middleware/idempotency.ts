import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db/index.js";

/** Longer than a phone is likely to hold unsynced changes. */
const KEEP_MS = 60 * 24 * 3600 * 1000;

const keyOf = (request: FastifyRequest): string | undefined => {
  const key = request.headers["idempotency-key"];
  return request.method === "POST" && typeof key === "string" && key ? key : undefined;
};

/**
 * Makes POSTs with an Idempotency-Key header safe to retry: the first success
 * is remembered and repeated. Call after the auth hook, inside the plugin
 * whose routes need it.
 */
export function addIdempotency(app: FastifyInstance): void {
  app.addHook("preHandler", async (request, reply) => {
    const key = keyOf(request);
    if (!key) return;
    const saved = db
      .prepare<[string], { status: number; body: string }>(
        "SELECT status, body FROM idempotent_responses WHERE key = ?"
      )
      .get(key);
    if (saved) return reply.code(saved.status).type("application/json").send(saved.body);
  });

  app.addHook("onSend", async (request, reply, payload) => {
    const key = keyOf(request);
    if (key && reply.statusCode < 300 && typeof payload === "string") {
      const now = Date.now();
      db.prepare("DELETE FROM idempotent_responses WHERE created_at < ?").run(now - KEEP_MS);
      db.prepare(
        "INSERT OR IGNORE INTO idempotent_responses (key, status, body, created_at) VALUES (?, ?, ?, ?)"
      ).run(key, reply.statusCode, payload, now);
    }
    return payload;
  });
}
