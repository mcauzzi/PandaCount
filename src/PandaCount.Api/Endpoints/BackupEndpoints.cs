using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Net.Http.Headers;
using Microsoft.OpenApi;
using PandaCount.Api.Infrastructure;
using PandaCount.Api.Services;
using PandaCount.Shared;

namespace PandaCount.Api.Endpoints;

/// <summary>Backup e ripristino completo di un gruppo: solo amministrazione (<c>/api/admin/groups</c>, Admin__Token).</summary>
public static class BackupEndpoints
{
    /// <summary>Margine sul limite della richiesta per separatori e intestazioni del multipart: i 100 MB valgono per il file.</summary>
    private const int MultipartEnvelopeBytes = 64 * 1024;

    public static void MapBackup(this RouteGroupBuilder g)
    {
        g.MapGet("/{id:guid}/backup", async (Guid id, BackupService s, TimeProvider time, CancellationToken ct) =>
            {
                var backup = await s.BackupAsync(id, ct);
                var name = $"pandacount-backup-{id.ToString("N")[..8]}-{time.GetUtcNow():yyyyMMdd-HHmm}.json";
                return TypedResults.Bytes(BackupService.Serialize(backup), "application/json", name);
            })
            .WithName("AdminBackupGroup")
            .WithSummary("Scarica il backup completo di un gruppo: membri, movimenti (anche eliminati), storico e hash delle chiavi dei nomi protetti.")
            .WithDescription("Il file non contiene il token del gruppo né il suo hash, e nemmeno le chiavi dei link personali. " +
                             "Contiene però tutti i dati del gruppo: va custodito come il database. 409 con code backup_too_large se il file " +
                             "supererebbe i limiti del ripristino (100 MB, 100.000 movimenti, 500.000 eventi): in quel caso serve pg_dump.")
            .Produces<GroupBackupDto>(StatusCodes.Status200OK, "application/json")
            .ProducesProblem(StatusCodes.Status404NotFound)
            .ProducesProblem(StatusCodes.Status409Conflict)
            .ProducesProblem(StatusCodes.Status503ServiceUnavailable)
            .WithRequestTimeout(RequestTimeouts.Long);

        g.MapPost("/restore", Restore)
            .WithName("AdminRestoreGroup")
            .WithSummary("Ripristina un backup come gruppo NUOVO, con un link nuovo (il token in chiaro compare solo in questa risposta).")
            .CarriesSecret()
            .WithDescription("Corpo: il file di backup come application/json, oppure multipart/form-data con un solo file nel campo 'file' (massimo 100 MB). " +
                             "Mantiene gli id del backup se nell'istanza non esistono già; se il gruppo esiste risponde 409 (code backup_group_exists; " +
                             "backup_ids_in_use se esistono già membri, movimenti o chiavi). Con newIds=true rigenera tutti gli id, rimappando i riferimenti " +
                             "e lo storico: in quel caso le chiavi dei nomi protetti si scartano. Tutto o niente: con un solo errore non si ripristina nulla (400 con l'elenco).")
            // Niente Accepts: filtrerebbe l'endpoint per Content-Type (e un tipo non previsto finirebbe nel 404 generico).
            .AddOpenApiOperationTransformer((op, ctx, _) =>
            {
                op.RequestBody = new OpenApiRequestBody
                {
                    Required = true,
                    Content = new Dictionary<string, OpenApiMediaType>
                    {
                        // Riferimento allo schema del backup (lo registra la risposta di GET .../backup): uno schema
                        // ricopiato qui perderebbe i "null" dei campi annidati facoltativi (es. members[].payment).
                        ["application/json"] = new() { Schema = new OpenApiSchemaReference(nameof(GroupBackupDto), ctx.Document) },
                        ["multipart/form-data"] = new()
                        {
                            Schema = new OpenApiSchema
                            {
                                Type = JsonSchemaType.Object,
                                Required = new HashSet<string> { "file" },
                                Properties = new Dictionary<string, IOpenApiSchema>
                                {
                                    ["file"] = new OpenApiSchema { Type = JsonSchemaType.String, Format = "binary" },
                                },
                            },
                        },
                    },
                };
                return Task.CompletedTask;
            })
            .ProducesValidationProblem()
            .ProducesProblem(StatusCodes.Status409Conflict)
            .ProducesProblem(StatusCodes.Status413PayloadTooLarge)
            .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
            .ProducesProblem(StatusCodes.Status503ServiceUnavailable)
            .WithMetadata(new RequestSizeLimitAttribute(BackupService.MaxFileBytes + MultipartEnvelopeBytes))
            .WithRequestTimeout(RequestTimeouts.Long)
            .DisableAntiforgery();
    }

    private static async Task<Results<Created<RestoreGroupResultDto>, ProblemHttpResult>> Restore(
        HttpRequest request, RestoreService s, CancellationToken ct, bool newIds = false)
    {
        ReadOnlyMemory<byte> file;
        if (request.HasFormContentType)
        {
            // Letto a mano invece che con ReadFormAsync, che terrebbe in memoria una seconda copia del file.
            if (await ReadSingleFileAsync(request, ct) is not { } single)
                return TypedResults.Problem(statusCode: StatusCodes.Status400BadRequest,
                    title: "Serve un solo file di backup nella richiesta (campo 'file').");
            file = single;
        }
        else if (request.HasJsonContentType())
        {
            file = await RestoreService.ReadLimitedAsync(request.Body, request.ContentLength, ct);
        }
        else
        {
            return TypedResults.Problem(statusCode: StatusCodes.Status415UnsupportedMediaType,
                title: "Invia il backup come application/json o multipart/form-data.");
        }
        var result = await s.RestoreAsync(file, newIds, ct);
        return TypedResults.Created($"/api/admin/groups/{result.Group.Id}", result);
    }

    /// <summary>L'unico file di una richiesta multipart; null se la richiesta non è valida o i file non sono esattamente uno.</summary>
    private static async Task<ReadOnlyMemory<byte>?> ReadSingleFileAsync(HttpRequest request, CancellationToken ct)
    {
        var boundary = HeaderUtilities.RemoveQuotes(MediaTypeHeaderValue.Parse(request.ContentType).Boundary).Value;
        if (string.IsNullOrEmpty(boundary)) return null;
        ReadOnlyMemory<byte>? file = null;
        try
        {
            var reader = new MultipartReader(boundary, request.Body);
            while (await reader.ReadNextSectionAsync(ct) is { } section)
            {
                if (section.GetContentDispositionHeader()?.IsFileDisposition() != true) continue;
                if (file is not null) return null;
                file = await RestoreService.ReadLimitedAsync(section.Body, request.ContentLength, ct);
            }
        }
        catch (Exception ex) when (ex is InvalidDataException || (ex is IOException and not BadHttpRequestException))
        {
            return null; // multipart malformato o interrotto
        }
        return file;
    }
}
