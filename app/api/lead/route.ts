import { NextResponse } from "next/server";
import { COOKIE_NAME, COOKIE_MAX_AGE, makeContext, signContext } from "../../../lib/contact-context";

export const runtime = "edge";

type DiagnosticCategory = "TRANSPORT_ERROR" | "HTTP_ERROR" | "RESPONSE_INVALID";

function sanitize(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  return String(value).replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 64) || undefined;
}

function relayFailure(
  submissionId: string,
  category: DiagnosticCategory,
  started: number,
  detail: { error_name?: unknown; error_code?: unknown; remote_status?: number } = {},
) {
  console.log(JSON.stringify({
    submission_id: submissionId,
    category,
    error_name: sanitize(detail.error_name),
    error_code: sanitize(detail.error_code),
    remote_status: detail.remote_status,
    duration_ms: Date.now() - started,
  }));
  return NextResponse.json({ error: "IDENTITY_RELAY_ERROR", registration_status: "RELAY_ERROR" }, { status: 502 });
}

/** Una sola chiamata n8n per acquisizione: MD-01-IDENTITY-TEST risolve identita e registra il lead. */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Richiesta non valida" }, { status: 400 }); }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const nome = typeof body.nome === "string" ? body.nome.trim() : "";
  const nomeStudio = typeof body.nomeStudio === "string" ? body.nomeStudio.trim() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "Email mancante o non valida" }, { status: 400 });
  if (!nome || nome.length > 100) return NextResponse.json({ error: "Nome obbligatorio" }, { status: 400 });
  if (body.privacy !== true) return NextResponse.json({ error: "Devi accettare la Privacy Policy" }, { status: 400 });

  const submissionId = `sub_${crypto.randomUUID()}`;
  const identityUrl = process.env.MD01_IDENTITY_WEBHOOK_URL;
  const relaySecret = process.env.MD01_IDENTITY_RELAY_SECRET_V2;
  if (!identityUrl || !relaySecret) return NextResponse.json({ error: "IDENTITY_NOT_CONFIGURED" }, { status: 503 });

  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(identityUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-MD03-Relay-Secret": relaySecret },
      body: JSON.stringify({
        email, nome, nomeStudio: nomeStudio || null, source_system: "site_web",
        submission_id: submissionId, privacy: true, source: "marketing-dentisti.it",
        timestamp: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    const e = err as { name?: unknown; code?: unknown };
    return relayFailure(submissionId, "TRANSPORT_ERROR", started, { error_name: e.name, error_code: e.code });
  }

  if (!res.ok) return relayFailure(submissionId, "HTTP_ERROR", started, { remote_status: res.status });

  if (!/application\/(?:[\w.+-]+\+)?json/i.test(res.headers.get("content-type") || "")) {
    return relayFailure(submissionId, "RESPONSE_INVALID", started);
  }
  let identity: { success?: boolean; contact_id?: string; email_id?: string; registration_status?: string };
  try { identity = await res.json(); } catch (err) {
    const e = err as { name?: unknown; code?: unknown };
    return relayFailure(submissionId, "RESPONSE_INVALID", started, { error_name: e.name, error_code: e.code });
  }
  if (!identity || typeof identity.success !== "boolean" || typeof identity.contact_id !== "string" || (identity.success && !identity.contact_id)) {
    return relayFailure(submissionId, "RESPONSE_INVALID", started);
  }
  if (!identity.success) {
    return NextResponse.json({ error: "IDENTITY_NOT_RESOLVED", registration_status: identity.registration_status || "REJECTED" }, { status: 502 });
  }

  const ctx = makeContext(identity.contact_id, identity.email_id || identity.contact_id);
  const cookie = await signContext(ctx);
  const okRes = NextResponse.json({
    success: true, contact_id: ctx.contact_id, email_id: ctx.email_id,
    registration_status: identity.registration_status, n8n_calls: 1,
  });
  okRes.cookies.set(COOKIE_NAME, cookie, { httpOnly: true, secure: true, sameSite: "lax", maxAge: COOKIE_MAX_AGE, path: "/" });
  return okRes;
}
