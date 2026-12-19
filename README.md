# Lunar Platform — rebuild v2

Lunar è un Software Center desktop con catalogo centrale e sito amministrativo. Il client non è una WebView e non apre il sito come schermata principale.

## Componenti

- `desktop/`: applicazione desktop Avalonia per Windows e Fedora/Nobara.
- `installer/Lunar.iss`: setup Windows creato con Inno Setup.
- `desktop/packaging/`: definizione RPM, launcher menu e icona Linux.
- `worker/`: API Cloudflare Workers, sessioni amministrative e accesso a D1/GitHub Releases.
- `website/`: sito pubblico, Store web e pannello amministrativo.
- `.github/workflows/build-desktop.yml`: controlli web/API/SQL, test di regressione Worker, controlli Store e download, build Windows/RPM e pubblicazione automatica delle release sui tag versione.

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

Il Worker serve il sito statico dalla cartella `website/` e gestisce gli endpoint `/api/*`. Le pagine Home, Presentazione, Store, Download, Installazione e Supporto sono raggiungibili dal menu; il pannello admin è all'indirizzo `/?admin`.

Per eseguire i test del Worker da `worker/`: `npm test`.

## Configurazione produzione Cloudflare

**Target di produzione verificato:** Worker `quiet-pine-4913` e database D1 `lunar-db`. Il 18 dicembre 2026 è stata distribuita una prima versione della branch v2 e la migrazione D1 è stata applicata. Le correzioni successive descritte in questa branch devono ancora essere distribuite nuovamente al Worker e agli asset statici: il sito online può quindi mostrare una versione precedente a quella del codice qui presente.

1. Accedi al progetto Cloudflare dal terminale: `npx wrangler login`.
2. Entra nella cartella `worker/` e verifica il target: `npx wrangler whoami` e `npx wrangler deployments list`.
3. La migrazione non distruttiva `0001_init.sql` è già stata applicata al D1 remoto: crea solo `lunar_apps_v2` e `lunar_admin_login_attempts`; non elimina le tabelle preesistenti. Verifica lo stato con `npm run db:status`.
4. I segreti `ADMIN_TOKEN` e `SESSION_SECRET` sono già configurati sul Worker remoto. Non ristamparli nel terminale, non inserirli nel repository e non rigenerarli senza necessità. Il file di copia locale è conservato nella configurazione protetta dell'utente.
5. Per repository GitHub pubblici non serve un token per leggere le release. Per caricare file dal pannello admin serve invece un `GITHUB_TOKEN` conservato esclusivamente come secret del Worker, con permesso GitHub Contents: Read and write sul repository. Impostalo con `npx wrangler secret put GITHUB_TOKEN`; non inserirlo mai nel sito o nel client desktop. Senza questo token, l'elenco release resta leggibile ma l'upload viene disattivato con un messaggio chiaro.
6. Verifica che `GITHUB_REPOSITORY` e `LUNAR_RELEASE_TAG` in `wrangler.jsonc` corrispondano al repository e alla release che intendi distribuire.
7. Solo dopo i controlli, esegui `npm run deploy`.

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

Il modulo “Aggiungi applicazione” usa sezioni a tendina che si aprono una alla volta, anteprime delle immagini e palette grafiche selezionabili. Per icona, banner, copertina e screenshot puoi incollare URL HTTPS oppure caricare PNG/JPG/WEBP/GIF dal PC (massimo 10 MB ciascuna). L'upload immagini crea un asset nella Release GitHub dedicata “lunar-media” (creata automaticamente al primo upload), oppure in una Release esistente scelta dall'amministratore. Non memorizza file locali nel browser. Il caricamento richiede il secret Worker GITHUB_TOKEN, con permesso Contents: Read and write. SVG non è accettato. I pacchetti EXE/RPM restano caricabili dal pannello Release GitHub (massimo 75 MB), con SHA-256 calcolato dal Worker. Il browser non riceve mai il token.

## Pubblicazione Lunar Desktop

