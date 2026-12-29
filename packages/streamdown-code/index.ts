"use client";

import {
  type BundledLanguage,
  type BundledTheme,
  bundledLanguages,
  bundledLanguagesInfo,
  createHighlighter,
  type GrammarState,
  type HighlighterGeneric,
  normalizeTheme,
  type SpecialLanguage,
  type ThemedToken,
  type ThemeRegistrationAny,
  type TokensResult,
} from "shiki";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

const jsEngine = createJavaScriptRegexEngine({ forgiving: true });

export type ThemeInput = BundledTheme | ThemeRegistrationAny;

/**
 * Result from code highlighting
 */
export type HighlightResult = TokensResult;

/**
 * Options for highlighting code
 */
export interface HighlightOptions {
  code: string;
  /**
   * Whether the code block is still streaming. Its result is superseded by
   * the next update, so it is not cached.
   */
  isIncomplete?: boolean | undefined;
  language: BundledLanguage;
  themes: [ThemeInput, ThemeInput];
}

/**
 * Plugin for code syntax highlighting (Shiki)
 */
export interface CodeHighlighterPlugin {
  /**
   * Get list of supported languages
   */
  getSupportedLanguages: () => BundledLanguage[];
  /**
   * Get the configured themes
   */
  getThemes: () => [ThemeInput, ThemeInput];
  /**
   * Highlight code and return tokens
   * Returns null if highlighting not ready yet (async loading)
   * Use callback for async result
   */
  highlight: (
    options: HighlightOptions,
    callback?: (result: HighlightResult) => void
  ) => HighlightResult | null;
  name: "shiki";
  /**
   * Check if language is supported
   */
  supportsLanguage: (language: BundledLanguage) => boolean;
  type: "code-highlighter";
}

/**
 * Options for creating a code plugin
 */
export interface CodePluginOptions {
  /**
   * Default themes for syntax highlighting [light, dark]
   * @default ["github-light", "github-dark"]
   */
  themes?: [ThemeInput, ThemeInput] | undefined;
}

const languageAliases = Object.fromEntries(
  bundledLanguagesInfo.flatMap((info) =>
    (info.aliases ?? []).map((alias) => [alias, info.id as BundledLanguage])
  )
) as Record<string, BundledLanguage>;

// Build language name set for quick lookup
const languageNames = new Set<BundledLanguage>(
  Object.keys(bundledLanguages) as BundledLanguage[]
);

const normalizeLanguage = (language: string): string => {
  const trimmed = language.trim();
  const lower = trimmed.toLowerCase();
  const alias = languageAliases[lower];
  if (alias) {
    return alias;
  }
  if (languageNames.has(lower as BundledLanguage)) {
    return lower;
  }
  return lower;
};

// Singleton highlighter cache
const highlighterCache = new Map<
  string,
  Promise<HighlighterGeneric<BundledLanguage, BundledTheme>>
>();

// Results of finished code blocks, least recently used first. Results of
// streaming blocks are not cached: each is superseded by the next update, and
// the incremental tokenizer below keeps re-highlighting them cheap.
// The budget follows what a result keeps in memory: its tokens, its lines
// (blank lines have no tokens) and its code, which long single-token lines
// are mostly made of. Each token, each line and every 64 characters costs
// one. The result limit bounds the entries of tiny blocks. The most recent
// result is always kept, even when it alone is over the budget.
const MAX_CACHED_COST = 300_000;
const MAX_CACHED_RESULTS = 5000;
const CHARACTERS_PER_COST = 64;

interface CachedTokens {
  cost: number;
  result: TokensResult;
}

const tokensCache = new Map<string, CachedTokens>();
let cachedCost = 0;

// The key holds the code, so its length stands for the code's
const getCost = (key: string, result: TokensResult): number => {
  let cost = result.tokens.length + Math.ceil(key.length / CHARACTERS_PER_COST);
  for (const row of result.tokens) {
    cost += row.length;
  }
  return cost;
};

const getCachedTokens = (key: string): TokensResult | undefined => {
  const entry = tokensCache.get(key);
  if (entry) {
    // Move to the end so it is evicted last
    tokensCache.delete(key);
    tokensCache.set(key, entry);
  }
  return entry?.result;
};

const removeCachedTokens = (key: string): void => {
  const entry = tokensCache.get(key);
  if (entry) {
    tokensCache.delete(key);
    cachedCost -= entry.cost;
  }
};

const setCachedTokens = (key: string, result: TokensResult): void => {
  removeCachedTokens(key);
  const cost = getCost(key, result);
  tokensCache.set(key, { cost, result });
  cachedCost += cost;
  while (
    (cachedCost > MAX_CACHED_COST || tokensCache.size > MAX_CACHED_RESULTS) &&
    tokensCache.size > 1
  ) {
    removeCachedTokens(tokensCache.keys().next().value as string);
  }
};

