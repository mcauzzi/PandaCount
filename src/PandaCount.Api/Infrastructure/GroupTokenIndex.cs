using Microsoft.EntityFrameworkCore;
using PandaCount.Api.Data;

namespace PandaCount.Api.Infrastructure;

/// <summary>
/// Gli hash dei token di tutti i gruppi, in memoria: servono per gli indirizzi oltre il limite dei tentativi falliti.
/// Per loro un token si cerca prima qui, così una raffica di token inventati non diventa una raffica di query. Un token
/// buono passa comunque: dietro lo stesso indirizzo (NAT) possono esserci gruppi che non c'entrano.
/// </summary>
public sealed class GroupTokenIndex(IServiceScopeFactory scopes, TimeProvider time)
{
    /// <summary>Un token che non c'è fa rileggere l'elenco, ma non più spesso di così: può essere di un gruppo appena creato.</summary>
    public static readonly TimeSpan RefreshInterval = TimeSpan.FromSeconds(1);

    private readonly SemaphoreSlim _refreshing = new(1, 1);
    private volatile Snapshot _snapshot = new([], null);

    private sealed record Snapshot(HashSet<string> Hashes, long? ReadAt);

    /// <summary>L'hash potrebbe essere di un gruppo. Un sì va confermato dal database (il token può essere appena cambiato).</summary>
    public async Task<bool> MayContainAsync(byte[] hash, CancellationToken ct)
    {
        var key = Convert.ToHexString(hash);
        var snapshot = _snapshot;
        if (snapshot.Hashes.Contains(key)) return true;
        if (IsFresh(snapshot)) return false;

        await _refreshing.WaitAsync(ct);
        try
        {
            if (!IsFresh(_snapshot))
            {
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<PandaCountDbContext>();
                // L'istante si prende prima di leggere: un gruppo creato durante la lettura si vede al giro dopo.
                var readAt = time.GetTimestamp();
                var hashes = await db.Groups.AsNoTracking().Select(g => g.AccessTokenHash).ToListAsync(ct);
                _snapshot = new Snapshot(hashes.Select(Convert.ToHexString).ToHashSet(StringComparer.Ordinal), readAt);
            }
            return _snapshot.Hashes.Contains(key);
        }
        finally
        {
            _refreshing.Release();
        }
    }

    private bool IsFresh(Snapshot s) => s.ReadAt is { } at && time.GetElapsedTime(at) < RefreshInterval;
}
