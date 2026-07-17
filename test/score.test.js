import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreItem, selectRelevant, createSelector, DEFAULT_STOPWORDS } from '../src/index.js';

const facial = { id: 1, text: 'HydraFacial', category: 'facials', keywords: ['glow', 'face', 'skin'] };
const balayage = { id: 2, text: 'Balayage', category: 'hair', keywords: ['color', 'highlights', 'blonde'] };
const haircut = { id: 3, text: 'Haircut', category: 'hair', keywords: ['trim', 'style'] };

const catalog = [facial, balayage, haircut];

// ---------- scoreItem: the core ----------

test('scores a direct text match', () => {
  // matchMode 'word' isolates the text hit from the incidental 'hair' in 'haircut'
  const r = scoreItem('I want a haircut', haircut, { matchMode: 'word' });
  assert.equal(r.score, 2);           // text weight = 2
  assert.deepEqual(r.matched, ['haircut']);
});

test('scores keyword (synonym) matches — the whole point of tags', () => {
  const r = scoreItem('my skin needs a glow', facial);
  assert.equal(r.score, 4);           // 'skin' + 'glow', keyword weight 2 each
  assert.deepEqual(r.matched.sort(), ['glow', 'skin']);
});

test('scores category matches', () => {
  const r = scoreItem('anything for hair?', balayage);
  assert.equal(r.score, 2);
  assert.deepEqual(r.matched, ['hair']);
});

test('no overlap => zero score, no matches', () => {
  const r = scoreItem('do you sell umbrellas', facial);
  assert.equal(r.score, 0);
  assert.deepEqual(r.matched, []);
});

test('ignores words shorter than minWordLength', () => {
  // 'to' (2 chars) must not match even though it appears in 'tone'
  const item = { id: 9, text: 'to', keywords: [] };
  const r = scoreItem('I want tone', item, { minWordLength: 3 });
  assert.equal(r.score, 0);
});

test('respects custom per-field weights', () => {
  // matchMode 'word' so category 'hair' doesn't substring-match inside 'haircut'
  const r = scoreItem('haircut', haircut, { weights: { text: 5 }, matchMode: 'word' });
  assert.equal(r.score, 5);
});

test('weight 0 disables a field', () => {
  const r = scoreItem('glow', facial, { weights: { keyword: 0 } });
  assert.equal(r.score, 0);
});

test("matchMode 'word' avoids substring false positives", () => {
  const art = { id: 7, text: 'art', keywords: [] };
  assert.equal(scoreItem('when do you start', art, { matchMode: 'substring' }).score, 2); // 'art' in 'start'
  assert.equal(scoreItem('when do you start', art, { matchMode: 'word' }).score, 0);
});

test('pluggable scorer overrides field scoring', () => {
  const r = scoreItem('whatever', facial, { scorer: (q) => (q.includes('whatever') ? 42 : 0) });
  assert.equal(r.score, 42);
});

test('scorer receives the item, so it can rank a list', () => {
  const out = selectRelevant('q', catalog, {
    scorer: (_q, item) => (item.id === 2 ? 9 : 2),
  });
  assert.equal(out[0].item.id, 2);       // Balayage wins via per-item score
  assert.equal(out[0].score, 9);
  assert.equal(out.length, 3);
});

test('scorer composes with hybrid semantic scoring', () => {
  const item = { id: 40, text: 'x', vector: [1, 0] };
  const r = scoreItem('y', item, { scorer: () => 1, queryVector: [1, 0], semanticWeight: 4 });
  assert.equal(r.score, 5);              // 1 (scorer) + 4 (cosine=1 × weight)
});

// ---------- unicode & regex safety ----------

test("matchMode 'word' handles accented words (café)", () => {
  const item = { id: 41, text: 'café', keywords: [] };
  assert.equal(scoreItem('i love café today', item, { matchMode: 'word' }).score, 2);
  assert.equal(scoreItem('i love cafés today', item, { matchMode: 'word' }).score, 0); // still bounded
});

test('regex metacharacters in item.text are escaped', () => {
  const item = { id: 42, text: 'wash + blow-dry (deluxe)', keywords: [] };
  // must not throw, and word-boundary follow-up recall must literal-match
  const out = selectRelevant('how much is it', [item], {
    history: ['do you offer wash + blow-dry (deluxe)?'],
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].item.id, 42);
});

test('minWordLength 0 with padded fields does not universal-match', () => {
  const item = { id: 43, text: ' mystery ', keywords: [] };
  const r = scoreItem('completely unrelated query', item, { minWordLength: 0 });
  assert.equal(r.score, 0);              // empty token must not count
});

test('short item text (< 3 chars) is still recallable from history', () => {
  const item = { id: 44, text: 'IV', keywords: [] };  // e.g. "IV" therapy
  const out = selectRelevant('how much is it', [item], { history: ['do you do IV?'] });
  assert.equal(out.length, 1);           // original had no length gate — fidelity kept
});

// ---------- F: stopwords + dedupe ----------

test('stopwords are ignored when scoring', () => {
  const item = { id: 20, text: 'the glow facial', keywords: [] };
  // 'the' is a stopword; only 'glow' and 'facial' should be eligible
  const withStop = scoreItem('the weather is nice', item, { stopwords: ['the'] });
  assert.equal(withStop.score, 0);       // 'the' no longer matches
  const withoutStop = scoreItem('the weather is nice', item);
  assert.equal(withoutStop.score, 2);    // 'the' matches without stopwords
});