/**
 * Tokenization state carried between highlight requests of one highlighter.
 *
 * While a code block streams, each request extends the previous one. TextMate
 * grammars tokenize line by line with a state stack, so the completed lines of
 * the previous request tokenize identically in the next one. Only the lines
 * completed since then and the trailing partial line are tokenized; the rest
 * reuses the previous token rows.
 */
interface IncrementalState {
  /** Grammar state after the last line of `prefix` */
  grammarState: GrammarState | undefined;
  /** The completed-line prefix of the previous code (ends with a newline) */
  prefix: string;
  /** Token rows for the lines in `prefix` */
  rows: ThemedToken[][];
  /** Custom themes sharing a highlighter may use different colors. */
  themes: ResolvedThemes;
}

// Recent incremental states per highlighter (language + themes), most recent
// first. A few slots let blocks that stream at the same time in different
// renderers each pick up their own state instead of evicting each other.
const incrementalStates = new Map<string, IncrementalState[]>();
const MAX_INCREMENTAL_STATES = 4;

const takeIncrementalState = (
  stateKey: string,
  code: string,
  themes: ResolvedThemes
): IncrementalState | undefined => {
  const states = incrementalStates.get(stateKey);
  if (!states) {
    return;
  }
  const index = states.findIndex(
    (state) =>
      state.themes.light === themes.light &&
      state.themes.dark === themes.dark &&
      code.startsWith(state.prefix)
  );
  return index === -1 ? undefined : states.splice(index, 1)[0];
};

const storeIncrementalState = (
  stateKey: string,
  state: IncrementalState
): void => {
  let states = incrementalStates.get(stateKey);
  if (!states) {
    states = [];
    incrementalStates.set(stateKey, states);
  }
  states.unshift(state);
  if (states.length > MAX_INCREMENTAL_STATES) {
    states.pop();
  }
};

const shiftOffsets = (rows: ThemedToken[][], by: number): void => {
  if (by === 0) {
    return;
  }
  for (const row of rows) {
    for (const token of row) {
      token.offset += by;
    }
  }
};

const tokenize = (
  highlighter: HighlighterGeneric<BundledLanguage, BundledTheme>,
  code: string,
  stateKey: string,
  lang: BundledLanguage | SpecialLanguage,
  themes: ResolvedThemes
): TokensResult => {
  const state = takeIncrementalState(stateKey, code, themes);
  let prefix = state ? state.prefix : "";
  let rows = state ? state.rows : [];
  let grammarState = state?.grammarState;

  // Tokenize the lines completed since the previous request, carrying the
  // grammar state over so the result matches a full tokenization.
  const lineEnd = code.lastIndexOf("\n") + 1;
  if (lineEnd > prefix.length) {
    const completed = highlighter.codeToTokens(
      code.slice(prefix.length, lineEnd),
      { lang, themes, grammarState }
    );
    const newRows = completed.tokens;
    // The trailing newline yields an empty row that belongs to the next line
    newRows.pop();
    shiftOffsets(newRows, prefix.length);
    rows = rows.concat(newRows);
    grammarState = completed.grammarState;
    prefix = code.slice(0, lineEnd);
    storeIncrementalState(stateKey, { grammarState, prefix, rows, themes });
  } else if (state) {
    storeIncrementalState(stateKey, state);
  }

  // The partial last line is tokenized on every request
  const tail = highlighter.codeToTokens(code.slice(lineEnd), {
    lang,
    themes,
    grammarState,
  });
  shiftOffsets(tail.tokens, lineEnd);
  return { ...tail, tokens: rows.concat(tail.tokens) };
};

type ResolvedThemes = Record<"light" | "dark", ThemeInput>;

interface CustomTheme {
  key: number;
  value: ReturnType<typeof normalizeTheme>;
}

const customThemes = new WeakMap<
  ThemeRegistrationAny,
  Map<string, CustomTheme>
>();
let nextThemeId = 0;

// Two theme files can share a name. Identify them by the caller's objects,
// and normalize each only once per name used in Shiki's grammar state.
const resolveTheme = (theme: ThemeInput, name: string) => {
  if (typeof theme === "string") {
    return { key: theme, value: theme };
  }
  let variants = customThemes.get(theme);
  if (!variants) {
    variants = new Map();
    customThemes.set(theme, variants);
  }
  let cached = variants.get(name);
  if (!cached) {
    cached = {
      key: nextThemeId++,
      // Shiki may rewrite colors and prepend a default setting.
      value: normalizeTheme({
        ...theme,
        name,
        colors: { ...theme.colors },
        settings: [...(theme.settings ?? theme.tokenColors ?? [])],
      }),
    };
    variants.set(name, cached);
  }
  return cached;
};

