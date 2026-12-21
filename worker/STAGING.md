# Lunar — ambiente Cloudflare staging

Questo runbook prepara un ambiente di prova separato dalla produzione. **Non eseguire i comandi da una copia locale non aggiornata**: usa il ramo `fix/lunar-audit` e verifica che contenga `worker/wrangler.staging.jsonc`.

## Separazione prevista

| Risorsa | Produzione | Staging |
|---|---|---|
| Worker | `quiet-pine-4913` | `lunar-staging` |
| D1 | `lunar-db` | `lunar-staging-db` |
| Repository pacchetti | `mazrouiradhwen12-art/lunar-apps` | `mazrouiradhwen12-art/lunar-apps-staging` |
| `LUNAR_ENV` | `production` | `staging` |

Il Worker rifiuta l'associazione di un repository pacchetti che non corrisponde all'ambiente dichiarato. Il PAT read è trasmesso esclusivamente al repository pacchetti corrispondente a LUNAR_ENV; il repository pubblico lunar-platform viene sempre letto senza quel token. Il file worker/wrangler.staging.jsonc contiene il database ID dello staging; lo script di provisioning lo verifica o lo scrive quando crea il database per la prima volta.

## 1. Verifica account Cloudflare

Dalla cartella `worker/` del ramo aggiornato:

```bash
NODE_OPTIONS="--dns-result-order=ipv4first" npx wrangler whoami
```

Deve mostrare l'account Cloudflare corretto. Se Wrangler non è autenticato, esegui `NODE_OPTIONS="--dns-result-order=ipv4first" npx wrangler login` e ripeti il controllo.

## 2. Crea o riutilizza il D1 staging

Da `worker/`:

```bash
NODE_OPTIONS="--dns-result-order=ipv4first" bash prepare-staging-d1.sh
```

Lo script:
- verifica l'account Wrangler attivo;
- cerca esattamente `lunar-staging-db` nell'elenco D1;
- se manca, lo crea con giurisdizione UE;
- scrive l'UUID esclusivamente in `wrangler.staging.jsonc`;
- rifiuta UUID uguali alla produzione, configurazioni inattese o account non coerenti.

Lo script **non** applica migrazioni, non crea segreti e non distribuisce Workers. Se trova una configurazione già valorizzata ma il database non è visibile nell'account corrente, si ferma invece di creare un duplicato.

Dopo il provisioning, controlla il diff e conserva il nuovo `database_id` in `worker/wrangler.staging.jsonc`. L'UUID D1 non è un segreto; non inserire mai token o valori segreti nel file.

## 3. Prepara il repository GitHub per i pacchetti di prova

Verifica nel tuo account GitHub che esista `mazrouiradhwen12-art/lunar-apps-staging` e che sia il repository destinato esclusivamente agli asset di prova. Il collegamento GitHub usato per questo audit non ha potuto verificarlo: un HTTP 404 può significare repository privato o non accessibile.

Il PAT di scrittura staging deve avere Contents: Read and write **solo** sul repository `lunar-apps-staging`. Il PAT di lettura staging deve avere Contents: Read **solo** sullo stesso repository. Entrambi devono essere limitati a un singolo repository nella selezione GitHub Fine-grained PAT. Non riutilizzare token di produzione.

`GITHUB_READ_TOKEN` è richiesto e deve avere Contents: Read sul solo repository `lunar-apps-staging`. Non concedere permessi su `lunar-platform`, `lunar-apps` o altri repository.

## 4. Configura i segreti sul Worker staging

Esegui questi comandi sempre da `worker/`. Wrangler ti chiederà il valore in modo interattivo; inseriscilo nel prompt Cloudflare, mai nel repository o in chat.

```bash
NODE_OPTIONS="--dns-result-order=ipv4first" npx wrangler --config wrangler.staging.jsonc secret put ADMIN_TOKEN
NODE_OPTIONS="--dns-result-order=ipv4first" npx wrangler --config wrangler.staging.jsonc secret put SESSION_SECRET
NODE_OPTIONS="--dns-result-order=ipv4first" npx wrangler --config wrangler.staging.jsonc secret put GITHUB_TOKEN
```

Requisiti:
- `ADMIN_TOKEN`: valore amministrativo nuovo, non quello di produzione e lungo almeno 32 caratteri;
- `SESSION_SECRET`: segreto casuale nuovo, distinto da `ADMIN_TOKEN`, lungo almeno 32 caratteri;
- `GITHUB_TOKEN`: token GitHub con Contents read/write sul solo repository `lunar-apps-staging`. È necessario per creare release, caricare asset e gestire le eliminazioni.
- `GITHUB_READ_TOKEN`: token GitHub con Contents read-only sul solo repository `lunar-apps-staging`. È necessario per il proxy download perché il repository è privato. Il pannello admin e il proxy download usano GITHUB_READ_TOKEN per le sole letture del repository pacchetti. GITHUB_TOKEN è riservato agli upload e alle eliminazioni. Il Worker non invia il PAT read al repository pubblico lunar-platform e non usa mai il token write come fallback di lettura.

```bash
NODE_OPTIONS="--dns-result-order=ipv4first" npx wrangler --config wrangler.staging.jsonc secret put GITHUB_READ_TOKEN
```

Non copiare i segreti della produzione nello staging. I segreti sono associati al Worker selezionato dalla configurazione staging.


