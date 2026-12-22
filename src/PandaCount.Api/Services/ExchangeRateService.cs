using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using PandaCount.Api.Data;
using PandaCount.Api.Infrastructure;
using PandaCount.Shared;

namespace PandaCount.Api.Services;

/// <summary>
/// Cambio di riferimento da proporre per un movimento in valuta estera. È solo un suggerimento: se il servizio esterno
/// non risponde si dice che non c'è, e il form propone l'ultimo cambio usato nel gruppo.
/// </summary>
public sealed class ExchangeRateService(
    PandaCountDbContext db,
    GroupContext group,
    FrankfurterClient frankfurter,
    IOptions<ExchangeRateOptions> options,
    TimeProvider time,
    ILogger<ExchangeRateService> logger)
{
    /// <summary>Un cambio di un giorno recente può ancora cambiare (pubblicazione della sera): si richiede dopo questo tempo.</summary>
    private static readonly TimeSpan RecentLifetime = TimeSpan.FromHours(6);

    /// <summary>Letto almeno tre giorni dopo la sua data, un cambio non cambia più.</summary>
    private const int DaysUntilFinal = 3;

    public async Task<ExchangeRateDto> GetAsync(string currency, DateOnly date, CancellationToken ct)
    {
        var code = currency.Trim().ToUpperInvariant();
        if (code.Length != 3 || !code.All(char.IsAsciiLetterUpper))
            throw ApiProblemException.Validation("currency", "La valuta è un codice di tre lettere (es. USD).");
        var quote = await db.Groups.AsNoTracking().Where(g => g.Id == group.GroupId).Select(g => g.Currency).FirstAsync(ct);
        if (code == quote)
            throw ApiProblemException.Validation("currency", $"{code} è già la valuta del gruppo.");
        if (!options.Value.Enabled) return new ExchangeRateDto(code, null, null);

        // Per un giorno futuro vale il cambio di oggi: domani, con la data di domani, si chiederà di nuovo.
        var now = time.GetUtcNow();
        var today = DateOnly.FromDateTime(now.UtcDateTime);
        var day = date > today ? today : date;

        var cached = await db.ExchangeRates.AsNoTracking()
            .FirstOrDefaultAsync(r => r.Currency == code && r.QuoteCurrency == quote && r.Date == day, ct);
        if (cached is not null && IsFresh(cached, now)) return ToDto(cached);

        var fetched = await FetchAsync(code, quote, day, now, ct);
        if (fetched is not null) await SaveAsync(fetched, ct);
        // Il servizio non risponde: meglio il cambio già letto, anche se da aggiornare.
        return (fetched ?? cached) is { } rate ? ToDto(rate) : new ExchangeRateDto(code, null, null);
    }

    private static bool IsFresh(ExchangeRate rate, DateTimeOffset now) =>
        DateOnly.FromDateTime(rate.FetchedAt.UtcDateTime) >= rate.Date.AddDays(DaysUntilFinal) || now - rate.FetchedAt < RecentLifetime;

    private static ExchangeRateDto ToDto(ExchangeRate rate) => new(rate.Currency, Money.NormalizeRate(rate.Rate), rate.RateDate);

    private async Task<ExchangeRate?> FetchAsync(string currency, string quote, DateOnly day, DateTimeOffset now, CancellationToken ct)
    {
        try
        {
            var found = await frankfurter.GetAsync(currency, quote, day, ct);
            if (found is null) return null;
            // Stessi limiti dei cambi scritti a mano: il form deve poter salvare quello che propone.
            var value = Math.Round(found.Value, Limits.ExchangeRateDecimals, MidpointRounding.AwayFromZero);
            if (value <= 0 || value > Limits.MaxExchangeRate) return null;
            return new ExchangeRate
            {
                Currency = currency,
                QuoteCurrency = quote,
                Date = day,
                Rate = value,
                RateDate = found.Date,
                FetchedAt = now,
            };
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or OperationCanceledException && !ct.IsCancellationRequested)
        {
            logger.LogWarning("Cambio {Currency}/{QuoteCurrency} del {Date} non disponibile: {Reason}", currency, quote, day, ex.Message);
            return null;
        }
    }

    /// <summary>Cache comune a tutti i gruppi, non un dato del gruppo: niente storico. Due richieste insieme: vale l'ultima.</summary>
    private Task SaveAsync(ExchangeRate r, CancellationToken ct) => db.Database.ExecuteSqlAsync(
        $"""
         INSERT INTO exchange_rates (currency, quote_currency, date, rate, rate_date, fetched_at)
         VALUES ({r.Currency}, {r.QuoteCurrency}, {r.Date}, {r.Rate}, {r.RateDate}, {r.FetchedAt})
         ON CONFLICT (currency, quote_currency, date)
         DO UPDATE SET rate = excluded.rate, rate_date = excluded.rate_date, fetched_at = excluded.fetched_at
         """, ct);
}
