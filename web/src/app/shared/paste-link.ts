import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { PENDING_LINK } from '../app.config';
import { parsePastedLink } from '../core/group/link';
import { inputValue } from '../core/ui/ui';
import { Icon } from './icon';

/**
 * Campo per incollare il link di un gruppo (o il link personale). Serve soprattutto nell'app installata su
 * iPhone, dove un link aperto da un messaggio finisce nel browser e non qui: per questo c'è nella pagina
 * iniziale, in «Aggiungi un gruppo» e quando il link salvato non vale più.
 */
@Component({
  selector: 'app-paste-link',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    <form class="form" novalidate (submit)="open($event)">
      <label class="field">
        <span class="field__label" i18n="@@welcome.paste.label">Incolla il link del gruppo</span>
        <input
          class="input"
          type="text"
          inputmode="url"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="https://…/g#…"
          [value]="text()"
          (input)="text.set(value($event)); error.set('')"
          [attr.aria-invalid]="!!error()"
          aria-describedby="paste-help"
        />
        <span id="paste-help" class="field__help" [class.field__help--error]="!!error()">
          {{ error() || pasteHelp }}
        </span>
      </label>
      <button type="submit" class="btn btn--primary" i18n="@@welcome.paste.submit">Apri il gruppo <app-icon name="arrowRight" /></button>
    </form>
  `,
})
export class PasteLink {
  private readonly pending = inject(PENDING_LINK);
  private readonly router = inject(Router);
  protected readonly text = signal('');
  protected readonly error = signal('');
  protected readonly value = inputValue;
  protected readonly pasteHelp = $localize`:@@welcome.paste.help:L'indirizzo intero o solo la parte dopo il #. Va bene anche il tuo link personale.`;

  /** Il token passa dalla memoria (PendingLink) alla pagina /g, che lo verifica: mai in un URL. */
  protected open(e: Event): void {
    e.preventDefault();
    const link = parsePastedLink(this.text());
    if (!link) {
      this.error.set($localize`:@@welcome.paste.empty:Incolla il link del gruppo.`);
      return;
    }
    if (!link.token) {
      this.error.set(
        $localize`:@@welcome.paste.notALink:Questo non sembra un link di PandaCount: deve finire con /g# seguito da una lunga sequenza di caratteri.`,
      );
      return;
    }
    this.text.set('');
    this.pending.put(link);
    void this.router.navigateByUrl('/g');
  }
}
