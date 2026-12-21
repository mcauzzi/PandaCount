import { TestBed } from '@angular/core/testing';
import { SwUpdate } from '@angular/service-worker';
import { EMPTY } from 'rxjs';
import { Confirm } from '../ui/ui';
import { UnsavedChanges } from '../ui/unsaved';
import { AppUpdate } from './app-update';

describe('AppUpdate: «Ricarica»', () => {
  it('con un form da salvare chiede prima conferma', async () => {
    TestBed.configureTestingModule({
      providers: [{ provide: SwUpdate, useValue: { isEnabled: false, versionUpdates: EMPTY, unrecoverable: EMPTY } }],
    });
    const update = TestBed.inject(AppUpdate);
    const reload = vi.spyOn(update as unknown as { reloadPage(): void }, 'reloadPage').mockImplementation(() => undefined);
    let dirty = true;
    TestBed.runInInjectionContext(() => TestBed.inject(UnsavedChanges).watch({ dirty: () => dirty }));

    const kept = update.reload();
    TestBed.inject(Confirm).close(false);
    await kept;
    expect(reload).not.toHaveBeenCalled();

    dirty = false;
    await update.reload();
    expect(reload).toHaveBeenCalledOnce();
  });
});
