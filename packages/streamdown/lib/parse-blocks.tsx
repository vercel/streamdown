import { Lexer, type Token } from "marked";

// Footnote identifiers must be alphanumeric, underscore, or hyphen (e.g., [^1], [^note], [^my-note])
// Previously used [^\]\s] which incorrectly matched regex character classes like [^\s...]
const footnoteReferencePattern = /\[\^[\w-]{1,200}\](?!:)/;
const footnoteDefinitionPattern = /\[\^[\w-]{1,200}\]:/;
// Allow hyphens / colons so custom tags like <ai-thinking> are tracked across
// blank-line interruptions (\w alone only matches [A-Za-z0-9_]).
const openingTagPattern = /<([A-Za-z][\w:-]*)[\s>/]/;
// Link definitions are stored in the lexer; lexing a stream tail alone does not
// see definitions from earlier blocks, so duplicate labels can diverge from a
// full parse. Skip incremental reuse when any are present. GFM allows 0–3
// leading spaces before a definition (4+ is an indented code block).
const linkDefinitionPattern = /^ {0,3}\[[^\]]+\]:/m;

// Keeps the previous input and its result; when the new input extends it,
// only the region where a new match could end is tested again.
interface ScanMemo {
  found: boolean;
  input: string;
}

const extendsMemo = (memo: ScanMemo | null, input: string): memo is ScanMemo =>
  memo !== null &&
  input.length >= memo.input.length &&
  input.slice(0, memo.input.length) === memo.input;

interface FootnoteMemo {
  def: boolean;
  input: string;
  offset: number;
  prefix: string;
  ref: boolean;
  stableDef: boolean;
  stableRef: boolean;
}

let footnoteMemo: FootnoteMemo | null = null;
let noBracketMemo: { input: string; offset: number; prefix: string } | null =
  null;
let linkDefinitionMemo: ScanMemo | null = null;

const scanProseForFootnotes = (
  text: string,
  start: number,
  end: number,
  flags: { def: boolean; ref: boolean }
): void => {
  if ((flags.ref && flags.def) || start >= end) {
    return;
  }
  const hit = text.indexOf("[^", start);
  if (hit === -1 || hit >= end) {
    return;
  }
  const slice = text.slice(hit, end);
  flags.ref ||= footnoteReferencePattern.test(slice);
  flags.def ||= footnoteDefinitionPattern.test(slice);
};

// Pre-index maximal backtick runs in one O(n) pass so inline code span
// matching stays strictly linear even on adversarial backtick inputs.
const indexBacktickRuns = (
  text: string,
  firstTick: number
): Map<number, number[]> => {
  const runs = new Map<number, number[]>();
  for (let i = firstTick; i < text.length; ) {
    const t = text.indexOf("`", i);
    if (t === -1) {
      break;
    }
    let j = t + 1;
    while (j < text.length && text.charCodeAt(j) === 96) {
      j += 1;
    }
    const len = j - t;
    const list = runs.get(len);
    if (list) {
      list.push(t);
    } else {
      runs.set(len, [t]);
    }
    i = j;
  }
  return runs;
};

const findNextRun = (
  runs: Map<number, number[]>,
  cursors: Map<number, number>,
  len: number,
  minStart: number
): number => {
  const list = runs.get(len);
  if (!list) {
    return -1;
  }
  let idx = cursors.get(len) ?? 0;
  while (idx < list.length && list[idx] < minStart) {
    idx += 1;
  }
  cursors.set(len, idx);
  return idx < list.length ? list[idx] : -1;
};

