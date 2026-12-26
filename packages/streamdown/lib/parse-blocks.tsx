import { Lexer, type Token } from "marked";

// Regex patterns moved to top level for performance
// Footnote identifiers must be alphanumeric, underscore, or hyphen (e.g., [^1], [^note], [^my-note])
// Previously used [^\]\s] which incorrectly matched regex character classes like [^\s...]
const footnoteDefinitionPattern = /\[\^[\w-]{1,200}\]:/;
// Link definitions are stored in the lexer; lexing a stream tail alone does not
// see definitions from earlier blocks, so duplicate labels can diverge from a
// full parse. Skip incremental reuse when any are present. GFM allows 0–3
// leading spaces before a definition (4+ is an indented code block).
const linkDefinitionPattern = /^ {0,3}\[[^\]]+\]:/m;

// These checks run on the whole document for every streaming update. Each
// keeps the previous input and its result; when the new input extends it,
// only the region where a new match could end is tested again.
interface ScanMemo {
  found: boolean;
  input: string;
}

const extendsMemo = (memo: ScanMemo | null, input: string): memo is ScanMemo =>
  memo !== null &&
  input.length >= memo.input.length &&
  input.startsWith(memo.input);

// The longest footnote match: "[^", a 200-character label, "]", one more.
const footnoteWindow = 205;
// A footnote reference is `[^label]` not followed by ":", that is
// /\[\^[\w-]{1,200}\](?!:)/. Its `(?!:)` can drop a match at the very end of
// the input once ":" arrives.
// A match followed by a known non-colon character is permanent, so track
// those and test the end of the input separately.
const followedFootnoteReferencePattern = /\[\^[\w-]{1,200}\][^:]/;
const trailingFootnoteReferencePattern = /\[\^[\w-]{1,200}\]$/;

let footnoteReferenceMemo: ScanMemo | null = null;
let footnoteDefinitionMemo: ScanMemo | null = null;
let linkDefinitionMemo: ScanMemo | null = null;

const footnoteTail = (memo: ScanMemo, input: string): string =>
  input.slice(Math.max(0, memo.input.length - footnoteWindow));

export const hasFootnoteReference = (input: string): boolean => {
  const memo = footnoteReferenceMemo;
  const followed = extendsMemo(memo, input)
    ? memo.found ||
      followedFootnoteReferencePattern.test(footnoteTail(memo, input))
    : followedFootnoteReferencePattern.test(input);
  footnoteReferenceMemo = { input, found: followed };
  return (
    followed ||
    trailingFootnoteReferencePattern.test(input.slice(-footnoteWindow))
  );
};

export const hasFootnoteDefinition = (input: string): boolean => {
  const memo = footnoteDefinitionMemo;
  const found = extendsMemo(memo, input)
    ? memo.found || footnoteDefinitionPattern.test(footnoteTail(memo, input))
    : footnoteDefinitionPattern.test(input);
  footnoteDefinitionMemo = { input, found };
  return found;
};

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

// An HTML comment, or the start of a tag as its slash and its name. Names can hold
// hyphens and colons (custom tags like <ai-thinking>). A comment that is still open
// at the end of the input runs up to it, so the scan stays linear.
const htmlTagPattern =
  /<!--[\s\S]*?(?:-->|$)|<(\/?)([A-Za-z][\w:-]*)(?=[\s>/])/g;

// The end of a tag, or a quoted attribute value, which can hold a ">". A quote only
// starts a value after "=", and one without an end is ordinary text.
const tagEndPattern = />|=\s*(?:"[^"]*"|'[^']*')/g;

// The end of the tag whose name ends at `from`, or -1 when it is still open at the
// end of the input
const findTagEnd = (text: string, from: number): number => {
  const parts = new RegExp(tagEndPattern);
  parts.lastIndex = from;
  let part = parts.exec(text);
  while (part && part[0] !== ">") {
    part = parts.exec(text);
  }
  return part ? parts.lastIndex : -1;
};

// In text, a tag can also be hidden by an escape or by inline code, which starts
// with a run of backticks.
const inlineTagPattern = new RegExp(
  `${/\\[\s\S]|`+/.source}|${htmlTagPattern.source}`,
  "g"
);
const backtickRunPattern = /`+/g;

