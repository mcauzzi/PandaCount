import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router, RouterLink, Scroll } from '@angular/router';
import type { Entry, EntryType } from '../core/http/api';
import { hasOriginal } from '../core/domain/currency';
import { entryTypeLabel } from '../core/domain/format';
import { GroupSession } from '../core/group/session';
import { inputChecked, inputValue } from '../core/ui/ui';
import { Icon } from '../shared/icon';
import { InstallCard } from '../shared/install-card';
import { NewsBanner } from './news-banner';
import { NewsTag } from './news-tag';
import { DayPipe, MoneyPipe, MonthPipe } from '../shared/pipes';
import { selfImpact } from '../core/domain/impact';
import { entryLook } from './category-look';
import { EntryListState, groupByMonth } from './entry-list-state';
import { PendingEntries } from './pending-entries';

@Component({
  selector: 'app-entry-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Icon, MoneyPipe, MonthPipe, DayPipe, InstallCard, NewsBanner, NewsTag, PendingEntries],
  template: `
    <div class="page__head page__head--row page__head--wide">
      <h1 class="page__title" i18n="@@entries.list.title">Movimenti</h1>
      <!-- Su schermi larghi; sul telefono c'è il pulsante flottante in fondo. -->
      @if (!session.readOnly()) {
        <a class="btn btn--primary" routerLink="/movimenti/nuovo" i18n="@@entries.list.newWide"><app-icon name="plus" /> Nuovo movimento</a>
      }
    </div>
    <app-install-card />
    <app-news-banner />
    @if (selfBalance(); as b) {
      <a class="summary" routerLink="/saldi" [class.summary--positive]="b.balanceCents > 0" [class.summary--negative]="b.balanceCents < 0">
        <span class="summary__label" i18n="@@entries.list.balance.label">Il tuo saldo</span>
        <span class="summary__amount">{{ b.balanceCents | money: session.currency() : true }}</span>
        <span class="summary__hint">{{ balanceHint(b.balanceCents) }}</span>
        <app-icon name="chevronRight" />
      </a>
    }

    <app-pending-entries />

    <div class="toolbar">
      <label class="search">
        <app-icon name="search" />
        <span class="visually-hidden" i18n="@@entries.list.search.label">Cerca nei movimenti</span>
        <input
          class="search__input"
          type="search"
          placeholder="Cerca"
          i18n-placeholder="@@entries.list.search.placeholder"
          enterkeyhint="search"
          [value]="state.q()"
          (input)="setQuery(value($event))"
        />
      </label>
      <button
        type="button"
        class="btn btn--ghost btn--icon-text"
        [attr.aria-expanded]="state.filtersOpen()"
        aria-controls="filtri"
        (click)="state.filtersOpen.set(!state.filtersOpen())"
      >
        <app-icon name="filter" />
        <span i18n="@@entries.list.filters.button">Filtri</span>
        @if (state.activeFilters()) {
          <span class="badge badge--primary">{{ state.activeFilters() }}</span>
        }
      </button>
    </div>

    @if (state.filtersOpen()) {
      <section id="filtri" class="card filters" aria-label="Filtri" i18n-aria-label="@@entries.list.filters.ariaLabel">
        <label class="field">
          <span class="field__label" i18n="@@entries.list.filters.member">Membro</span>
          <select class="input" [value]="state.memberId()" (change)="state.memberId.set(value($event))">
            <option value="" i18n="@@entries.list.filters.all">Tutti</option>
            @for (m of session.members(); track m.id) {
              <option [value]="m.id" [selected]="m.id === state.memberId()">{{ m.name }}</option>
            }
          </select>
        </label>
        <label class="field">
          <span class="field__label" i18n="@@entries.list.filters.type">Tipo</span>
          <select class="input" [value]="state.type()" (change)="state.type.set(asType(value($event)))">
            <option value="" i18n="@@entries.list.filters.all">Tutti</option>
            <option value="expense" [selected]="state.type() === 'expense'" i18n="@@entries.list.filters.expenses">Spese</option>
            <option value="transfer" [selected]="state.type() === 'transfer'" i18n="@@entries.list.filters.transfers">Rimborsi</option>
            <option value="income" [selected]="state.type() === 'income'" i18n="@@entries.list.filters.incomes">Entrate</option>
          </select>
        </label>
        <label class="field">
          <span class="field__label" i18n="@@entries.list.filters.from">Dal</span>
          <input class="input" type="date" [value]="state.from()" (change)="state.from.set(value($event))" />
        </label>
        <label class="field">
          <span class="field__label" i18n="@@entries.list.filters.to">Al</span>
          <input class="input" type="date" [value]="state.to()" (change)="state.to.set(value($event))" />
        </label>
        <label class="check">
          <input type="checkbox" [checked]="state.includeDeleted()" (change)="state.includeDeleted.set(checked($event))" />
          <span i18n="@@entries.list.filters.includeDeleted">Mostra anche gli eliminati</span>
        </label>
        <button type="button" class="btn btn--ghost btn--small" (click)="state.resetFilters()" i18n="@@entries.list.filters.reset">Azzera filtri</button>
      </section>
    }

    @if (state.error()) {
      <div class="card stack" role="alert">
        <p>{{ state.error() }}</p>
        <button type="button" class="btn btn--ghost" (click)="state.refresh()" i18n="@@entries.list.retry">Riprova</button>
      </div>
    }

    @if (state.loaded() && !state.entries().length && !state.error()) {
      <div class="empty">
        <app-icon name="receipt" />
        @if (state.activeFilters() || state.q()) {
          <p i18n="@@entries.list.noResults">Nessun movimento corrisponde alla ricerca.</p>
        } @else {
          <p i18n="@@entries.list.empty">Non ci sono ancora movimenti.</p>
          @if (!session.readOnly()) {
            <p class="muted" i18n="@@entries.list.emptyHint">Aggiungi la prima spesa con il pulsante <strong>+</strong>, oppure importa da Tricount.</p>
            <div class="empty__actions">
              @if (session.activeMembers().length === 1) {
                <a class="btn btn--ghost" routerLink="/membri" i18n="@@entries.list.emptyMembers"><app-icon name="group" /> Aggiungi gli altri</a>
                <a class="btn btn--ghost" routerLink="/gruppo" i18n="@@entries.list.emptyInvite"><app-icon name="share" /> Invita con il link</a>
              }
              <a class="btn btn--ghost" routerLink="/importa" i18n="@@entries.list.emptyImport"><app-icon name="upload" /> Importa da Tricount</a>
            </div>
          }
        }
      </div>
    }

    @for (g of months(); track g.month) {
      <section class="month" [attr.aria-labelledby]="'m-' + g.month">
        <h2 class="month__head" [id]="'m-' + g.month">
          <span>{{ g.month | month }}</span>
          @if (g.expensesCents) {
            <span class="month__total" i18n="@@entries.list.monthExpenses">spese {{ g.expensesCents | money: session.currency() }}</span>
          }
        </h2>
        <ul class="entries">
          @for (e of g.entries; track e.id) {
            <li>
              <a class="entry" [routerLink]="['/movimenti', e.id]" [class.entry--deleted]="!!e.deletedAt">
                @let look = entryLook(e);
                <span [class]="look.css"><app-icon [name]="look.icon" /></span>
                <span class="entry__body">
                  <span class="entry__title">{{ e.description }}</span>
                  <span class="entry__meta">
                    <app-news-tag [entryId]="e.id" />
                    {{ subtitle(e) }} · {{ e.date | day: 'short' }}
                    @if (e.deletedAt) {
                      · <span class="badge badge--danger" i18n="@@entries.list.deleted">eliminato</span>
                    }
                  </span>
                </span>
                <span class="entry__amounts">
                  <span class="entry__amount">{{ e.totalCents | money: session.currency() }}</span>
                  @if (hasOriginal(e)) {
                    <span class="entry__original">{{ e.originalTotalCents | money: e.originalCurrency }}</span>
                  }
                  @if (selfImpact(e); as s) {
                    <span class="entry__mine" [class.is-positive]="s.positive">{{ s.text }}</span>
                  }
                </span>
              </a>
            </li>
          }
        </ul>
      </section>
    }

    @if (state.hasMore()) {
      <button type="button" class="btn btn--ghost btn--block" [disabled]="state.loading()" (click)="state.more()">
        {{ loadMoreLabel() }}
      </button>
    }
    @if (state.loading() && !state.entries().length) {
      <p class="muted center" role="status" i18n="@@entries.list.loading">Caricamento…</p>
    }

    <!-- Anche senza rete: il movimento nuovo va tra quelli da inviare. -->
    @if (!session.readOnly()) {
      <a class="fab" routerLink="/movimenti/nuovo" aria-label="Nuovo movimento" i18n-aria-label="@@entries.list.new.ariaLabel">
        <app-icon name="plus" />
        <span class="fab__label" i18n="@@entries.list.new.label">Nuovo</span>
      </a>
    }
  `,
})
export class EntryListPage {
  protected readonly session = inject(GroupSession);
  /** Ricerca, filtri e movimenti caricati: restano com'erano quando si torna qui da un movimento. */
  protected readonly state = inject(EntryListState);
  protected readonly value = inputValue;
  protected readonly checked = inputChecked;
  protected readonly hasOriginal = hasOriginal;
  protected readonly entryLook = entryLook;
  private debounce: ReturnType<typeof setTimeout> | undefined;