test('DEFAULT_STOPWORDS is an opt-in list', () => {
  assert.ok(Array.isArray(DEFAULT_STOPWORDS) && DEFAULT_STOPWORDS.includes('the'));
  const item = { id: 21, text: 'the color and the highlights', keywords: [] };
  const r = scoreItem('the and', item, { stopwords: DEFAULT_STOPWORDS });
  assert.equal(r.score, 0);
});

test('stopwords are case-insensitive (caller list may be mixed-case)', () => {
  const item = { id: 23, text: 'the glow', keywords: [] };
  const r = scoreItem('the weather', item, { stopwords: ['The'] });
  assert.equal(r.score, 0);              // 'The' must still filter lowercase 'the'
});

test('DEFAULT_STOPWORDS is frozen', () => {
  assert.ok(Object.isFrozen(DEFAULT_STOPWORDS));
});

test('dedupe counts each distinct word once per field', () => {
  const item = { id: 22, text: 'balayage balayage balayage', keywords: [] };
  assert.equal(scoreItem('balayage', item).score, 6);                  // 3 occurrences × 2
  assert.equal(scoreItem('balayage', item, { dedupe: true }).score, 2); // counted once
});

// ---------- D: hybrid semantic scoring ----------

test('hybrid mode adds cosine similarity when vectors are present', () => {
  const item = { id: 30, text: 'unrelated words', vector: [1, 0, 0] };
  // No lexical overlap, but a perfect semantic match → semanticWeight points
  const r = scoreItem('cardiac heart', item, { queryVector: [1, 0, 0] });
  assert.equal(r.score, 4);              // default semanticWeight
});

test('semanticWeight scales the semantic contribution', () => {
  const item = { id: 31, text: 'x', vector: [0, 1] };
  const r = scoreItem('y', item, { queryVector: [0, 1], semanticWeight: 10 });
  assert.equal(Math.round(r.score), 10);
});

test('semantic contribution is skipped when a vector is missing or mismatched', () => {
  const noVec = { id: 32, text: 'x' };
  assert.equal(scoreItem('y', noVec, { queryVector: [1, 0] }).score, 0);
  const badLen = { id: 33, text: 'x', vector: [1, 0, 0] };
  assert.equal(scoreItem('y', badLen, { queryVector: [1, 0] }).score, 0);
});

test('hybrid: a semantic-only match can clear minScore and rank', () => {
  const items = [
    { id: 1, text: 'apples', vector: [1, 0] },
    { id: 2, text: 'oranges', vector: [0, 1] },
  ];
  const out = selectRelevant('citrus fruit', items, { queryVector: [0, 1] });
  assert.equal(out.length, 1);
  assert.equal(out[0].item.id, 2);       // oranges, via semantics alone
});

// ---------- selectRelevant: orchestration ----------

test('returns scored matches sorted by score, respecting limit', () => {
  const out = selectRelevant('hair haircut', catalog, { limit: 2 });
  assert.equal(out.length, 2);
  assert.equal(out[0].item.id, 3);    // haircut: text 'haircut' + category 'hair' = 4
  assert.ok(out[0].score >= out[1].score);
});

test('minScore threshold is exclusive', () => {
  // one weak category hit = score 2; minScore 2 should drop it
  assert.equal(selectRelevant('hair', catalog, { minScore: 2 }).length, 0);
  assert.equal(selectRelevant('hair', catalog, { minScore: 1 }).length, 2);
});

test('broad query falls back to first N items when nothing scores', () => {
  const out = selectRelevant('what services do you offer', catalog, { broadLimit: 3 });
  assert.equal(out.length, 3);
  assert.equal(out[0].item.id, 1);
});

test('follow-up query recalls items mentioned in history', () => {
  const history = ['Do you do balayage?', 'Yes we do!'];
  const out = selectRelevant('how much is it', catalog, { history });
  assert.equal(out.length, 1);
  assert.equal(out[0].item.id, 2);    // Balayage, from history
});

test('follow-up with empty history returns nothing', () => {
  assert.deepEqual(selectRelevant('how much is it', catalog, { history: [] }), []);
});

test('no match, not broad, no history => empty', () => {
  assert.deepEqual(selectRelevant('lorem ipsum dolor', catalog), []);
});

test('broadMatch override: true forces, false suppresses, RegExp customizes', () => {
  assert.equal(selectRelevant('zzz', catalog, { broadMatch: true }).length, 3);
  assert.equal(selectRelevant('what services do you offer', catalog, { broadMatch: false }).length, 0);
  assert.equal(selectRelevant('покажи всё', catalog, { broadMatch: /всё/ }).length, 3);
});

test('followupMatch override: false suppresses history recall', () => {
  const history = ['Do you do balayage?'];
  assert.equal(selectRelevant('how much is it', catalog, { history, followupMatch: false }).length, 0);
});

test('handles empty / missing inputs gracefully', () => {
  assert.deepEqual(selectRelevant('', catalog), []);
  assert.deepEqual(selectRelevant('haircut', []), []);
  assert.deepEqual(selectRelevant('haircut'), []);
});

// ---------- createSelector ----------

test('createSelector bakes in defaults, per-call options override', () => {
  const select = createSelector({ limit: 1, weights: { text: 10 }, matchMode: 'word' });
  const out = select('haircut', catalog);
  assert.equal(out.length, 1);
  assert.equal(out[0].score, 10);
  // per-call override still merges weights
  assert.equal(select('haircut', catalog, { weights: { text: 3 } })[0].score, 3);
});
