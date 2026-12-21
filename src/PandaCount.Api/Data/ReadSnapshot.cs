using System.Data;
using Microsoft.EntityFrameworkCore;

namespace PandaCount.Api.Data;

/// <summary>Letture fatte con più query che devono vedere tutte lo stesso istante.</summary>
public static class ReadSnapshot
{
    /// <summary>
    /// Esegue <paramref name="read"/> in una transazione <c>REPEATABLE READ</c>: tutte le sue query vedono la stessa
    /// fotografia del database. Senza, una modifica salvata tra una query e l'altra darebbe risultati incoerenti (es. il
    /// totale nuovo di un movimento con le quote vecchie). In Postgres una transazione così che legge soltanto non
    /// blocca nessuno e non fallisce mai per conflitti. Dentro una transazione già aperta usa quella.
    /// </summary>
    public static async Task<T> ReadConsistentAsync<T>(this PandaCountDbContext db, Func<Task<T>> read, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is not null) return await read();
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        var result = await read();
        await tx.CommitAsync(ct);
        return result;
    }
}
