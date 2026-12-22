using System.Globalization;
using System.Net;

namespace PandaCount.Api.Services;

/// <summary>
/// Client di Frankfurter (API v2, https://frankfurter.dev): cambi di riferimento delle banche centrali. All'esterno
/// vanno solo le due valute e la data, mai dati del gruppo.
/// </summary>
public sealed class FrankfurterClient(HttpClient http)
{
    public sealed record Rate(DateOnly Date, decimal Value);

    private sealed record RateResponse(DateOnly Date, decimal Rate);

    /// <summary>
    /// Quanto vale 1 <paramref name="currency"/> in <paramref name="quote"/> nel giorno chiesto. Nei giorni senza
    /// pubblicazione (fine settimana, festivi) la risposta è l'ultimo cambio precedente, con la sua data.
    /// Null se il servizio non conosce la coppia di valute o non ha cambi per quel periodo (404 o 422).
    /// </summary>
    public async Task<Rate?> GetAsync(string currency, string quote, DateOnly date, CancellationToken ct)
    {
        var day = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        using var res = await http.GetAsync($"v2/rate/{currency}/{quote}?date={day}", ct);
        if (res.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.UnprocessableEntity) return null;
        res.EnsureSuccessStatusCode();
        var body = await res.Content.ReadFromJsonAsync<RateResponse>(ct);
        return body is null ? null : new Rate(body.Date, body.Rate);
    }
}
