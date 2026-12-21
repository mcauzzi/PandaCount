using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;
using PandaCount.Shared;
using PandaCount.Tests.Infrastructure;
using static PandaCount.Tests.Infrastructure.Http;

namespace PandaCount.Tests;

/// <summary>
/// Letture e scritture contemporanee, senza affidarsi al caso: una transazione aperta dal test tiene un lock, la
/// richiesta all'API ci si ferma sopra a metà lavoro, il test salva la sua modifica e la lascia proseguire.
/// </summary>
public class ConcurrentWritesTests
{
    /// <summary>La transazione concorrente: una connessione diretta al database dell'app.</summary>
    private sealed class OtherWriter(NpgsqlConnection connection, NpgsqlTransaction transaction) : IAsyncDisposable
    {
        public static async Task<OtherWriter> BeginAsync(TestApp app, string sql)
        {
            var connection = new NpgsqlConnection(app.ConnectionString);
            await connection.OpenAsync();
            var writer = new OtherWriter(connection, await connection.BeginTransactionAsync());
            await writer.ExecuteAsync(sql);
            return writer;
        }

        public async Task ExecuteAsync(string sql)
        {
            await using var cmd = new NpgsqlCommand(sql, connection, transaction);
            await cmd.ExecuteNonQueryAsync();
        }

        /// <summary>Aspetta che la richiesta dell'app sia ferma sul lock di questa transazione.</summary>
        public async Task WaitForBlockedRequestAsync()
        {
            await using var cmd = new NpgsqlCommand(
                "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid)))", connection, transaction);
            for (var i = 0; i < 400; i++)
            {
                if ((bool)(await cmd.ExecuteScalarAsync())!) return;
                // pg_stat_activity è fissa per tutta la transazione: va riletta ogni volta.
                await ExecuteAsync("SELECT pg_stat_clear_snapshot()");
                await Task.Delay(25);
            }
            throw new Xunit.Sdk.XunitException("La richiesta non si è fermata sul lock.");
        }

        public Task CommitAsync() => transaction.CommitAsync();

        public async ValueTask DisposeAsync()
        {
            await transaction.DisposeAsync();
            await connection.DisposeAsync();
        }
    }

    [Theory]
    [InlineData("/api/balances")]
    [InlineData("/api/entries")]
    [InlineData("/api/export/entries.json")]
    [InlineData("/api/stats")]
    public async Task Reads_made_of_several_queries_see_a_single_instant(string url)
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        var anna = await g.AddMemberAsync("Anna");
        var bruno = await g.AddMemberAsync("Bruno");
        await g.AddEntryAsync(Requests.Exact(EntryType.Expense, anna.Id, 1000, (anna.Id, 400), (bruno.Id, 600)));

        // Movimenti e quote stanno in tabelle diverse: la lettura si ferma tra le due mentre il movimento cambia.
        await using var other = await OtherWriter.BeginAsync(app, "LOCK TABLE entry_shares IN ACCESS EXCLUSIVE MODE");
        var reading = g.Client().GetStringAsync(url);
        await other.WaitForBlockedRequestAsync();
        await other.ExecuteAsync("UPDATE entries SET total_cents = 3000, version = 2; UPDATE entry_shares SET amount_cents = amount_cents * 3");
        await other.CommitAsync();

        using var doc = JsonDocument.Parse(await reading);
        var root = doc.RootElement;
        switch (url)
        {
            case "/api/balances":
                Assert.Equal([600L, -600L], root.GetProperty("balances").EnumerateArray().Select(b => b.GetProperty("balanceCents").GetInt64()));
                break;
            case "/api/entries":
                var entry = Assert.Single(root.GetProperty("items").EnumerateArray());
                Assert.Equal(1000, entry.GetProperty("totalCents").GetInt64());
                Assert.Equal(1000, entry.GetProperty("shares").EnumerateArray().Sum(s => s.GetProperty("amountCents").GetInt64()));
                break;
            case "/api/stats":
                Assert.Equal(1000, root.GetProperty("expensesCents").GetInt64());
                Assert.Equal(1000, root.GetProperty("members").EnumerateArray().Sum(m => m.GetProperty("shareCents").GetInt64()));
                break;
            default:
                var row = Assert.Single(root.EnumerateArray());
                Assert.Equal(10m, row.GetProperty("total").GetDecimal());
                Assert.Equal(10m, row.GetProperty("shares").EnumerateObject().Sum(s => s.Value.GetDecimal()));
                break;
        }
        Assert.Equal(0, (await g.BalancesAsync()).Balances.Sum(b => b.BalanceCents));
    }

    private static async Task AssertConflictAsync(HttpResponseMessage res)
    {
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        Assert.Contains("modifica contemporanea", (await ProblemAsync(res)).GetProperty("title").GetString());
    }

    [Fact]
    public async Task An_entry_for_a_member_deleted_in_the_meantime_is_a_conflict()
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        var anna = await g.AddMemberAsync("Anna");
        var bruno = await g.AddMemberAsync("Bruno");

        // Bruno viene eliminato quando la richiesta ha già controllato che sia un membro.
        await using var other = await OtherWriter.BeginAsync(app, $"DELETE FROM members WHERE id = '{bruno.Id}'");
        var creating = g.Client().PostAsJsonAsync("/api/entries", Requests.Expense(anna.Id, 1000, anna.Id, bruno.Id));
        await other.WaitForBlockedRequestAsync();
        await other.CommitAsync();

        await AssertConflictAsync(await creating);
        Assert.Equal(0, (await g.Client().GetFromJsonAsync<PagedResult<EntryDto>>("/api/entries"))!.TotalCount);
    }

    [Fact]
    public async Task Deleting_a_member_who_gets_an_entry_in_the_meantime_is_a_conflict()
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        var anna = await g.AddMemberAsync("Anna");

        // Il movimento arriva quando la richiesta ha già controllato che Anna non ne abbia.
        await using var other = await OtherWriter.BeginAsync(app, $"""
            INSERT INTO entries (id, group_id, date, type, description, paid_by_id, total_cents, created_at, updated_at)
            VALUES (gen_random_uuid(), '{g.Id}', '2026-12-01', 'expense', 'Spesa', '{anna.Id}', 0, now(), now())
            """);
        var deleting = g.Client().DeleteAsync($"/api/members/{anna.Id}");
        await other.WaitForBlockedRequestAsync();
        await other.CommitAsync();

        await AssertConflictAsync(await deleting);
        Assert.Single(await MembersAsync(g));
    }
}