// The end of the first run of `length` backticks at or after `from`
const findRunEnd = (text: string, length: number, from: number): number => {
  const runs = new RegExp(backtickRunPattern);
  runs.lastIndex = from;
  let run = runs.exec(text);
  while (run && run[0].length !== length) {
    run = runs.exec(text);
  }
  return run ? run.index + length : from;
};

// The block tokens inside a list or quote
const nestedBlocks = (token: Token): Token[] | undefined => {
  if (token.type === "list") {
    return token.items;
  }
  if (token.type === "list_item" || token.type === "blockquote") {
    return token.tokens;
  }
};

// The elements that are open after the HTML read so far, outermost first. The
// number of open elements per name lets a closing tag that matches none of them
// be ignored without searching the stack.
class OpenElements {
  private readonly counts = new Map<string, number>();
  private readonly stack: string[] = [];

  get isEmpty(): boolean {
    return this.stack.length === 0;
  }

  // Tags in code are only text, also in a code block inside a list or quote.
  read(token: Token): void {
    if (token.type === "code") {
      return;
    }
    if (token.type === "html") {
      this.readTags(token.raw, htmlTagPattern);
      return;
    }
    const children = nestedBlocks(token);
    if (!children) {
      this.readTags(token.raw, inlineTagPattern);
      return;
    }
    for (const child of children) {
      this.read(child);
    }
  }

  // Inline code ends at the next run of as many backticks. A run without such an
  // end is only text. Knowing where the last run of each length starts tells
  // them apart without a search, so the scan stays linear.
  private readTags(text: string, pattern: RegExp): void {
    const lastRuns = new Map<number, number>();
    for (const run of text.matchAll(backtickRunPattern)) {
      lastRuns.set(run[0].length, run.index);
    }
    const parts = new RegExp(pattern);
    let match = parts.exec(text);
    while (match) {
      const [part, slash, name] = match;
      if (name) {
        parts.lastIndex = this.readTag(text, parts.lastIndex, name, slash);
      } else if (
        part.startsWith("`") &&
        (lastRuns.get(part.length) ?? -1) > match.index
      ) {
        parts.lastIndex = findRunEnd(text, part.length, parts.lastIndex);
      }
      match = parts.exec(text);
    }
  }

  // Returns where the tag ends. One that is still open changes nothing yet.
  private readTag(
    text: string,
    nameEnd: number,
    name: string,
    slash: string
  ): number {
    const end = findTagEnd(text, nameEnd);
    if (end === -1) {
      return text.length;
    }
    const tagName = name.toLowerCase();
    if (slash) {
      this.close(tagName);
    } else if (!(voidElements.has(tagName) || text[end - 2] === "/")) {
      this.stack.push(tagName);
      this.counts.set(tagName, (this.counts.get(tagName) ?? 0) + 1);
    }
    return end;
  }

  // Also closes the elements left open inside the closed one, such as an <li>
  // without </li>.
  private close(tagName: string): void {
    if (!this.counts.get(tagName)) {
      return;
    }
    let closed: string | undefined;
    while (closed !== tagName) {
      closed = this.stack.pop() as string;
      this.counts.set(closed, (this.counts.get(closed) as number) - 1);
    }
  }
}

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

const mergeTokensIntoBlocks = (tokens: Token[]): string[] => {
  // Post-process to merge consecutive blocks that belong together
  const mergedBlocks: string[] = [];
  const openElements = new OpenElements(); // Elements opened by an HTML block
  let previousTokenWasCode = false; // Track if previous non-space token was a code block

  for (const token of tokens) {
    const currentBlock = token.raw;
    const mergedBlocksLen = mergedBlocks.length;

    // Inside an HTML block: merge with the previous block until every element
    // opened by it is closed.
    if (!openElements.isEmpty) {
      mergedBlocks[mergedBlocksLen - 1] += currentBlock;
      openElements.read(token);
      continue;
    }

    if (token.type === "html" && token.block) {
      openElements.read(token);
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
