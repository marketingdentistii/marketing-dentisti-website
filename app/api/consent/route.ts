import { NextResponse } from "next/server";
import { COOKIE_NAME, verifyContext } from "../../../lib/contact-context";

export const runtime = "edge";

/**
 * Contratto API per consenso marketing esplicito e facoltativo.
 * Non usa il campo `privacy` della Privacy Policy come consenso.
 * Nessun testo approvato e' mostrato all'utente in questa fase: il consenso
 * NON viene attivato e nessuna chiamata a MD-02 viene effettuata.
 */
export async function POST(req: Request) {
  const ctx = await verifyContext(req.headers.get("cookie")?.split(";").map(c => c.trim()).find(c => c.startsWith(`${COOKIE_NAME}=`))?.slice(COOKIE_NAME.length + 1));
  if (!ctx) return NextResponse.json({ success: false, code: "NO_CONTACT_CONTEXT" }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ success: false, code: "INVALID_PAYLOAD" }, { status: 400 }); }
  const eventType = String(body.event_type || "");
  if (!["grant", "withdraw"].includes(eventType)) return NextResponse.json({ success: false, code: "EVENT_TYPE_NOT_SUPPORTED" }, { status: 400 });
  if (!body.submission_id || !body.consent_text_version || !body.consent_text_sha256 || !body.privacy_notice_version) {
    return NextResponse.json({ success: false, code: "MISSING_CONSENT_PROOF" }, { status: 400 });
  }
  return NextResponse.json({ success: false, code: "CONSENT_TEXT_VERSION_NOT_AVAILABLE", note: "Nessun testo approvato mostrato all'utente: consenso non attivato" }, { status: 422 });
}
