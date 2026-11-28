import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { relayCheckoutStart } from "../lib/relay.ts";

process.env.MD03_CHECKOUT_START_URL = "https://example.invalid/checkout-start";
process.env.MD03_CHECKOUT_START_RELAY_SECRET = "local-relay-test";
process.env.MD_CHECKOUT_ENVIRONMENT = "TEST";

const base = {
  eventId: "evt_cs_ord_1",
  orderId: "ord_1",
  sessionId: "cs_test_1",
  contactId: "em-abc123def456",
  startedAt: "2026-11-28T10:00:00.000Z",
};

test("relay accetta emitted=true e usa header autenticato", async () => {
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, json: async () => ({ emitted: true, duplicate: false }) };
  };
  const r = await relayCheckoutStart(base);
  assert.equal(r.ok, true);
  assert.equal(r.duplicate, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers["X-MD03-Relay-Secret"], "local-relay-test");
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.event_id, base.eventId);
  assert.equal(body.order_id, base.orderId);
  assert.equal(body.session_created, true);
  assert.equal(body.environment, "TEST");
  assert.equal(body.contact_id, base.contactId);
  assert.ok(body.consent_version && body.consent_source, "consent metadata must be non-empty");
});

test("relay riconosce duplicato senza nuovo evento", async () => {
  global.fetch = async () => ({ ok: true, json: async () => ({ emitted: false, duplicate: true }) });
  const r = await relayCheckoutStart(base);
  assert.equal(r.ok, true);
  assert.equal(r.duplicate, true);
});

test("relay ripete lo stesso event_id dopo timeout", async () => {
  const bodies = [];
  global.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body).event_id);
    if (bodies.length === 1) throw new Error("timeout");
    return { ok: true, json: async () => ({ emitted: true }) };
  };
  const r = await relayCheckoutStart(base);
  assert.equal(r.ok, true);
  assert.deepEqual(bodies, [base.eventId, base.eventId]);
});

test("relay fallisce in modo esplicito dopo due rifiuti", async () => {
  global.fetch = async () => ({ ok: false, json: async () => ({ error: "C0_UNAUTHORIZED" }) });
  const r = await relayCheckoutStart(base);
  assert.equal(r.ok, false);
  assert.equal(r.error, "C0_UNAUTHORIZED");
});

test("contratti statici dei file della rotta checkout", () => {
  const root = new URL("../", import.meta.url);
  const route = readFileSync(new URL("app/api/create-checkout/route.ts", root), "utf8");
  const lead = readFileSync(new URL("app/api/lead/route.ts", root), "utf8");
  const consent = readFileSync(new URL("app/api/consent/route.ts", root), "utf8");
  assert.match(route, /idempotencyKey/);
  assert.match(route, /client_reference_id: orderId/);
  assert.match(route, /order_id: orderId/);
  assert.match(route, /CHECKOUT_START_NOT_REGISTERED/);
  assert.match(lead, /X-MD03-Relay-Secret/);
  assert.match(lead, /registration_status/);
  assert.match(consent, /CONSENT_TEXT_VERSION_NOT_AVAILABLE/);
  assert.doesNotMatch(consent, /privacy\s*===\s*true/);
});
