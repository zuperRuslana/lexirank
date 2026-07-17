// lexirank — keyword knowledge retrieval, zero dependencies, no vector DB.
//
// A tiny lexical scorer: given a query string and a list of knowledge items,
// it ranks the items by keyword overlap. No embeddings, no network, no state.
//
// The whole library is pure functions. Data comes in as a parameter; nothing
// here knows about databases, config, or your prompt format.

/**
 * @typedef {Object} KnowledgeItem
 * @property {string|number} id      Stable identifier (returned untouched).
 * @property {string} text           Primary text to match against.
 * @property {string[]} [keywords]   Synonyms / tags — great for broad queries.
 * @property {string} [category]     Optional grouping field, also matched.
 * @property {number[]} [vector]     Optional precomputed embedding — enables hybrid mode.
 * @property {Record<string, unknown>} [meta]  Anything else (price, answer…). Never inspected.
 */

/**
 * @typedef {Object} Weights
 * @property {number} [text]     Points per matched word in `text`.     Default 2.
 * @property {number} [keyword]  Points per matched word in `keywords`. Default 2.
 * @property {number} [category] Points per matched word in `category`. Default 2.
 */

/**
 * @typedef {Object} SelectOptions
 * @property {number}  [limit]         Max results to return. Default 5.
 * @property {number}  [minScore]      Exclusive threshold; items with score <= this are dropped. Default 1.
 * @property {number}  [minWordLength] Ignore words shorter than this. Default 3.
 * @property {Weights} [weights]       Per-field scoring weights.
 * @property {'substring'|'word'} [matchMode]  How a word counts as present. Default 'substring'.
 * @property {string[]|Set<string>} [stopwords]  Words to ignore when scoring (the, and…). Default: none.
 * @property {boolean} [dedupe]        Count each distinct word once per field. Default false (repeats add up).
 * @property {number[]} [queryVector]  Query embedding — enables hybrid lexical+semantic scoring.
 * @property {number}  [semanticWeight] Points for a perfect (cosine=1) semantic match. Default 4.
 * @property {(query: string, item: KnowledgeItem) => number} [scorer]  Custom scoring hook (advanced). Replaces lexical field scoring; the semantic term (queryVector) still applies on top.
 * @property {string[]} [history]      Recent conversation lines, newest last — enables follow-up recall.
 * @property {boolean|RegExp} [broadMatch]     Treat query as "list everything". Default: built-in regex.
 * @property {boolean|RegExp} [followupMatch]  Treat query as a follow-up ("how much is it?"). Default: built-in regex.
 * @property {number}  [broadLimit]    How many items to return for a broad query. Default = limit.
 */

/**
 * @template {KnowledgeItem} T
 * @typedef {Object} ScoredItem
 * @property {T}        item     The original item, untouched.
 * @property {number}   score    Total relevance score.
 * @property {string[]} matched  Distinct query-matching words (for logging/debugging).
 */

const DEFAULT_BROAD_RE = /\b(service|services|offer|what do you|menu|list|everything|catalog|options)\b/i;
const DEFAULT_FOLLOWUP_RE = /\b(it|that|this|those|they|them|the one|that one|the other|both|how much|how long|difference|differ|compare|vs|versus|which one)\b/i;

const DEFAULT_WEIGHTS = { text: 2, keyword: 2, category: 2 };

/**
 * A small, opt-in English stopword list. Pass it via `options.stopwords` when
 * your text is prose ("what is the price of the facial") and common words are
 * inflating scores. Not applied by default — you choose.
 * @type {string[]}
 */
