import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

// I sorgenti usano import estensionless (Next); risolti come .ts solo nel test.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") {
      return nextResolve(new URL("./next-server-shim.mjs", import.meta.url).href, context);
    }
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && /[\\/](app|lib)[\\/]/.test(context.parentURL || "")) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

process.env.MD01_IDENTITY_WEBHOOK_URL = "https://example.invalid/webhook/md-01-identity-test";
process.env.MD01_IDENTITY_RELAY_SECRET_V2 = "local-relay-v2-test";
process.env.MD01_IDENTITY_RELAY_SECRET = "local-relay-test";
process.env.MD_CONTACT_CONTEXT_SECRET = "local-test-secret";

const { POST } = await import("../app/api/lead/route.ts");

const ALLOWED_LOG_KEYS = new Set([
  "submission_id", "category", "error_name", "error_code", "remote_status", "duration_ms",
]);
const SENSITIVE = [
  "qa-e2e@example.invalid", "QA E2E", "Studio QA Test", "local-relay-test", "local-relay-v2-test",
  "example.invalid/webhook", "md_contact_ctx", "Unauthorized", "Forbidden",
];

function leadRequest(overrides = {}) {
  const body = {
    email: "qa-e2e@example.invalid", nome: "QA E2E", nomeStudio: "Studio QA Test",
    privacy: true, ...overrides,
  };
  return new Request("https://example.invalid/api/lead", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function run(fetchImpl, request = leadRequest()) {
  const originalFetch = globalThis.fetch;
  const originalLog = console.log;
  const lines = [];
  globalThis.fetch = fetchImpl;
  console.log = (line) => lines.push(String(line));
  try {
    const response = await POST(request);
    const payload = await response.json().catch(() => ({}));
    const logs = lines.map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
    return { response, status: response.status, payload, logs, lines };
  } finally {
    globalThis.fetch = originalFetch;
    console.log = originalLog;
  }
}

function diagnostic(logs, category) {
  const found = logs.find((entry) => entry.category === category);
  assert.ok(found, `log con category=${category} mancante`);
  for (const key of Object.keys(found)) assert.ok(ALLOWED_LOG_KEYS.has(key), `chiave di log non consentita: ${key}`);
  assert.match(found.submission_id, /^sub_[0-9a-f-]{36}$/);
  assert.equal(typeof found.duration_ms, "number");
  return found;
}

function assertNoSensitive(lines) {
  const text = lines.join("\n");
  for (const value of SENSITIVE) assert.ok(!text.includes(value), `valore sensibile nei log: ${value}`);
}

function okIdentity() {
  return Response.json({
    success: true, contact_id: "em-abc123def456", email_id: "em-abc123def456", registration_status: "CREATED",
  });
}

test("errore di rete → TRANSPORT_ERROR con name e code sanitizzati", async () => {
  const err = Object.assign(new TypeError("fetch failed detail"), { code: "ECONNREFUSED" });
  const r = await run(async () => { throw err; });
  const log = diagnostic(r.logs, "TRANSPORT_ERROR");
  assert.equal(log.error_name, "TypeError");
  assert.equal(log.error_code, "ECONNREFUSED");
  assert.equal(r.status, 502);
  assert.equal(r.payload.error, "IDENTITY_RELAY_ERROR");
  assert.equal(r.payload.registration_status, "RELAY_ERROR");
  assertNoSensitive(r.lines);
});

test("timeout → TRANSPORT_ERROR con identificazione TimeoutError", async () => {
  const calls = [];
  const r = await run(async (_url, init) => {
    calls.push(init);
    throw new DOMException("The operation was aborted", "TimeoutError");
  });
  const log = diagnostic(r.logs, "TRANSPORT_ERROR");
  assert.equal(log.error_name, "TimeoutError");
  assert.ok(calls[0].signal instanceof AbortSignal);
  assertNoSensitive(r.lines);
});

test("HTTP 401 → HTTP_ERROR con solo status remoto", async () => {
  const r = await run(async () => new Response("Unauthorized detail", { status: 401 }));
  const log = diagnostic(r.logs, "HTTP_ERROR");
  assert.equal(log.remote_status, 401);
  assert.ok(!("body" in log));
  assertNoSensitive(r.lines);
});

test("HTTP 403 → HTTP_ERROR con solo status remoto", async () => {
  const r = await run(async () => new Response("Forbidden detail", { status: 403 }));
  assert.equal(diagnostic(r.logs, "HTTP_ERROR").remote_status, 403);
  assertNoSensitive(r.lines);
});

test("HTTP 500 → HTTP_ERROR con solo status remoto", async () => {
  const r = await run(async () => new Response("server secret detail", { status: 500 }));
  assert.equal(diagnostic(r.logs, "HTTP_ERROR").remote_status, 500);
  assertNoSensitive(r.lines);
});

test("HTTP 200 con JSON malformato → RESPONSE_INVALID", async () => {
  const r = await run(async () => new Response("{not-json", {
    status: 200, headers: { "content-type": "application/json" },
  }));
  diagnostic(r.logs, "RESPONSE_INVALID");
  assert.equal(r.status, 502);
  assert.equal(r.payload.error, "IDENTITY_RELAY_ERROR");
  assertNoSensitive(r.lines);
});

test("HTTP 200 con content-type incompatibile → RESPONSE_INVALID", async () => {
  const r = await run(async () => new Response("plain detail", {
    status: 200, headers: { "content-type": "text/plain" },
  }));
  diagnostic(r.logs, "RESPONSE_INVALID");
  assertNoSensitive(r.lines);
});

test("HTTP 200 con campi obbligatori mancanti → RESPONSE_INVALID", async () => {
  const r = await run(async () => Response.json({ success: true }));
  diagnostic(r.logs, "RESPONSE_INVALID");
  assertNoSensitive(r.lines);
});

test("HTTP 200 con contratto valido → percorso positivo invariato", async () => {
  const r = await run(async () => okIdentity());
  assert.equal(r.status, 200);
  assert.equal(r.payload.success, true);
  assert.equal(r.payload.contact_id, "em-abc123def456");
  assert.equal(r.payload.n8n_calls, 1);
  assert.match(r.response.headers.get("set-cookie"), /^md_contact_ctx=/);
  assert.equal(r.logs.length, 0);
  assertNoSensitive(r.lines);
});

test("risposta valida con success=false resta IDENTITY_NOT_RESOLVED", async () => {
  const r = await run(async () => Response.json({
    success: false, contact_id: "", email_id: "", registration_status: "EMAIL_INVALID",
  }));
  assert.equal(r.status, 502);
  assert.equal(r.payload.error, "IDENTITY_NOT_RESOLVED");
  assert.equal(r.payload.registration_status, "EMAIL_INVALID");
});

test("timeout di 10 secondi configurato e nessun import Node", () => {
  const lead = readFileSync(new URL("../app/api/lead/route.ts", import.meta.url), "utf8");
  assert.match(lead, /AbortSignal\.timeout\(10000\)/);
  assert.match(lead, /export const runtime = "edge"/);
  assert.match(lead, /await fetch\(/);
  assert.equal((lead.match(/await fetch\(/g) || []).length, 1);
  assert.doesNotMatch(lead, /from ["']node:/);
  assert.doesNotMatch(lead, /console\.(log|info|warn|error)\([^)]*(email|nome|body|cookie|secret|url)/i);
});

test("validazione form e fail-closed invariati", async () => {
  const invalid = await run(async () => okIdentity(), leadRequest({ email: "non-valida" }));
  assert.equal(invalid.status, 400);
  const noPrivacy = await run(async () => okIdentity(), leadRequest({ privacy: false }));
  assert.equal(noPrivacy.status, 400);

  const original = process.env.MD01_IDENTITY_WEBHOOK_URL;
  delete process.env.MD01_IDENTITY_WEBHOOK_URL;
  try {
    const r = await run(async () => okIdentity());
    assert.equal(r.status, 503);
    assert.equal(r.payload.error, "IDENTITY_NOT_CONFIGURED");
  } finally {
    process.env.MD01_IDENTITY_WEBHOOK_URL = original;
  }
});

test("header X-MD03-Relay-Secret usa esclusivamente il valore V2", async () => {
  const calls = [];
  const r = await run(async (_url, init) => {
    calls.push(init);
    return okIdentity();
  });
  assert.equal(r.status, 200);
  assert.equal(calls[0].headers["X-MD03-Relay-Secret"], process.env.MD01_IDENTITY_RELAY_SECRET_V2);
  assertNoSensitive(r.lines);
});

test("V2 assente: fail-closed anche se la vecchia variabile e presente", async () => {
  const v2 = process.env.MD01_IDENTITY_RELAY_SECRET_V2;
  delete process.env.MD01_IDENTITY_RELAY_SECRET_V2;
  try {
    const r = await run(async () => okIdentity());
    assert.equal(r.status, 503);
    assert.equal(r.payload.error, "IDENTITY_NOT_CONFIGURED");
    assert.equal(r.logs.length, 0);
  } finally {
    process.env.MD01_IDENTITY_RELAY_SECRET_V2 = v2;
  }
});

test("V2 vuota: fail-closed senza chiamare n8n", async () => {
  const v2 = process.env.MD01_IDENTITY_RELAY_SECRET_V2;
  process.env.MD01_IDENTITY_RELAY_SECRET_V2 = "";
  let called = false;
  try {
    const r = await run(async () => { called = true; return okIdentity(); });
    assert.equal(r.status, 503);
    assert.equal(r.payload.error, "IDENTITY_NOT_CONFIGURED");
    assert.equal(called, false);
  } finally {
    process.env.MD01_IDENTITY_RELAY_SECRET_V2 = v2;
  }
});

test("codice usa V2 e non contiene fallback alla vecchia variabile", () => {
  const lead = readFileSync(new URL("../app/api/lead/route.ts", import.meta.url), "utf8");
  assert.match(lead, /process\.env\.MD01_IDENTITY_RELAY_SECRET_V2/);
  assert.doesNotMatch(lead, /process\.env\.MD01_IDENTITY_RELAY_SECRET(?!_V2)/);
  for (const category of ["TRANSPORT_ERROR", "HTTP_ERROR", "RESPONSE_INVALID"]) {
    assert.ok(lead.includes(category), `categoria ${category} mancante`);
  }
  assert.match(lead, /X-MD03-Relay-Secret/);
  assert.match(lead, /submission_id.*category.*remote_status.*duration_ms/s);
});
