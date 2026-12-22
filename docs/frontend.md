# Frontend (`web/`)

Angular 22 (standalone component, signals, zoneless, rotte lazy, TypeScript strict), nessuna libreria
di componenti. Serve Node 22.12+ (in CI e nel Dockerfile Node 26).

```bash
cd web
npm ci
npm start            # http://localhost:4200, con proxy di /api e /healthz verso l'API su :8080
npm test             # test unitari (Vitest); npm run test:ci per un solo giro
npm run lint         # ESLint + controllo delle API vietate (innerHTML, bypassSecurityTrust, console...)
npm run build        # build di produzione in web/dist/pandacount/browser (con i budget di angular.json)
```

In sviluppo l'API va avviata a parte (`dotnet run --project src/PandaCount.Api`). Il link di un gruppo
si apre anche su `ng serve`: `http://localhost:4200/g#<token>`.

## Build servita dall'API

Nell'immagine Docker lo stage `web` esegue `npm ci` e la build, e il
risultato sostituisce il segnaposto di `src/PandaCount.Api/wwwroot`. In locale non serve copiare
nulla: si indica all'API la cartella della build con `ASPNETCORE_WEBROOT`:

```bash
(cd web && npm run build)
ASPNETCORE_WEBROOT="$PWD/web/dist/pandacount/browser" dotnet run --project src/PandaCount.Api
```

Nel repository `wwwroot` contiene solo la pagina segnaposto, così `dotnet build` e i test del backend
funzionano anche senza Node; la build del frontend non si committa (`web/dist` è ignorata).

## Client dell'API generato

`src/app/api/schema.d.ts` è generato da `docs/openapi.json` con
[openapi-typescript](https://openapi-ts.dev) e usato con `openapi-fetch` (wrapper tipizzato di `fetch`,
~6 kB): niente client scritto a mano. Dopo una modifica dell'API:

```bash
UPDATE_OPENAPI=1 dotnet test --filter OpenApiContractTests   # aggiorna docs/openapi.json
(cd web && npm run generate:api)                              # rigenera il client
```

La CI fallisce (`npm run check:api`) se il client non corrisponde al contratto.

## Testi dell'interfaccia (i18n)

