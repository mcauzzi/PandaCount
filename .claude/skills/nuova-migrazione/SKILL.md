---
name: nuova-migrazione
description: Creare, correggere o togliere una migrazione EF Core di PandaCount dopo una modifica alle entità o al DbContext.
---

# Nuova migrazione

1. Cambia `src/PandaCount.Api/Data/Entities.cs` e la configurazione in `PandaCountDbContext.cs`.
2. Genera (non serve un database acceso):

   ```bash
   dotnet tool restore
   ASPNETCORE_ENVIRONMENT=Development dotnet ef migrations add NomeMigrazione -p src/PandaCount.Api -o Data/Migrations
   ```

3. Rileggi `Up` e `Down`. Le migrazioni partono da sole all'avvio, su database con dati veri: una colonna obbligatoria
   vuole un default o un aggiornamento dei dati, un vincolo nuovo vuole prima la correzione delle righe che lo violano.
   Il file principale si può modificare; `*.Designer.cs` e `PandaCountDbContextModelSnapshot.cs` no.
4. Sbagliata e non ancora su `main`: `ASPNETCORE_ENVIRONMENT=Development dotnet ef migrations remove --force -p
   src/PandaCount.Api`, poi si rigenera. Già su `main`: se ne aggiunge un'altra.
5. Se tocca dati esistenti, aggiungi il caso a `tests/PandaCount.Tests/MigrationTests.cs`.
6. Controlla che non manchi nulla, poi i test:

   ```bash
   ASPNETCORE_ENVIRONMENT=Development dotnet ef migrations has-pending-model-changes -p src/PandaCount.Api
   scripts/check.sh backend
   ```
