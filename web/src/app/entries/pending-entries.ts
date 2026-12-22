import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { entryTypeLabel } from '../core/domain/format';
import { formatCents } from '../core/domain/money';
import { canUseMember } from '../core/group/member-keys';
import { GroupSession } from '../core/group/session';
import { Outbox } from '../core/offline/outbox';
import type { PendingEntry } from '../core/offline/outbox-store';
import { type ProvisionalEntry, pendingBalanceDelta, pendingImpact, provisionalEntry } from '../core/offline/pending-entry';
import { Confirm, Toasts } from '../core/ui/ui';
import { Icon } from '../shared/icon';
import { DayPipe, MoneyPipe } from '../shared/pipes';
import { entryLook } from './category-look';

/**
 * Movimenti scritti senza rete e non ancora arrivati al server, in cima all'elenco dei movimenti: «In attesa
 * di invio», oppure rifiutati dal server con il motivo e le scelte (riprova, correggi, scarta).
 */
@Component({
  selector: 'app-pending-entries',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Icon, MoneyPipe, DayPipe],
  template: `
    @if (rows().length) {
      <section class="pending" aria-labelledby="pending-title" data-testid="pending-entries">
        <h2 class="month__head pending__head" id="pending-title">
          <span i18n="@@entries.pending.title">Da inviare</span>
          @if (outbox.sending()) {
            <span class="month__total" role="status" i18n="@@entries.pending.sending">Invio in corso…</span>
          }
        </h2>
        <p class="pending__note">{{ note() }}</p>
        <ul class="entries">
          @for (r of rows(); track r.item.id) {
            <li class="pending__item" [class.pending__item--failed]="r.item.status === 'failed'">
              <a class="entry" [routerLink]="['/movimenti/da-inviare', r.item.id]" [attr.aria-label]="openLabel(r.entry)">
                @let look = entryLook(r.entry);
                <span [class]="look.css"><app-icon [name]="look.icon" /></span>
                <span class="entry__body">
                  <span class="entry__title">{{ r.entry.description }}</span>
                  <span class="entry__meta">
                    {{ subtitle(r.entry) }} · {{ r.entry.date | day: 'short' }}
                    @if (r.item.status === 'failed') {
                      <span class="badge badge--danger" i18n="@@entries.pending.failed">non inviato</span>
                    } @else {
                      <span class="badge badge--warning" i18n="@@entries.pending.waiting">In attesa di invio</span>
                    }
                  </span>
                </span>
                <span class="entry__amounts">
                  <span class="entry__amount">{{ r.entry.totalCents | money: session.currency() }}</span>
                  @if (r.entry.originalCurrency) {
                    <span class="entry__original">{{ r.entry.originalTotalCents | money: r.entry.originalCurrency }}</span>
                  }
                  @if (impact(r.entry); as s) {
                    <span class="entry__mine" [class.is-positive]="s.positive">{{ s.text }}</span>
                  }
                </span>
              </a>
              @if (r.item.status === 'failed') {
                <p class="pending__error" role="alert"><app-icon name="alert" /> {{ r.item.error }}</p>
              }
              <div class="pending__actions">
                @if (r.sendAs; as sendAs) {
                  <button type="button" class="btn btn--small btn--ghost" (click)="sendAsMe(r.item)">{{ sendAs }}</button>
                } @else if (r.item.status === 'failed' && r.item.failure !== 'conflict') {
                  <button type="button" class="btn btn--small btn--ghost" (click)="retry(r.item)">{{ retryLabel(r.item) }}</button>
                }
                @if (r.item.failure !== 'conflict' && r.item.failure !== 'archived') {
                  <a class="btn btn--small btn--ghost" [routerLink]="['/movimenti/da-inviare', r.item.id]" i18n="@@entries.pending.edit">Correggi</a>
                }
                <button type="button" class="btn btn--small btn--danger-ghost" (click)="discard(r.item, r.entry)" i18n="@@entries.pending.discard">Scarta</button>
              </div>
            </li>
          }
        </ul>
      </section>
    }
  `,
})
export class PendingEntries {
  protected readonly session = inject(GroupSession);
  protected readonly outbox = inject(Outbox);
  private readonly confirm = inject(Confirm);
  private readonly toasts = inject(Toasts);
  protected readonly entryLook = entryLook;

