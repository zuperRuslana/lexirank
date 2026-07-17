// Type definitions for lexirank

export interface KnowledgeItem {
  /** Stable identifier (returned untouched). */
  id: string | number;
  /** Primary text to match against. */
  text: string;
  /** Synonyms / tags — great for broad queries. */
  keywords?: string[];
  /** Optional grouping field, also matched. */
  category?: string;
  /** Optional precomputed embedding — enables hybrid (lexical + semantic) scoring. */
  vector?: number[];
  /** Anything else (price, answer, duration…). Never inspected by lexirank. */
  meta?: Record<string, unknown>;
}

export interface Weights {
  /** Points per matched word in `text`. Default 2. */
  text?: number;
  /** Points per matched word in `keywords`. Default 2. */
  keyword?: number;
  /** Points per matched word in `category`. Default 2. */
  category?: number;
}

export interface SelectOptions {
  /** Max results to return. Default 5. */
  limit?: number;
  /** Exclusive threshold; items with score <= this are dropped. Default 1. */
  minScore?: number;
  /** Ignore words shorter than this. Default 3. */
  minWordLength?: number;
  /** Per-field scoring weights. */
  weights?: Weights;
  /** How a word counts as present. Default 'substring'. */
  matchMode?: "substring" | "word";
  /** Words to ignore when scoring (the, and…). Case-insensitive. Default: none. See `DEFAULT_STOPWORDS`. */
  stopwords?: readonly string[] | Set<string>;
  /** Count each distinct word once per field. Default false (repeats add up). */
  dedupe?: boolean;
  /** Query embedding — enables hybrid lexical+semantic scoring (item needs `vector`). */
  queryVector?: number[];
  /** Points awarded for a perfect (cosine = 1) semantic match. Default 4. */
  semanticWeight?: number;
  /**
   * Custom scoring hook (advanced). Receives the lowercased query and the item,
   * returns a score. Replaces lexical field scoring; the semantic term
   * (`queryVector`) still applies on top.
   */
  scorer?: (query: string, item: KnowledgeItem) => number;
  /** Recent conversation lines, newest last — enables follow-up recall. */
  history?: string[];
  /** Treat query as "list everything". `true`/`false` to force, or a custom RegExp. Default: built-in regex. */
  broadMatch?: boolean | RegExp;
  /** Treat query as a follow-up ("how much is it?"). `true`/`false` to force, or a custom RegExp. Default: built-in regex. */
  followupMatch?: boolean | RegExp;
  /** How many items to return for a broad query. Default = limit. */
  broadLimit?: number;
}

export interface ScoredItem<T extends KnowledgeItem = KnowledgeItem> {
  /** The original item, untouched. */
  item: T;
  /** Total relevance score. */
  score: number;
  /** Distinct query-matching words (for logging/debugging). */
  matched: string[];
}

/** A small, opt-in English stopword list (frozen). Pass via `options.stopwords`. */
export const DEFAULT_STOPWORDS: readonly string[];

/** Score a single item against a query. Pure and side-effect free. */
export function scoreItem<T extends KnowledgeItem>(
  query: string,
  item: T,
  options?: SelectOptions,
): ScoredItem<T>;

/** Rank knowledge items for a query. */
export function selectRelevant<T extends KnowledgeItem>(
  query: string,
  items?: T[],
  options?: SelectOptions,
): ScoredItem<T>[];

/** Build a selector with baked-in defaults. */
export function createSelector<T extends KnowledgeItem>(
  defaults?: SelectOptions,
): (query: string, items?: T[], options?: SelectOptions) => ScoredItem<T>[];

export default selectRelevant;
