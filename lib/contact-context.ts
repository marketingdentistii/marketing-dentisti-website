import { createHmac, timingSafeEqual } from "node:crypto";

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

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

export async function signContext(ctx: ContactContext): Promise<string> {
  const body = b64url(JSON.stringify(ctx));
  const sig = createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyContext(raw: string | undefined | null): ContactContext | null {
  if (!raw || typeof raw !== "string") return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = createHmac("sha256", secret()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let ctx: ContactContext;
  try { ctx = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
  if (!ctx || typeof ctx.contact_id !== "string" || !ctx.contact_id.startsWith("em-")) return null;
  if (!Number.isFinite(ctx.exp) || ctx.exp <= Math.floor(Date.now() / 1000)) return null;
  return ctx;
}

export function makeContext(contactId: string, emailId: string): ContactContext {
  const now = Math.floor(Date.now() / 1000);
  return { contact_id: contactId, email_id: emailId, consent_granted: false, consent_version: "", consent_source: "", iat: now, exp: now + COOKIE_MAX_AGE };
}