La pagina Download v2 cerca la release configurata con tag `v2.0.0`. I pulsanti si attivano esclusivamente se l'API GitHub restituisce l'asset giusto, un URL HTTPS e un digest SHA-256 di 64 caratteri. Ora il sito mostra anche il motivo per cui un file non è disponibile, invece di nascondere gli errori. Il Worker seleziona l'RPM x86_64 e scarta asset senza digest valido. La pipeline è predisposta per creare la GitHub Release quando viene pubblicato un tag `v*`: compila EXE e RPM, calcola `SHA256SUMS` e allega i file originali. Non creare il tag stabile finché build, installazione reale e approvazione della pubblicazione non sono completate.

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

## Stato verificato — 19 dicembre 2026

La pipeline completa sul commit `b915e5070f0e8ed89135fe56960da7beb90f72b2` è riuscita: 11 test Worker, validazione sito/Worker/D1, build Windows x64 con Inno Setup e RPM x86_64. Gli artefatti Windows e RPM sono stati scaricati e i checksum forniti dalla CI sono stati verificati localmente.

Il commit `c01278ec4852c2cf3040fcf59ec6da0c14778868` contiene inoltre la correzione che mantiene i campi dell'editor mentre si associano EXE e RPM alla stessa app, più un controllo CI dedicato. Anche su questo commit la pipeline completa è terminata con successo: validazione, setup Windows e RPM.

Controlli completati sulla pipeline riuscita:
- sintassi JavaScript, configurazione Wrangler e bundling Worker in dry-run;
- 11 test di regressione Worker: D1 health, errore D1, catalogo, admin senza sessione, protezione cross-origin, blocco delle sovrascritture, discovery release e upload EXE/RPM;
- verifica della navigazione web/mobile, pagine Store e stati download;
- applicazione della migrazione D1 a un database SQLite temporaneo;
- build self-contained Windows x64, creazione di `Lunar-Setup.exe` e checksum;
- build self-contained Linux x86_64, creazione RPM, checksum, controllo `rpm --checksig` e file inclusi.

Gli artefatti della build completa riuscita sono disponibili nella run GitHub Actions:
- [Build push c01278e](https://github.com/mazrouiradhwen12-art/lunar-platform/actions/runs/50471599196)
- [Build pull request c01278e](https://github.com/mazrouiradhwen12-art/lunar-platform/actions/runs/50471603105)

Questi test dimostrano che sorgenti e pacchetti vengono compilati e verificati nei runner GitHub. Non equivalgono a test di installazione su un PC Windows o Fedora/Nobara reale.

### Operazioni ancora necessarie prima della pubblicazione stabile

1. Provare installazione, primo avvio, aggiornamento, reinstallazione e disinstallazione su Windows 10/11 e Fedora/Nobara reali.
2. Distribuire nuovamente Worker e sito su Cloudflare: il deploy del 18 dicembre precede le correzioni attuali. La migrazione D1 `0001_init.sql` e i segreti `ADMIN_TOKEN` / `SESSION_SECRET` sono già presenti; non vanno reinseriti o rigenerati senza motivo.
3. Per abilitare l'upload EXE/RPM dal pannello, configurare il secret Cloudflare `GITHUB_TOKEN` con permesso Contents: Read and write sul solo repository Lunar. Il token non va mai condiviso in chat o inserito nel codice.
4. Popolare il catalogo D1: attualmente è vuoto. Aggiungere app reali con URL HTTPS, architetture, nome pacchetto e SHA-256 corretti; solo allora lo Store web e desktop mostrerà app installabili.
5. Creare la release GitHub `v2.0.0` solo dopo i test reali e l'approvazione della pubblicazione. Il sito Download resta correttamente disattivato finché non esistono la release e gli asset originali verificabili.
6. Provare il flusso completo: upload o allegati release → associazione EXE/RPM nel pannello → pubblicazione D1 → download dal sito e installazione dallo Store desktop.

La pull request #1 resta in bozza e `main` non è stato modificato da questa ricostruzione. Non dichiarare Lunar 2.0 pubblicato finché i passaggi sopra non sono completati. La firma Authenticode Windows non è configurata e non si deve promettere l'assenza di avvisi SmartScreen.
