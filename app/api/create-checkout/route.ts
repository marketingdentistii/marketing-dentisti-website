import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { randomUUID } from "node:crypto";
import { COOKIE_NAME, verifyContext } from "../../../lib/contact-context";
import { relayCheckoutStart } from "../../../lib/relay";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
export const runtime = "nodejs";

async function findLancio37Coupon(): Promise<{ id: string } | null> {
  const coupons = await stripe.coupons.list({ limit: 100 });
  for (const coupon of coupons.data) {
    if (coupon.name !== "LANCIO37") continue;
    if (coupon.valid === false) continue;
    if (coupon.max_redemptions !== null && coupon.times_redeemed >= coupon.max_redemptions) continue;
    return { id: coupon.id };
  }
  return null;
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin") || "https://marketing-dentisti.it";
    const rawCookie = request.headers.get("cookie")?.split(";").map(c => c.trim()).find(c => c.startsWith(`${COOKIE_NAME}=`));
    const context = verifyContext(rawCookie?.slice(COOKIE_NAME.length + 1));
    const orderId = `ord_${randomUUID()}`;
    const idempotencyKey = `checkout:${orderId}${context ? `:${context.contact_id}` : ":anonymous"}`;
    const coupon = await findLancio37Coupon();

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: undefined,
      client_reference_id: orderId,
      metadata: {
        product_type: "kit_base",
        order_id: orderId,
        environment: process.env.MD_CHECKOUT_ENVIRONMENT === "TEST" ? "TEST" : "LIVE",
        ...(context ? { contact_id: context.contact_id, email_id: context.email_id } : {}),
      },
      line_items: [{ price: "price_1Ucuk61cfqUaCrbBkWsXmIx5", quantity: 1 }],
      discounts: coupon ? [{ coupon: coupon.id }] : [],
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
      });
      if (!relay.ok) {
        return NextResponse.json({
          error: "CHECKOUT_START_NOT_REGISTERED",
          order_id: orderId,
          session_id: session.id,
          reason: relay.error,
          recovery: "Ripetere la richiesta: l'idempotency key Stripe e l'event_id sono stabili per questo ordine.",
        }, { status: 503 });
      }
    }
    return NextResponse.json({ url: session.url, order_id: orderId });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Errore durante la creazione del checkout";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
