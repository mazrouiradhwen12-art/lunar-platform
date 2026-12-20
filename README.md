# Lunar Platform — desktop Store e sito di gestione

Lunar è un Software Center desktop nativo. Il client Avalonia consulta il catalogo pubblicato nel Worker/D1, mostra le applicazioni installabili e scarica i pacchetti tramite il proxy del Worker. Il sito contiene presentazione, download, guide e pannello amministrativo; non è la schermata Store del client desktop.

## Stato del repository

- Branch di lavoro: `fix/lunar-audit`.
- Pull request: [#2 — fix/lunar-audit](https://github.com/mazrouiradhwen12-art/lunar-platform/pull/2).
- Base della PR: `rebuild/lunar-platform-v2`.
- `main` non è stato modificato.
- Nessun deploy Cloudflare o merge della PR #2 è stato eseguito.
- La release pubblica precedente è v2.0.1; la sorgente 2.0.2 include le correzioni di avvio e compatibilità e viene pubblicata solo dopo il superamento della CI.

La branch `rebuild/lunar-platform-v2` resta la base di integrazione del progetto desktop v2. Le correzioni dell'audit sono raccolte nella PR #2.

## Aggiornamento — 20 dicembre 2026

La revisione desktop introduce una sola app nativa C#/.NET 10 con Avalonia 11.3.9: `desktop/Lunar.Desktop.csproj` produce `Lunar.exe` su Windows e `Lunar` su Linux. Le build sono self-contained e non richiedono un runtime .NET separato. Il vecchio launcher Windows che apriva soltanto il sito è stato ritirato insieme alla sua pipeline di pubblicazione separata; il rilascio passa da `.github/workflows/build-desktop.yml`.

L'app apre direttamente lo Store, con navigazione essenziale **Store, Libreria e Aggiornamenti**; ricerca e categoria sono filtri interni allo Store, i preferiti sono nella Libreria e le impostazioni restano locali. Il catalogo è letto da `GET /api/catalog` e viene sincronizzato all'avvio, manualmente oppure ogni 5 minuti mentre l'app è aperta. Le app pubblicate dal pannello del sito entrano nel catalogo condiviso senza ricompilare il client; i pacchetti sono serviti dal Worker e verificati dal client con SHA-256.

Il setup Windows `Lunar-Setup.exe` installa l'app desktop reale, riutilizza la cartella della versione precedente, chiude il processo Lunar durante l'aggiornamento e conserva preferiti/impostazioni fuori dalla cartella dei binari. La disinstallazione resta integrata in Windows o nel gestore RPM: non c'è un comando di rimozione personalizzato nell'interfaccia.

La pipeline ora verifica anche l'avvio grafico reale: il client Linux viene installato in Fedora 44 e avviato sotto Xvfb; il test fallisce se il processo termina durante l'inizializzazione. Su Windows viene avviato il client installato e deve restare attivo almeno 10 secondi, oltre ai test di primo install, aggiornamento in-place, conservazione dei dati utente e disinstallazione. La release 2.0.2 comprende anche il controllo architettura CPU senza combinare erroneamente i vincoli del pacchetto con quelli della piattaforma.

**Distribuzione:** il sito legge gli asset dell'ultima release stabile GitHub. Finché non esiste la release `v2.0.0` con entrambi gli asset, il pulsante RPM sul sito resta correttamente non disponibile. La creazione del tag avvia il job di pubblicazione; non è necessario cambiare a mano il link statico nel sito.

## Componenti

- `desktop/`: client Avalonia per Windows x64 e Fedora/Nobara x86_64.
- `installer/Lunar.iss`: setup Windows creato con Inno Setup.
- `desktop/packaging/`: specifica RPM, icona e voce del menu Linux.
- `worker/`: API Cloudflare Worker, autenticazione amministrativa, catalogo D1 e proxy per asset GitHub Releases.
- `website/`: pagine pubbliche e pannello amministrativo.
- `.github/workflows/build-desktop.yml`: controlli, test Worker, dry-run Worker e build Windows/RPM. La pubblicazione della release è separata e si attiva solo sui tag `v*`.

Le route pubbliche del sito sono Home, Presentazione, Download, Installazione e Supporto. Il catalogo software installabile è nell'app desktop. Il pannello amministrativo è raggiungibile da `/?admin`; il percorso non sostituisce l'autenticazione del Worker.

La preparazione, la separazione delle risorse e i test live dell'ambiente Cloudflare isolato sono documentati in [`worker/STAGING.md`](worker/STAGING.md). Lo script `worker/prepare-staging-d1.sh` prepara soltanto il D1 staging e aggiorna la relativa configurazione locale: non esegue migrazioni né deploy.

## Sviluppo locale

Richiede .NET 10 SDK e Node.js 24.

### Client desktop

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
npm test
```

Il Worker serve gli asset statici da `website/`, gestisce le API `/api/*` e instrada i download `/download/*` e le immagini `/media/*`. La migrazione `worker/migrations/0001_init.sql` può essere validata localmente con gli script del progetto. Il CI la esegue anche su un database SQLite temporaneo: questo non dimostra lo stato del D1 remoto.

## Catalogo e validazione manifest

Il catalogo è condiviso fra client desktop e sito tramite `GET /api/catalog`. Il Worker normalizza i manifest e valida:

- versione SemVer, categoria ammessa e descrizione breve;
- dimensione dei pacchetti in byte, positiva e numerica;
- architetture riconosciute e senza duplicati;
- URL HTTPS, nome file e checksum SHA-256;
- coerenza tra piattaforma dichiarata disponibile e pacchetto EXE/RPM corrispondente.

Le guide vuote o con testo segnaposto come “Coming soon” vengono rimosse dalla normalizzazione. Il campo `size` restituito dall'API è numerico e il modello C# lo deserializza come `long`.

## Download e proxy GitHub

Il client e il sito usano URL del Worker, non URL GitHub arbitrari provenienti dal catalogo. Il proxy:

- seleziona asset appartenenti al repository Lunar e a release/tag espliciti;
- accetta solo nomi e percorsi previsti e non permette parametri URL liberi;
- controlla protocollo HTTPS e allowlist dell'host a ogni redirect;
- inoltra le richieste Range e trasmette il corpo come stream;
- non mette in cache risposte parziali 206 o non soddisfacibili 416;
- usa il digest SHA-256 pubblicato da GitHub nell'asset della release, senza ricalcolare il checksum nel proxy.

Il proxy non usa `arrayBuffer()` o `text()` per leggere il corpo degli asset. L'upload amministrativo dei file è un percorso distinto: riceve il file selezionato dall'admin, controlla dimensione e magic bytes e lo invia a GitHub. Il checksum restituito al catalogo proviene dal campo `digest` della release GitHub; se GitHub non lo include nella risposta di upload, il Worker rilegge l'asset nella release. Se il digest non è disponibile o non è valido, l'upload non viene considerato verificato.

### GitHub read e upload

Il repository Lunar è pubblico. Le letture delle release funzionano senza token; `GITHUB_READ_TOKEN` è facoltativo e può essere configurato come secret del Worker per aumentare il rate limit. Il Worker usa `GITHUB_TOKEN` come fallback anche per le letture.

Per caricare EXE/RPM o immagini dal pannello serve `GITHUB_TOKEN` lato Worker con permesso di scrittura Contents sul solo repository Lunar. Il token non viene inviato al browser né incluso nel client desktop. Non incollare token nel repository, nei log o nelle chat.

L'autenticazione admin usa `ADMIN_TOKEN` e `SESSION_SECRET` come secrets del Worker. La presenza e la correttezza dei secrets nell'ambiente Cloudflare remoto **non sono state verificate** in questo audit: non sono stati letti, mostrati, richiesti o modificati.

Per configurare l'ambiente in futuro, il responsabile del progetto deve verificare privatamente i secrets e usare Wrangler senza mostrarne i valori. Nessuna operazione di configurazione è stata eseguita durante questo audit.

## Immagini e pannello amministrativo

Nel modulo applicazioni puoi fornire URL HTTPS oppure caricare PNG/JPG/WEBP/GIF dal PC (massimo 10 MB per immagine). SVG non è accettato. Il primo upload può creare la release prerelease `lunar-media`; il pannello può anche usare una release esistente.

I pacchetti EXE/RPM caricati dal pannello hanno un limite di 75 MB e devono avere magic bytes corretti. Il Worker rifiuta file non corrispondenti all'estensione dichiarata. La lista release amministrativa consente di associare gli asset al manifest; prima di pubblicare vanno controllati anche versione, piattaforme, architetture, dimensioni e guida.

## Build e pubblicazione

La pipeline esegue in sequenza:
1. sintassi JavaScript, test API Worker e test del proxy;
2. controlli sulla navigazione e sulla struttura del sito;
3. controllo del contratto dati Worker/C#;
4. validazione JSON Wrangler, dry-run di bundling e migrazione SQL;
5. build self-contained Windows, setup Inno Setup e checksum;
6. build Linux e creazione RPM in container Fedora, verifica dei contenuti e checksum.

Il job `Publish signed-off GitHub release assets` si attiva soltanto sui tag `v*`. In una PR è previsto che resti `skipped`. Non creare un tag stabile prima delle prove d'installazione e dell'approvazione esplicita.

## Stato verificato — 19 dicembre 2026

La run [50485671933](https://github.com/mazrouiradhwen12-art/lunar-platform/actions/runs/50485671933), sul commit `2452c9392a73fb49b2e20ddd56e9ed61be3cd77c`, è terminata con esito complessivo `success`:

- Validate website, Worker and database schema: `success`;
- Build Windows desktop and setup: `success`;
- Build Fedora and Nobara RPM: `success`;
- Publish signed-off GitHub release assets: `skipped`, come previsto per una PR.

Nel job Validate sono passati **33 test Worker/proxy su 33**, oltre a sintassi JavaScript, controlli delle route, contratto dati, Wrangler dry-run e validazione della migrazione SQL.

La PR #2 è aperta in bozza e ha come base `rebuild/lunar-platform-v2`. La build in CI dimostra che gli eseguibili e i pacchetti vengono compilati nei runner GitHub; non equivale a installarli o provarli su un computer reale.

### Cosa resta da fare prima della pubblicazione stabile

1. **Installazione reale:** provare primo avvio, aggiornamento, reinstallazione, annullamento e disinstallazione su Windows 10/11 e Fedora/Nobara. Provare anche il percorso Wine su Nobara, senza considerare un processo Wine avviato come prova automatica di installazione riuscita.
2. **Cloudflare live:** il Worker e il sito non sono stati ridistribuiti durante questo audit. Il CI ha eseguito un dry-run del bundling, non un deploy. La versione realmente online e gli endpoint pubblici non sono stati verificati.
3. **D1 remoto:** la migrazione SQL passa su SQLite temporaneo nel CI, ma non è stata interrogata la D1 remota. Numero di applicazioni, stato della migrazione remota e contenuto del catalogo devono essere verificati dal responsabile del progetto.
4. **Secrets remoti:** non è stata controllata la presenza di `ADMIN_TOKEN`, `SESSION_SECRET`, `GITHUB_TOKEN` o `GITHUB_READ_TOKEN`. Il token di scrittura è necessario per upload admin; il token di lettura è facoltativo per il repository pubblico.
5. **Flusso end-to-end:** non è stato eseguito su servizi live il percorso upload release → associazione nel pannello → pubblicazione D1 → download tramite Worker → verifica e installazione desktop. I test automatizzati usano mock per GitHub e D1.
6. **Release stabile:** la ricerca pubblica della release GitHub `v2.0.0` ha restituito 404 durante questo audit. Non sono stati creati tag o release. La pagina Download deve rimanere disattivata finché non esistono asset ufficiali e digest GitHub verificabili.
7. **Firma e condizioni:** Authenticode non è configurato; non promettere assenza di avvisi SmartScreen. `installer/Lunar-Terms.txt` è testo operativo preliminare, non una licenza software approvata; serve revisione del titolare prima della distribuzione pubblica.
8. **Compatibilità e dimensioni:** non sono stati misurati tempi o dimensioni su PC reali né verificati rollback, aggiornamento in-place e comportamento di tutte le dipendenze su distribuzioni Fedora/Nobara supportate.

Non dichiarare Lunar 2.0 pubblicato fino al completamento delle prove, della configurazione live e dell'approvazione del responsabile del progetto.
