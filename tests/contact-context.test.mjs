import { test } from "node:test";
import assert from "node:assert/strict";
import { COOKIE_NAME, signContext, verifyContext, makeContext } from "../lib/contact-context.ts";

process.env.MD_CONTACT_CONTEXT_SECRET = "local-test-secret-not-a-real-value";

test("cookie firmato con Web Crypto: contact_id corretto", async () => {
  const ctx = makeContext("em-abc123def456", "em-abc123def456");
  const raw = await signContext(ctx);
  const verified = await verifyContext(raw);
  assert.equal(COOKIE_NAME, "md_contact_ctx");
  assert.equal(verified?.contact_id, "em-abc123def456");
  assert.equal(verified?.consent_granted, false);
});

test("firma manomessa o scaduta rifiutata", async () => {
  const ctx = makeContext("em-abc123def456", "em-abc123def456");
  const raw = await signContext(ctx);
  assert.equal(await verifyContext(raw.slice(0, -2) + "xx"), null);
  assert.equal(await verifyContext(await signContext({ ...ctx, exp: Math.floor(Date.now() / 1000) - 1 })), null);
});

test("contact_id non canonico rifiutato", async () => {
  const ctx = { ...makeContext("em-abc123def456", "em-abc123def456"), contact_id: "browser-supplied" };
  assert.equal(await verifyContext(await signContext(ctx)), null);
});
