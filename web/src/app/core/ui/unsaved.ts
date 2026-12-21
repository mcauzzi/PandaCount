import { DestroyRef, Injectable, inject } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';
import { Confirm } from './ui';

/** Un form aperto, per sapere se uscendo si perde qualcosa. */
export interface UnsavedSource {
  /** Ci sono modifiche non salvate. */
  dirty(): boolean;
  /** Un salvataggio è in corso: si può cambiare pagina (finisce da solo), non chiudere la scheda. */
  saving?(): boolean;
}

/**
 * Modifiche non salvate dei form aperti. I form si registrano con `watch`; prima di cambiare pagina
 * (`keepUnsaved`, canDeactivate delle rotte), gruppo o versione dell'app si chiede conferma, e finché c'è
 * qualcosa da perdere il browser avvisa anche alla chiusura della scheda (`beforeunload`).
 */
@Injectable({ providedIn: 'root' })
export class UnsavedChanges {
  private readonly confirm = inject(Confirm);
  private readonly sources = new Set<UnsavedSource>();
  private readonly beforeUnload = (e: Event) => {
    if ([...this.sources].some((s) => s.dirty() || s.saving?.())) e.preventDefault();
  };

  /** Da chiamare nel costruttore del form: vale finché il form resta aperto. */
  watch(source: UnsavedSource): void {
    this.sources.add(source);
    // L'ascoltatore c'è solo con un form aperto: sempre presente toglierebbe la pagina dalla cache "indietro".
    window.addEventListener('beforeunload', this.beforeUnload);
    inject(DestroyRef).onDestroy(() => this.forget(source));
  }

  has(): boolean {
    return [...this.sources].some((s) => s.dirty());
  }

  /** true se si può uscire: niente da perdere, oppure l'utente ha scelto di perderlo (e non glielo si chiede due volte). */
  async confirmLeave(): Promise<boolean> {
    if (!this.has()) return true;
    const ok = await this.confirm.ask({
      title: $localize`:@@core.ui.unsaved.title:Uscire senza salvare?`,
      message: $localize`:@@core.ui.unsaved.message:Quello che hai scritto non è stato salvato: se esci si perde.`,
      confirmLabel: $localize`:@@core.ui.unsaved.leave:Esci senza salvare`,
      cancelLabel: $localize`:@@core.ui.unsaved.stay:Continua a scrivere`,
      danger: true,
    });
    if (ok) for (const s of [...this.sources]) this.forget(s);
    return ok;
  }

  private forget(source: UnsavedSource): void {
    this.sources.delete(source);
    if (!this.sources.size) window.removeEventListener('beforeunload', this.beforeUnload);
  }
}

/** canDeactivate delle pagine con un form. */
export const keepUnsaved: CanDeactivateFn<unknown> = () => inject(UnsavedChanges).confirmLeave();
