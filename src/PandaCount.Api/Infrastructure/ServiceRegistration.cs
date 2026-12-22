using Microsoft.Extensions.Options;
using PandaCount.Api.Services;

namespace PandaCount.Api.Infrastructure;

/// <summary>Registrazione delle opzioni e dei servizi applicativi di PandaCount.</summary>
public static class ServiceRegistration
{
    public static IServiceCollection AddPandaCountServices(this IServiceCollection services, IConfiguration config)
    {
        services.Configure<AccessOptions>(config.GetSection("Access"));
        services.Configure<AdminOptions>(config.GetSection("Admin"));
        services.Configure<ExchangeRateOptions>(config.GetSection(ExchangeRateOptions.Section));
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<FailedAccessLimiter>();
        services.AddSingleton<GroupTokenIndex>();

        // Per richiesta: gruppo e attore li imposta AccessTokenMiddleware, i servizi li leggono.
        services.AddScoped<GroupContext>();
        services.AddScoped<RequestActor>();
        services.AddScoped<AuditWriter>();
        services.AddScoped<EntryService>();
        services.AddScoped<MemberService>();
        services.AddScoped<MemberKeyService>();
        services.AddScoped<BalanceService>();
        services.AddScoped<StatsService>();
        services.AddScoped<AuditService>();
        services.AddScoped<ImportService>();
        services.AddScoped<ExportService>();
        services.AddScoped<GroupService>();
        services.AddScoped<AdminService>();
        services.AddScoped<BackupService>();
        services.AddScoped<RestoreService>();
        services.AddScoped<RevertService>();
        services.AddScoped<RevertToDateService>();
        services.AddScoped<ExchangeRateService>();

        // Unica chiamata verso l'esterno. Tempo e dimensione limitati: è un suggerimento, chi scrive non deve aspettare.
        // Senza i log di HttpClient: i problemi li registra ExchangeRateService, senza l'indirizzo configurato.
        services.AddHttpClient<FrankfurterClient>((sp, http) =>
            {
                http.BaseAddress = ExchangeRateOptions.ParseBaseUrl(sp.GetRequiredService<IOptions<ExchangeRateOptions>>().Value.BaseUrl);
                http.Timeout = TimeSpan.FromSeconds(5);
                http.MaxResponseContentBufferSize = 64 * 1024;
                http.DefaultRequestHeaders.UserAgent.ParseAdd("PandaCount");
            })
            .RemoveAllLoggers();
        return services;
    }
}
