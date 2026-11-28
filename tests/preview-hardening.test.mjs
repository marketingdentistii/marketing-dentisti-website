import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const checkout = readFileSync(new URL("app/api/create-checkout/route.ts", root), "utf8");
const lead = readFileSync(new URL("app/api/lead/route.ts", root), "utf8");
const consent = readFileSync(new URL("app/api/consent/route.ts", root), "utf8");
const context = readFileSync(new URL("lib/contact-context.ts", root), "utf8");

test("Edge compatibility: nessun import node: e runtime edge", () => {
  for (const src of [checkout, lead, consent, context]) {
    assert.doesNotMatch(src, /from ["']node:/);
    assert.doesNotMatch(src, /require\(["']node:/);
  }
  assert.match(checkout, /export const runtime = "edge"/);
  assert.match(lead, /export const runtime = "edge"/);
  assert.match(consent, /export const runtime = "edge"/);
  assert.match(context, /crypto\.subtle/);
});

test("fail-closed Preview: ENV, chiave Test, price Test e relay", () => {
  assert.match(checkout, /ENVIRONMENT_NOT_TEST/);
  assert.match(checkout, /STRIPE_KEY_NOT_TEST/);
  assert.match(checkout, /PRICE_NOT_TEST/);
  assert.match(checkout, /RELAY_NOT_CONFIGURED/);
  assert.match(checkout, /price_1UgLzP1cfqUaCrbBwlWvsuNa/);
});

test("idempotenza stabile per request_id", () => {
  assert.match(checkout, /request_id/);
  assert.match(checkout, /deriveOrderId\(requestId, contactId\)/);
  assert.match(checkout, /checkout:\$\{orderId\}:\$\{contactId\}/);
  assert.match(checkout, /evt_cs_\$\{orderId\}/);
  assert.match(checkout, /REQUEST_ID_INVALID/);
});

test("una sola chiamata n8n per acquisizione", () => {
  assert.equal((lead.match(/await fetch\(/g) || []).length, 1);
  assert.match(lead, /n8n_calls: 1/);
  assert.doesNotMatch(lead, /N8N_WEBHOOK_URL/);
});

test("consenso resta fail-closed", () => {
  assert.match(consent, /CONSENT_TEXT_VERSION_NOT_AVAILABLE/);
  assert.doesNotMatch(consent, /privacy\s*===\s*true/);
});
