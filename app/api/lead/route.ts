import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { COOKIE_NAME, COOKIE_MAX_AGE, makeContext, signContext } from "../../../lib/contact-context";

export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Richiesta non valida" }, { status: 400 }); }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const nome = typeof body.nome === "string" ? body.nome.trim() : "";
  const nomeStudio = typeof body.nomeStudio === "string" ? body.nomeStudio.trim() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "Email mancante o non valida" }, { status: 400 });
  if (!nome || nome.length > 100) return NextResponse.json({ error: "Nome obbligatorio" }, { status: 400 });
  if (body.privacy !== true) return NextResponse.json({ error: "Devi accettare la Privacy Policy" }, { status: 400 });

  const submissionId = `sub_${randomUUID()}`;
  const n8nUrl = process.env.N8N_WEBHOOK_URL;
  if (!n8nUrl) return NextResponse.json({ error: "Servizio temporaneamente non disponibile" }, { status: 503 });

  const forward = async (): Promise<boolean> => {
    try {
      const res = await fetch(n8nUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, nome, nomeStudio: nomeStudio || null, source: "marketing-dentisti.it", timestamp: new Date().toISOString() }),
      });
      return res.ok;
    } catch { return false; }
  };
  let delivered = await forward();
  if (!delivered) { await new Promise(r => setTimeout(r, 300)); delivered = await forward(); }
  if (!delivered) return NextResponse.json({ error: "Non siamo riusciti a registrare la richiesta. Riprovi tra poco." }, { status: 502 });

  const identityUrl = process.env.MD01_IDENTITY_WEBHOOK_URL;
  const relaySecret = process.env.MD01_IDENTITY_RELAY_SECRET;
  if (!identityUrl || !relaySecret) return NextResponse.json({ error: "Identita non disponibile" }, { status: 503 });
  let identity: { success?: boolean; contact_id?: string; email_id?: string; registration_status?: string };
  try {
    const res = await fetch(identityUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-MD03-Relay-Secret": relaySecret },
      body: JSON.stringify({ email, submission_id: submissionId, source_system: "site_web" }),
    });
    identity = await res.json();
    if (!res.ok || !identity.success || !identity.contact_id) return NextResponse.json({ error: "IDENTITY_NOT_RESOLVED", registration_status: identity.registration_status || "REJECTED" }, { status: 502 });
  } catch {
    return NextResponse.json({ error: "IDENTITY_NOT_RESOLVED", registration_status: "RELAY_ERROR" }, { status: 502 });
  }

  const ctx = makeContext(identity.contact_id, identity.email_id || identity.contact_id);
  const cookie = await signContext(ctx);
  const res = NextResponse.json({ success: true, contact_id: ctx.contact_id, email_id: ctx.email_id, registration_status: identity.registration_status });
  res.cookies.set(COOKIE_NAME, cookie, { httpOnly: true, secure: true, sameSite: "lax", maxAge: COOKIE_MAX_AGE, path: "/" });
  return res;
}
