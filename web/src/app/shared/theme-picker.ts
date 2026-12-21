import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { type ThemeChoice, ThemeService } from '../core/ui/theme';
import { Icon, type IconName } from './icon';
import { Radio } from './radio';

@Component({
  selector: 'app-theme-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Radio],
  template: `
    <div class="segmented" role="radiogroup" aria-label="Tema" i18n-aria-label="@@shared.theme.ariaLabel">
      @for (o of options; track o.value) {
        <button
          type="button"
          class="segmented__item"
          [appRadio]="theme.choice() === o.value"
          (click)="theme.set(o.value)"
        >
          <app-icon [name]="o.icon" />
          <span>{{ o.label }}</span>
        </button>
      }
    </div>
  `,
})
export class ThemePicker {
  protected readonly theme = inject(ThemeService);
  protected readonly options: { value: ThemeChoice; label: string; icon: IconName }[] = [
    { value: 'system', label: $localize`:@@shared.theme.system:Sistema`, icon: 'monitor' },
    { value: 'light', label: $localize`:@@shared.theme.light:Chiaro`, icon: 'sun' },
    { value: 'dark', label: $localize`:@@shared.theme.dark:Scuro`, icon: 'moon' },
  ];
}
