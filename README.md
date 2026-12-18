# Lunar Platform — rebuild v2

Lunar è un Software Center desktop con catalogo centrale e sito amministrativo. Il client non è una WebView e non apre il sito come schermata principale.

## Componenti

- `desktop/`: applicazione desktop Avalonia per Windows e Fedora/Nobara.
- `installer/Lunar.iss`: setup Windows creato con Inno Setup.
- `desktop/packaging/`: definizione RPM, launcher menu e icona Linux.
- `worker/`: API Cloudflare Workers, sessioni amministrative e accesso a D1/GitHub Releases.
- `website/`: sito pubblico, Store web e pannello amministrativo.
- `.github/workflows/build-desktop.yml`: controlli web/API/SQL e pipeline di build Windows e RPM.

La versione Windows 1.2.0 e il tag originale restano intatti su `main`. Lo sviluppo v2 si trova nella branch `rebuild/lunar-platform-v2` e nella pull request draft #1.

## Sviluppo locale

### Client desktop

Richiede .NET 10 SDK.

Windows:
```powershell
dotnet restore .\desktop\Lunar.Desktop.csproj
dotnet run --project .\desktop\Lunar.Desktop.csproj
dotnet publish .\desktop\Lunar.Desktop.csproj -c Release -r win-x64 --self-contained true -o .\artifacts\win-x64
```

Fedora / Nobara:
```bash
dotnet restore ./desktop/Lunar.Desktop.csproj
dotnet run --project ./desktop/Lunar.Desktop.csproj
./desktop/build-linux.sh
```

### Worker e sito

Da `worker/`:
```bash
npm install
npm run dev
```

Il Worker serve il sito statico dalla cartella `website/` e gestisce gli endpoint `/api/*`. Le pagine del sito sono raggiungibili tramite hash; il pannello admin è all'indirizzo `/?admin`.

## Configurazione produzione Cloudflare

**Non eseguire il deploy finché non hai verificato l'account, il Worker e il database selezionati.** La configurazione usa il nome Worker storico `quiet-pine-4913` e il D1 `lunar-db`, ma nessuna modifica è stata ancora pubblicata online da questa branch.

1. Accedi al progetto Cloudflare dal terminale: `npx wrangler login`.
2. Entra nella cartella `worker/` e verifica il target: `npx wrangler whoami` e `npx wrangler deployments list`.
3. Applica la nuova migrazione non distruttiva: `npm run db:apply`. Crea solo `lunar_apps_v2` e `lunar_admin_login_attempts`; non elimina le tabelle preesistenti.
4. Crea un token amministratore lungo e casuale, poi impostalo come secret: `npx wrangler secret put ADMIN_TOKEN`.
5. Crea un segreto HMAC di almeno 32 caratteri e impostalo come secret: `npx wrangler secret put SESSION_SECRET`.
6. Per repository GitHub pubblici il token GitHub non è necessario per leggere le release. Per un repository privato, configura solo sul Worker un token con accesso in sola lettura alle release: `npx wrangler secret put GITHUB_TOKEN`.
7. Verifica che `GITHUB_REPOSITORY` e `LUNAR_RELEASE_TAG` in `wrangler.jsonc` corrispondano al repository e alla release che intendi distribuire.
8. Solo dopo i controlli, esegui `npm run deploy`.

Non inserire mai `ADMIN_TOKEN`, `SESSION_SECRET` o `GITHUB_TOKEN` nel sito, nel client desktop o nel repository. Le sessioni admin sono cookie HttpOnly/Secure/SameSite, firmati dal Worker e con scadenza limitata.

Endpoint di verifica dopo un eventuale deploy:
- `/api/health`: stato del Worker.
- `/api/catalog`: catalogo pubblico.
- `/?admin`: login del pannello.

## Pubblicazione applicazioni

1. Crea una release GitHub e allega i pacchetti EXE/RPM.
2. Assicurati che gli asset abbiano nome file e digest SHA-256.
3. Apri `/?admin`, accedi con il token e vai su Release GitHub.
4. Seleziona un asset per precompilare URL, versione e checksum. Completa identità, immagini, compatibilità, descrizione e guide.
5. Imposta lo stato su `Pubblicata` solo quando almeno un pacchetto HTTPS con nome file e SHA-256 è completo.
6. Il client desktop e lo Store web leggono lo stesso manifest dal catalogo D1.

