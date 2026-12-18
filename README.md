# Lunar Platform — rebuild v2

Lunar è un ecosistema composto da sito pubblico, API/catalogo e client desktop.

## Componenti
- `website/index.html`: sito pubblico, guide, Store web e pannello amministrativo.
- `worker/src/index.js`: API catalogo e API amministrative protette.
- `worker/migrations/0001_init.sql`: schema D1.
- `desktop/`: client Avalonia per Windows e Linux.
- `installer/`: script Inno Setup storico, da riallineare al nuovo client prima del rilascio.

## Configurazione Cloudflare
1. Da `worker/`, eseguire `npx wrangler d1 migrations apply lunar-db --remote`.
2. Impostare il segreto `ADMIN_TOKEN` con `npx wrangler secret put ADMIN_TOKEN`.
3. Deploy: `npx wrangler deploy`.
4. Configurare il Worker come backend del sito (stesso dominio oppure route/proxy `/api/*`).

Non inserire mai ADMIN_TOKEN nel codice HTML o nel repository.

## Stato
Questa branch contiene una prima ricostruzione strutturale. Il client desktop, i pacchetti e gli installer richiedono build e test reali prima di essere considerati pronti per il rilascio. Il vecchio launcher 1.2.0 e il suo tag restano invariati.
