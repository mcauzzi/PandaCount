using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;
using PandaCount.Shared;
using PandaCount.Tests.Infrastructure;
using static PandaCount.Tests.Infrastructure.Http;

namespace PandaCount.Tests;

/// <summary>Quando due nomi sono lo stesso membro: maiuscole, forme Unicode e, nell'import, i nomi di prima.</summary>
public class MemberNamesTests
{
    private const string Composed = "Nicol\u00f2";
    private const string Decomposed = "Nicolo\u0300";

    private static string Row(string paidBy, string shares, string description = "Cena", int total = 20) =>
        $$"""{ "date": "2026-12-05", "type": "expense", "description": "{{description}}", "paid_by": "{{paidBy}}", "total": {{total}}, "shares": { {{shares}} } }""";

    private static async Task<ImportResultDto> ImportAsync(TestGroup g, string rows, bool dryRun = false, HttpStatusCode expected = HttpStatusCode.OK)
    {
        var res = await g.Client().PostAsync($"/api/import/tricount?dryRun={(dryRun ? "true" : "false")}", Json($"[{rows}]"));
        Assert.True(res.StatusCode == expected, await res.Content.ReadAsStringAsync());
        return (await res.Content.ReadFromJsonAsync<ImportResultDto>())!;
    }

    private static async Task RenameAsync(TestGroup g, string from, string to)
    {
        var id = (await MembersAsync(g)).Single(m => m.Name == from).Id;
        (await g.Client().PutAsJsonAsync($"/api/members/{id}", new { name = to })).EnsureSuccessStatusCode();
    }

    private static async Task<string[]> NamesAsync(TestGroup g) =>
        (await MembersAsync(g)).Select(m => m.Name).Order(StringComparer.Ordinal).ToArray();

    [Fact]
    public async Task Names_are_saved_in_nfc_and_are_unique_ignoring_case()
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        var c = g.Client();
        var nicolo = await g.AddMemberAsync(Decomposed);
        Assert.Equal(Composed, nicolo.Name);
        var anna = await g.AddMemberAsync("Anna");

        foreach (var name in new[] { Composed, Decomposed, "NICOL\u00d2", "anna", " ANNA " })
            Assert.Equal(HttpStatusCode.Conflict, (await c.PostAsJsonAsync("/api/members", new CreateMemberRequest(name))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await c.PutAsJsonAsync($"/api/members/{nicolo.Id}", new { name = "aNNa" })).StatusCode);

