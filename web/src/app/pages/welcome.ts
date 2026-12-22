import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Logo } from '../shared/logo';
import { PasteLink } from '../shared/paste-link';
import { ThemePicker } from '../shared/theme-picker';

@Component({
  selector: 'app-welcome',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Logo, PasteLink, ThemePicker, RouterLink],
  template: `
    <main class="center-page">
      <div class="hero">
        <app-logo />
        <h1 class="hero__title">PandaCount</h1>
        <p class="hero__lead" i18n="@@welcome.lead">Le spese del gruppo, divise senza pensieri.</p>
      </div>
      <section class="card stack">
        <h2 class="card__title" i18n="@@welcome.how.title">Come si entra</h2>
        <p i18n="@@welcome.how.text">
          Apri il <strong>link del gruppo</strong> che ti hanno mandato: l'indirizzo finisce con
          <code>/g#…</code>. Non servono account né password.
        </p>
        <p class="muted" i18n="@@welcome.how.storage">Il link resta salvato solo su questo dispositivo. Se hai più gruppi, li ritrovi tutti qui.</p>
      </section>
      <section class="card stack">
        <h2 class="card__title" i18n="@@welcome.paste.title">Hai già il link?</h2>
        <p class="muted" i18n="@@welcome.paste.text">
          Se usi PandaCount come app installata (per esempio su iPhone), il link aperto nel browser non arriva qui:
          copialo e incollalo.
        </p>
        <app-paste-link />
      </section>
      <div class="center-page__footer">
        <app-theme-picker />
        <a class="link-muted" routerLink="/admin" i18n="@@welcome.adminLink">Amministrazione</a>
      </div>
    </main>
  `,
})
export class WelcomePage {}
