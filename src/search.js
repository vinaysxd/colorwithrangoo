// Search over the published pages, in memory. The word lists to edit are in search-terms.js.
import { SYNONYMS, STOPWORDS } from './search-terms.js';

const IRREGULAR = {
  geese: 'goose', mice: 'mouse', men: 'man', women: 'woman', children: 'child', feet: 'foot', teeth: 'tooth',
  wolves: 'wolf', leaves: 'leaf', elves: 'elf', calves: 'calf', knives: 'knife', lives: 'life', loaves: 'loaf', oxen: 'ox',
};

// One word in its plain form: foxes -> fox, bunnies -> bunny, geese -> goose.
export function stem(w) {
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && /(ch|sh|x|z|ss)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

// "ph" sounds like "f", so elefant and elephant are the same word to the search.
const fold = w => w.replace(/ph/g, 'f');

// Lower case, no accents or punctuation, plural words made singular.
export function tokens(text) {
  return String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean).map(w => fold(stem(w)));
}

const STOP = new Set(STOPWORDS.flatMap(tokens));
const GROUPS = SYNONYMS.map(g => g.flatMap(tokens));
const GROUP_OF = new Map();
for (const g of GROUPS) for (const w of g) GROUP_OF.set(w, g);

// What a typed word may be: itself and its synonyms.
const variants = w => [...new Set(GROUP_OF.get(w) || [w])];

// The words of a search, each with the words that count as it. Words that say nothing are left out.
export function terms(query) {
  return tokens(query).filter(w => !STOP.has(w)).map(w => ({ word: w, variants: variants(w) }));
}

// True when a and b differ by at most one letter added, dropped, changed or swapped.
function oneEdit(a, b) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;                    // one letter changed
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2); // two swapped
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);       // one added or dropped
}

// docs: [{ id, date, fields: [[weight, text], ...] }] -> an index
export function buildIndex(docs) {
  return docs.map(d => {
    const words = new Map(); // word -> highest weight of the fields it is in
    for (const [weight, text] of d.fields) for (const w of tokens(text)) if (weight > (words.get(w) || 0)) words.set(w, weight);
    return { id: d.id, date: String(d.date || ''), words, list: [...words] };
  });
}

// How well one page answers one typed word: its best field weight, less for a misspelt match.
function wordScore(doc, term) {
  let best = 0;
  for (const v of term.variants) {
    const exact = doc.words.get(v);
    if (exact && exact > best) best = exact;
    if (v.length >= 5) for (const [w, weight] of doc.list) if (w.length >= 5 && weight * 0.6 > best && oneEdit(v, w)) best = weight * 0.6;
  }
  return best;
}

// { full: ids of pages that match every word, close: ids that match some }, best first, then newest.
export function search(index, query) {
  const wanted = terms(query);
  if (!wanted.length) return { full: [], close: [], terms: wanted };
  const scored = [];
  for (const doc of index) {
    const each = wanted.map(t => wordScore(doc, t));
    const hits = each.filter(Boolean).length;
    if (hits) scored.push({ id: doc.id, date: doc.date, hits, score: each.reduce((a, b) => a + b, 0) });
  }
  const order = (a, b) => b.score - a.score || b.date.localeCompare(a.date);
  return {
    full: scored.filter(s => s.hits === wanted.length).sort(order).map(s => s.id),
    close: scored.filter(s => s.hits < wanted.length).sort((a, b) => b.hits - a.hits || order(a, b)).map(s => s.id),
    terms: wanted,
  };
}

// True when every word of a name is one of the typed words (or a synonym of one).
export function nameMatches(name, wanted) {
  const words = tokens(name).filter(w => !STOP.has(w));
  return words.length > 0 && words.every(w => wanted.some(t => t.variants.includes(w)));
}
