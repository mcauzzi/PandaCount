import { Injectable, computed, signal } from '@angular/core';

/** Ogni quanto si riprova da soli quando il server non risponde ma il browser si crede in rete. */
const RETRY_MS = 30_000;
/** Tornando in primo piano si aggiorna se l'ultimo aggiornamento è più vecchio di così. */
export const STALE_AFTER_MS = 90_000;

/**
 * Stato della rete. `navigator.onLine` da solo non basta (resta true con il Wi-Fi senza Internet o con il
 * server spento): conta anche l'esito dell'ultima chiamata all'API, segnalato dal client (`GroupApi`).
 */
@Injectable({ providedIn: 'root' })
export class Connectivity {
  private readonly browserOnline = signal(typeof navigator === 'undefined' || navigator.onLine !== false);
  /** L'ultima chiamata all'API non è arrivata al server. */
  private readonly unreachable = signal(false);

  readonly offline = computed(() => !this.browserOnline() || this.unreachable());
  /** Incrementato quando conviene riprovare: rete tornata, scheda di nuovo visibile, richiesta dell'utente. */
  readonly retry = signal(0);

  /** Ultima volta che i dati sono stati aggiornati, o che si è chiesto di farlo. */
  private refreshedAt = Date.now();

  constructor() {
    if (typeof window === 'undefined') return;
    window.addEventListener('online', () => {
      this.browserOnline.set(true);
      this.unreachable.set(false);
      this.askRetry();
    });
    window.addEventListener('offline', () => this.browserOnline.set(false));
    document.addEventListener('visibilitychange', () => {
      this.retryIfOffline();
      this.refreshIfStale();
    });
    setInterval(() => this.retryIfOffline(), RETRY_MS);
  }

  /** Una risposta del server è arrivata (qualunque stato HTTP). */
  reached(): void {
    this.unreachable.set(false);
    this.browserOnline.set(true);
  }

  /** La richiesta non è arrivata al server (errore di rete). */
  failed(): void {
    this.unreachable.set(true);
  }

  /** I dati del gruppo sono appena stati riletti dal server (OfflineSync). */
  refreshed(): void {
    this.refreshedAt = Date.now();
  }

  askRetry(): void {
    this.refreshedAt = Date.now();
    this.retry.update((n) => n + 1);
  }

  /** L'app torna in primo piano dopo un po' (telefono in tasca): si vedano subito le modifiche degli altri. */
  private refreshIfStale(): void {
    if (document.visibilityState === 'visible' && !this.offline() && Date.now() - this.refreshedAt > STALE_AFTER_MS) this.askRetry();
  }

  private retryIfOffline(): void {
    // Senza rete secondo il browser non si prova: all'evento `online` si riparte da soli.
    if (this.unreachable() && this.browserOnline() && document.visibilityState === 'visible') this.askRetry();
  }
}
