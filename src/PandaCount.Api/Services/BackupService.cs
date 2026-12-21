using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using PandaCount.Api.Data;
using PandaCount.Api.Infrastructure;
using PandaCount.Shared;

namespace PandaCount.Api.Services;

/// <summary>
/// Backup completo di un gruppo (amministrazione) e limiti del file di backup. Il ripristino è in
/// <see cref="RestoreService"/>, la lettura e la validazione del file in <see cref="BackupParser"/>.
/// </summary>
public sealed class BackupService(
    PandaCountDbContext db,
    TimeProvider time,
    ILogger<BackupService> logger)
{
    // Limiti del file di backup: li applicano RestoreService e BackupParser.

    /// <summary>
    /// Dimensione massima del file di ripristino (100 MB). Un'importazione da 10.000 righe con 8 membri occupa circa 32 MB,
    /// e il doppio se poi viene annullata (lo storico conserva il prima e il dopo di ogni movimento).
    /// </summary>
    public const long MaxFileBytes = 100 * 1024 * 1024;

    public const int MaxMembers = 5_000;
    public const int MaxMemberKeys = 20_000;
    public const int MaxEntries = 100_000;
    public const int MaxAuditEvents = 500_000;

    /// <summary>Oltre questo numero di errori la validazione si ferma: il file è palesemente sbagliato.</summary>
    public const int MaxErrors = 30;

    /// <summary>
    /// Tutto il gruppo in un oggetto solo. Non contiene il token del gruppo né il suo hash, né le chiavi dei link
    /// personali: delle chiavi di dispositivo c'è solo l'hash.
    /// <para>
    /// Un gruppo oltre i limiti del ripristino viene rifiutato (409 <c>backup_too_large</c>): un file che poi non si può
    /// ripristinare farebbe credere di avere un backup.
    /// </para>
    /// </summary>
    public async Task<GroupBackupDto> BackupAsync(Guid id, CancellationToken ct)
    {
        // Una sola fotografia coerente: le letture vedono tutte lo stesso istante.
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);

        var group = await db.Groups.AsNoTracking().FirstOrDefaultAsync(g => g.Id == id, ct)
                    ?? throw ApiProblemException.NotFound("Gruppo");
        await EnsureWithinLimitsAsync(id, ct);
        var members = await db.Members.IgnoreQueryFilters().AsNoTracking()
            .Where(m => m.GroupId == id).OrderBy(m => m.CreatedAt).ThenBy(m => m.Id).ToListAsync(ct);
        var keys = await db.MemberKeys.IgnoreQueryFilters().AsNoTracking()
            .Where(k => k.GroupId == id && k.Kind == MemberKeyKind.Device).OrderBy(k => k.CreatedAt).ThenBy(k => k.Id).ToListAsync(ct);
        var entries = await db.Entries.IgnoreQueryFilters().AsNoTracking().Include(e => e.Shares)
            .Where(e => e.GroupId == id).OrderBy(e => e.CreatedAt).ThenBy(e => e.Id).ToListAsync(ct);
        var events = await db.AuditEvents.IgnoreQueryFilters().AsNoTracking()
            .Where(a => a.GroupId == id).OrderBy(a => a.Id).ToListAsync(ct);
        await tx.CommitAsync(ct);

        logger.LogInformation(
            "Amministrazione: backup del gruppo {GroupId} ({Members} membri, {Entries} movimenti, {Events} eventi, {Keys} chiavi).",
            id, members.Count, entries.Count, events.Count, keys.Count);

        return new GroupBackupDto(
            BackupFormat.Name,
            BackupFormat.Version,
            time.GetUtcNow(),
            new BackupGroupDto(group.Id, group.Name, group.Currency, group.CreatedAt, group.ArchivedAt),
            members.Select(m => new BackupMemberDto(m.Id, m.Name, m.CreatedAt, m.ArchivedAt, Mapping.PaymentOf(m))).ToList(),
            keys.Select(k => new BackupMemberKeyDto(k.Id, k.MemberId, Convert.ToBase64String(k.KeyHash), k.Label, k.CreatedAt, k.LastUsedAt)).ToList(),
            entries.Select(e => new BackupEntryDto(
                e.Id, e.Date, e.Type, e.Description, e.Category, e.PaidById, e.TotalCents,
                e.OriginalCurrency, e.OriginalTotalCents, Money.NormalizeRate(e.ExchangeRate),
                e.Version, e.CreatedAt, e.UpdatedAt, e.DeletedAt,
                e.Shares.OrderBy(s => s.MemberId).Select(s => new BackupShareDto(s.MemberId, s.AmountCents, s.OriginalAmountCents, s.Weight)).ToList(),
                e.SplitMode)).ToList(),
            events.Select(a => new BackupAuditEventDto(
                a.Id, a.CreatedAt, a.Actor, a.ActorMemberId, a.ActorVerified, a.Action, a.EntityType, a.EntityId,
                AuditSnapshots.ParseElement(a.Before), AuditSnapshots.ParseElement(a.After), a.RevertsEventId, a.BatchId)).ToList());
    }

    /// <summary>Controlli prima di caricare i dati: conteggi e, dagli snapshot dello storico, una stima per difetto della dimensione.</summary>
    private async Task EnsureWithinLimitsAsync(Guid id, CancellationToken ct)
    {
        // Il testo di un jsonb ha uno spazio dopo ogni «:» e «,»: senza, il JSON è al massimo un terzo più corto.
        var snapshotBytes = await db.Database.SqlQuery<long>($"""
            SELECT coalesce(sum(coalesce(octet_length("before"::text), 0) + coalesce(octet_length("after"::text), 0)), 0)::bigint AS "Value"
            FROM audit_events WHERE group_id = {id}
            """).SingleAsync(ct);
        if (snapshotBytes * 2 / 3 > MaxFileBytes
            || await db.Entries.IgnoreQueryFilters().CountAsync(e => e.GroupId == id, ct) > MaxEntries
            || await db.AuditEvents.IgnoreQueryFilters().CountAsync(a => a.GroupId == id, ct) > MaxAuditEvents
            || await db.Members.IgnoreQueryFilters().CountAsync(m => m.GroupId == id, ct) > MaxMembers
            || await db.MemberKeys.IgnoreQueryFilters().CountAsync(k => k.GroupId == id && k.Kind == MemberKeyKind.Device, ct) > MaxMemberKeys)
            throw TooLarge();
    }

    /// <summary>Il file di backup; 409 se supera <paramref name="maxBytes"/>, il limite del ripristino.</summary>
    public static ReadOnlyMemory<byte> Serialize(GroupBackupDto backup, long maxBytes = MaxFileBytes)
    {
        using var buffer = new LimitedBuffer(maxBytes);
        JsonSerializer.Serialize(buffer, backup, AuditWriter.SnapshotJson);
        return buffer.GetBuffer().AsMemory(0, (int)buffer.Length);
    }

    private static ApiProblemException TooLarge() => new(
        StatusCodes.Status409Conflict,
        $"Il gruppo è troppo grande per il backup da qui: il file supererebbe i limiti del ripristino ({MaxFileBytes / 1024 / 1024} MB, " +
        $"{MaxEntries} movimenti, {MaxAuditEvents} eventi dello storico) e non si potrebbe ripristinare. Fai un backup del database con pg_dump.",
        code: BackupProblemCodes.TooLarge);

    /// <summary>Buffer in memoria (il filesystem è in sola lettura) che si ferma al limite invece di crescere.</summary>
    private sealed class LimitedBuffer(long maxBytes) : MemoryStream
    {
        // Anche Write(ReadOnlySpan) passa da qui: MemoryStream lo rimanda a questo metodo nelle classi derivate.
        public override void Write(byte[] buffer, int offset, int count)
        {
            if (Length + count > maxBytes) throw TooLarge();
            base.Write(buffer, offset, count);
        }
    }
}
