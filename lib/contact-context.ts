export const COOKIE_NAME = "md_contact_ctx";
export const COOKIE_MAX_AGE = 900;

export interface ContactContext {
  contact_id: string;
  email_id: string;
  consent_granted: boolean;
  consent_version: string;
  consent_source: string;
  iat: number;
  exp: number;
}

function secret(): string {
  const value = process.env.MD_CONTACT_CONTEXT_SECRET;
  if (!value) throw new Error("MD_CONTACT_CONTEXT_SECRET missing");
  return value;
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function fromB64url(value: string): Uint8Array {
  const pad = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const s = atob(pad);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

async function key(): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signContext(ctx: ContactContext): Promise<string> {
  const body = b64url(new TextEncoder().encode(JSON.stringify(ctx)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await key(), new TextEncoder().encode(body)));
  return `${body}.${b64url(sig)}`;
}

export async function verifyContext(raw: string | undefined | null): Promise<ContactContext | null> {
  if (!raw || typeof raw !== "string") return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const sigBytes = fromB64url(sig);
  const sigCopy = new Uint8Array(new ArrayBuffer(sigBytes.length));
  sigCopy.set(sigBytes);
  const bodyBytes = fromB64url(body);
  const bodyCopy = new Uint8Array(new ArrayBuffer(bodyBytes.length));
  bodyCopy.set(bodyBytes);
  let valid = false;
  try {
    valid = await crypto.subtle.verify("HMAC", await key(), sigCopy, new TextEncoder().encode(body));
  } catch { return null; }
  if (!valid) return null;
  let ctx: ContactContext;
  try { ctx = JSON.parse(new TextDecoder().decode(bodyCopy)); } catch { return null; }
  if (!ctx || typeof ctx.contact_id !== "string" || !ctx.contact_id.startsWith("em-")) return null;
  if (!Number.isFinite(ctx.exp) || ctx.exp <= Math.floor(Date.now() / 1000)) return null;
  return ctx;
}

export function makeContext(contactId: string, emailId: string): ContactContext {
  const now = Math.floor(Date.now() / 1000);
  return { contact_id: contactId, email_id: emailId, consent_granted: false, consent_version: "", consent_source: "", iat: now, exp: now + COOKIE_MAX_AGE };
}
