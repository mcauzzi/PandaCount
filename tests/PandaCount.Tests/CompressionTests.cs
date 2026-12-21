using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using PandaCount.Api.Infrastructure;
using PandaCount.Shared;
using PandaCount.Tests.Infrastructure;

namespace PandaCount.Tests;

/// <summary>Compressione delle risposte: chi la riceve, chi no (i segreti) e come convive con cache ed ETag.</summary>
public class CompressionTests
{
    private static async Task<HttpResponseMessage> SendAsync(HttpClient c, HttpMethod method, string path, string encoding, object? body = null,
        Action<HttpRequestMessage>? configure = null)
    {
        // Https come in produzione, dove la compressione va accesa apposta.
        var req = new HttpRequestMessage(method, "https://localhost" + path);
        req.Headers.AcceptEncoding.ParseAdd(encoding);
        if (body is not null) req.Content = JsonContent.Create(body);
        configure?.Invoke(req);
        return await c.SendAsync(req);
    }

    private static async Task<string> DecodeAsync(HttpResponseMessage res)
    {
        await using var raw = await res.Content.ReadAsStreamAsync();
        await using Stream decoded = Assert.Single(res.Content.Headers.ContentEncoding) switch
        {
            "br" => new BrotliStream(raw, CompressionMode.Decompress),
            "gzip" => new GZipStream(raw, CompressionMode.Decompress),
            var other => throw new Xunit.Sdk.XunitException("Codifica inattesa: " + other),
        };
        using var reader = new StreamReader(decoded, Encoding.UTF8);
        return await reader.ReadToEndAsync();
    }

    [Theory]
    [InlineData("gzip, deflate, br", "br")]
    [InlineData("gzip", "gzip")]
    public async Task Api_json_is_compressed(string accepted, string expected)
    {
        await using var app = new TestApp();
        var g = await app.CreateGroupAsync();
        await g.AddMemberAsync("Anna");
        var res = await SendAsync(g.Client(), HttpMethod.Get, "/api/members", accepted);
        Assert.Equal(expected, Assert.Single(res.Content.Headers.ContentEncoding));
        Assert.Contains("Accept-Encoding", res.Headers.Vary);
        Assert.Contains("\"Anna\"", await DecodeAsync(res));
        Assert.Equal("no-store", res.Headers.CacheControl?.ToString());
        Assert.True(res.Headers.Contains("Content-Security-Policy"));
        // Chi non la chiede riceve il testo com'è.
        Assert.Empty((await SendAsync(g.Client(), HttpMethod.Get, "/api/members", "identity")).Content.Headers.ContentEncoding);
        // Anche gli errori e gli export.
        Assert.Contains("nome", await DecodeAsync(await SendAsync(g.Client(), HttpMethod.Post, "/api/members", accepted, new { name = "" })));
        Assert.Contains("Totale", await DecodeAsync(await SendAsync(g.Client(), HttpMethod.Get, "/api/export/entries.csv", accepted)));
    }

    [Fact]
    public async Task Responses_with_a_secret_are_never_compressed()
    {
        await using var app = new TestApp();
        var res = await SendAsync(app.Admin(), HttpMethod.Post, "/api/admin/groups", "br, gzip", new CreateGroupRequest("Vacanze"));
        Assert.Empty(res.Content.Headers.ContentEncoding);
        var created = (await res.Content.ReadFromJsonAsync<CreatedGroupDto>())!;
        res = await SendAsync(app.Admin(), HttpMethod.Post, $"/api/admin/groups/{created.Group.Id}/rotate-token", "br, gzip");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Empty(res.Content.Headers.ContentEncoding);
        // Il resto dell'amministrazione sì.
        Assert.Contains("Vacanze", await DecodeAsync(await SendAsync(app.Admin(), HttpMethod.Get, "/api/admin/groups", "br, gzip")));

        // Ogni endpoint che restituisce il link di un gruppo deve essere segnato, anche quelli che verranno.
        var withLink = app.Services.GetRequiredService<EndpointDataSource>().Endpoints
            .Where(e => e.Metadata.OfType<IProducesResponseTypeMetadata>().Any(p =>
                p.Type == typeof(GroupLinkDto) || p.Type?.GetProperties().Any(x => x.PropertyType == typeof(GroupLinkDto)) == true))
            .ToList();
        Assert.Equal(3, withLink.Count); // creazione, rotazione, ripristino
        Assert.All(withLink, e => Assert.NotNull(e.Metadata.GetMetadata<Compression.SecretResponse>()));
    }

    [Fact]
    public async Task Static_files_are_compressed_and_still_revalidated()
    {
        await using var app = new TestApp();
        var c = app.Anonymous();
        var plain = await c.GetStringAsync("/index.html");
        foreach (var path in new[] { "/index.html", "/", "/g" }) // file, documento predefinito, fallback della SPA
        {
            var res = await SendAsync(c, HttpMethod.Get, path, "br");
            Assert.Equal(plain, await DecodeAsync(res));
            Assert.Equal("no-cache", res.Headers.CacheControl?.ToString());
            Assert.True(res.Headers.Contains("Content-Security-Policy"));

            // Con lo stesso ETag il browser riceve 304 senza corpo.
            var again = await SendAsync(c, HttpMethod.Get, path, "br", configure: r => r.Headers.IfNoneMatch.Add(res.Headers.ETag!));
            Assert.Equal(HttpStatusCode.NotModified, again.StatusCode);
            Assert.Equal("no-cache", again.Headers.CacheControl?.ToString());
        }
        // Una parte di un file si riferisce ai byte originali: non si comprime.
        var part = await SendAsync(c, HttpMethod.Get, "/index.html", "br", configure: r => r.Headers.Range = new(0, 9));
        Assert.Equal(HttpStatusCode.PartialContent, part.StatusCode);
        Assert.Empty(part.Content.Headers.ContentEncoding);
        Assert.Equal(plain[..10], await part.Content.ReadAsStringAsync());
    }
}
