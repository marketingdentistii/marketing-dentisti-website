# Procedura di rilascio e rollback — sito (preparata, non eseguita)

## Prerequisiti prima di toccare il branch

1. Approvazione privacy e dati del titolare; `MD_MARKETING_EMAIL_V1` resta `draft`.
2. Price Live approvato e segreti Production dedicati disponibili.
3. Data Core Production (tabelle `md_*_prod`) inizializzato e workflow Production pubblicati ma inattivi.
4. Permessi di scrittura Cloudflare: il token attuale e' **read-only** e non consente di configurare Pages, Worker o segreti.

## Rilascio (solo con autorizzazione esplicita)

1. Applicare la patch descritta in `docs/production-config.md` sul branch `release/production-prep-2026-11-30`.
2. Eseguire build e test locali; distribuire un preview e collaudare con dati sintetici.
3. Configurare i valori Production in Pages come `secret_text` per le chiavi sensibili. Convertire `STRIPE_SECRET_KEY` da `plain_text` a `secret_text` senza cambiarne il valore.
4. Distribuire il producer `md03-checkout-start` e impostare il suo segreto relay.
5. Verificare che il webhook Stripe Live punti al custom domain del gateway e che la firma sia valida. Non abilitare endpoint disabilitati senza verifica.
6. Solo dopo i test di accettazione, effettuare il merge su `main`; Cloudflare Pages pubblichi il sito.

## Test di accettazione

- `POST /api/lead` con dati sintetici → identita risolta dal workflow Production e cookie firmato.
- `POST /api/create-checkout` con `request_id` valido → sessione Live di prova con importo e valuta approvati; il sito non gestisce dati carta.
- Replay con lo stesso `request_id` → stessa sessione e una sola riga in `md_event_inbox_prod`.
- Senza consenso marketing → nessun messaggio promozionale in `md_scheduled_messages_prod`; C0 resta indipendente.
- Firma Stripe non valida → HTTP 400; ack a Stripe solo dopo 2xx del webhook n8n.
- Nessun segreto nei log o nei dati di esecuzione.

## Rollback

| Componente | Azione |
|---|---|
| Sito | ripristinare il deployment Pages precedente dalla cronologia; `main` resta disponibile |
| Worker | tornare alla versione precedente con `wrangler rollback`; le versioni restano almeno 30 giorni |
| Webhook Stripe | disabilitare il nuovo endpoint; Stripe ritenta gli eventi, nessuna perdita |
| Coda | sospendere il consumer, non svuotare la coda; replay manuale della DLQ se necessario |
| Segreti | ruotare il segreto coinvolto e ripristinare la configurazione precedente |
| Consenso | riportare la versione in `draft` e sospendere gli invii; MD-02 continua a rifiutare i grant |

Nessuna di queste operazioni e' stata eseguita.