// Scans a non-code block's raw text for footnotes outside CommonMark inline
// code spans.
const scanInlineForFootnotes = (
  text: string,
  flags: { def: boolean; ref: boolean }
): void => {
  if ((flags.ref && flags.def) || !text.includes("[^")) {
    return;
  }
  const firstTick = text.indexOf("`");
  if (firstTick === -1) {
    scanProseForFootnotes(text, 0, text.length, flags);
    return;
  }
  const runs = indexBacktickRuns(text, firstTick);
  const cursors = new Map<number, number>();
  let proseStart = 0;
  for (let i = 0; i < text.length; ) {
    const ch = text.charCodeAt(i);
    if (ch === 92 && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch !== 96) {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < text.length && text.charCodeAt(j) === 96) {
      j += 1;
    }
    const len = j - i;
    const closerStart = findNextRun(runs, cursors, len, j);
    if (closerStart !== -1) {
      scanProseForFootnotes(text, proseStart, i, flags);
      i = closerStart + len;
      proseStart = i;
    } else {
      i = j;
    }
  }
  scanProseForFootnotes(text, proseStart, text.length, flags);
};

const visitFootnoteToken = (
  token: Token,
  stack: Token[][],
  flags: { def: boolean; ref: boolean }
): void => {
  if (token.type === "code" || token.type === "space") {
    return;
  }
  if (token.type === "blockquote" && token.tokens) {
    stack.push(token.tokens);
  } else if (token.type === "list") {
    for (const item of token.items) {
      stack.push(item.tokens);
    }
  } else {
    scanInlineForFootnotes(token.raw, flags);
  }
};

// Iterative walk over block tokens so deeply nested blockquotes or lists
// cannot overflow the call stack.
const scanTokensForFootnotes = (
  tokens: Token[],
  flags: { def: boolean; ref: boolean }
): void => {
  const stack: Token[][] = [tokens];
  while (stack.length > 0 && !(flags.ref && flags.def)) {
    const batch = stack.pop() as Token[];
    for (const token of batch) {
      if (flags.ref && flags.def) {
        return;
      }
      visitFootnoteToken(token, stack, flags);
    }
  }
};

// Finds the last token boundary in `tokens` that cannot change when text is
// appended: a blank line followed by at least two non-space blocks.
const findStableTokenBoundary = (
  tail: string,
  tokens: Token[]
): { count: number; length: number } => {
  let nonSpaceAfter = 0;
  let lastCandidate = -1;
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    if (nonSpaceAfter >= 2 && tokens[i].raw.endsWith(blankLineEnding)) {
      lastCandidate = i;
      break;
    }
    if (tokens[i].type !== "space") {
      nonSpaceAfter += 1;
    }
  }
  if (lastCandidate < 0) {
    return { count: 0, length: 0 };
  }
  let length = 0;
  for (let i = 0; i <= lastCandidate; i += 1) {
    if (!tail.startsWith(tokens[i].raw, length)) {
      return { count: 0, length: 0 };
    }
    length += tokens[i].raw.length;
  }
  return { count: lastCandidate + 1, length };
};

// Fast path when the input contains no "[^" at all: remember the line-aligned
// prefix already checked so streaming chunks only inspect the new tail.
const checkNoFootnoteBracket = (input: string): number => {
  const prev = noBracketMemo;
  const resumed =
    prev !== null &&
    prev.offset > 0 &&
    input.length >= prev.offset &&
    input.slice(0, prev.offset) === prev.prefix;
  const from = resumed ? prev.offset - 1 : 0;
  if (input.indexOf("[^", from) !== -1) {
    noBracketMemo = null;
    return -1;
  }
  const nl = input.lastIndexOf("\n");
  let offset = 0;
  if (nl > 0) {
    offset = nl + 1;
  } else if (input.length > 64) {
    offset = input.length - 64;
  }
  let prefix = "";
  if (offset > 0) {
    prefix =
      resumed && prev !== null && offset === prev.offset
        ? prev.prefix
        : copyString(input.slice(0, offset));
  }
  noBracketMemo = { input, offset, prefix };
  return from;
};

