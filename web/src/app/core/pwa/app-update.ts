import { Injectable, inject, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { UnsavedChanges } from '../ui/unsaved';

/** Tra un controllo e l'altro quando la scheda torna visibile. */
const CHECK_EVERY_MS = 60 * 60 * 1000;

/**
 * Versione nuova dell'app scaricata dal service worker. Non si ricarica da soli (si perderebbe un form
 * compilato a metà): si mostra l'avviso e decide chi sta usando l'app.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdate {
  // Opzionale: nei test e in sviluppo il service worker non è configurato.
  private readonly sw = inject(SwUpdate, { optional: true });
  readonly available = signal(false);
  private readonly unsaved = inject(UnsavedChanges);
  private lastCheck = Date.now();

  constructor() {
    const sw = this.sw;
    if (!sw?.isEnabled) return;
    sw.versionUpdates.subscribe((e) => {
      if (e.type === 'VERSION_READY') this.available.set(true);
    });
    // La versione in cache non è più utilizzabile (file mancanti sul server): serve comunque ricaricare.
    sw.unrecoverable.subscribe(() => this.available.set(true));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || Date.now() - this.lastCheck < CHECK_EVERY_MS) return;
      this.lastCheck = Date.now();
      sw.checkForUpdate().catch(() => undefined);
    });
  }

  /** «Ricarica»: prima si chiede conferma se c'è un form con modifiche non salvate. */
  async reload(): Promise<void> {
    if (await this.unsaved.confirmLeave()) this.reloadPage();
  }

  /** Separato per i test (jsdom non ricarica la pagina). */
  protected reloadPage(): void {
    location.reload();
  }
}