Tutti i testi visibili sono marcati per
[`@angular/localize`](https://angular.dev/guide/i18n): `i18n` / `i18n-<attributo>` nei template, `$localize`
nel TypeScript. L'italiano è la lingua sorgente (`sourceLocale: it`): i testi stanno nel codice e oggi l'app
esiste solo in italiano. Il catalogo di tutti i testi è `web/src/locale/messages.json` (formato "simple JSON"
di `ng extract-i18n`, committato):

```bash
(cd web && npm run extract-i18n)   # rigenera src/locale/messages.json dopo aver cambiato o aggiunto testi
```

La CI fallisce (`npm run check:i18n`) se il catalogo non corrisponde ai testi marcati.

- **ID stabili**, scritti a mano: `<area>.<componente>.<chiave>` in lowerCamelCase, es.
  `i18n="@@balances.members.title"`, `$localize`:@@entries.form.saved:Movimento salvato.``. L'area è la
  cartella o la pagina (`app`, `shell`, `who`, `welcome`, `linkEntry`, `invalidLink`, `shared.<componente>`,
  `entries.<componente>`, `balances`, `stats`, `group`, `activity`, `admin.<sezione>`, `audit`, `domain`,
  `core.<cartella>`); `common.*` per i pochi testi condivisi (Annulla, Chiudi, conteggi come «3 movimenti»).
  Gli attributi hanno un suffisso (`.ariaLabel`, `.placeholder`, `.title`). Cambiare il testo non cambia l'ID;
  uno stesso ID deve avere sempre lo stesso testo.
- **Plurali**: nei template con ICU (`{n, plural, =1 {1 movimento} other {{{ n }} movimenti}}`); nel
  TypeScript con `plural(n, uno, altri)` di `core/domain/format.ts`, due messaggi con il numero dentro.
- **Attributi con interpolazione** (`aria-label="Rinomina {{ m.name }}"`): con Angular 22 `i18n-aria-label`
  su un attributo interpolato non lo applica (l'attributo sparisce). Si usa `[attr.aria-label]="renameLabel(m.name)"`
  con `$localize` nel componente. `i18n-<attributo>` va bene sugli attributi statici.
- **Niente `$localize` a livello di modulo** (regola ESLint): le traduzioni si caricano in `main.ts` prima
  dell'avvio e `$localize` traduce un testo quando lo valuta. Le etichette vanno in funzioni o getter.
- **Traduzione a runtime**, una sola build (niente `ng build --localize`). Per aggiungere una lingua, es.
  l'inglese: copiare `src/locale/messages.json` in `public/i18n/en.json`, mettere `"locale": "en"` e tradurre
  i valori lasciando i placeholder (`{$INTERPOLATION}`, `{$START_TAG_SPAN}`, ICU); aggiungere `'en'` a
  `TRANSLATED_LANGUAGES` in `src/app/core/i18n/language.ts`. All'avvio `pickLanguage(navigator.languages)`
  sceglie la lingua; se non è l'italiano `loadLanguage()` scarica `/i18n/en.json` e chiama
  `loadTranslations()` prima di `bootstrapApplication`. Con l'italiano non parte nessuna richiesta in più.
  Le chiavi mancanti restano in italiano. Da fare insieme alla prima lingua: aggiungere `/i18n/**` agli asset
  del service worker (`ngsw-config.json`, per l'uso offline), rendere dipendenti dalla lingua i formati di
  numeri, valute e date (oggi fissi `it-IT` in `core/domain/money.ts`, `core/domain/format.ts`,
  `stats/stats-calc.ts`), tradurre `<title>`/`description` di `index.html` e `manifest.webmanifest`, e
  decidere per i messaggi d'errore che arrivano dal server (problem details, oggi in italiano).

## Importi

L'API parla in centesimi interi; il frontend non fa mai aritmetica in virgola mobile sugli
importi (`src/app/core/domain/money.ts`). La divisione nel form (`src/app/core/domain/split.ts`) replica
`PandaCount.Shared/SplitCalculator.cs` e il suo ordine (nome con confronto ordinale, poi id): i vettori di
`docs/split-vectors.json` sono generati dai test C# (`UPDATE_VECTORS=1 dotnet test --filter SplitVectorsTests`)
e verificati dai test del frontend. Lo stesso comando genera `docs/currency-vectors.json`, i vettori della
conversione di valuta (`SplitCalculator.ConvertTotal` e `Proportional`).

## Valuta estera nel client

`src/app/core/domain/currency.ts` replica `ConvertTotal` e `Proportional` per
l'anteprima del form: il cambio è un intero scalato di 10^8 (`BigInt`), mai un numero in virgola mobile, e i
test (`currency.spec.ts`) passano tutti i vettori di `docs/currency-vectors.json`. Nell'API il cambio è un
numero JSON: ha al massimo 15 cifre significative, quindi il giro client → server → client non lo cambia.
Il cambio nel form ha un'origine (`CurrencyDraft` in `entries/currency-fields.ts`): salvato con il movimento, scritto a
mano, ultimo usato nel gruppo o di riferimento (`GET /api/exchange-rates`). Cambiando la data il form sostituisce
soltanto gli ultimi due, cambiando valuta tutti; ignora le risposte arrivate dopo che valuta, data o cambio sono cambiati o che si è premuto «Aggiungi»: si
salva sempre il cambio che si vede. In modifica, cambiando valuta e tornando a quella del movimento torna il suo cambio.
La richiesta non si interrompe mai: dopo 8 secondi si smette solo di aspettarla, perché un'interruzione vale come rete
assente per tutta l'app. Le valute da scegliere sono in `core/domain/currency-list.ts`.

I movimenti senza `version` né campi della valuta si leggono come movimenti nella valuta del gruppo.

## CSP

L'app funziona con la CSP del server senza `unsafe-inline`: nessuno stile nei componenti
(tutti gli stili sono file globali in `src/styles/`), critical CSS inline disattivato, nessun `<base>`
(`base-uri 'none'`: script e stili hanno URL assoluti con `deployUrl`), Trusted Types con le sole
policy `angular`, `angular#bundler` e `pandacount#sw` (quest'ultima serve a registrare il service worker e
restituisce solo l'URL costante `/ngsw-worker.js`).

## PWA

Il service worker è quello di Angular (`@angular/service-worker`, `ngsw-config.json`): c'è solo
nella build di produzione (non con `npm start`) e mette in cache i file dell'app, mai le risposte di `/api`
(le chiamate hanno l'header `ngsw-bypass` e non passano dal worker). L'API serve `index.html`,
`ngsw-worker.js`, `ngsw.json` e `safety-worker.js` con `Cache-Control: no-cache`. La registrazione è in
`src/app/core/pwa/sw-register.ts` e non usa quella di Angular, che passa una stringa a
`navigator.serviceWorker.register`: con `require-trusted-types-for 'script'` il browser la rifiuta. I dati
offline stanno in IndexedDB (`src/app/core/offline/offline-store.ts`, database `pandacount-offline`: `groups` con un
record per gruppo, `entries` con un record per movimento e chiave `[groupId, id]`) e li scrive
`src/app/core/offline/offline-sync.ts` dopo ogni caricamento e ogni modifica, in una sola transazione. La
sincronizzazione legge prima gli ultimi 20 eventi dello storico: se non ce n'è di nuovi non scarica altro, se
riguardano solo movimenti rilegge quelli (per id) con saldi e rimborsi, in tutti gli altri casi (membri, importazioni,
gruppo, troppi eventi, conteggio dei movimenti che non torna) riscarica il gruppo intero. Il database non si migra:
se cambia la struttura (`DB_VERSION`) si butta e si riscarica; la coda dei movimenti da inviare è a parte. Lo stato
offline (`src/app/core/http/connectivity.ts`) viene da `navigator.onLine` e dall'esito dell'ultima chiamata
all'API. Per togliere il service worker da un'installazione: servire `safety-worker.js` al posto di
`ngsw-worker.js`.

I movimenti da inviare stanno in un database a parte, `pandacount-outbox` (`src/app/core/offline/outbox-store.ts`:
`items`, un record per movimento con chiave l'UUID che fa da `Idempotency-Key` e indice `groupId`), perché quello
dei dati sincronizzati si svuota e si riscarica. L'invio è in `outbox.ts` (quando, una scheda alla volta con i
Web Locks, avvisi alle altre schede con un `BroadcastChannel`) e `outbox-send.ts` (ordine e gestione delle
risposte, senza Angular): prima di ogni invio il movimento è segnato come partito; rete assente, 401, 429
(rispettando `Retry-After`) e 5xx fermano la coda e si riprova con attesa crescente (da 5 secondi a 5 minuti);
gli altri 4xx segnano solo quel movimento. Il 422 `idempotency_key_reused` vuol dire che il movimento era
già arrivato e poi è stato corretto qui: se sul server non è cambiato (versione 1) la correzione parte con un
PUT, altrimenti viene segnalato il conflitto. Ogni invio dichiara il membro che ha scritto il movimento, con la
chiave del nome protetto se il dispositivo ce l'ha. `pending-entry.ts` calcola importi, quote ed effetto sul
saldo come il server, per mostrarli prima dell'invio.

## Form ed elenco

I form con dati da perdere (movimento, dati di pagamento) si registrano in `UnsavedChanges`
(`src/app/core/ui/unsaved.ts`): uscire dalla pagina, chiuderla, cambiare gruppo o ricaricare per la versione nuova
chiede conferma se qualcosa è cambiato. Un movimento nuovo passa sempre da `EntrySaver`
(`src/app/core/offline/entry-saver.ts`), che fissa gruppo, membro, valuta e chiave al momento del salvataggio; poi si
torna all'elenco. Chi non ha scelto un nome deve indicare chi ha pagato. Lo stato
dell'elenco (ricerca, filtri, pagine caricate, scorrimento) sta in `src/app/entries/entry-list-state.ts`, fuori dalla
pagina: tornando da un movimento si ritrova com'era, cambiando gruppo si azzera. Icona e tinta delle spese vengono dalla
categoria (`src/app/entries/category-look.ts`). I gruppi di scelte (`role="radiogroup"`) usano la direttiva `appRadio`
(`src/app/shared/radio.ts`) per le frecce.

## Test end-to-end

`web/e2e/` contiene una suite Playwright con dati sintetici (Anna, Bruno, Carla):
percorso principale (admin crea il gruppo → link → "Chi sei?" → import di spese e rimborsi → saldi →
nuovo movimento con resto → modifica → elimina/ripristina → export) e regressioni (più schede, import con
file cambiati, form senza membri o con errore, link incollato nella stessa scheda, link incollato a mano) e
PWA (`offline.e2e.ts`: app aperta senza rete con movimenti e saldi dell'ultima sincronizzazione, modifiche
disattivate, ritorno online, gruppi separati e pulizia alla rimozione e al 401, avviso di versione nuova,
nessuna risposta di `/api` in Cache Storage, movimenti aggiunti offline corretti, scartati e inviati una volta
sola al ritorno della rete, movimento rifiutato che non blocca gli altri e si corregge) e nomi protetti (`member-keys.e2e.ts`: proteggere il nome,
secondo dispositivo rifiutato, link personale aperto e incollato, link già usato, reset dall'amministrazione,
gruppo archiviato, rimozione dal dispositivo, risposta persa mentre si registra la chiave, link personale
aperto su un dispositivo con una chiave che non vale più).
`currency-concurrency.e2e.ts` copre le quote «Importi» precompilate, un movimento in valuta estera (creazione,
dettaglio, elenco, modifica senza perdite), il conflitto di modifica con il confronto e le due scelte e la valuta del
gruppo corretta dall'amministrazione. `payments.e2e.ts` copre i dati di pagamento: inseriti in «Membri» (con un
IBAN sbagliato rifiutato), mostrati nei rimborsi suggeriti con «Copia IBAN» e il link PayPal, poi offline. `form-list.e2e.ts` copre il form non
salvato, il rimborso tra due persone diverse e il ritorno all'elenco. `flows.e2e.ts` copre i flussi descritti in
[`flussi.md`](flussi.md): link incollato da dentro l'app, link rigenerato senza perdere nome e coda, rimborsi, gruppo
vuoto, modulo corto sul telefono, codice QR del link personale. Il progetto Playwright `mobile` (390×844, tocco) ripete il percorso principale, `form-list.e2e.ts` e `flows.e2e.ts`; tutto il resto gira solo con lo schermo del computer.
Ogni test fallisce con errori di console, eccezioni non gestite o violazioni della CSP. Gira contro l'API in
ambiente Production che serve la build (in CI nel job `e2e`):

```bash
(cd web && npm run build)
ASPNETCORE_ENVIRONMENT=Production ASPNETCORE_URLS=http://127.0.0.1:8080 \
  ASPNETCORE_WEBROOT="$PWD/web/dist/pandacount/browser" Admin__Token=<almeno 32 caratteri> \
  Access__FailedAttemptsPerMinute=1000 ExchangeRates__Enabled=false \
  ConnectionStrings__PandaCount="Host=...;Database=pandacount_e2e;..." dotnet run --no-launch-profile --project src/PandaCount.Api
cd web && npx playwright install chromium   # una volta
E2E_ADMIN_TOKEN=<lo stesso token> npm run e2e
```

## Cambiare tema

Tutte le scelte visive (colori, raggi, spaziature, font, ombre) sono custom properties in
[`web/src/styles/theme.css`](../web/src/styles/theme.css); i componenti usano solo quelle variabili. Ogni
colore è scritto come `light-dark(<chiaro>, <scuro>)`: il valore usato dipende da `color-scheme`, che
segue il sistema o la scelta "Aspetto" dell'app (attributo `data-theme` su `<html>`, ricordato in
`localStorage`). Per un tema diverso basta cambiare i valori in quel file e ricostruire.
