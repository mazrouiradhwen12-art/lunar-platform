# Lunar — ambiente Cloudflare staging

Questo runbook prepara un ambiente di prova separato dalla produzione. **Non eseguire i comandi da una copia locale non aggiornata**: usa il ramo `fix/lunar-audit` e verifica che contenga `worker/wrangler.staging.jsonc`.

## Separazione prevista

| Risorsa | Produzione | Staging |
|---|---|---|
| Worker | `quiet-pine-4913` | `lunar-staging` |
| D1 | `lunar-db` | `lunar-staging-db` |
| Repository pacchetti | `mazrouiradhwen12-art/lunar-apps` | `mazrouiradhwen12-art/lunar-apps-staging` |
| `LUNAR_ENV` | `production` | `staging` |

Il Worker rifiuta l'associazione di un repository pacchetti che non corrisponde all'ambiente dichiarato. Il file di configurazione staging contiene intenzionalmente un segnaposto per il database ID: il valore reale è assegnato durante il provisioning.

## 1. Verifica account Cloudflare

Dalla cartella `worker/` del ramo aggiornato:

```bash
npx wrangler whoami
```

Deve mostrare l'account Cloudflare corretto. Se Wrangler non è autenticato, esegui `npx wrangler login` e ripeti il controllo.

## 2. Crea o riutilizza il D1 staging

Da `worker/`:

```bash
bash prepare-staging-d1.sh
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

Il token di scrittura staging deve avere permessi Contents di lettura/scrittura **solo** sul repository dei pacchetti staging. Non riutilizzare il token di produzione.

Se il repository staging è privato, il Worker di download richiede anche `GITHUB_READ_TOKEN` con accesso di sola lettura a quel repository. Se il repository è pubblico, il token di lettura può essere omesso.

## 4. Configura i segreti sul Worker staging

Esegui questi comandi sempre da `worker/`. Wrangler ti chiederà il valore in modo interattivo; inseriscilo nel prompt Cloudflare, mai nel repository o in chat.

```bash
npx wrangler --config wrangler.staging.jsonc secret put ADMIN_TOKEN
npx wrangler --config wrangler.staging.jsonc secret put SESSION_SECRET
npx wrangler --config wrangler.staging.jsonc secret put GITHUB_TOKEN
```

Requisiti:
- `ADMIN_TOKEN`: valore amministrativo nuovo, non quello di produzione e lungo almeno 32 caratteri;
- `SESSION_SECRET`: segreto casuale nuovo, distinto da `ADMIN_TOKEN`, lungo almeno 32 caratteri;
- `GITHUB_TOKEN`: token GitHub con Contents read/write sul solo repository `lunar-apps-staging`. È necessario per creare release, caricare asset e gestire le eliminazioni.
- `GITHUB_READ_TOKEN`: token GitHub con Contents read-only sul solo repository `lunar-apps-staging`. È necessario per il proxy download perché il repository è privato. Il pannello admin usa `GITHUB_READ_TOKEN` oppure, se manca, il token write già presente; il proxy download usa esclusivamente il token read.

```bash
npx wrangler --config wrangler.staging.jsonc secret put GITHUB_READ_TOKEN
```

Non copiare i segreti della produzione nello staging. I segreti sono associati al Worker selezionato dalla configurazione staging.

## 5. Applica schema e distribuisci solo staging

Dopo aver verificato il database ID e configurato i segreti:

```bash
npm run db:apply:staging
npm run deploy:staging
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

## 7. Commit della sola configurazione non segreta

Dopo aver controllato il diff, puoi committare il solo file `worker/wrangler.staging.jsonc` sul ramo `fix/lunar-audit`. Non aggiungere file locali di credenziali, `.dev.vars`, token o output con segreti.

## Criterio di completamento

Staging è considerato operativo solo dopo: D1 remoto con migrazioni applicate, secrets configurati, Worker staging distribuito, smoke test verdi, login admin riuscito e ciclo di prova upload → release GitHub staging → lettura release → download tramite Worker. La build CI verde da sola non dimostra questi passaggi live.

Documentazione ufficiale Wrangler/D1: https://developers.cloudflare.com/d1/cli-commands/ e https://developers.cloudflare.com/workers/wrangler/commands/d1/.