// Incremental code-aware footnote scan. Reuses marked's block tokenizer to skip
// fenced and indented code blocks and checkpoints at stable blank-line block
// boundaries so streaming updates scan only the trailing blocks.
export const scanFootnotes = (
  markdown: string
): { hasDefinition: boolean; hasReference: boolean; resumedFrom: number } => {
  if (noBracketMemo?.input === markdown) {
    return {
      hasDefinition: false,
      hasReference: false,
      resumedFrom: markdown.length,
    };
  }
  const prev = footnoteMemo;
  if (prev?.input === markdown) {
    return {
      hasDefinition: prev.def,
      hasReference: prev.ref,
      resumedFrom: markdown.length,
    };
  }
  const input = markdown.includes("\r")
    ? markdown.replace(lineEndingPattern, "\n")
    : markdown;
  const resumed =
    prev !== null &&
    prev.offset > 0 &&
    input.length >= prev.offset &&
    input.slice(0, prev.offset) === prev.prefix;
  if (!resumed) {
    const noBracketFrom = checkNoFootnoteBracket(markdown);
    if (noBracketFrom !== -1) {
      footnoteMemo = null;
      return {
        hasDefinition: false,
        hasReference: false,
        resumedFrom: noBracketFrom,
      };
    }
  }
  const startOffset = resumed ? prev.offset : 0;
  const stable = {
    def: resumed ? prev.stableDef : false,
    ref: resumed ? prev.stableRef : false,
  };
  if (stable.ref && stable.def) {
    footnoteMemo = {
      def: true,
      input: markdown,
      offset: startOffset,
      prefix: prev?.prefix ?? "",
      ref: true,
      stableDef: true,
      stableRef: true,
    };
    return {
      hasDefinition: true,
      hasReference: true,
      resumedFrom: startOffset,
    };
  }

  const tail = startOffset > 0 ? input.slice(startOffset) : input;
  const tokens = new Lexer({ gfm: true }).blockTokens(tail);
  const boundary = findStableTokenBoundary(tail, tokens);
  if (boundary.count > 0) {
    scanTokensForFootnotes(tokens.slice(0, boundary.count), stable);
  }
  const final = { def: stable.def, ref: stable.ref };
  scanTokensForFootnotes(tokens.slice(boundary.count), final);

  const nextOffset = startOffset + boundary.length;
  let prefix = "";
  if (nextOffset > 0) {
    prefix =
      resumed && prev !== null && nextOffset === prev.offset
        ? prev.prefix
        : copyString(input.slice(0, nextOffset));
  }
  footnoteMemo = {
    def: final.def,
    input: markdown,
    offset: nextOffset,
    prefix,
    ref: final.ref,
    stableDef: stable.def,
    stableRef: stable.ref,
  };
  return {
    hasDefinition: final.def,
    hasReference: final.ref,
    resumedFrom: startOffset,
  };
};

export const hasFootnoteReference = (input: string): boolean =>
  scanFootnotes(input).hasReference;

export const hasFootnoteDefinition = (input: string): boolean =>
  scanFootnotes(input).hasDefinition;

export const hasLinkDefinition = (input: string): boolean => {
  const memo = linkDefinitionMemo;
  let found: boolean;
  if (!extendsMemo(memo, input)) {
    found = linkDefinitionPattern.test(input);
  } else if (memo.found) {
    found = true;
  } else {
    // A new match ends after the previous input, and its label holds no "]",
    // so it starts on the line after the previous input's last "]" (ignoring
    // its final character, which a new ":" can follow).
    const previousLength = memo.input.length;
    const bracket =
      previousLength >= 2
        ? memo.input.lastIndexOf("]", previousLength - 2)
        : -1;
    const start = bracket < 0 ? 0 : input.lastIndexOf("\n", bracket) + 1;
    found = linkDefinitionPattern.test(input.slice(start));
  }
  linkDefinitionMemo = { input, found };
  return found;
};

// HTML void elements (self-closing tags) that don't need closing tags
const voidElements = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

// Cache for tag patterns to avoid recreating RegExp objects
const openTagPatternCache = new Map<string, RegExp>();
const closeTagPatternCache = new Map<string, RegExp>();