export const DEFAULT_STOPWORDS = Object.freeze([
  'the', 'and', 'for', 'are', 'you', 'your', 'our', 'with', 'that', 'this',
  'have', 'has', 'was', 'were', 'what', 'when', 'how', 'can', 'will', 'would',
  'about', 'into', 'from', 'they', 'them', 'their', 'there', 'here', 'want',
  'need', 'please', 'get', 'got', 'any', 'some', 'all', 'not', 'but',
]);

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Unicode-aware word boundary: \b is ASCII-relative and fails for words that
// start/end in non-ASCII letters ("café", "über"). Lookarounds on \p{L}\p{N}_
// behave like \b for ASCII and correctly for accented text.
function wordRegex(word) {
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegex(word)}(?![\\p{L}\\p{N}_])`, 'u');
}

function tokenize(str, minWordLength, stopSet, dedupe) {
  let words = String(str || '')
    .toLowerCase()
    .split(/\s+/)
    // w.length > 0 guards minWordLength: 0 — '' is includes()-true for everything
    .filter((w) => w.length > 0 && w.length >= minWordLength && !stopSet.has(w));
  if (dedupe) words = [...new Set(words)];
  return words;
}

function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function present(query, word, matchMode) {
  if (matchMode === 'word') {
    return wordRegex(word).test(query);
  }
  return query.includes(word);
}

/**
 * Score a single item against a query. This is the core of the library and the
 * unit under test. Pure and side-effect free.
 *
 * @template {KnowledgeItem} T
 * @param {string} query
 * @param {T} item
 * @param {SelectOptions} [options]
 * @returns {ScoredItem<T>}
 */
export function scoreItem(query, item, options = {}) {
  const {
    minWordLength = 3,
    matchMode = 'substring',
    dedupe = false,
    semanticWeight = 4,
    queryVector,
    scorer,
  } = options;
  const weights = { ...DEFAULT_WEIGHTS, ...(options.weights || {}) };
  // Lowercase caller-supplied stopwords — tokens are always lowercased, so a
  // mixed-case list ('The') would otherwise silently fail to filter.
  const stopSet = new Set(
    [...(options.stopwords || [])].map((w) => String(w).toLowerCase()),
  );

  const msg = String(query || '').toLowerCase();

  let score = 0;
  const matched = new Set();

  if (typeof scorer === 'function') {
    // A custom scorer replaces lexical field scoring (not the semantic term).
    // It receives the lowercased query AND the item, so it can rank a list.
    score = Number(scorer(msg, item)) || 0;
  } else {
    const fields = [
      { value: item.text, weight: weights.text },
      { value: (item.keywords || []).join(' '), weight: weights.keyword },
      { value: item.category, weight: weights.category },
    ];

    for (const { value, weight } of fields) {
      if (!weight) continue;
      for (const word of tokenize(value, minWordLength, stopSet, dedupe)) {
        if (present(msg, word, matchMode)) {
          score += weight;
          matched.add(word);
        }
      }
    }
  }

  // Hybrid mode: blend in semantic similarity when the caller supplies vectors.
  // Embeddings are computed by the caller (no I/O here), so the lib stays pure
  // and dependency-free. A semantic-only hit can still clear minScore on its
  // own. Applies on top of a custom scorer too.
  if (Array.isArray(queryVector) && Array.isArray(item.vector)) {
    score += semanticWeight * cosine(queryVector, item.vector);
  }

  return { item, score, matched: [...matched] };
}

function extractMentioned(history, items) {
  // Scan recent lines newest-first; longer text wins ties so specific names
  // beat generic ones. Word-boundary match to avoid accidental substrings.
  const recent = history.slice(-6).slice().reverse();
  const sorted = [...items].sort(
    (a, b) => String(b.text).length - String(a.text).length,
  );

  const out = [];
  const seen = new Set();
  for (const line of recent) {
    const text = String(line || '').toLowerCase();
    for (const item of sorted) {
      if (seen.has(item.id)) continue;
      const needle = String(item.text || '').toLowerCase();
      if (needle.length === 0) continue;
      if (wordRegex(needle).test(text)) {
        out.push({ item, score: 0, matched: [] });
        seen.add(item.id);
      }
    }
  }
  return out; // newest-first
}

/**
 * Rank knowledge items for a query.
 *
 * Selection order (first non-empty wins):
 *   1. keyword-scored matches above `minScore`
 *   2. broad query  → first `broadLimit` items (query asked to "list everything")
 *   3. follow-up    → items mentioned in `history` (query refers to something earlier)
 *   4. otherwise    → []
 *
 * @template {KnowledgeItem} T
 * @param {string} query
 * @param {T[]} items
 * @param {SelectOptions} [options]
 * @returns {ScoredItem<T>[]}
 */
export function selectRelevant(query, items = [], options = {}) {
  const {
    limit = 5,
    minScore = 1,
    history = [],
  } = options;
  const broadLimit = options.broadLimit ?? limit;

  const scored = items
    .map((item) => scoreItem(query, item, options))
    .filter((r) => r.score > minScore)
    .sort((a, b) => b.score - a.score);

  if (scored.length > 0) return scored.slice(0, limit);

  const broadRe = options.broadMatch instanceof RegExp ? options.broadMatch : DEFAULT_BROAD_RE;
  const isBroad = options.broadMatch === true || (options.broadMatch !== false && broadRe.test(query));
  if (isBroad) {
    return items.slice(0, broadLimit).map((item) => ({ item, score: 0, matched: [] }));
  }

  const followRe = options.followupMatch instanceof RegExp ? options.followupMatch : DEFAULT_FOLLOWUP_RE;
  const isFollowup = options.followupMatch === true || (options.followupMatch !== false && followRe.test(query));
  if (isFollowup && history.length > 0) {
    return extractMentioned(history, items).slice(0, limit);
  }

  return [];
}

/**
 * Build a selector with baked-in defaults (weights, thresholds, match mode…).
 * Per-call options are merged over the defaults.
 *
 * @template {KnowledgeItem} T
 * @param {SelectOptions} [defaults]
 * @returns {(query: string, items: T[], options?: SelectOptions) => ScoredItem<T>[]}
 */
export function createSelector(defaults = {}) {
  return (query, items = [], options = {}) =>
    selectRelevant(query, items, {
      ...defaults,
      ...options,
      weights: { ...(defaults.weights || {}), ...(options.weights || {}) },
    });
}

export default selectRelevant;
