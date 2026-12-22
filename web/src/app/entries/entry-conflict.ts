import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, input, output, viewChild } from '@angular/core';
import type { AuditEvent, Entry, Member } from '../core/http/api';
import { type FieldChange, entryChanges } from '../core/audit/audit';
import { provisionalEntry } from '../core/offline/pending-entry';
import { GroupSession } from '../core/group/session';
import { Icon } from '../shared/icon';
import { DateTimePipe } from '../shared/pipes';
import type { EntryRequest } from './entry-request';

/** Il movimento com'è adesso sul server e la sua ultima modifica, letti dopo il 409. */
export interface CurrentVersion {
  entry: Entry;
  last: Pick<AuditEvent, 'actor' | 'createdAt'> | null;
}

/** Campi diversi tra quello che si sta salvando (`before`) e il movimento com'è adesso (`after`). */
export function conflictChanges(mine: EntryRequest, theirs: Entry, members: readonly Pick<Member, 'id' | 'name'>[], currency: string): FieldChange[] {
  // Stesse quote e stesso totale convertito che calcolerebbe il server, così si confrontano gli stessi dati.
  const computedEntry = provisionalEntry({ id: theirs.id, request: mine, names: { [theirs.paidById]: theirs.paidByName } }, members);
  return entryChanges({ ...computedEntry, category: mine.category ?? null, exchangeRate: mine.exchangeRate ?? null }, theirs, currency);
}

/**
 * Avviso del form del movimento quando il salvataggio è stato rifiutato perché il movimento è cambiato (409):
 * chi l'ha cambiato, i campi diversi nelle due versioni e le due scelte.
 */
@Component({
  selector: 'app-entry-conflict',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, DateTimePipe],
  host: { class: 'contents' },
  template: `
    <div #card class="card stack conflict" role="alert">
      <p class="banner banner--danger">
        <app-icon name="alert" />
        @if (deleted()) {
          <span i18n="@@entries.conflict.deleted">Qualcun altro ha eliminato questo movimento mentre lo stavi modificando.</span>
        } @else {
          <span i18n="@@entries.conflict.message">Qualcun altro ha modificato questo movimento mentre lo stavi modificando. Scegli quale versione tenere.</span>
        }
      </p>
      @if (current()?.last; as last) {
        <p class="muted small" i18n="@@entries.conflict.last">Ultima modifica: <strong>{{ last.actor }}</strong>, {{ last.createdAt | dateTime }}</p>
      }
      @if (changes(); as list) {
        @if (list.length) {
          <table class="diff diff--versions">
            <caption class="visually-hidden" i18n="@@entries.conflict.caption">Campi diversi nelle due versioni</caption>
            <thead>
              <tr>
                <th scope="col" class="diff__label"><span class="visually-hidden" i18n="@@shared.event.field">Campo</span></th>
                <th scope="col" i18n="@@entries.conflict.mine">La tua versione</th>
                <th scope="col" i18n="@@entries.conflict.theirs">Versione di adesso</th>
              </tr>
            </thead>
            <tbody>
              @for (c of list; track c.label) {
                <tr>
                  <th scope="row" class="diff__label">{{ c.label }}</th>
                  <td>{{ c.before || '—' }}</td>
                  <td>{{ c.after || '—' }}</td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <p i18n="@@entries.conflict.same">Le due versioni sono uguali: ricaricando non perdi nulla.</p>
        }
      }
      <div class="row">
        <button type="button" class="btn btn--small btn--ghost" [disabled]="disabled()" (click)="reload.emit()" i18n="@@entries.conflict.reload">
          Ricarica (perdi le tue modifiche)
        </button>
        @if (!deleted()) {
          <button type="button" class="btn btn--small btn--danger-ghost" [disabled]="disabled()" (click)="overwrite.emit()" i18n="@@entries.conflict.overwrite">
            Sovrascrivi comunque
          </button>
        }
      </div>
    </div>
  `,
})
export class EntryConflict {
  /** Quello che si sta salvando, o null se nel form c'è un errore. */
  readonly mine = input.required<EntryRequest | null>();
  /** Versione di adesso; null se non si è riusciti a leggerla: restano le due scelte, senza confronto. */
  readonly current = input.required<CurrentVersion | null>();
  readonly disabled = input(false);
  /** «Ricarica»: mettere nel form il movimento com'è adesso, perdendo le modifiche. */
  readonly reload = output<void>();
  /** «Sovrascrivi comunque»: salvare questa versione sopra l'altra. */
  readonly overwrite = output<void>();

  private readonly session = inject(GroupSession);
  private readonly card = viewChild.required<ElementRef<HTMLElement>>('card');

  protected readonly deleted = computed(() => !!this.current()?.entry.deletedAt);
  protected readonly changes = computed(() => {
    const mine = this.mine();
    const current = this.current();
    if (!mine || !current || this.deleted()) return null;
    return conflictChanges(mine, current.entry, this.session.members(), this.session.currency());
  });

  constructor() {
    // Sul telefono «Salva» è sempre in vista ma l'avviso sta in fondo al form: lo si porta sullo schermo.
    afterNextRender(() => this.card().nativeElement.scrollIntoView?.({ block: 'center' }));
  }
}
