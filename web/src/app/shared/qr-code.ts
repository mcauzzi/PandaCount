import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { encode } from 'uqr';

/** Moduli chiari intorno al codice richiesti dallo standard: senza, molte fotocamere non lo riconoscono. */
const QUIET_ZONE = 4;

/**
 * Codice QR di un testo, disegnato qui: il testo (es. un link personale) non esce dal dispositivo. Un solo
 * tracciato SVG, senza HTML né stili inline, compatibile con la CSP. Sempre scuro su bianco, anche nel tema scuro.
 */
@Component({
  selector: 'app-qr-code',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'qr' },
  template: `<svg [attr.viewBox]="viewBox()" role="img" [attr.aria-label]="label()" focusable="false" shape-rendering="crispEdges">
    <path [attr.d]="path()" />
  </svg>`,
})
export class QrCode {
  readonly text = input.required<string>();
  /** Che cosa apre il codice, per i lettori di schermo. */
  readonly label = input.required<string>();

  // Correzione minima: su uno schermo il codice non si rovina e i moduli restano più grandi.
  private readonly code = computed(() => encode(this.text(), { ecc: 'L', border: QUIET_ZONE }));
  protected readonly viewBox = computed(() => `0 0 ${this.code().size} ${this.code().size}`);
  protected readonly path = computed(() => qrPath(this.code().data));
}

/** Tracciato dei moduli scuri: un rettangolo per ogni tratto orizzontale. */
export function qrPath(rows: readonly (readonly boolean[])[]): string {
  let d = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      const start = x;
      while (row[x + 1]) x++;
      const width = x - start + 1;
      d += `M${start} ${y}h${width}v1h-${width}z`;
    }
  });
  return d;
}
