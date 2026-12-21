using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.Extensions.Options;

namespace PandaCount.Api.Infrastructure;

/// <summary>
/// Compressione delle risposte (Brotli o gzip): file del frontend, JSON dell'API, export e backup.
/// <para>
/// Su HTTPS va accesa apposta (<c>EnableForHttps</c>) per via di BREACH: se una risposta compressa contiene sia un segreto
/// sia un testo scelto dall'attaccante, la sua lunghezza rivela il segreto un pezzo alla volta. Qui l'attacco non ha
/// appiglio, perché le richieste si autenticano con l'header Authorization e non con i cookie: un altro sito non può
/// farne partire dal browser della vittima. Per prudenza, però, le poche risposte con un segreto in chiaro (il link di un
/// gruppo, che contiene anche il nome scelto da chi lo crea) non si comprimono mai: vedi <see cref="CarriesSecret"/>. Le
/// chiavi dei nomi protetti e dei link personali viaggiano solo negli header delle richieste, mai in una risposta.
/// </para>
/// </summary>
public static class Compression
{
    /// <summary>Metadato degli endpoint la cui risposta contiene un segreto.</summary>
    public sealed class SecretResponse;

    public static IServiceCollection AddPandaCountCompression(this IServiceCollection services)
    {
        services.AddSingleton<IResponseCompressionProvider, Provider>(); // prima: AddResponseCompression non lo sostituisce
        services.AddResponseCompression(o =>
        {
            o.EnableForHttps = true;
            o.Providers.Add<BrotliCompressionProvider>();
            o.Providers.Add<GzipCompressionProvider>();
            o.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat(
                ["application/problem+json", "application/manifest+json", "image/svg+xml", "text/csv"]);
        });
        return services;
    }

    /// <summary>La risposta contiene un segreto in chiaro: non va compressa.</summary>
    public static TBuilder CarriesSecret<TBuilder>(this TBuilder builder) where TBuilder : IEndpointConventionBuilder =>
        builder.WithMetadata(new SecretResponse());

    private sealed class Provider(IServiceProvider services, IOptions<ResponseCompressionOptions> options)
        : ResponseCompressionProvider(services, options)
    {
        public override bool ShouldCompressResponse(HttpContext context) =>
            context.GetEndpoint()?.Metadata.GetMetadata<SecretResponse>() is null && base.ShouldCompressResponse(context);
    }
}
