# Configurazione Production — sito (preparata, non attiva)

Branch: `release/production-prep-2026-11-30`, creato da `test/checkout-started-site-fix@53df85dc…`.
Il codice applicativo e' **identico** alla versione collaudata: non e' stato modificato perche' non esiste una build locale verificabile e la sostituzione dei controlli fail-closed richiederebbe i valori Live, non ancora disponibili. Le modifiche necessarie sono preparate qui come patch, da applicare solo con autorizzazione al rilascio.

## Stato dei branch

| Branch | Contenuto | Azione |
|---|---|---|
| `main` | sito pubblico attuale, checkout storico | non toccato |
| `test/checkout-started-site-fix` | flusso collaudato, head `53df85dc…` | non toccato |
| `release/production-prep-2026-11-30` | head collaudato + documentazione di configurazione | preparato, non distribuito |

## Variabili: TEST → Production

| Variabile | Preview (collaudato) | Production (preparato) |
|---|---|---|
| `MD_CHECKOUT_ENVIRONMENT` | `TEST` | `LIVE` |
| `STRIPE_SECRET_KEY` | secret_text | chiave Live; **oggi plain_text**, convertire in secret_text |
| `MD_CHECKOUT_PRICE_ID` | Price TEST `price_1Ugm2R1…` | Price Live approvato, da fornire |
| `MD03_CHECKOUT_START_URL` | Worker `*.workers.dev` TEST | dominio dedicato del producer Production |
| `MD03_CHECKOUT_START_RELAY_SECRET` | secret_text TEST ruotato | nuovo segreto Production |
| `MD_CONTACT_CONTEXT_SECRET` | secret_text preview | segreto Production dedicato |
| `MD01_IDENTITY_WEBHOOK_URL` | webhook MD-01-IDENTITY-TEST | webhook MD-01 Production, da pubblicare |
| `MD01_IDENTITY_RELAY_SECRET_V2` | secret_text preview | segreto Production dedicato |
| `N8N_WEBHOOK_URL` | workflow TEST | verificare il workflow Production destinatario |

Nessun valore e' riportato in questo documento ne' nel template `.env.production.example`.

## Endpoint e catena

| Componente | TEST (collaudato) | Production (preparato) |
|---|---|---|
| Checkout | Stripe TEST hosted | Stripe Live hosted, nessuna sessione creata |
| Webhook Stripe | endpoint TEST → gateway TEST | endpoint Live esistente, **non modificato** |
| Gateway | `md03-stripe-gateway-test` | `md03-stripe-gateway` + custom domain, invariato |
| Coda | `md03-stripe-events-test` | `md03-stripe-events`, consumer serializzato e DLQ invariati |
| Producer checkout | `md03-checkout-start-test` | `md03-checkout-start` (sorgente predisposta, non distribuita) |
| n8n | `md-03-test-events` | webhook Production, da verificare |
| Data Core | tabelle `md_*` | tabelle `md_*_prod`, vuote e inizializzate |

## Patch code da applicare al rilascio

La logica collaudata (validazione `request_id`, `order_id` e `event_id` deterministici, idempotency key, metadata ordine/contatto, relay con retry, contratto d'errore 503) resta invariata. Cambia solo la selezione dell'ambiente.

1. Aggiungere `lib/checkout-config.ts`:

```ts
export type CheckoutEnvironment = "TEST" | "LIVE";

export function resolveCheckoutConfig(env: NodeJS.ProcessEnv):
  | { ok: true; environment: CheckoutEnvironment; stripeKey: string; priceId: string }
  | { ok: false; error: string } {
  const environment = env.MD_CHECKOUT_ENVIRONMENT;
  if (environment !== "TEST" && environment !== "LIVE") return { ok: false, error: "ENVIRONMENT_INVALID" };
  const stripeKey = (env.STRIPE_SECRET_KEY || "").trim();
  const priceId = (env.MD_CHECKOUT_PRICE_ID || "").trim();
  const keyOk = environment === "TEST" ? /^(sk_test_|rk_test_)/.test(stripeKey) : /^(sk_live_|rk_live_)/.test(stripeKey);
  if (!keyOk) return { ok: false, error: "STRIPE_KEY_ENVIRONMENT_MISMATCH" };
  if (!priceId || !/^price_[A-Za-z0-9]+$/.test(priceId)) return { ok: false, error: "PRICE_INVALID" };
  return { ok: true, environment, stripeKey, priceId };
}
```

2. In `app/api/create-checkout/route.ts`: rimuovere la costante `TEST_PRICE_ID` e i tre guard `ENVIRONMENT_NOT_TEST`, `STRIPE_KEY_NOT_TEST`, `PRICE_NOT_TEST`; richiamare `resolveCheckoutConfig(process.env)` e usare `stripeKey`, `priceId` e `environment` restituiti. Mantenere `metadata.environment = environment`.

3. Verificare che `lib/relay.ts` continui a inviare `consent_state=unknown` e campi vuoti senza grant, e che la prova del consenso sia richiesta solo per `granted`.

4. Prima del merge: eseguire la build e i test locali, poi un deploy preview con dati sintetici. **Non** pubblicare direttamente su `main`.

Il prezzo Live deve corrispondere al Registro Decisioni Commerciali v2.4 (€97 ordinari, €49 per i primi cinque studi); l'eventuale applicazione della promozione e la documentazione fiscale restano decisioni del titolare.
