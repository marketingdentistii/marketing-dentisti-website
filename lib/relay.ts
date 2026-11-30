export interface RelayInput {
  eventId: string;
  orderId: string;
  sessionId: string;
  contactId: string;
  startedAt: string;
  consentGranted?: boolean;
  consentVersion?: string;
  consentSource?: string;
}

export interface RelayResult {
  ok: boolean;
  duplicate: boolean;
  error?: string;
}

/** Invia checkout-start al Worker TEST. Due tentativi con lo stesso event_id. */
export async function relayCheckoutStart(input: RelayInput): Promise<RelayResult> {
  const url = process.env.MD03_CHECKOUT_START_URL;
  const secret = process.env.MD03_CHECKOUT_START_RELAY_SECRET;
  if (!url || !secret) return { ok: false, duplicate: false, error: "RELAY_NOT_CONFIGURED" };
  const environment = process.env.MD_CHECKOUT_ENVIRONMENT === "TEST" ? "TEST" : "LIVE";
  const granted = input.consentGranted === true;
  const consentVersion = granted ? String(input.consentVersion || "").trim() : "";
  const consentSource = granted ? String(input.consentSource || "").trim() : "";
  const payload = JSON.stringify({
    event_type: "checkout_start",
    event_id: input.eventId,
    checkout_id: `chk_${input.orderId}`,
    checkout_session_id: input.sessionId,
    order_id: input.orderId,
    contact_id: input.contactId,
    studio_id: "",
    // Nessun consenso inventato: campi vuoti quando il contesto non dichiara un grant.
    consent_version: consentVersion,
    consent_source: consentSource,
    consent_state: granted ? "granted" : "unknown",
    environment,
    session_created: true,
    started_at: input.startedAt,
  });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-MD03-Relay-Secret": secret },
        body: payload,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && (data.emitted === true || data.duplicate === true)) {
        return { ok: true, duplicate: data.duplicate === true };
      }
      if (attempt === 1) return { ok: false, duplicate: false, error: String(data.error || data.reason || "RELAY_REJECTED") };
    } catch {
      if (attempt === 1) return { ok: false, duplicate: false, error: "RELAY_TIMEOUT" };
    }
  }
  return { ok: false, duplicate: false, error: "RELAY_FAILED" };
}
