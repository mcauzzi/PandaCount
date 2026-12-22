# Frontend

Angular 22: componenti standalone, signals, zoneless, rotte lazy, TypeScript strict, nessuna libreria di componenti.
I dettagli e i motivi sono in [`docs/frontend.md`](../docs/frontend.md): leggi la sezione che riguarda quello che tocchi.

## Dove stanno le cose

- `src/app/<area>/`: pagine (`entries`, `balances`, `stats`, `activity`, `group`, `admin`, `pages`).
- `src/app/core/`: logica senza interfaccia. `domain` (importi, divisioni, formati), `http`, `group` (link e chiavi),
  `offline` (IndexedDB e coda dei movimenti), `audit`, `pwa`, `ui`, `i18n`.
- `src/app/shared/`: componenti riusati. `src/styles/`: tutti gli stili.
- Test unitari `*.spec.ts` accanto al file; end-to-end in `e2e/*.e2e.ts`.

## Comandi (da `web/`)

```bash
npm run test:ci -- --include src/app/core/domain/split.spec.ts   # un solo file di test
npm run lint
npm run build            # con i budget di dimensione di angular.json
```

## Regole da non rompere

- **CSP stretta**: niente stili nei componenti né attributi `style` (`[style.x]` è ammesso), niente `innerHTML`,
  `bypassSecurityTrust*`, `[href]`/`[src]` con binding, `window.open`, `console.*`. Le eccezioni, motivate, sono in
  `scripts/check-security.mjs`.
- **Colori, spazi e raggi** solo con le variabili di `src/styles/theme.css`.
- **Testi**: ogni testo visibile ha un ID stabile `@@area.componente.chiave` (`i18n` nei template, `$localize` nel
  TypeScript). Lo stesso ID ha sempre lo stesso testo. Dopo ogni modifica: `npm run extract-i18n`.
  - `$localize` mai a livello di modulo: in funzioni, getter o campi di classe.
  - Attributi con interpolazione: `[attr.aria-label]="metodo()"` con `$localize`, non `i18n-aria-label`.
- **Importi**: interi in centesimi e `BigInt` per il cambio (`core/domain/money.ts`, `currency.ts`).
- **API**: solo con il client tipizzato di `core/http/api.ts` (l'amministrazione ha il suo in `admin/admin.ts`, con un
  altro token); `src/app/api/schema.d.ts` è generato.
- **Movimenti nuovi**: sempre attraverso `EntrySaver` (`core/offline/entry-saver.ts`), che gestisce offline e doppioni.
- **Form con dati da perdere**: si registrano in `UnsavedChanges` (`core/ui/unsaved.ts`).
- **Prettier** controlla solo `e2e/` e `playwright.config.ts`: non riformattare `src/`, segui lo stile del file.
- Gli e2e falliscono con qualsiasi errore di console o violazione della CSP.
