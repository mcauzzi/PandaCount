import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatCents } from '../core/domain/money';
import { today } from '../core/domain/format';
import { type MemberPayment, paymentOf } from '../core/domain/payment';
import { GroupSession } from '../core/group/session';
import { type Entry, GroupApi, type Settlement, unwrap } from '../core/http/api';
import { Connectivity } from '../core/http/connectivity';
import { EntrySaver } from '../core/offline/entry-saver';
import { Outbox } from '../core/offline/outbox';
import { Confirm, offlineHintText, Toasts } from '../core/ui/ui';
import { transferRequest } from '../entries/entry-request';
import { Icon } from '../shared/icon';
import { PaymentOptions } from '../shared/payment-options';
import { MoneyPipe } from '../shared/pipes';

/** Il rimborso lo fa o lo riceve quel membro. */
export function involves(s: Settlement, memberId: string | null): boolean {
  return memberId !== null && (s.fromMemberId === memberId || s.toMemberId === memberId);
}

/** Rimborsi suggeriti: come pagarli, «Segna come pagato» e «Altro importo» per chi ne ha pagato solo una parte. */
@Component({
  selector: 'app-settlement-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Icon, MoneyPipe, PaymentOptions],
  template: `
    <ul class="settlements">
      @for (s of settlements(); track s.fromMemberId + s.toMemberId) {
        <li class="settlement">
          <p class="settlement__who">
            <span class="settlement__text">
              <strong>{{ name(s.fromMemberId, s.fromName) }}</strong>
              <app-icon name="arrowRight" /><span class="visually-hidden" i18n="Rimborso suggerito, solo per i lettori di schermo: «Anna deve dare a Bruno 12,30 €»@@balances.settlement.gives"> deve dare a </span>
              <strong>{{ name(s.toMemberId, s.toName) }}</strong>
            </span>
            <strong class="settlement__amount">{{ s.amountCents | money: session.currency() }}</strong>
          </p>
          @if (paymentOf(s.toMemberId); as payment) {
            <app-payment-options [payment]="payment" [name]="s.toName" [amountCents]="s.amountCents" [currency]="session.currency()" />
          }
          @if (isPending(s)) {
            <span class="badge badge--warning" data-testid="settlement-pending" i18n="@@balances.settlement.pending">Registrato, in attesa di invio</span>
          } @else if (!session.readOnly()) {
            <div class="settlement__actions">
              @if (!offline()) {
                <a
                  class="btn btn--small btn--ghost"
                  routerLink="/movimenti/nuovo"
                  [queryParams]="{ da: s.fromMemberId, a: s.toMemberId }"
                  [attr.aria-label]="otherAmountLabel(s)"
                  i18n="@@balances.settlement.otherAmount"
                >Altro importo</a>
              }
              <button
                type="button"
                class="btn btn--small"
                [class.btn--primary]="involvesSelf(s)"
                [class.btn--ghost]="!involvesSelf(s)"
                [attr.aria-label]="markPaidLabel(s)"
                [disabled]="busy() || offline()"
                (click)="markPaid(s)"
                i18n="@@balances.settlement.markPaid"
              >
                <app-icon name="check" /> Segna come pagato
              </button>
            </div>
          }
        </li>
      }
    </ul>
    @if (offline() && !session.readOnly()) {
      <p class="muted small" role="note">{{ offlineHint }}</p>
    }
  `,
})
export class SettlementList {
  readonly settlements = input.required<Settlement[]>();
  protected readonly session = inject(GroupSession);
  private readonly api = inject(GroupApi);
  private readonly confirm = inject(Confirm);
  private readonly toasts = inject(Toasts);
  private readonly saver = inject(EntrySaver);
  private readonly outbox = inject(Outbox);
  protected readonly offline = inject(Connectivity).offline;
  protected readonly offlineHint = offlineHintText();
  protected readonly busy = signal(false);

  /** Dati di pagamento di chi riceve (dai membri, anche quelli salvati per l'uso offline). */
  protected paymentOf(memberId: string): MemberPayment | null {
    return paymentOf(this.session.members(), memberId);
  }

  /** Il pulsante dei rimborsi di chi usa l'app è quello in evidenza. */
  protected involvesSelf(s: Settlement): boolean {
    return involves(s, this.session.memberId());
  }

  /** Già registrato su questo dispositivo ma non ancora arrivato al server: non si registra due volte. */
  protected isPending(s: Settlement): boolean {
    return this.outbox.active().some(({ request: r }) => r.type === 'transfer' && r.paidById === s.fromMemberId && r.shares.length === 1 && r.shares[0].memberId === s.toMemberId && r.totalCents === s.amountCents);
  }

  protected markPaidLabel(s: Settlement): string {
    return $localize`:@@balances.settlement.markPaidLabel:Segna come pagato: ${s.fromName}:from: a ${s.toName}:to:`;
  }

  protected otherAmountLabel(s: Settlement): string {
    return $localize`:@@balances.settlement.otherAmountLabel:Altro importo: ${s.fromName}:from: a ${s.toName}:to:`;
  }

  protected name(id: string, fallback: string): string {
    return id === this.session.memberId() ? $localize`:@@balances.selfName:${fallback}:name: (tu)` : fallback;
  }

  /** "Segna come pagato" = movimento transfer dal debitore al creditore. */
  protected async markPaid(s: Settlement): Promise<void> {
    const amount = formatCents(s.amountCents, this.session.currency());
    const ok = await this.confirm.ask({
      title: $localize`:@@balances.markPaid.confirmTitle:Segnare come pagato?`,
      message: $localize`:@@balances.markPaid.confirmMessage:Verrà registrato un rimborso: ${s.fromName}:from: ha dato ${amount}:amount: a ${s.toName}:to:.`,
      confirmLabel: $localize`:@@balances.markPaid.confirmLabel:Segna come pagato`,
    });
    if (!ok) return;
    this.busy.set(true);
    try {
      // Se la risposta non arriva il rimborso resta tra i movimenti da inviare, con la stessa chiave: niente doppioni.
      const { queued, entry } = await this.saver.create(
        this.saver.prepare(
          transferRequest({ date: today(), description: $localize`:Descrizione del movimento di rimborso creato da Segna come pagato@@balances.markPaid.entryDescription:Rimborso`, paidById: s.fromMemberId, totalCents: s.amountCents }, s.toMemberId),
        ),
      );
      this.toasts.show(
        queued
          ? $localize`:@@balances.markPaid.queued:Il server non ha risposto: il rimborso è salvato su questo dispositivo e verrà inviato appena possibile.`
          : $localize`:@@balances.markPaid.done:Registrato: ${s.fromName}:from: → ${s.toName}:to: ${amount}:amount:.`,
        'success',
        entry && { label: $localize`:@@common.cancel:Annulla`, run: () => void this.undoPaid(entry) },
      );
    } catch (e) {
      this.toasts.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  /** «Annulla» nell'avviso: elimina il rimborso appena registrato (resta nello storico, come ogni eliminazione). */
  private async undoPaid(entry: Entry): Promise<void> {
    this.busy.set(true);
    try {
      const query = entry.version ? { expectedVersion: entry.version } : {};
      await unwrap(this.api.client.DELETE('/api/entries/{id}', { params: { path: { id: entry.id }, query } }));
      this.session.changed();
      this.toasts.show($localize`:@@balances.markPaid.undone:Rimborso annullato.`, 'success');
    } catch (e) {
      this.toasts.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
