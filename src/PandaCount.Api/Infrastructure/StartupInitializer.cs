using System.Diagnostics;
using System.Net.Sockets;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using PandaCount.Api.Data;

namespace PandaCount.Api.Infrastructure;

/// <summary>
/// All'avvio: controlla la configurazione obbligatoria, aspetta il database e applica le migrazioni.
/// Nessun gruppo viene creato in automatico: si creano dall'amministrazione.
/// </summary>
public static class StartupInitializer
{
    /// <summary>Controlli che devono fermare l'avvio con un messaggio chiaro.</summary>
    public static void ValidateConfiguration(IConfiguration config, IHostEnvironment env)
    {
        var adminToken = config["Admin:Token"];
        if (string.IsNullOrEmpty(adminToken))
        {
            if (!env.IsDevelopment())
                throw new InvalidOperationException(
                    "Manca Admin__Token: è obbligatorio fuori da Development (almeno 32 caratteri, es. generato con `openssl rand -base64 48`).");
        }
        else if (adminToken.Length < Secrets.MinAdminTokenLength)
        {
            throw new InvalidOperationException(
                $"Admin__Token è troppo corto: servono almeno {Secrets.MinAdminTokenLength} caratteri.");
        }

        if (string.IsNullOrWhiteSpace(config.GetConnectionString("PandaCount")))
            throw new InvalidOperationException("Manca la stringa di connessione ConnectionStrings__PandaCount.");

        // Senza il valore nel messaggio: un indirizzo può contenere credenziali.
        if (config["ExchangeRates:BaseUrl"] is { } ratesUrl && ExchangeRateOptions.ParseBaseUrl(ratesUrl) is null)
            throw new InvalidOperationException("ExchangeRates__BaseUrl non è un indirizzo http o https valido.");
    }

    /// <summary>
    /// Quanto si aspetta un database che non risponde ancora: dopo un riavvio del server app e Postgres partono insieme.
    /// </summary>
    public static readonly TimeSpan MaxDatabaseWait = TimeSpan.FromSeconds(60);

    /// <summary>
    /// Prova <paramref name="connect"/> finché il database risponde, al massimo per <paramref name="maxWait"/>, con pause
    /// da 1 a 5 secondi. Si riprova solo se non si riesce a parlare con Postgres (<see cref="IsNotReady"/>): password
    /// sbagliata, permessi e ogni altro errore fermano subito l'avvio.
    /// </summary>
    public static async Task WaitForDatabaseAsync(Func<CancellationToken, Task> connect, TimeSpan maxWait, ILogger logger, CancellationToken ct = default)
    {
        var elapsed = Stopwatch.StartNew();
        for (var pause = TimeSpan.FromSeconds(1); ; pause = TimeSpan.FromSeconds(Math.Min(5, pause.TotalSeconds * 2)))
        {
            try
            {
                await connect(ct);
                return;
            }
            catch (Exception ex) when (IsNotReady(ex) && elapsed.Elapsed + pause <= maxWait)
            {
                logger.LogWarning("Database non raggiungibile ({Reason}): riprovo tra {Seconds} secondi.", ex.Message, pause.TotalSeconds);
                await Task.Delay(pause, ct);
            }
        }
    }

    /// <summary>Il server non risponde (spento, nome non ancora risolto, connessione caduta) o dice che si sta avviando.</summary>
    public static bool IsNotReady(Exception exception) => exception switch
    {
        PostgresException pg => pg.SqlState == PostgresErrorCodes.CannotConnectNow,
        SocketException or TimeoutException => true,
        NpgsqlException { InnerException: SocketException or IOException or TimeoutException } => true,
        _ => false,
    };

    private static async Task TryConnectAsync(string connectionString, CancellationToken ct)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        try
        {
            await connection.OpenAsync(ct);
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.InvalidCatalogName)
        {
            // Il server c'è, manca solo il database: lo creano le migrazioni.
        }
    }

    public static async Task MigrateAsync(IServiceProvider services, CancellationToken ct = default)
    {
        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PandaCountDbContext>();
        var logger = scope.ServiceProvider.GetRequiredService<ILoggerFactory>().CreateLogger("PandaCount.Startup");
        WarnAboutProxyConfiguration(
            scope.ServiceProvider.GetRequiredService<IConfiguration>(),
            scope.ServiceProvider.GetRequiredService<IHostEnvironment>(),
            logger);
        var connectionString = db.Database.GetConnectionString()!;
        await WaitForDatabaseAsync(token => TryConnectAsync(connectionString, token), MaxDatabaseWait, logger, ct);
        using (Serilog.Context.LogContext.PushProperty(Logging.StartupMigrationProperty, true))
            await db.Database.MigrateAsync(ct);
        var groups = await db.Groups.CountAsync(ct);
        logger.LogInformation("Database pronto, {Groups} gruppi.", groups);
        if (groups == 0)
            logger.LogWarning("Nessun gruppo: creane uno con POST /api/admin/groups (token di amministrazione).");
    }

    /// <summary>
    /// Senza Proxy__KnownNetworks l'header X-Forwarded-For viene ignorato: dietro un reverse proxy tutte le
    /// richieste sembrano arrivare dall'IP del proxy, quindi il limite sui tentativi falliti (per IP) blocca
    /// tutti insieme e i log non hanno l'IP vero. Non ferma l'avvio (senza proxy è la configurazione giusta).
    /// </summary>
    public static void WarnAboutProxyConfiguration(IConfiguration config, IHostEnvironment env, ILogger logger)
    {
        if (env.IsDevelopment() || ProxySetup.ReadNetworks(config).Count > 0) return;
        logger.LogWarning(
            "Proxy__KnownNetworks è vuoto: X-Forwarded-For viene ignorato e ogni richiesta risulta arrivare dall'IP " +
            "della connessione. Se PandaCount è dietro un reverse proxy, imposta Proxy__KnownNetworks con la rete del proxy " +
            "(es. \"172.18.0.0/16\" o più reti separate da virgole), altrimenti il limite sui tentativi falliti vale " +
            "per tutti gli utenti insieme e i log mostrano solo l'IP del proxy.");
    }
}
