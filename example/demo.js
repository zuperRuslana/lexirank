// Runnable demo — `npm run demo` (or `node example/demo.js`).
//
// Shows lexirank picking relevant services for a few customer messages,
// then formatting them for an LLM prompt — the exact job it does in production,
// but with the data passed in by hand instead of from a database.

import { selectRelevant } from '../src/index.js';

// Your knowledge base — from a DB, a JSON file, anywhere. lexirank doesn't care.
const services = [
  { id: 1, text: 'HydraFacial', category: 'Facials', keywords: ['glow', 'face', 'skin', 'pores', 'hydration'], meta: { price: '$180', duration: '50 min' } },
  { id: 2, text: 'Dermaplaning', category: 'Facials', keywords: ['exfoliation', 'peach fuzz', 'smooth', 'skin'], meta: { price: '$120', duration: '30 min' } },
  { id: 3, text: 'Balayage', category: 'Hair', keywords: ['color', 'highlights', 'blonde', 'sun-kissed'], meta: { price: '$250', duration: '3 hr' } },
  { id: 4, text: 'Haircut & Style', category: 'Hair', keywords: ['trim', 'blowout', 'style'], meta: { price: '$65', duration: '45 min' } },
  { id: 5, text: 'Classic Lash Set', category: 'Lashes', keywords: ['eyelash', 'extensions', 'volume'], meta: { price: '$140', duration: '2 hr' } },
];

// Turn ranked items into a prompt block. This lives in YOUR app, not lexirank —
// the library returns data, you decide the wording.
function formatForPrompt(results) {
  if (results.length === 0) return '(no relevant services found)';
  const byCategory = {};
  for (const { item } of results) (byCategory[item.category] ||= []).push(item);
  return Object.entries(byCategory)
    .map(([cat, items]) =>
      `${cat}: ` + items.map((s) => `${s.text} — ${s.meta.price}`).join(', '))
    .join('\n');
}

function demo(label, query, opts) {
  const results = selectRelevant(query, services, opts);
  console.log(`\n💬 "${query}"`);
  console.log(`   branch: ${results.length ? (results[0].score ? 'scored' : 'fallback') : 'empty'}`);
  console.log(formatForPrompt(results).split('\n').map((l) => '   ' + l).join('\n'));
}

console.log('=== lexirank demo ===');

// 1. Direct keyword hit
demo('direct', 'my skin looks dull, want that glow back');

// 2. Broad "list everything" query → falls back to the catalog
demo('broad', 'what services do you offer?', { broadLimit: 3 });

// 3. Follow-up that only makes sense with conversation history
demo('followup', 'how much is that?', {
  history: ['Do you do balayage?', 'Yes, we specialize in it!'],
});

// 4. Off-topic → nothing selected (your app can then use a fallback)
demo('miss', 'do you sell parking permits?');

// 5. Hybrid mode — semantic match with no shared words.
//    In real life these vectors come from an embedding model YOU call; here
//    they're hand-rolled 2-D vectors ([facial-ish, hair-ish]) to show the wiring.
const vectorized = [
  { ...services[0], vector: [1, 0] },   // HydraFacial  → facial axis
  { ...services[3], vector: [0, 1] },   // Haircut      → hair axis
];
const hybrid = selectRelevant('something for my complexion', vectorized, {
  queryVector: [1, 0],                  // "complexion" embeds near facials
  semanticWeight: 5,
});
console.log('\n💬 "something for my complexion"  (hybrid: no shared words)');
console.log(`   → ${hybrid.map((r) => `${r.item.text} (score ${r.score})`).join(', ')}`);

// 6. Stopwords — keep common words from inflating scores.
import { DEFAULT_STOPWORDS } from '../src/index.js';
const noisy = selectRelevant('what do you have for the skin', services, {
  stopwords: DEFAULT_STOPWORDS,
});
console.log('\n💬 "what do you have for the skin"  (stopwords filtered)');
console.log(`   → ${noisy.map((r) => `${r.item.text} [${r.matched.join(',')}]`).join(', ')}`);

console.log('\nDone. Edit example/demo.js and re-run to experiment.\n');
