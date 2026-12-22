import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../shared/icon';
import { Logo } from '../shared/logo';
import { PasteLink } from '../shared/paste-link';

/** Aggiungere un gruppo a quelli già salvati sul dispositivo, incollando il suo link. */
@Component({
  selector: 'app-add-group',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Logo, PasteLink, RouterLink],
  template: `
    <main class="center-page">
      <div class="hero"><app-logo /></div>
      <section class="card stack">
        <h1 class="card__title" i18n="@@addGroup.title">Aggiungi un gruppo</h1>
        <p class="muted" i18n="@@addGroup.text">
          Copia il link del gruppo dal messaggio in cui l'hai ricevuto e incollalo qui. I gruppi già salvati su questo dispositivo restano.
        </p>
        <app-paste-link />
      </section>
      <div class="center-page__footer">
        <a class="link-muted" routerLink="/" i18n="@@addGroup.back"><app-icon name="chevronLeft" /> Torna ai movimenti</a>
      </div>
    </main>
  `,
})
export class AddGroupPage {}