        // Del proprio nome si possono cambiare anche solo le maiuscole; il vecchio nome non torna se è di un altro.
        await RenameAsync(g, "Anna", "ANNA");
        await RenameAsync(g, "ANNA", "Annalisa");
        var toAnnalisa = (await AuditAsync(g))[0];
        await g.AddMemberAsync("anna");
        Assert.Equal(HttpStatusCode.Conflict, (await c.PostAsync($"/api/audit/{toAnnalisa.Id}/revert", null)).StatusCode);
        Assert.Equal(["Annalisa", Composed, "anna"], await NamesAsync(g));
        Assert.Equal(anna.Id, (await MembersAsync(g)).Single(m => m.Name == "Annalisa").Id);
    }

    [Fact]
    public async Task Groups_that_already_have_names_differing_by_case_keep_working()
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        var c = g.Client();
        var anna = await g.AddMemberAsync("Anna");
        var other = await g.AddMemberAsync("Bruno");
        await using (var conn = new NpgsqlConnection(app.ConnectionString))
        {
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand($"UPDATE members SET name = 'anna' WHERE id = '{other.Id}'", conn);
            await cmd.ExecuteNonQueryAsync();
        }

        await g.AddEntryAsync(Requests.Expense(anna.Id, 1000, anna.Id, other.Id));
        (await c.PutAsJsonAsync($"/api/members/{other.Id}", new { name = "anna", isArchived = true })).EnsureSuccessStatusCode();
        // L'export del gruppo si reimporta: ogni nome è proprio quello scritto nel file.
        var again = await ImportAsync(g, (await c.GetStringAsync("/api/export/entries.json")).Trim('[', ']'));
        Assert.Equal((1, 0, 0), (again.Duplicates, again.EntriesToImport, again.NewMembers.Count));
        Assert.Empty(again.MatchedMembers!);

        var backup = await app.Admin().GetStringAsync($"/api/admin/groups/{g.Id}/backup");
        Assert.Equal(HttpStatusCode.Created, (await app.Admin().PostAsync("/api/admin/groups/restore?newIds=true", Json(backup))).StatusCode);
    }

    [Fact]
    public async Task Restore_saves_names_in_nfc()
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        await g.AddMemberAsync("Segnaposto");
        var backup = (await app.Admin().GetStringAsync($"/api/admin/groups/{g.Id}/backup")).Replace("Segnaposto", Decomposed);
        var res = await app.Admin().PostAsync("/api/admin/groups/restore?newIds=true", Json(backup));
        var restored = (await res.Content.ReadFromJsonAsync<RestoreGroupResultDto>())!;
        Assert.Equal(Composed, Assert.Single(await MembersAsync(app.ForToken(restored.Link.AccessToken))).Name);
    }

    [Fact]
    public async Task Import_matches_members_ignoring_case_and_unicode_form()
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        var anna = await g.AddMemberAsync("Anna");
        var nicolo = await g.AddMemberAsync(Composed);

        var rows = Row("ANNA", $"\"anna\": 10, \"{Decomposed}\": 10") + "," + Row("Zoe", "\"zoe\": 20", "Taxi");
        var result = await ImportAsync(g, rows);
        Assert.Equal(["Zoe"], result.NewMembers); // due grafie nel file: un membro nuovo solo
        Assert.Equal([new ImportMatchedMemberDto("ANNA", anna.Id, "Anna", false), new ImportMatchedMemberDto("anna", anna.Id, "Anna", false)],
            result.MatchedMembers!);
        var dinner = (await g.Client().GetFromJsonAsync<PagedResult<EntryDto>>("/api/entries"))!.Items.Single(e => e.Description == "Cena");
        Assert.Equal(anna.Id, dinner.PaidById);
        Assert.Equal([anna.Id, nicolo.Id], dinner.Shares.Select(s => s.MemberId));
        Assert.Equal(2, (await ImportAsync(g, rows)).Duplicates);

        // Lo stesso membro due volte nelle quote di un movimento: non si può sapere quale delle due vale.
        var error = Assert.Single((await ImportAsync(g, Row("Anna", "\"Anna\": 10, \"anna\": 10"), expected: HttpStatusCode.UnprocessableEntity)).Errors);
        Assert.Equal(1, error.Row);
        Assert.Contains("stesso membro", error.Message);
    }

    [Fact]
    public async Task Reimporting_after_a_rename_finds_the_same_members_and_entries()
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        var file = Row("Anna", "\"Anna\": 10, \"Bruno\": 10") + "," + Row("Bruno", "\"Anna\": 20", "Taxi");
        await ImportAsync(g, file);
        await RenameAsync(g, "Anna", "Annalisa");
        await RenameAsync(g, "Annalisa", "Anna Rossi");

        foreach (var dryRun in new[] { true, false })
        {
            var again = await ImportAsync(g, file, dryRun);
            Assert.Equal((2, 0), (again.Duplicates, again.EntriesToImport));
            Assert.Empty(again.NewMembers);
            var match = Assert.Single(again.MatchedMembers!);
            Assert.Equal(("Anna", "Anna Rossi", true), (match.FileName, match.MemberName, match.Renamed));
        }

        // Anche i movimenti nuovi del file vanno al membro rinominato.
        var more = await ImportAsync(g, file + "," + Row("Anna", "\"Bruno\": 20", "Cinema"));
        Assert.Equal((2, 1), (more.Duplicates, more.EntriesToImport));
        Assert.Equal(["Anna Rossi", "Bruno"], await NamesAsync(g));
    }

    [Fact]
    public async Task Import_uses_previous_names_only_when_unambiguous()
    {
        await using var app = new TestApp();
        // Due membri che si sono chiamati entrambi Anna: il nome è di un membro nuovo.
        var g = await app.CreateGroupAsync("Ambiguo");
        await g.AddMemberAsync("Anna");
        await RenameAsync(g, "Anna", "Annalisa");
        await g.AddMemberAsync("Anna");
        await RenameAsync(g, "Anna", "Annamaria");
        var ambiguous = await ImportAsync(g, Row("Anna", "\"Anna\": 20"), dryRun: true);
        Assert.Equal(["Anna"], ambiguous.NewMembers);
        Assert.Empty(ambiguous.MatchedMembers!);

        // Il file ha sia il nome vecchio sia quello attuale: sono due persone.
        g = await app.CreateGroupAsync("Entrambi");
        await g.AddMemberAsync("Anna");
        await RenameAsync(g, "Anna", "Annalisa");
        Assert.Equal(["Anna"], (await ImportAsync(g, Row("Anna", "\"Annalisa\": 20"), dryRun: true)).NewMembers);

        // Due nomi vecchi dello stesso membro: non si sa quale sia.
        await RenameAsync(g, "Annalisa", "Annina");
        Assert.Equal(["Anna", "Annalisa"], (await ImportAsync(g, Row("Anna", "\"Annalisa\": 20"), dryRun: true)).NewMembers);

        // Il nome vecchio ora è di un altro: vale il nome attuale.
        var anna = await g.AddMemberAsync("Anna");
        var current = await ImportAsync(g, Row("Anna", "\"Anna\": 20"));
        Assert.Empty(current.MatchedMembers!);
        Assert.Equal(anna.Id, (await g.Client().GetFromJsonAsync<PagedResult<EntryDto>>("/api/entries"))!.Items.Single().PaidById);
    }
}