const getOpenTagPattern = (tagName: string): RegExp => {
  const normalizedTag = tagName.toLowerCase();
  const cached = openTagPatternCache.get(normalizedTag);
  if (cached) {
    return cached;
  }
  const pattern = new RegExp(`<${normalizedTag}(?=[\\s>/])[^>]*>`, "gi");
  openTagPatternCache.set(normalizedTag, pattern);
  return pattern;
};

const getCloseTagPattern = (tagName: string): RegExp => {
  const normalizedTag = tagName.toLowerCase();
  const cached = closeTagPatternCache.get(normalizedTag);
  if (cached) {
    return cached;
  }
  const pattern = new RegExp(`</${normalizedTag}(?=[\\s>])[^>]*>`, "gi");
  closeTagPatternCache.set(normalizedTag, pattern);
  return pattern;
};

// Count non-self-closing open tags in a block
const countNonSelfClosingOpenTags = (
  block: string,
  tagName: string
): number => {
  if (voidElements.has(tagName.toLowerCase())) {
    return 0;
  }
  const matches = block.match(getOpenTagPattern(tagName));
  if (!matches) {
    return 0;
  }
  let count = 0;
  for (const match of matches) {
    // Skip self-closing tags like <div />
    if (!match.trimEnd().endsWith("/>")) {
      count += 1;
    }
  }
  return count;
};

// Count closing tags in a block
const countClosingTags = (block: string, tagName: string): number => {
  const matches = block.match(getCloseTagPattern(tagName));
  return matches ? matches.length : 0;
};

// Helper function to count $$ occurrences
const countDoubleDollars = (str: string): number => {
  let count = 0;
  for (let i = 0; i < str.length - 1; i += 1) {
    if (str[i] === "$" && str[i + 1] === "$") {
      count += 1;
      i += 1; // Skip next character
    }
  }
  return count;
};

// marked's `Lexer.lex` normalizes line endings before tokenizing. Do the same
// here so that the `raw` text of the block tokens joins back into the input.
const lineEndingPattern = /\r\n|\r/g;

// Only the block-level tokens are needed here: each block is rendered from its
// `raw` text by its own remark pipeline later. `Lexer.lex` would also run the
// inline tokenizer over every block, which is wasted work, so call the block
// tokenizer directly.
//
// The lexer also collects link reference definitions (`[label]: url`) from
// every nesting level, but not from code, so `hasLinkDefinitions` tells
// whether the blocks must be kept together.
const lexBlocks = (
  markdown: string
): { tokens: Token[]; hasLinkDefinitions: boolean } => {
  const lexer = new Lexer({ gfm: true });
  const tokens = lexer.blockTokens(markdown);
  return {
    tokens,
    hasLinkDefinitions: Object.keys(lexer.tokens.links).length > 0,
  };
};

// Streaming appends text to the end of the document. Text before the tail can
// still change meaning: a lone "#" is a heading that ends the paragraph above
// it, while "#x" continues that paragraph; "2" after a list is a paragraph,
// while "2." is another item of that list. A block is only final once it ends
// with a blank line and the block after it is complete, that is, followed by
// another block. Blocks before the last such boundary are reused and only the
// rest of the document is lexed again.
//
// A single cached entry covers one document streaming at a time; anything
// else falls back to a full parse.
interface ParseCache {
  blocks: string[];
  input: string;
  // How many leading blocks have been checked to sit at their expected
  // offsets in `input`. marked trims a few raws (a bare "- " lexes to "-\n"),
  // so the offsets used below are checked before they are trusted, but only
  // for blocks that are about to be reused.
  verifiedCount: number;
  verifiedLength: number;
}

let lastParse: ParseCache | null = null;

const blankLineEnding = "\n\n";

// Number of leading blocks that cannot change when text is appended.
const countStableBlocks = (blocks: string[]): number => {
  for (let i = blocks.length - 3; i >= 0; i -= 1) {
    if (blocks[i].endsWith(blankLineEnding)) {
      return i + 1;
    }
  }
  return 0;
};

