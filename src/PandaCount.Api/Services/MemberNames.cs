using System.Text;

namespace PandaCount.Api.Services;

/// <summary>
/// Nomi dei membri: come si salvano e quando due nomi sono lo stesso. «è» si può scrivere con un carattere o con due (e
/// più accento): si salva sempre la prima forma (NFC), altrimenti due nomi identici a vedersi sarebbero diversi.
/// </summary>
public static class MemberNames
{
    /// <summary>
    /// «anna» e «Anna» sono lo stesso nome per chi crea o rinomina un membro. L'indice unico del database distingue invece
    /// le maiuscole: nei gruppi che li avevano già entrambi i due membri restano, e si possono usare e ripristinare.
    /// </summary>
    public static readonly StringComparer Comparer = StringComparer.OrdinalIgnoreCase;

    /// <summary>Spazi esterni tolti e Unicode NFC. Il testo deve essere valido (<see cref="Shared.Limits.IsCleanText"/>).</summary>
    public static string Normalize(string name) => name.Trim().Normalize(NormalizationForm.FormC);
}
