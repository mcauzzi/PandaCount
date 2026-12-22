using PandaCount.Api.Infrastructure;
using PandaCount.Api.Services;

namespace PandaCount.Api.Endpoints;

/// <summary>Cambi di riferimento per i movimenti in valuta estera (token del link).</summary>
public static class ExchangeRateEndpoints
{
    public static void MapExchangeRates(this RouteGroupBuilder g)
    {
        g.MapGet("/exchange-rates", (string currency, DateOnly date, ExchangeRateService s, CancellationToken ct) => s.GetAsync(currency, date, ct))
            .RequireRateLimiting(RateLimits.ExchangeRates)
            .WithName("GetExchangeRate")
            .WithSummary("Cambio di riferimento da proporre per una valuta estera in un giorno (exchangeRate null se non è disponibile).")
            .ProducesValidationProblem();
    }
}