// A block is a slice of the input it was lexed from, and V8 keeps that whole
// input alive while the slice exists. Copy strings stored in the cache so we
// do not pin every intermediate document of a stream (or the full source of
// a one-shot parse) via substring retainers.
const copyString = (value: string): string => ` ${value}`.slice(1);

const copyBlocks = (blocks: string[]): string[] => blocks.map(copyString);

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: "Complex parsing logic that handles multiple markdown edge cases"
const mergeTokensIntoBlocks = (tokens: Token[]): string[] => {
  // Post-process to merge consecutive blocks that belong together
  const mergedBlocks: string[] = [];
  const htmlStack: string[] = []; // Track opening HTML tags
  let previousTokenWasCode = false; // Track if previous non-space token was a code block

  for (const token of tokens) {
    const currentBlock = token.raw;
    const mergedBlocksLen = mergedBlocks.length;

    // Check if we're inside an HTML block
    if (htmlStack.length > 0) {
      // We're inside an HTML block, merge with the previous block
      mergedBlocks[mergedBlocksLen - 1] += currentBlock;

      // Track nested opening and closing tags of the same type
      // so that inner closing tags don't prematurely close the outer block
      const trackedTag = htmlStack.at(-1) as string;
      const newOpenTags = countNonSelfClosingOpenTags(currentBlock, trackedTag);
      const newCloseTags = countClosingTags(currentBlock, trackedTag);

      for (let i = 0; i < newOpenTags; i += 1) {
        htmlStack.push(trackedTag);
      }
      for (let i = 0; i < newCloseTags; i += 1) {
        if (htmlStack.length > 0 && htmlStack.at(-1) === trackedTag) {
          htmlStack.pop();
        }
      }
      continue;
    }

    // Check if this is an opening HTML block tag
    if (token.type === "html" && token.block) {
      const openingTagMatch = currentBlock.match(openingTagPattern);
      if (openingTagMatch) {
        const tagName = openingTagMatch[1];
        // Count how many tags remain unclosed within this block
        const openTags = countNonSelfClosingOpenTags(currentBlock, tagName);
        const closeTags = countClosingTags(currentBlock, tagName);
        if (openTags > closeTags) {
          // There is at least one unmatched opening tag, keep track of it
          htmlStack.push(tagName);
        }
      }
    }

    // marked v18 no longer absorbs a block token's trailing blank line(s) into
    // its own `raw`; instead that whitespace surfaces as a separate `space`
    // token immediately after (e.g. html/heading/table blocks). A bare space
    // token is never meaningful content on its own, so fold it into the
    // previous block to keep block boundaries/counts identical to v17.
    if (token.type === "space" && mergedBlocksLen > 0) {
      mergedBlocks[mergedBlocksLen - 1] += currentBlock;
      continue;
    }

    // Math block merging logic
    // If previous block has unclosed math (odd number of $$), merge current block into it.
    // This handles cases where marked's Lexer splits math blocks (e.g. = on its own line
    // is interpreted as a setext heading), regardless of whether $$ is at the start of the block.
    // Skip if previous block was a code block (code blocks can contain $$ as shell syntax)
    if (mergedBlocksLen > 0 && !previousTokenWasCode) {
      const previousBlock = mergedBlocks[mergedBlocksLen - 1];
      const prevDollarCount = countDoubleDollars(previousBlock);

      if (prevDollarCount % 2 === 1) {
        mergedBlocks[mergedBlocksLen - 1] = previousBlock + currentBlock;
        continue;
      }
    }

    mergedBlocks.push(currentBlock);

    // Track if this token was a code block (for next iteration)
    // Ignore space tokens when tracking
    if (token.type !== "space") {
      previousTokenWasCode = token.type === "code";
    }
  }

  return mergedBlocks;
};

