using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace PandaCount.Api.Infrastructure;

/// <summary>Riconoscimento degli errori di Postgres dentro le eccezioni di EF Core e Npgsql.</summary>
public static class PostgresErrors
{
    /// <summary>La prima <see cref="PostgresException"/> nella catena delle InnerException (l'eccezione stessa compresa).</summary>
    public static PostgresException? Find(Exception? ex)
    {
        for (; ex is not null; ex = ex.InnerException)
            if (ex is PostgresException pg) return pg;
        return null;
    }

    /// <summary>Violazione di un vincolo unique, sollevata direttamente da Npgsql o da SaveChanges.</summary>
    public static bool IsUniqueViolation(Exception exception) =>
        exception is DbUpdateException { InnerException: PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } }
        || exception is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation };

    /// <summary>
    /// Violazione di una chiave esterna: la riga citata è stata eliminata nel frattempo (es. un movimento nuovo di un
    /// membro appena eliminato), o quella da eliminare è appena stata citata.
    /// </summary>
    public static bool IsForeignKeyViolation(Exception exception) =>
        exception is DbUpdateException { InnerException: PostgresException { SqlState: PostgresErrorCodes.ForeignKeyViolation } }
        || exception is PostgresException { SqlState: PostgresErrorCodes.ForeignKeyViolation };
}
