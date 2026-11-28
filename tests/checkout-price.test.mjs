import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

const shimUrl = (name) => new URL(`./${name}`, import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve(shimUrl("next-server-shim.mjs"), context);
    if (specifier === "stripe") return nextResolve(shimUrl("stripe-shim.mjs"), context);
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && /[\\/](app|lib)[\\/]/.test(context.parentURL || "")) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const NEW_PRICE = "price_1Ugm2R1cfqUaCrbBRJAnOoiV";
const OLD_PRICE = "price_1UgLzP1cfqUaCrbBwlWvsuNa";
const UUID = "ce911cd3-8c59-4f9a-a7ea-c61698c2bacc";

process.env.MD_CONTACT_CONTEXT_SECRET = "local-test-secret";
process.env.MD_CHECKOUT_ENVIRONMENT = "TEST";
process.env.STRIPE_SECRET_KEY = "sk_test_local_fixture";
process.env.MD_CHECKOUT_PRICE_ID = NEW_PRICE;
process.env.MD03_CHECKOUT_START_URL = "https://example.invalid/checkout-start";
process.env.MD03_CHECKOUT_START_RELAY_SECRET = "local-fixture";

const { POST } = await import("../app/api/create-checkout/route.ts");
const { signContext, makeContext } = await import("../lib/contact-context.ts");
const stripeShim = await import("./stripe-shim.mjs");

async function request(body = { request_id: UUID }) {
  const cookie = await signContext(makeContext("em-abc123def456", "em-abc123def456"));
  const req = new Request("https://example.invalid/api/create-checkout", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `md_contact_ctx=${cookie}` },
    body: JSON.stringify(body),
  });
  stripeShim.reset();
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ emitted: true, duplicate: false }) });
  const res = await POST(req);
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, calls: stripeShim.calls.slice() };
}

test("API rifiuta request_id mancante o non valido", async () => {
  const missing = await request({});
  assert.equal(missing.status, 400);
  assert.equal(missing.json.error, "REQUEST_ID_INVALID");
  assert.equal(missing.calls.length, 0);
  const invalid = await request({ request_id: "non-uuid" });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.calls.length, 0);
});

test("API accetta UUID valido e usa il nuovo Price da 37 EUR", async () => {
  const r = await request();
  assert.equal(r.status, 200);
  assert.equal(r.json.order_id.startsWith("ord_"), true);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].params.line_items[0].price, NEW_PRICE);
  assert.equal(r.calls[0].params.metadata.environment, "TEST");
  assert.equal(r.calls[0].params.metadata.product_type, "kit_base");
  assert.equal(r.calls[0].params.metadata.contact_id, "em-abc123def456");
  assert.equal(r.calls[0].params.metadata.order_id, r.json.order_id);
  assert.equal(r.calls[0].params.client_reference_id, r.json.order_id);
  assert.match(r.calls[0].key, /^sk_test_/);
});

test("idempotency key resta derivata da order_id e contact_id", async () => {
  const a = await request();
  const b = await request();
  assert.equal(a.calls[0].options.idempotencyKey, b.calls[0].options.idempotencyKey);
  assert.equal(a.calls[0].options.idempotencyKey, `checkout:${a.json.order_id}:em-abc123def456`);
});

test("fail-closed: variabile prezzo mancante o non corrispondente", async () => {
  const saved = process.env.MD_CHECKOUT_PRICE_ID;
  process.env.MD_CHECKOUT_PRICE_ID = OLD_PRICE;
  try {
    const r = await request();
    assert.equal(r.status, 503);
    assert.equal(r.json.error, "PRICE_NOT_TEST");
    assert.equal(r.calls.length, 0);
  } finally {
    process.env.MD_CHECKOUT_PRICE_ID = saved;
  }
  delete process.env.MD_CHECKOUT_PRICE_ID;
  try {
    const r = await request();
    assert.equal(r.status, 503);
    assert.equal(r.json.error, "PRICE_NOT_TEST");
    assert.equal(r.calls.length, 0);
  } finally {
    process.env.MD_CHECKOUT_PRICE_ID = saved;
  }
});

test("nessun fallback a Stripe Live", async () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = "sk_live_fixture";
  try {
    const r = await request();
    assert.equal(r.status, 503);
    assert.equal(r.json.error, "STRIPE_KEY_NOT_TEST");
    assert.equal(r.calls.length, 0);
  } finally {
    process.env.STRIPE_SECRET_KEY = saved;
  }
});

test("costante Price Test aggiornata e vecchio prezzo assente", () => {
  const route = readFileSync(new URL("../app/api/create-checkout/route.ts", import.meta.url), "utf8");
  assert.match(route, /const TEST_PRICE_ID = "price_1Ugm2R1cfqUaCrbBRJAnOoiV"/);
  assert.doesNotMatch(route, /price_1UgLzP1cfqUaCrbBwlWvsuNa/);
  assert.match(route, /process\.env\.MD_CHECKOUT_PRICE_ID !== TEST_PRICE_ID/);
});

test("pulsante genera UUID con useRef, riutilizzandolo nello stesso tentativo", () => {
  const button = readFileSync(new URL("../components/StripeCheckoutButton.tsx", import.meta.url), "utf8");
  assert.match(button, /import \{ useState, useRef \} from 'react'/);
  assert.match(button, /useRef<string \| null>\(null\)/);
  assert.match(button, /crypto\.randomUUID\(\)/);
  assert.match(button, /JSON\.stringify\(\{ request_id: requestId \}\)/);
  assert.match(button, /if \(!requestIdRef\.current\)/);
  assert.equal((button.match(/fetch\(/g) || []).length, 1);
  assert.match(button, /disabled=\{loading\}/);
});

test("pulsante preserva testo, classi e messaggi commerciali", () => {
  const button = readFileSync(new URL("../components/StripeCheckoutButton.tsx", import.meta.url), "utf8");
  assert.match(button, /'Acquista ora con Sconto Lancio — €37'/);
  assert.match(button, /w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 disabled:cursor-not-allowed text-white font-bold py-4 px-8 rounded-xl text-lg transition-colors shadow-lg/);
  assert.match(button, /Pagamento sicuro · Sconto automatico al checkout/);
  assert.match(button, /window\.location\.href = data\.url/);
});
