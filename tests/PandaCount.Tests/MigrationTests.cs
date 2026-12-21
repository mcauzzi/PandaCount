using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using PandaCount.Api.Data;
using PandaCount.Api.Infrastructure;
using PandaCount.Shared;
using PandaCount.Tests.Infrastructure;
using static PandaCount.Tests.Infrastructure.Http;

namespace PandaCount.Tests;

/// <summary>Le migrazioni su un database che ha già dei dati: gli altri test partono sempre da uno vuoto.</summary>
public class MigrationTests
{
    private const string BeforeSplitMode = "20261209223603_EntryIdempotencyKey";

    [Fact]
    public async Task Upgrading_a_database_with_data_keeps_everything_working()
    {
        await using var app = new TestApp();
        var (group, anna, bruno, entry) = (Guid.CreateVersion7(), Guid.CreateVersion7(), Guid.CreateVersion7(), Guid.CreateVersion7());
        var token = Secrets.GenerateToken();
        var options = new DbContextOptionsBuilder<PandaCountDbContext>().UseNpgsql(app.ConnectionString,
            npgsql => npgsql.MigrationsHistoryTable(PandaCountDbContext.MigrationsHistoryTable, "public")).Options;
        await using (var old = new PandaCountDbContext(options))
            await old.Database.MigrateAsync(BeforeSplitMode);
        await using (var conn = new NpgsqlConnection(app.ConnectionString))
        {
            await conn.OpenAsync();
            // Dati scritti dalla versione di prima: due nomi uguali a meno delle maiuscole, un trasferimento a sé stessi
            // e snapshot dello storico senza modalità di divisione.
            string Snapshot(string description, long total, int version) => $$"""
                {"id":"{{entry}}","date":"2026-11-01","type":"expense","description":"{{description}}","category":null,"paidById":"{{anna}}","paidByName":"Anna",
                 "totalCents":{{total}},"shares":[{"memberId":"{{anna}}","memberName":"Anna","amountCents":{{total / 2}},"originalAmountCents":null},
                 {"memberId":"{{bruno}}","memberName":"anna","amountCents":{{total / 2}},"originalAmountCents":null}],
                 "createdAt":"2026-11-01T10:00:00+00:00","updatedAt":"2026-11-01T10:00:00+00:00","deletedAt":null,"version":{{version}},
                 "originalCurrency":null,"originalTotalCents":null,"exchangeRate":null}
                """;
            await using var cmd = new NpgsqlCommand($"""
                INSERT INTO groups (id, name, currency, access_token_hash, token_rotated_at, created_at) VALUES ('{group}', 'Casa', 'EUR', @hash, now(), now());
                INSERT INTO members (id, group_id, name, created_at) VALUES ('{anna}', '{group}', 'Anna', now()), ('{bruno}', '{group}', 'anna', now());
                INSERT INTO entries (id, group_id, date, type, description, paid_by_id, total_cents, version, created_at, updated_at) VALUES
                  ('{entry}', '{group}', '2026-11-01', 'expense', 'Spesa', '{anna}', 3000, 2, now(), now()),
                  (gen_random_uuid(), '{group}', '2026-11-02', 'transfer', 'A sé stessa', '{anna}', 500, 1, now(), now());
                INSERT INTO entry_shares (entry_id, member_id, amount_cents)
                  SELECT id, '{anna}'::uuid, total_cents / CASE type WHEN 'expense' THEN 2 ELSE 1 END FROM entries
                  UNION ALL SELECT '{entry}', '{bruno}', 1500;
                INSERT INTO audit_events (group_id, created_at, actor, action, entity_type, entity_id, "before", "after") VALUES
                  ('{group}', now(), 'anonimo', 'updated', 'entry', '{entry}', @before::jsonb, @after::jsonb);
                """, conn);
            cmd.Parameters.AddWithValue("hash", Secrets.Hash(token));
            cmd.Parameters.AddWithValue("before", Snapshot("Spesa", 1000, 1));
            cmd.Parameters.AddWithValue("after", Snapshot("Spesa", 3000, 2));
            await cmd.ExecuteNonQueryAsync();
        }

        // L'avvio dell'app applica le migrazioni che mancano.
        var g = new TestGroup(app, group, token);
        var c = g.Client();
        var before = (await c.GetFromJsonAsync<EntryDto>($"/api/entries/{entry}"))!;
        Assert.Equal((3000, 2), (before.TotalCents, before.Version));
        Assert.Null(before.SplitMode);
        Assert.All(before.Shares, s => Assert.Null(s.Weight));
        Assert.Equal(1500, (await g.BalancesAsync()).Balances.Single(b => b.MemberId == anna).BalanceCents);

        // Lo storico di prima si annulla e i movimenti di prima si modificano.
        var update = Assert.Single(await AuditAsync(g));
        Assert.Equal(HttpStatusCode.OK, (await c.PostAsync($"/api/audit/{update.Id}/revert", null)).StatusCode);
        Assert.Equal(1000, (await c.GetFromJsonAsync<EntryDto>($"/api/entries/{entry}"))!.TotalCents);
        var res = await c.PutAsJsonAsync($"/api/entries/{entry}", Requests.Expense(anna, 2000, anna, bruno));
        Assert.Equal(SplitMode.Equal, (await res.Content.ReadFromJsonAsync<EntryDto>())!.SplitMode);

        var backup = await app.Admin().GetStringAsync($"/api/admin/groups/{group}/backup");
        Assert.Equal(HttpStatusCode.Created, (await app.Admin().PostAsync("/api/admin/groups/restore?newIds=true", Json(backup))).StatusCode);

        // Il modello e le migrazioni coincidono: nessuna modifica dimenticata.
        await using var current = new PandaCountDbContext(options);
        Assert.Empty(await current.Database.GetPendingMigrationsAsync());
        Assert.False(current.Database.HasPendingModelChanges());
    }
}