  protected readonly selfBalance = computed(() => {
    const id = this.session.memberId();
    return id ? (this.state.balances().find((b) => b.memberId === id) ?? null) : null;
  });
  protected readonly months = computed(() => groupByMonth(this.state.entries(), this.state.monthlyTotals()));

  constructor() {
    effect(() => {
      // Ricarica quando cambiano filtri, gruppo o dati.
      const groupId = this.session.group()?.groupId ?? '';
      this.session.version();
      this.state.filters();
      untracked(() => {
        this.state.useGroup(groupId);
        void this.state.refresh();
      });
    });
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe((e) => {
        if (e instanceof NavigationStart) this.state.scrollY = returnsHere(e.url) ? window.scrollY : 0;
        // Dopo il router, che porta la pagina in cima.
        else if (e instanceof Scroll && this.state.scrollY) {
          const y = this.state.scrollY;
          this.state.scrollY = 0;
          setTimeout(() => window.scrollTo(0, y));
        }
      });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.debounce);
      this.applyQuery();
    });
  }

  protected setQuery(v: string): void {
    this.state.q.set(v);
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => this.applyQuery(), 250);
  }

  private applyQuery(): void {
    this.state.appliedQ.set(this.state.q().trim());
  }

  protected asType(v: string): EntryType | '' {
    return v === 'expense' || v === 'transfer' || v === 'income' ? v : '';
  }

  protected subtitle(e: Entry): string {
    const me = this.session.memberId();
    const you = $localize`:@@entries.list.youObject:te`;
    const payer = e.paidById === me ? you : e.paidByName;
    if (e.type === 'transfer') {
      const from = e.paidById === me ? $localize`:@@entries.list.youSubject:tu` : e.paidByName;
      const to = e.shares.map((s) => (s.memberId === me ? you : s.memberName)).join(', ');
      return `${from} → ${to}`;
    }
    if (e.type === 'income') return $localize`:@@entries.list.receivedFrom:${entryTypeLabel('income')}:type: · ricevuta da ${payer}:payer:`;
    return $localize`:@@entries.list.paidBy:pagato da ${payer}:payer:`;
  }

  protected balanceHint(cents: number): string {
    if (cents > 0) return $localize`:@@entries.list.balance.owed:ti devono`;
    if (cents < 0) return $localize`:@@entries.list.balance.owe:devi dare`;
    return $localize`:@@entries.list.balance.even:sei in pari`;
  }

  protected loadMoreLabel(): string {
    return this.state.loading() ? $localize`:@@entries.list.loading:Caricamento…` : $localize`:@@entries.list.loadMore:Carica altri`;
  }

  /** Effetto del movimento sul proprio saldo, per la colonna di destra. */
  protected selfImpact(e: Entry): { text: string; positive: boolean } | null {
    return selfImpact(e, this.session.memberId(), this.session.currency());
  }
}

/** Pagine da cui si torna all'elenco nello stesso punto: quelle di un movimento, ma non il movimento nuovo. */
function returnsHere(url: string): boolean {
  return url.startsWith('/movimenti/') && !url.startsWith('/movimenti/nuovo');
}
