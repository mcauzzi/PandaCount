using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.Extensions.DependencyInjection;
using PandaCount.Api.Infrastructure;
using PandaCount.Api.Services;
using PandaCount.Shared;
using PandaCount.Tests.Infrastructure;

namespace PandaCount.Tests;

/// <summary>Cambio di riferimento proposto nel form: Frankfurter è simulato, i test non escono in rete.</summary>
public class ExchangeRateTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 22, 10, 0, 0, TimeSpan.Zero);

    private sealed class FakeFrankfurter : HttpMessageHandler
    {
        public List<Uri> Calls { get; } = [];
        public Func<HttpResponseMessage> Reply { get; set; } = () => Json("""{"date":"2026-12-18","base":"USD","quote":"EUR","rate":0.85324}""");

        public static HttpResponseMessage Json(string body, HttpStatusCode status = HttpStatusCode.OK) =>
            new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls.Add(request.RequestUri!);
            return Task.FromResult(Reply());
        }
    }

    private sealed class FakeTime : TimeProvider
    {
        public DateTimeOffset Value { get; set; } = Now;
        public override DateTimeOffset GetUtcNow() => Value;
    }

    private static TestApp CreateApp(FakeFrankfurter upstream, FakeTime? time = null, bool enabled = true) => new(
        new() { ["ExchangeRates:Enabled"] = enabled ? "true" : "false", ["ExchangeRates:BaseUrl"] = "http://cambi.test/base" },
        services: s =>
        {
            s.AddSingleton<TimeProvider>(time ?? new FakeTime());
            s.AddHttpClient<FrankfurterClient>().ConfigurePrimaryHttpMessageHandler(() => upstream);
        });

    private static async Task<ExchangeRateDto> GetAsync(TestGroup g, string currency, string date) =>
        (await g.Client().GetFromJsonAsync<ExchangeRateDto>($"/api/exchange-rates?currency={currency}&date={date}"))!;

    [Fact]
    public async Task Returns_the_rate_of_the_day_and_asks_only_once_for_all_groups()
    {
        var upstream = new FakeFrankfurter();
        await using var app = CreateApp(upstream);
        var a = await app.CreateGroupAsync("A");
        var b = await app.CreateGroupAsync("B");

        // Domenica 20: vale il cambio di venerdì 18, con la sua data.
        var expected = new ExchangeRateDto("USD", 0.85324m, new DateOnly(2026, 12, 18));
        Assert.Equal(expected, await GetAsync(a, "usd", "2026-12-20"));
        // La stessa richiesta, anche da un altro gruppo, viene dalla cache.
        Assert.Equal(expected, await GetAsync(b, "USD", "2026-12-20"));
        Assert.Equal("http://cambi.test/base/v2/rate/USD/EUR?date=2026-12-20", Assert.Single(upstream.Calls).ToString());
    }

    [Fact]
    public async Task Recent_rates_are_refreshed_and_old_ones_are_final()
    {
        var upstream = new FakeFrankfurter();
        var time = new FakeTime();
        await using var app = CreateApp(upstream, time);
        var g = await app.CreateGroupAsync();

        await GetAsync(g, "USD", "2026-12-22");
        await GetAsync(g, "USD", "2026-12-01");
        Assert.Equal(2, upstream.Calls.Count);

        time.Value = Now.AddHours(7);
        upstream.Reply = () => FakeFrankfurter.Json("""{"date":"2026-12-22","base":"USD","quote":"EUR","rate":0.86}""");
        Assert.Equal(new ExchangeRateDto("USD", 0.86m, new DateOnly(2026, 12, 22)), await GetAsync(g, "USD", "2026-12-22"));
        Assert.Equal(0.85324m, (await GetAsync(g, "USD", "2026-12-01")).ExchangeRate);
        Assert.Equal(3, upstream.Calls.Count);

        // Il servizio non risponde: resta valido il cambio già letto.
        time.Value = Now.AddHours(14);
        upstream.Reply = () => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
        Assert.Equal(0.86m, (await GetAsync(g, "USD", "2026-12-22")).ExchangeRate);
        Assert.Equal(4, upstream.Calls.Count);
    }

    [Fact]
    public async Task A_future_date_uses_the_rate_of_today()
    {
        var upstream = new FakeFrankfurter();
        await using var app = CreateApp(upstream);
        await GetAsync(await app.CreateGroupAsync(), "USD", "2027-03-01");
        Assert.EndsWith("?date=2026-12-22", Assert.Single(upstream.Calls).ToString());
    }

    [Fact]
    public async Task Without_a_usable_rate_the_answer_is_empty_and_not_an_error()
    {
        var upstream = new FakeFrankfurter();
        await using var app = CreateApp(upstream);
        var g = await app.CreateGroupAsync();
        Func<HttpResponseMessage>[] replies =
        [
            () => FakeFrankfurter.Json("""{"status":404,"message":"not found"}""", HttpStatusCode.NotFound),
            () => FakeFrankfurter.Json("""{"status":422,"message":"invalid"}""", HttpStatusCode.UnprocessableEntity),
            () => new HttpResponseMessage(HttpStatusCode.InternalServerError),
            () => FakeFrankfurter.Json("<html>"),
            () => FakeFrankfurter.Json("null"),
            () => FakeFrankfurter.Json("{}"),
            // Meno di mezzo decimale salvabile, e oltre il cambio massimo.
            () => FakeFrankfurter.Json("""{"date":"2026-12-18","rate":0.000000004}"""),
            () => FakeFrankfurter.Json("""{"date":"2026-12-18","rate":1000001}"""),
            () => throw new HttpRequestException("rete assente"),
            () => throw new TaskCanceledException("tempo scaduto"),
        ];
        foreach (var reply in replies)
        {
            upstream.Reply = reply;
            Assert.Equal(new ExchangeRateDto("USD", null, null), await GetAsync(g, "USD", "2026-12-18"));
        }
        // Niente viene ricordato: appena il servizio risponde il cambio c'è.
        upstream.Reply = () => FakeFrankfurter.Json("""{"date":"2026-12-18","rate":0.123456789}""");
        Assert.Equal(0.12345679m, (await GetAsync(g, "USD", "2026-12-18")).ExchangeRate);
    }

    [Fact]
    public async Task Disabled_never_calls_the_service()
    {
        var upstream = new FakeFrankfurter();
        await using var app = CreateApp(upstream, enabled: false);
        Assert.Equal(new ExchangeRateDto("USD", null, null), await GetAsync(await app.CreateGroupAsync(), "USD", "2026-12-18"));
        Assert.Empty(upstream.Calls);
    }

    [Fact]
    public async Task Invalid_requests_are_rejected_before_calling_the_service()
    {
        var upstream = new FakeFrankfurter();
        await using var app = CreateApp(upstream);
        var c = (await app.CreateGroupAsync()).Client();
        foreach (var query in new[] { "currency=US&date=2026-12-18", "currency=U/D&date=2026-12-18", "currency=eur&date=2026-12-18", "currency=USD&date=ieri", "currency=USD", "date=2026-12-18" })
            Assert.Equal(HttpStatusCode.BadRequest, (await c.GetAsync("/api/exchange-rates?" + query)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Anonymous().GetAsync("/api/exchange-rates?currency=USD&date=2026-12-18")).StatusCode);
        Assert.Empty(upstream.Calls);
    }

    [Fact]
    public async Task Requests_are_limited_per_token()
    {
        await using var app = CreateApp(new FakeFrankfurter());
        var c = (await app.CreateGroupAsync()).Client();
        HttpStatusCode last = default;
        // 60 al minuto: con due giri si supera il limite anche a cavallo di due finestre.
        for (var i = 0; i < 121 && last != HttpStatusCode.TooManyRequests; i++)
            last = (await c.GetAsync("/api/exchange-rates?currency=USD&date=2026-12-18")).StatusCode;
        Assert.Equal(HttpStatusCode.TooManyRequests, last);
        Assert.Equal(HttpStatusCode.OK, (await c.GetAsync("/api/entries")).StatusCode);
    }

    [Theory]
    [InlineData("https://api.frankfurter.dev/", "https://api.frankfurter.dev/")]
    [InlineData(" http://frankfurter:8080 ", "http://frankfurter:8080/")]
    [InlineData("https://host/cambi", "https://host/cambi/")]
    [InlineData("frankfurter", null)]
    [InlineData("ftp://host/", null)]
    [InlineData("", null)]
    public void Base_url_is_validated(string value, string? expected) =>
        Assert.Equal(expected, ExchangeRateOptions.ParseBaseUrl(value)?.ToString());
}