Prima del deploy puoi verificare soltanto i nomi dei segreti registrati (Wrangler non mostra i loro valori):

```bash
NODE_OPTIONS="--dns-result-order=ipv4first" npx wrangler --config wrangler.staging.jsonc secret list
```

L'elenco deve contenere ADMIN_TOKEN, SESSION_SECRET, GITHUB_TOKEN e GITHUB_READ_TOKEN. Se manca un nome, aggiungilo con il corrispondente comando secret put; non stampare o condividere i valori.

## 5. Applica schema e distribuisci solo staging

Dopo aver verificato il database ID e configurato i segreti:

```bash
NODE_OPTIONS="--dns-result-order=ipv4first" npm run db:apply:staging
NODE_OPTIONS="--dns-result-order=ipv4first" npm run deploy:staging
```

Entrambi gli script nel `package.json` puntano a `wrangler.staging.jsonc`. Il secondo distribuisce il Worker `lunar-staging`, non `quiet-pine-4913`. Leggi l'URL `workers.dev` restituito dal deploy: il sottodominio dipende dall'account Cloudflare e non va indovinato.

## 6. Smoke test staging

Sostituisci l'URL con quello mostrato da Wrangler:

```bash
STAGING_URL="https://lunar-staging.<account-subdomain>.workers.dev"
curl -fsS "$STAGING_URL/api/health"
curl -fsS "$STAGING_URL/api/catalog"
curl -fsSI "$STAGING_URL/"
```

Risultati attesi:
- `/api/health`: HTTP 200 e `"database":"connected"`;
- `/api/catalog`: HTTP 200 con `apps` (può essere un array vuoto);
- `/`: HTTP 200 e pagina pubblica servita dagli asset del Worker.

Apri poi `/?admin` sul dominio staging, esegui il login con il nuovo `ADMIN_TOKEN` e verifica che il pannello riesca a leggere le release del repository staging. Prima di caricare file reali, usa un'app di test e asset non destinati alla produzione. Non pubblicare un'app di test nel catalogo pubblico di produzione.


## 7. Smoke test HTTP reale (senza mock)

Dopo il deploy, imposta l'URL staging esattamente come mostrato da Wrangler e verifica l'app di prova già pubblicata:

```bash
cd "$HOME/Lunar-audit-work/worker"
export NODE_OPTIONS="--dns-result-order=ipv4first"
LUNAR_STAGING_URL="https://lunar-staging.<account-subdomain>.workers.dev" \
LUNAR_TEST_APP_ID="test-app" \
LUNAR_TEST_PLATFORM="rpm" \
node --test test/staging.integration.test.js
```

Questo test chiama il Worker staging reale: health/D1, CSP, 401 per POST/PUT/DELETE anonimi, catalogo, icona via `/media`, pacchetto via `/download/apps` e Range `206 bytes 0-0`. Non usa mock di GitHub o D1.


Per verificare anche la sessione admin, le release e i riferimenti D1 dei pacchetti/immagini, inserisci l'ADMIN_TOKEN staging in un prompt nascosto e rilancia:

```bash
read -r -s -p "ADMIN_TOKEN staging: " LUNAR_STAGING_ADMIN_TOKEN
printf '\\n'
export LUNAR_STAGING_ADMIN_TOKEN
LUNAR_STAGING_URL="https://lunar-staging.mazroui-radhwen12.workers.dev" \\
LUNAR_TEST_APP_ID="test-app" \\
LUNAR_TEST_PLATFORM="rpm" \\
node --test test/staging.integration.test.js
unset LUNAR_STAGING_ADMIN_TOKEN
```

Questo secondo test salva su D1 lo stesso manifest di `test-app` (senza cambiare i suoi campi), verifica la lettura delle release con il PAT read-only e conferma che i DELETE di un pacchetto e di un'immagine collegati rispondano HTTP 409. Il valore admin viene letto in memoria dal processo locale e non viene scritto nei log.

Per scaricare l'intero pacchetto di test e confrontare il checksum SHA-256 con quello del catalogo (il download può essere di decine di MB), aggiungi:

```bash
LUNAR_VERIFY_FULL_SHA256=1 \
LUNAR_STAGING_URL="https://lunar-staging.<account-subdomain>.workers.dev" \
LUNAR_TEST_APP_ID="test-app" \
LUNAR_TEST_PLATFORM="rpm" \
node --test test/staging.integration.test.js
```

Per una postazione Windows usa `LUNAR_TEST_PLATFORM="windows"`. Per un controllo rapido non viene scaricato l'intero pacchetto; il test Range legge soltanto il primo byte.

## 8. Commit della sola configurazione non segreta

Dopo aver controllato il diff, puoi committare il solo file `worker/wrangler.staging.jsonc` sul ramo `fix/lunar-audit`. Non aggiungere file locali di credenziali, `.dev.vars`, token o output con segreti.

## Criterio di completamento

Staging è considerato operativo solo dopo: D1 remoto con migrazioni applicate, secrets configurati, Worker staging distribuito, smoke test verdi, login admin riuscito e ciclo di prova upload → release GitHub staging → lettura release → download tramite Worker. La build CI verde da sola non dimostra questi passaggi live.

Documentazione ufficiale Wrangler/D1: https://developers.cloudflare.com/d1/cli-commands/ e https://developers.cloudflare.com/workers/wrangler/commands/d1/.