// Reuses the blocks of the previous parse that cannot have changed and lexes
// only the rest of the input. Returns null when nothing can be reused.
const reuseParsedBlocks = (
  previous: ParseCache,
  input: string
): ParseCache | null => {
  if (input.length <= previous.input.length) {
    return null;
  }

  // marked keeps link definitions on the lexer instance. A tail-only lex does
  // not see defs from the stable prefix, so block lists can diverge (e.g. a
  // duplicate `[label]: url` is dropped on a full parse but kept on a tail
  // parse). Bail out whenever the document uses them.
  // A slice compared with === uses V8's bulk string comparison, where
  // startsWith compares character by character, and the whole document is
  // compared on every tick.
  if (
    input.slice(0, previous.input.length) !== previous.input ||
    hasLinkDefinition(input)
  ) {
    return null;
  }

  const stableCount = countStableBlocks(previous.blocks);
  if (stableCount === 0) {
    return null;
  }

  let verifiedCount = previous.verifiedCount;
  let verifiedLength = previous.verifiedLength;

  // The tail can shrink the stable region (a setext underline can pull
  // several blocks into one), so never trust more blocks than are stable.
  if (verifiedCount > stableCount) {
    verifiedCount = stableCount;
    verifiedLength = 0;
    for (let i = 0; i < verifiedCount; i += 1) {
      verifiedLength += previous.blocks[i].length;
    }
  }

  while (
    verifiedCount < stableCount &&
    input.startsWith(previous.blocks[verifiedCount], verifiedLength)
  ) {
    verifiedLength += previous.blocks[verifiedCount].length;
    verifiedCount += 1;
  }

  if (verifiedCount !== stableCount) {
    return null;
  }

  const tail = lexBlocks(input.slice(verifiedLength));
  // A definition the pattern above misses (inside a blockquote, or indented
  // inside a list item) still needs the whole document as one block.
  if (tail.hasLinkDefinitions) {
    return null;
  }

  const tailBlocks = copyBlocks(mergeTokensIntoBlocks(tail.tokens));

  return {
    input,
    // Keep the same string instances for stable blocks so callers that identity-
    // compare content (and the cache itself) do not churn allocations.
    blocks: previous.blocks.slice(0, stableCount).concat(tailBlocks),
    verifiedCount,
    verifiedLength,
  };
};

export const parseMarkdownIntoBlocks = (markdown: string): string[] => {
  // Check if the markdown contains footnotes (references or definitions)
  // Footnote references: [^1], [^label], etc.
  // Footnote definitions: [^1]: text, [^label]: text, etc.
  // Use atomic groups or possessive quantifiers to prevent backtracking
  const markdownHasFootnoteReference = hasFootnoteReference(markdown);
  const markdownHasFootnoteDefinition = hasFootnoteDefinition(markdown);

  // If footnotes are present, return the entire document as a single block
  // This ensures footnote references and definitions remain in the same mdast tree.
  // Do not write the cache: footnote documents are not block-split, and leaving
  // a prior entry avoids poisoning the next non-footnote stream extension check.
  if (markdownHasFootnoteReference || markdownHasFootnoteDefinition) {
    return [markdown];
  }

  const input = markdown.includes("\r")
    ? markdown.replace(lineEndingPattern, "\n")
    : markdown;

  // Exact hit: return the same block array instance (useful under React
  // StrictMode double-invoke and repeated layout passes with unchanged content).
  if (lastParse?.input === input) {
    return lastParse.blocks;
  }

  const reused = lastParse ? reuseParsedBlocks(lastParse, input) : null;
  let entry = reused;
  if (!entry) {
    const { tokens, hasLinkDefinitions } = lexBlocks(input);
    // Each block is parsed into its own mdast tree, so a reference link like
    // `[text][1]` only resolves when its `[1]: url` definition is in the same
    // block. Like footnotes, keep documents with definitions in one block.
    entry = {
      input,
      blocks: hasLinkDefinitions
        ? [copyString(input)]
        : copyBlocks(mergeTokensIntoBlocks(tokens)),
      verifiedCount: 0,
      verifiedLength: 0,
    } satisfies ParseCache;
  }

  lastParse = entry;

  return entry.blocks;
};
