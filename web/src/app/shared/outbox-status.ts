import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Connectivity } from '../core/http/connectivity';
import { Outbox } from '../core/offline/outbox';
import { Icon } from './icon';

/**
 * Riga sotto l'intestazione con i movimenti del gruppo scritti senza rete e non ancora inviati: quanti sono,
 * che non sono ancora nei saldi, e se qualcuno è stato rifiutato. Non ripete quello che si legge già altrove:
 * tace dove si vede l'elenco «Da inviare» e, senza rete, lascia il conteggio all'avviso «Sei offline».
 * Iniettando Outbox avvia anche l'invio automatico finché si è dentro un gruppo.
 */
@Component({
  selector: 'app-outbox-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Icon],
  template: `
    @if (failed(); as n) {
      <div id="outbox-banner" class="banner banner--danger outbox-banner" role="status">
        <app-icon name="alert" />
        <span i18n="@@shared.outbox.failed">
          {n, plural, =1 {<strong>1 movimento non inviato</strong>: va corretto o scartato.} other {<strong>{{ n }} movimenti non inviati</strong>: vanno corretti o scartati.}}
        </span>
        <a class="btn btn--small btn--ghost" routerLink="/movimenti" i18n="@@shared.outbox.show">Vedi</a>
      </div>
    } @else if (waiting(); as n) {
      <div id="outbox-banner" class="banner banner--info outbox-banner" role="status">
        <app-icon name="refresh" />
        <span i18n="@@shared.outbox.waiting">
          {n, plural, =1 {<strong>1 movimento da inviare</strong>: parte da solo quando c'è la rete, non è ancora nei saldi.} other {<strong>{{ n }} movimenti da inviare</strong>: partono da soli quando c'è la rete, non sono ancora nei saldi.}}
        </span>
        <a class="btn btn--small btn--ghost" routerLink="/movimenti" i18n="@@shared.outbox.show">Vedi</a>
      </div>
    }
  `,
})
export class OutboxStatus {
  /** È aperto l'elenco dei movimenti, con la sezione «Da inviare». */
  readonly listShown = input(false);
  private readonly outbox = inject(Outbox);
  private readonly offline = inject(Connectivity).offline;
  protected readonly failed = computed(() => (this.listShown() ? 0 : this.outbox.active().filter((i) => i.status === 'failed').length));
  protected readonly waiting = computed(() => (this.listShown() || this.offline() ? 0 : this.outbox.active().length));
}
