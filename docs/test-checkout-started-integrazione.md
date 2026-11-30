# Integrazione TEST sito → Checkout Start → checkout_started

Stato: collaudato in TEST il 30 novembre 2026. Nessuna modifica a Production.

## Percorso

Le richieste partono dal sito distribuito su Cloudflare Pages (branch `test/checkout-started-site-fix`):

1. `POST /api/lead` con `privacy=true` registra il contesto tramite MD-01-IDENTITY-TEST e restituisce il cookie `md_contact_ctx`.
2. `POST /api/create-checkout` con `request_id` valido e il cookie: deriva `order_id` e `event_id` in modo deterministico, crea la sessione Stripe TEST con idempotency key `checkout:<order>:<contact>`, poi chiama il relay verso il Worker TEST.
3. `lib/relay.ts` invia `event_type=checkout_start` con `X-MD03-Relay-Secret`, due tentativi con lo stesso `event_id`.
4. Il Worker `md03-checkout-start-test` accoda `checkout_started` su `md03-stripe-events-test`; il consumer del gateway TEST lo consegna al webhook n8n `md-03-test-events`.
5. `MD-03-TEST` registra l'inbox e, solo con consenso marketing granted, prepara B1/B2 e annulla A2.

## Consenso

Il relay usa esclusivamente i campi del contesto MD-01: `consent_granted`, `consent_version`, `consent_source`. Senza grant esplicito invia versione e fonte vuote e `consent_state=unknown`: nessun consenso viene inventato. Il Worker richiede la prova solo per `granted`. La versione `MD_MARKETING_EMAIL_V1` resta draft e l'informativa privacy non approvata: non vengono prodotti grant.

## Autenticazione

Il segreto `MD03_CHECKOUT_START_RELAY_SECRET` è stato ruotato solo in TEST: impostato come Secret del Worker e come variabile secret_text del Pages environment preview tramite le rispettive API, senza comparire in codice, log, documentazione o chat. La configurazione Production non contiene questa variabile ed è rimasta invariata.

## Collaudo

Sessione Stripe TEST `cs_test_a0Qrz73C0oYqX5pe5UPeCPNsuIUS7VeiMYHSmTYCwfGL3Qmw2Ha4ecAvQC`, ordine `ord_7d8d57212d1f269ca80fd082`. Esecuzioni MD-03-TEST: `1089` (prima chiamata, `PROCESSED_NO_MARKETING_CONSENT`) e `1091` (replay, `DUPLICATE_EVENT`). Data Core: una riga `md_event_inbox` `inb-863e31293995668c`, `processed`, chiave `stripe:event:evt_cs_ord_7d8d57212d1f269ca80fd082`; nessun messaggio promozionale creato senza consenso. Nessuna email inviata.
