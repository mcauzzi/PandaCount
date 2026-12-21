using System.Net;
using System.Net.Sockets;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using PandaCount.Api.Infrastructure;

namespace PandaCount.Tests;

/// <summary>All'avvio si aspetta un database che non risponde ancora, ma solo in quel caso.</summary>
public class StartupTests
{
    private static PostgresException Postgres(string sqlState) => new("errore", "FATAL", "FATAL", sqlState);

    [Fact]
    public async Task Startup_waits_for_a_database_that_is_starting()
    {
        var attempts = 0;
        await StartupInitializer.WaitForDatabaseAsync(_ => ++attempts switch
        {
            1 => throw Postgres(PostgresErrorCodes.CannotConnectNow),
            _ => Task.CompletedTask,
        }, TimeSpan.FromSeconds(30), NullLogger.Instance);
        Assert.Equal(2, attempts);
    }

    [Fact]
    public async Task Startup_gives_up_after_the_maximum_wait_when_nobody_answers()
    {
        // Una porta libera: nessuno risponde.
        var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();
        var port = ((IPEndPoint)probe.LocalEndpoint).Port;
        probe.Stop();

        var attempts = 0;
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => StartupInitializer.WaitForDatabaseAsync(async ct =>
        {
            attempts++;
            await using var connection = new NpgsqlConnection($"Host=127.0.0.1;Port={port};Username=x;Password=x;Pooling=false");
            await connection.OpenAsync(ct);
        }, TimeSpan.FromSeconds(1.5), NullLogger.Instance));
        Assert.True(StartupInitializer.IsNotReady(ex));
        Assert.Equal(2, attempts); // subito e dopo 1 secondo; altri 2 supererebbero l'attesa massima
    }

    [Theory]
    [InlineData(PostgresErrorCodes.InvalidPassword)]
    [InlineData(PostgresErrorCodes.InsufficientPrivilege)]
    public async Task Startup_stops_at_once_on_other_errors(string sqlState)
    {
        var attempts = 0;
        await Assert.ThrowsAsync<PostgresException>(() => StartupInitializer.WaitForDatabaseAsync(_ =>
        {
            attempts++;
            throw Postgres(sqlState);
        }, TimeSpan.FromSeconds(30), NullLogger.Instance));
        Assert.Equal(1, attempts);
    }
}
