using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using PandaCount.Shared;
using PandaCount.Tests.Infrastructure;
using static PandaCount.Tests.Infrastructure.Http;

namespace PandaCount.Tests;

/// <summary>Modalità di divisione e pesi salvati con il movimento: risposta, storico, annullamento, backup e import.</summary>
public class SplitModeTests
{
    private static readonly DateOnly Day = new(2026, 12, 1);

    private static EntryRequest Weighted(Guid paidBy, long total, params (Guid Member, int Weight)[] shares) =>
        new(Day, EntryType.Expense, "Affitto", paidBy, total, SplitMode.Weights, shares.Select(s => new ShareInput(s.Member, Weight: s.Weight)).ToList());

    private static async Task<EntryDto> GetAsync(TestGroup g, Guid id) => (await g.Client().GetFromJsonAsync<EntryDto>($"/api/entries/{id}"))!;

    private static Dictionary<string, (long Amount, int? Weight)> Shares(EntryDto e) =>
        e.Shares.ToDictionary(s => s.MemberName, s => (s.AmountCents, s.Weight));

    private static async Task<EntryDto> PutAsync(TestGroup g, Guid id, EntryRequest req)
    {
        var res = await g.Client().PutAsJsonAsync($"/api/entries/{id}", req);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return (await res.Content.ReadFromJsonAsync<EntryDto>())!;
    }

    [Fact]
    public async Task Split_mode_and_weights_survive_create_read_update_history_and_revert()
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        var anna = await g.AddMemberAsync("Anna");
        var bruno = await g.AddMemberAsync("Bruno");

        var created = await g.AddEntryAsync(Weighted(anna.Id, 900, (anna.Id, 1), (bruno.Id, 2)));
        foreach (var e in new[] { created, await GetAsync(g, created.Id) })
        {
            Assert.Equal(SplitMode.Weights, e.SplitMode);
            Assert.Equal((300L, 1), (Shares(e)["Anna"].Amount, Shares(e)["Anna"].Weight));
            Assert.Equal((600L, 2), (Shares(e)["Bruno"].Amount, Shares(e)["Bruno"].Weight));
        }

        // Cambiando modalità i pesi spariscono; anche a importi identici la modifica resta.
        var exact = await PutAsync(g, created.Id, Requests.Exact(EntryType.Expense, anna.Id, 900, (anna.Id, 300), (bruno.Id, 600)));
        Assert.Equal(SplitMode.Exact, exact.SplitMode);
        Assert.All((await GetAsync(g, created.Id)).Shares, s => Assert.Null(s.Weight));
        var equal = await PutAsync(g, created.Id, Requests.Expense(anna.Id, 900, anna.Id, bruno.Id));
        Assert.Equal(SplitMode.Equal, equal.SplitMode);

        // Annullando la prima modifica tornano modalità e pesi.
        var history = (await g.Client().GetFromJsonAsync<List<AuditEventDto>>($"/api/entries/{created.Id}/history"))!;
        Assert.Equal("weights", history[1].Before!.Value.GetProperty("splitMode").GetString());
        Assert.Equal("exact", history[1].After!.Value.GetProperty("splitMode").GetString());
        (await g.Client().PostAsync($"/api/audit/{history[1].Id}/revert", null)).EnsureSuccessStatusCode();
        var reverted = await GetAsync(g, created.Id);
        Assert.Equal(SplitMode.Weights, reverted.SplitMode);
        Assert.Equal((600L, 2), (Shares(reverted)["Bruno"].Amount, Shares(reverted)["Bruno"].Weight));