const getThemeName = (theme: ThemeInput) =>
  typeof theme === "string" ? theme : theme.name;

const resolveThemes = ([light, dark]: [ThemeInput, ThemeInput]) => {
  const lightName = getThemeName(light) || "custom-light";
  const darkName = getThemeName(dark) || "custom-dark";
  // Grammar state stores a stack per name. Keep the two stacks distinct.
  const same = lightName === darkName;
  return {
    light: resolveTheme(light, same ? `${lightName}-light` : lightName),
    dark: resolveTheme(dark, same ? `${darkName}-dark` : darkName),
  };
};

const bundledName = (theme: ThemeInput) =>
  typeof theme === "string" ? theme : "";

// Only bundled themes need to load. Custom objects go directly to codeToTokens
// so a new object does not require a new highlighter.
const getHighlighterCacheKey = (
  language: BundledLanguage | SpecialLanguage,
  themes: [ThemeInput, ThemeInput]
) => `${language}:${bundledName(themes[0])}:${bundledName(themes[1])}`;

const getHighlighter = (
  language: BundledLanguage | SpecialLanguage,
  themes: [ThemeInput, ThemeInput]
): Promise<HighlighterGeneric<BundledLanguage, BundledTheme>> => {
  const cacheKey = getHighlighterCacheKey(language, themes);

  if (highlighterCache.has(cacheKey)) {
    return highlighterCache.get(cacheKey) as Promise<
      HighlighterGeneric<BundledLanguage, BundledTheme>
    >;
  }

  const highlighterPromise = createHighlighter({
    themes: themes.filter((theme) => typeof theme === "string"),
    langs: [language],
    engine: jsEngine,
  });

  highlighterCache.set(cacheKey, highlighterPromise);
  highlighterPromise.catch(() => highlighterCache.delete(cacheKey));
  return highlighterPromise;
};

/**
 * Create a code plugin with optional configuration
 */
export function createCodePlugin(
  options: CodePluginOptions = {}
): CodeHighlighterPlugin {
  const defaultThemes: [ThemeInput, ThemeInput] = options.themes ?? [
    "github-light",
    "github-dark",
  ];

  return {
    name: "shiki",
    type: "code-highlighter",

    supportsLanguage(language: BundledLanguage): boolean {
      const resolvedLanguage = normalizeLanguage(language);
      return languageNames.has(resolvedLanguage as BundledLanguage);
    },

    getSupportedLanguages(): BundledLanguage[] {
      return Array.from(languageNames);
    },

    getThemes(): [ThemeInput, ThemeInput] {
      return defaultThemes;
    },

    highlight(
      { code, language, themes, isIncomplete = false }: HighlightOptions,
      callback?: (result: HighlightResult) => void
    ): HighlightResult | null {
      const resolvedLanguage = normalizeLanguage(language);
      const { light, dark } = resolveThemes(themes);

      // Resolve language to 'text' if not supported (e.g. truncated identifier)
      const safeLanguage: BundledLanguage | SpecialLanguage = languageNames.has(
        resolvedLanguage as BundledLanguage
      )
        ? (resolvedLanguage as BundledLanguage)
        : "text";
      const tokensCacheKey = `${safeLanguage}:${light.key}:${dark.key}\n${code}`;

      const cached = getCachedTokens(tokensCacheKey);
      if (cached) {
        return cached;
      }

      // Start highlighting in background
      getHighlighter(safeLanguage, themes)
        .then((highlighter) => {
          const availableLangs = highlighter.getLoadedLanguages();
          const langToUse = (
            availableLangs.includes(resolvedLanguage as BundledLanguage)
              ? (resolvedLanguage as BundledLanguage)
              : "text"
          ) as BundledLanguage | SpecialLanguage;

          // An earlier request for the same code may have finished first
          let result = getCachedTokens(tokensCacheKey);
          if (!result) {
            result = tokenize(
              highlighter,
              code,
              `${getHighlighterCacheKey(safeLanguage, themes)}:${langToUse}`,
              langToUse,
              { light: light.value, dark: dark.value }
            );
            if (!isIncomplete) {
              setCachedTokens(tokensCacheKey, result);
            }
          }

          callback?.(result);
        })
        .catch((error) => {
          console.error("[Streamdown Code] Failed to highlight code:", error);
        });

      return null;
    },
  };
}

/**
 * Pre-configured code plugin with default settings
 */
export const code = createCodePlugin();
