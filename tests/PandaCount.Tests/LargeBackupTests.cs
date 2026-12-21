using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using PandaCount.Api.Services;
using PandaCount.Shared;
using PandaCount.Tests.Infrastructure;

namespace PandaCount.Tests;

/// <summary>Il backup di un gruppo grande. In una classe a parte perché è lento: così gira insieme agli altri test di backup.</summary>
public class LargeBackupTests
{
    [Fact]
    public async Task The_biggest_import_can_be_backed_up_and_restored()
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        string[] names = ["Anna", "Bruno", "Carla", "Dario", "Elena", "Fabio", "Giulia", "Hugo"];
        var rows = Enumerable.Range(0, ImportService.MaxRows).Select(i => new
        {
            date = new DateOnly(2026, 1, 1).AddDays(i % 300).ToString("yyyy-MM-dd"),
            type = "expense",
            description = $"Spesa numero {i} al supermercato",
            category = "Spesa",
            paid_by = names[i % names.Length],
            total = 8m * (i + 1) / 100,
            shares = names.ToDictionary(n => n, _ => (i + 1) / 100m),
        });
        (await g.Client().PostAsync("/api/import/tricount", JsonContent.Create(rows))).EnsureSuccessStatusCode();

        var file = await app.Admin().GetByteArrayAsync($"/api/admin/groups/{g.Id}/backup");
        Assert.InRange(file.Length, 25 * 1024 * 1024, BackupService.MaxFileBytes); // con il limite di prima, 25 MB, non si ripristinava
        var content = new ByteArrayContent(file) { Headers = { ContentType = new MediaTypeHeaderValue("application/json") } };
        var res = await app.Admin().PostAsync("/api/admin/groups/restore?newIds=true", content);
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var restored = (await res.Content.ReadFromJsonAsync<RestoreGroupResultDto>())!;
        Assert.Equal(
            (await g.BalancesAsync()).Balances.Select(b => (b.MemberName, b.PaidCents, b.OwedCents)),
            (await new TestGroup(app, restored.Group.Id, restored.Link.AccessToken).BalancesAsync()).Balances.Select(b => (b.MemberName, b.PaidCents, b.OwedCents)));
    }
}
