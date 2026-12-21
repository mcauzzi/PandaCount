/**
 * Esegue una richiesta e la interrompe dopo `ms`: con una rete che c'è ma non risponde il browser aspetterebbe
 * minuti. L'interruzione vale come un errore di rete (la richiesta potrebbe comunque essere arrivata al server).
 */
export async function withTimeout<T>(ms: number, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await call(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
