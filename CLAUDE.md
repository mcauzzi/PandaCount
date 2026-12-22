# PandaCount

Alternativa self-hosted a Tricount. API ASP.NET Core (.NET 10, minimal API, EF Core, PostgreSQL) che serve anche il
frontend Angular 22 (`web/`): un solo processo, porta 8080.

Codice in inglese; commenti, documentazione, messaggi d'errore, testi dell'interfaccia e commit in italiano.

## Dove stanno le cose

- `src/PandaCount.Api/Endpoints/`: un file per area, solo mappatura HTTP. La logica è in `Services/`, il resto
  (accesso, rate limit, errori, header) in `Infrastructure/`, entità e migrazioni in `Data/`.
- `src/PandaCount.Shared/`: DTO dell'API (`Contracts*.cs`) e calcolo delle divisioni (`SplitCalculator.cs`).
- `tests/PandaCount.Tests/`: xUnit; `Infrastructure/TestApp.cs` avvia l'API su un database Postgres nuovo per ogni test.
- `web/`: ha il suo [`CLAUDE.md`](web/CLAUDE.md).
- Da leggere solo se serve: `docs/api.md` (API spiegata), `docs/flussi.md` (flussi d'uso: prima di cambiare
  l'interfaccia), `docs/frontend.md`, `SECURITY.md` (prima di toccare accesso, token, header, log), `README.md`
  (funzioni e configurazione).

## Verifiche

```bash
scripts/check.sh                                # backend e web come in CI (circa 3 minuti)
scripts/check.sh backend --filter EntryTests    # solo alcune classi di test: per i giri rapidi
scripts/check.sh web                            # meno di un minuto
scripts/check.sh e2e main.e2e.ts --project chromium   # Playwright contro l'API in Production
```

- Stampa solo gli errori. Avvia da solo Postgres (`scripts/test-db.sh`) e installa le dipendenze npm se mancano.
- Mentre lavori usa i filtri; prima del commit `scripts/check.sh` intero, e gli e2e dei flussi toccati se cambia
  l'interfaccia.
- Stile C#: `dotnet format --no-restore` corregge quello che la CI segnala.

## File generati: mai a mano

| Se cambi | Esegui | Aggiorna |
| --- | --- | --- |
| endpoint o DTO | `UPDATE_OPENAPI=1 dotnet test --filter OpenApiContractTests`, poi `(cd web && npm run generate:api)` | `docs/openapi.json`, `web/src/app/api/schema.d.ts` |
| `SplitCalculator.cs` | `UPDATE_VECTORS=1 dotnet test --filter SplitVectorsTests` | `docs/split-vectors.json`, `docs/currency-vectors.json` |
| testi dell'interfaccia | `(cd web && npm run extract-i18n)` | `web/src/locale/messages.json` |
| entità EF | skill `nuova-migrazione` | `src/PandaCount.Api/Data/Migrations/` |

`docs/api.md` invece si aggiorna a mano insieme all'API.

## Regole da non rompere

- **Importi in centesimi interi** (`long`), mai in virgola mobile. L'unico decimale dell'API è il cambio (`decimal`).
- **Divisioni e cambio esistono due volte**: `SplitCalculator.cs` e `web/src/app/core/domain/{split,currency}.ts` devono
  dare gli stessi risultati al centesimo. Si cambiano insieme; i vettori in `docs/` lo verificano.
- **Isolamento dei gruppi**: il gruppo viene dal token (`GroupContext`) e i filtri globali del `DbContext` lo applicano a
  ogni query. Niente `IgnoreQueryFilters()` fuori da amministrazione e codice che lo fa già; un id di un altro gruppo
  risponde 404.
- **Storico**: ogni scrittura aggiunge un evento con `AuditWriter` nello stesso `SaveChanges`. `audit_events` è solo in
  aggiunta, anche per un trigger del database.
- **Errori**: `ApiProblemException` (diventa `ProblemDetails`, in italiano). Se il client deve riconoscerlo, un `code` in
  `ProblemCodes`.
- **Endpoint**: ognuno ha un `WithName` stabile, che è il nome nel client generato.
- **Ora**: `TimeProvider` iniettato, non `DateTime.UtcNow`.
- **Segreti**: token e chiavi mai in URL (salvo il fragment `/g#`), log, messaggi d'errore o database in chiaro.
- **Migrazioni già su `main`**: non si modificano, se ne aggiunge una nuova.
- **Dati personali**: mai committare export veri di Tricount; le fixture sono sintetiche (Anna, Bruno, Carla).
- **Dipendenze**: versioni fissate con motivi scritti in `.csproj` e `dependabot.yml`: leggerli prima di cambiarle.