Le immagini vengono attualmente collegate tramite URL HTTPS. Il pannello non carica direttamente i file binari su GitHub: la release e gli allegati vengono creati su GitHub, poi associati dal pannello. Un token GitHub non viene esposto al browser.

## Pubblicazione Lunar Desktop

La pagina Download v2 cerca la release configurata con tag `v2.0.0`. La release non va creata finché le build e i test reali non sono superati. Il setup Windows e l'RPM saranno attivati automaticamente solo quando la release contiene gli asset previsti e i digest SHA-256 sono disponibili.

## Sicurezza e limiti attuali

- Download dei programmi: HTTPS obbligatorio, nome file e SHA-256 obbligatori, verifica prima dell'apertura.
- Download parziali eliminati se il controllo fallisce.
- Il client non installa aggiornamenti in silenzio.
- Wine è un percorso alternativo; il pacchetto RPM è l'installazione nativa. Un setup Windows avviato con Wine non viene registrato come installato automaticamente, perché il suo esito non basta a confermare la presenza dell'app.
- Nessun account utente o sincronizzazione cloud; preferiti, cronologia e preferenze sono locali.
- Il setup Inno Setup usa lo stesso AppId del vecchio launcher per l'aggiornamento. Le impostazioni utente restano fuori dalla cartella programma.
- Il setup mostra una pagina di condizioni di installazione; è un testo operativo preliminare, non sostituisce la licenza del software né i termini dei programmi di terze parti. L'editore deve approvarlo prima della distribuzione pubblica.
- La firma Authenticode non è configurata. Non promettere assenza di avvisi SmartScreen.
- La dimensione delle build self-contained va misurata e ottimizzata; il primo skeleton Avalonia era circa 46 MB.
- Installazione, aggiornamento, annullamento, rollback e disinstallazione devono essere provati su macchine Windows e Fedora/Nobara reali prima del rilascio.

## Stato verificato — 18 dicembre 2026

La pipeline GitHub Actions per il commit `96c17691772fa973c26d9bd023514e38d0c80e8c` è terminata con successo sia sull'evento push sia sulla pull request. Sono stati completati:

- build self-contained Windows x64 e creazione di `Lunar-Setup.exe` con Inno Setup;
- build self-contained Linux x86_64 e pacchetto `lunar-2.0.0-1.x86_64.rpm`;
- verifica SHA-256 di entrambi gli artefatti;
- controllo della firma RPM con `rpm --checksig` e verifica dei file inclusi;
- controllo sintattico del sito e del Worker, bundling Wrangler in dry-run e validazione SQL della migrazione.

Gli artefatti CI sono stati scaricati e le checksum sono state verificate nuovamente. Questo dimostra che i pacchetti sono stati generati correttamente, non che siano già stati collaudati su un PC Windows o su Fedora/Nobara.

### Operazioni ancora necessarie prima della pubblicazione

1. Provare installazione, avvio, aggiornamento e disinstallazione su Windows 10/11 e Fedora/Nobara reali.
2. Verificare account e target Cloudflare, applicare la migrazione D1 remota e configurare i segreti `ADMIN_TOKEN` e `SESSION_SECRET` (ed eventualmente `GITHUB_TOKEN` per repository privato).
3. Eseguire il deploy del Worker e del sito, quindi verificare `/api/health`, `/api/catalog` e `/?admin`.
4. Creare la release GitHub `v2.0.0` con gli asset binari originali `Lunar-Setup.exe` e `lunar-2.0.0-1.x86_64.rpm`, includendo i relativi checksum. La pagina Download resta correttamente disattivata finché la release non esiste.
5. Completare il test del flusso di pubblicazione dal pannello admin allo Store desktop e web.

La pull request #1 è ancora in bozza e `main` non è stato modificato da questa ricostruzione. Non dichiarare Lunar 2.0 pubblicato finché i passaggi sopra non sono completati. La firma Authenticode Windows non è configurata e non si deve promettere l'assenza di avvisi SmartScreen.
