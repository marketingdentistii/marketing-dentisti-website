import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { COOKIE_NAME, verifyContext } from "../../../lib/contact-context";
import { relayCheckoutStart } from "../../../lib/relay";

export const runtime = "edge";

const TEST_PRICE_ID = "price_1Ugm2R1cfqUaCrbBRJAnOoiV";

function fail(code: string, status = 503) {
  return NextResponse.json({ error: code }, { status });
}

async function deriveOrderId(requestId: string, contactId: string): Promise<string> {
  const secret = process.env.MD_CONTACT_CONTEXT_SECRET;
  if (!secret) throw new Error("MD_CONTACT_CONTEXT_SECRET missing");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${requestId}:${contactId}`)));
  const hex = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
  return `ord_${hex.slice(0, 24)}`;
}

export async function POST(request: NextRequest) {
  if (process.env.MD_CHECKOUT_ENVIRONMENT !== "TEST") return fail("ENVIRONMENT_NOT_TEST");
  const stripeKey = process.env.STRIPE_SECRET_KEY || "";
  if (!/^(sk_test_|rk_test_)/.test(stripeKey)) return fail("STRIPE_KEY_NOT_TEST");
  if (process.env.MD_CHECKOUT_PRICE_ID !== TEST_PRICE_ID) return fail("PRICE_NOT_TEST");
  if (!process.env.MD03_CHECKOUT_START_URL || !process.env.MD03_CHECKOUT_START_RELAY_SECRET) return fail("RELAY_NOT_CONFIGURED");

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return fail("INVALID_PAYLOAD", 400); }
  const requestId = String(body.request_id || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    return fail("REQUEST_ID_INVALID", 400);
  }

  const rawCookie = request.headers.get("cookie")?.split(";").map(c => c.trim()).find(c => c.startsWith(`${COOKIE_NAME}=`));
  const context = await verifyContext(rawCookie?.slice(COOKIE_NAME.length + 1));
  const contactId = context?.contact_id || "anonymous";
  const orderId = await deriveOrderId(requestId, contactId);
  const idempotencyKey = `checkout:${orderId}:${contactId}`;

  const stripe = new Stripe(stripeKey);
  const origin = request.headers.get("origin") || "https://marketing-dentisti.it";
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer_email: undefined,
    client_reference_id: orderId,
    metadata: {
      product_type: "kit_base",
      order_id: orderId,
      environment: "TEST",
      ...(context ? { contact_id: context.contact_id, email_id: context.email_id } : {}),
    },
    line_items: [{ price: TEST_PRICE_ID, quantity: 1 }],
    billing_address_collection: "auto",
    success_url: `${origin}/grazie-kit-base?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/kit-base`,
  }, { idempotencyKey });

  if (context) {
    const relay = await relayCheckoutStart({
      eventId: `evt_cs_${orderId}`,
      orderId,
      sessionId: session.id,
      contactId: context.contact_id,
      startedAt: new Date().toISOString(),
      consentGranted: context?.consent_granted === true,
      consentVersion: context?.consent_version || "",
      consentSource: context?.consent_source || "",
    });
    if (!relay.ok) {
      return NextResponse.json({
        error: "CHECKOUT_START_NOT_REGISTERED", order_id: orderId, session_id: session.id,
        reason: relay.error, recovery: "Ripetere con lo stesso request_id: order_id, idempotency key ed event_id sono stabili.",
      }, { status: 503 });
    }
  }
  return NextResponse.json({ url: session.url, order_id: orderId });
}