  protected readonly rows = computed(() => {
    const members = this.session.members();
    return [...this.outbox.active()].reverse().map((item) => ({ item, entry: provisionalEntry(item, members), sendAs: this.sendAsLabel(item) }));
  });

  /** Spiega che non sono ancora nei saldi e, per chi ha scelto un nome, di quanto cambierà il suo saldo. */
  protected readonly note = computed(() => {
    const waiting = this.rows().some((r) => r.item.status === 'pending');
    const base = waiting
      ? $localize`:@@entries.pending.note:Salvati su questo dispositivo: partono da soli quando c'è la rete. Non sono ancora nei saldi.`
      : $localize`:@@entries.pending.noteFailed:Salvati solo su questo dispositivo: non sono stati inviati e non sono nei saldi. Scegli che cosa farne.`;
    const delta = pendingBalanceDelta(
      this.rows().map((r) => r.entry),
      this.session.memberId(),
    );
    if (!delta) return base;
    const amount = (delta > 0 ? '+' : '') + formatCents(delta, this.session.currency());
    return base + ' ' + $localize`:@@entries.pending.delta:Quando arriveranno il tuo saldo cambierà di ${amount}:amount:.`;
  });

  protected subtitle(e: ProvisionalEntry): string {
    if (e.type === 'transfer') return `${e.paidByName} → ${e.shares.map((s) => s.memberName).join(', ')}`;
    if (e.type === 'income') return $localize`:@@entries.list.receivedFrom:${entryTypeLabel('income')}:type: · ricevuta da ${e.paidByName}:payer:`;
    return $localize`:@@entries.list.paidBy:pagato da ${e.paidByName}:payer:`;
  }

  protected impact(e: ProvisionalEntry): { text: string; positive: boolean } | null {
    return pendingImpact(e, this.session.memberId(), this.session.currency());
  }

  protected openLabel(e: ProvisionalEntry): string {
    return $localize`:@@entries.pending.open.ariaLabel:${e.description}:description:, da inviare. Apri per correggere`;
  }

  protected retryLabel(item: PendingEntry): string {
    return item.failure === 'currency' ? $localize`:@@entries.pending.sendAnyway:Invia così` : $localize`:@@entries.pending.retry:Riprova`;
  }

  /**
   * Rifiutato perché il nome con cui è stato scritto è protetto altrove: riprovare com'è darebbe lo stesso
   * rifiuto, si propone di inviarlo con il nome che si usa adesso. '' se riprovare ha senso (la chiave c'è).
   */
  private sendAsLabel(item: PendingEntry): string {
    if (item.status !== 'failed' || item.failure !== 'member') return '';
    const author = this.session.members().find((m) => m.id === item.memberId);
    if (author && canUseMember(this.session.group(), author)) return '';
    const me = this.session.self();
    return me ? $localize`:@@entries.pending.sendAs:Invia come ${me.name}:name:` : $localize`:@@entries.pending.sendAsGuest:Invia senza nome`;
  }

  protected async sendAsMe(item: PendingEntry): Promise<void> {
    const { groupCurrency, request, names } = item;
    await this.outbox.edit(item.id, { memberId: this.session.memberId(), groupCurrency, request, names }).catch((e: unknown) => this.toasts.error(e));
  }

  protected async retry(item: PendingEntry): Promise<void> {
    await this.outbox.retry(item.id, this.session.currency()).catch((e: unknown) => this.toasts.error(e));
  }

  protected async discard(item: PendingEntry, e: ProvisionalEntry): Promise<void> {
    const ok = await this.confirm.ask({
      title: $localize`:@@entries.pending.discardConfirm.title:Scartare «${e.description}:description:»?`,
      message: item.sent
        ? $localize`:@@entries.pending.discardConfirm.sent:Un invio è partito senza risposta: il movimento potrebbe essere già arrivato al server. Scartandolo sparisce solo da questo dispositivo; se è arrivato, lo troverai nell'elenco.`
        : $localize`:@@entries.pending.discardConfirm.message:Il movimento non è ancora arrivato al server: scartandolo sparisce da questo dispositivo e non si può recuperare.`,
      confirmLabel: $localize`:@@entries.pending.discard:Scarta`,
      danger: true,
    });
    if (!ok) return;
    await this.outbox.discard(item.id).catch((err: unknown) => this.toasts.error(err));
  }
}
