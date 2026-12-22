---
name: modifica-api
description: Aggiungere o cambiare un endpoint o un DTO dell'API di PandaCount, tenendo allineati contratto OpenAPI, client TypeScript, documentazione e test.
---

# Modificare l'API

1. **DTO** in `src/PandaCount.Shared/Contracts*.cs`. Campo nuovo in una richiesta: facoltativo, perché le app già
   installate e la coda offline mandano ancora la forma vecchia.
2. **Logica** nel servizio di `src/PandaCount.Api/Services/`; un servizio nuovo si registra in
   `Infrastructure/ServiceRegistration.cs`. Le scritture aggiungono l'evento con `AuditWriter`.
3. **Endpoint** nel file dell'area in `src/PandaCount.Api/Endpoints/`, con `WithName` unico, `WithSummary` in italiano e i
   `ProducesProblem` degli errori specifici. 401, 429 e gli errori comuni dei gruppi li aggiunge `ApiEndpoints.cs`.
4. **Test** in `tests/PandaCount.Tests/`: caso riuscito, validazione, e un id di un altro gruppo che risponde 404
   (`IsolationTests.cs`).
5. **Rigenera** contratto e client:

   ```bash
   UPDATE_OPENAPI=1 dotnet test --filter OpenApiContractTests
   (cd web && npm run generate:api)
   ```

   Rileggi il diff di `docs/openapi.json`: deve contenere solo quello che volevi cambiare.
6. **Documentazione**: `docs/api.md`, e `README.md` se cambia una funzione visibile.
7. Se il campo riguarda i dati di un gruppo, controlla anche backup e ripristino (`BackupService.cs`, `BackupParser.cs`,
   `RestoreService.cs`), snapshot dello storico (`AuditSnapshots.cs`) ed export (`ExportService.cs`).
8. `scripts/check.sh`
