namespace PandaCount.Api.Infrastructure;

/// <summary>Cambi di riferimento proposti nel form (sezione <c>ExchangeRates</c> della configurazione).</summary>
public sealed class ExchangeRateOptions
{
    public const string Section = "ExchangeRates";
    public const string DefaultBaseUrl = "https://api.frankfurter.dev/";

    /// <summary>Con <c>false</c> il server non chiama nessun servizio esterno e il form propone l'ultimo cambio usato.</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>Indirizzo di Frankfurter, senza <c>/v2</c>: quello pubblico o un'istanza propria.</summary>
    public string BaseUrl { get; set; } = DefaultBaseUrl;

    /// <summary>Indirizzo http(s) assoluto con la barra finale (i percorsi relativi si aggiungono in coda); null se non è valido.</summary>
    public static Uri? ParseBaseUrl(string? value) =>
        Uri.TryCreate(value?.Trim().TrimEnd('/') + "/", UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
            ? uri
            : null;
}
