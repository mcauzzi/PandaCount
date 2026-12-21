namespace PandaCount.Api.Infrastructure;

/// <summary>Timeout delle richieste: 30 secondi, 2 minuti per quelle che lavorano su un gruppo intero (<see cref="Long"/>).</summary>
public static class RequestTimeouts
{
    /// <summary>Import, annullamenti (un import annullato sono fino a 10.000 movimenti), «riporta a una data», backup e ripristino.</summary>
    public const string Long = "long";

    public static IServiceCollection AddPandaCountRequestTimeouts(this IServiceCollection services) =>
        services.AddRequestTimeouts(o =>
        {
            o.DefaultPolicy = new Microsoft.AspNetCore.Http.Timeouts.RequestTimeoutPolicy
            {
                Timeout = TimeSpan.FromSeconds(30),
                TimeoutStatusCode = StatusCodes.Status504GatewayTimeout,
            };
            o.AddPolicy(Long, TimeSpan.FromMinutes(2));
        });
}
