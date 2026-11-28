import { NextResponse } from "next/server";
import { COOKIE_NAME, COOKIE_MAX_AGE, makeContext, signContext } from "../../../lib/contact-context";

export const runtime = "edge";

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
  const relaySecret = process.env.MD01_IDENTITY_RELAY_SECRET;
  if (!identityUrl || !relaySecret) return NextResponse.json({ error: "IDENTITY_NOT_CONFIGURED" }, { status: 503 });

  let identity: { success?: boolean; contact_id?: string; email_id?: string; registration_status?: string };
  try {
    const res = await fetch(identityUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-MD03-Relay-Secret": relaySecret },
      body: JSON.stringify({
        email, nome, nomeStudio: nomeStudio || null, source_system: "site_web",
        submission_id: submissionId, privacy: true, source: "marketing-dentisti.it",
        timestamp: new Date().toISOString(),
      }),
    });
    identity = await res.json();
  } catch {
    return NextResponse.json({ error: "IDENTITY_RELAY_ERROR", registration_status: "RELAY_ERROR" }, { status: 502 });
  }
  if (!identity.success || !identity.contact_id) {
    return NextResponse.json({ error: "IDENTITY_NOT_RESOLVED", registration_status: identity.registration_status || "REJECTED" }, { status: 502 });
  }

  const ctx = makeContext(identity.contact_id, identity.email_id || identity.contact_id);
  const cookie = await signContext(ctx);
  const res = NextResponse.json({
    success: true, contact_id: ctx.contact_id, email_id: ctx.email_id,
    registration_status: identity.registration_status, n8n_calls: 1,
  });
  res.cookies.set(COOKIE_NAME, cookie, { httpOnly: true, secure: true, sameSite: "lax", maxAge: COOKIE_MAX_AGE, path: "/" });
  return res;
}