        // Anche «riporta il gruppo a una data», qui a subito dopo la seconda modifica.
        var res = await app.Admin().PostAsJsonAsync($"/api/admin/groups/{g.Id}/revert-to", new RevertToRequest(history[2].CreatedAt));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(SplitMode.Equal, (await GetAsync(g, created.Id)).SplitMode);
    }

    [Fact]
    public async Task Participants_with_a_zero_share_are_kept_with_equal_and_weights_but_not_with_exact()
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        var anna = await g.AddMemberAsync("Anna");
        var bruno = await g.AddMemberAsync("Bruno");

        // Un centesimo in due: Bruno partecipa ma gli toccano 0 centesimi; riaprendo il movimento deve esserci ancora.
        Assert.Equal([1L, 0L], (await g.AddEntryAsync(Requests.Expense(anna.Id, 1, anna.Id, bruno.Id))).Shares.Select(s => s.AmountCents));
        var weighted = Shares(await GetAsync(g, (await g.AddEntryAsync(Weighted(anna.Id, 1, (anna.Id, 5), (bruno.Id, 1)))).Id));
        Assert.Equal((0L, 1), (weighted["Bruno"].Amount, weighted["Bruno"].Weight));
        Assert.Single((await g.AddEntryAsync(Requests.Exact(EntryType.Expense, anna.Id, 1, (anna.Id, 1), (bruno.Id, 0)))).Shares);
    }

    [Fact]
    public async Task Backup_carries_split_mode_and_weights_and_files_without_them_are_restorable()
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        var anna = await g.AddMemberAsync("Anna");
        var bruno = await g.AddMemberAsync("Bruno");
        await g.AddEntryAsync(Weighted(anna.Id, 900, (anna.Id, 1), (bruno.Id, 2)));
        var backup = JsonNode.Parse(await app.Admin().GetStringAsync($"/api/admin/groups/{g.Id}/backup"))!.AsObject();

        async Task<HttpResponseMessage> RestoreAsync() =>
            await app.Admin().PostAsync("/api/admin/groups/restore?newIds=true", Json(backup.ToJsonString()));
        async Task<EntryDto> RestoredEntryAsync()
        {
            var res = await RestoreAsync();
            Assert.Equal(HttpStatusCode.Created, res.StatusCode);
            var token = (await res.Content.ReadFromJsonAsync<RestoreGroupResultDto>())!.Link.AccessToken;
            return (await app.ForToken(token).GetFromJsonAsync<PagedResult<EntryDto>>("/api/entries"))!.Items.Single();
        }

        var restored = await RestoredEntryAsync();
        Assert.Equal(SplitMode.Weights, restored.SplitMode);
        Assert.Equal(2, Shares(restored)["Bruno"].Weight);

        // Pesi incoerenti con la modalità, o fuori scala: 400.
        var entry = backup["entries"]![0]!.AsObject();
        entry["shares"]![0]!["weight"] = 0;
        Assert.Contains("weight", await ValidationMessagesAsync(await RestoreAsync()));
        entry["shares"]![0]!["weight"] = 1;
        entry["splitMode"] = "equal";
        Assert.Contains("peso", await ValidationMessagesAsync(await RestoreAsync()));
        entry["splitMode"] = "a caso";
        Assert.Contains("splitMode", await ValidationMessagesAsync(await RestoreAsync()));

        // Un backup scritto prima di questi campi: la modalità resta sconosciuta.
        entry.Remove("splitMode");
        foreach (var share in entry["shares"]!.AsArray()) share!.AsObject().Remove("weight");
        restored = await RestoredEntryAsync();
        Assert.Null(restored.SplitMode);
        Assert.All(restored.Shares, s => Assert.Null(s.Weight));
    }

    [Fact]
    public async Task Imported_entries_have_no_split_mode()
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        (await g.Client().PostAsync("/api/import/tricount", Json("""
            [{ "date": "2026-12-05", "type": "expense", "description": "Pizza", "paid_by": "Anna", "total": 3, "shares": { "Anna": 1, "Bruno": 2 } }]
            """))).EnsureSuccessStatusCode();
        // Il file di Tricount ha solo gli importi: non dice come sono stati divisi.
        Assert.Null((await g.Client().GetFromJsonAsync<PagedResult<EntryDto>>("/api/entries"))!.Items.Single().SplitMode);
    }
}
