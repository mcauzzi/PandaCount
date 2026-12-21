import type { Entry } from '../core/http/api';
import type { IconName, IconPaths } from '../shared/icon';

// Icona e tinta delle spese secondo la categoria. La categoria è un testo libero (o il codice di Tricount, es.
// FOOD_AND_DRINK): si riconosce dalle parole più comuni, il resto ha lo scontrino. Le icone stanno qui e non in
// shared/icon.ts perché servono solo nell'elenco, che si scarica a parte.

interface Look {
  /** Parole all'inizio di una parola della categoria, senza accenti. */
  words: RegExp;
  icon: IconPaths;
  /** Tinta: una di quelle degli avatar (theme.css), con contrasto verificato nei due temi. */
  tint: number;
}

const words = (list: string) => new RegExp(`(^|[^a-z])(${list})`);

/** In ordine: vale la prima che corrisponde («spesa medica» è salute, non supermercato). */
const LOOKS: readonly Look[] = [
  { words: words('salut|medic|farmac|dentist|ospedal|visit[ae] medic|health|insur|assicuraz'), icon: ['M12 20s-8-4.7-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.3 12 20 12 20', 'M12 10v5', 'M9.5 12.5h5'], tint: 6 },
  { words: words('supermerc|spesa|alimentar|grocer|mercat'), icon: ['M3 4h2.5l2 11h10l2-8H6.2', 'M9 19.5h.01', 'M16.5 19.5h.01'], tint: 0 },
  { words: words('cib|ristor|pranz|cen[ae]|colazion|aperitiv|pizz|bar($|[^a-z])|caff|bevand|birr|food|drink|restaur|gelat|spuntin'), icon: ['M7 3v7', 'M4 3v4a3 3 0 0 0 6 0V3', 'M7 10v11', 'M17 21v-7', 'M17 14c-2 0-3-2-3-5s1-6 3-6z'], tint: 2 },
  { words: words('trasport|auto($|[^a-z])|benzin|carburant|gasolio|taxi|tren|bus|autobus|metro|parchegg|pedagg|autostrad|traghett|noleggi|transport|car($|[^a-z])|fuel'), icon: ['M4 16v-4l2-6h12l2 6v4z', 'M4 12h16', 'M7 16v3', 'M17 16v3', 'M7.5 14h.01', 'M16.5 14h.01'], tint: 1 },
  { words: words('viagg|vol[oi]|aere|vacanz|travel|flight|trip|gite?|escursion'), icon: ['M21 3L3 10.5l6.5 3L13 20z', 'M21 3L9.5 13.5'], tint: 5 },
  { words: words('allogg|hotel|albergh|casa|affitt|appartament|campegg|bollett|luce|gas($|[^a-z])|acqua|internet|utenz|mutuo|condomin|accommod|rent|util|home'), icon: ['M3 11l9-7l9 7', 'M5.5 9.5V20h13V9.5', 'M10 20v-6h4v6'], tint: 4 },
  { words: words('svag|divertiment|cinema|concert|museo|musei|sport|spiaggi|bigliett|giochi|gioco|teatr|event|festa|entertain|leisure|fun($|[^a-z])'), icon: ['M4 7h16v3.5a1.5 1.5 0 0 0 0 3V17H4v-3.5a1.5 1.5 0 0 0 0-3z', 'M14 7.5v9'], tint: 3 },
  { words: words('shopping|vestit|abbigliament|acquist|regal|gift|clothes'), icon: ['M5 8h14l1 12H4z', 'M9 11V7a3 3 0 0 1 6 0v4'], tint: 6 },
];

export interface EntryLook {
  icon: IconName | IconPaths;
  /** Classi del riquadro dell'icona. */
  css: string;
}

function lookOf(category: string): Look | undefined {
  const text = category
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return LOOKS.find((l) => l.words.test(text));
}

/** Icona di un movimento nell'elenco: rimborsi ed entrate hanno la loro, le spese quella della categoria. */
export function entryLook(e: Pick<Entry, 'type'> & { category?: string | null }): EntryLook {
  if (e.type !== 'expense') return { icon: e.type, css: `entry__icon entry__icon--${e.type}` };
  const look = e.category ? lookOf(e.category) : undefined;
  return look ? { icon: look.icon, css: `entry__icon avatar--${look.tint}` } : { icon: 'receipt', css: 'entry__icon' };
}
