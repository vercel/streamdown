import { resolveLinkClose } from "./link-destination";

// Single-pass classification of a text into code and prose regions.
//
// Healing runs on every streaming token, and every handler needs to know
// whether a candidate delimiter sits in prose or in code. A single scan
// paints a region code for every position, memoized per input string, so
// each query is O(1) and healing stays linear in the input no matter how
// many delimiters it holds. The lazy masks below answer the same question
// for math, link URLs, and HTML tags.
//
// Fence and span semantics follow CommonMark:
//
// - A fence opens only at the start of a line, with any indentation, after any
//   block quote and list markers. CommonMark caps a top-level fence at 3
//   spaces, but fences nested in list items carry deeper absolute indents and
//   a line-based scan has no list context. Reading an indented line as code is
//   the safe direction: healing then leaves it alone instead of corrupting it.
// - A fence inside a block quote reads its lines after the quote markers, and
//   ends with the quote: a line with fewer markers closes it, because fenced
//   code has no lazy continuation. Likewise a fence opened on a list marker's
//   line ends with the item, at a non-blank line indented short of its
//   content. A fence opened on a later line of an item keeps the lenient
//   reading above.
// - Both ``` and ~~~ fences are recognized, with runs of 3 or more.
// - The info string of a backtick fence cannot contain a backtick
//   (a line like ```code``` is inline code, not a fence).
// - A fence closes on a run of the same character at least as long as the
//   opener, alone on its line. Lines may end in \n or \r\n.
// - A line indented four or more columns is code only where nothing else can
//   claim the indent, as described at isIndentedCodeLine.
// - An inline code span opened by a run of N backticks closes only on a run
//   of exactly N backticks. Other runs are literal inside the span.
// - A span cannot cross a blank line: inline parsing is paragraph-scoped, so
//   an unmatched run in a finished paragraph stays literal prose.

export const REGION = {
  PROSE: 0,
  /** The ``` or ~~~ run that opens or closes a fence */
  FENCE_MARKER: 1,
  /** The info string on a fence opener line. Neither prose nor code body. */
  FENCE_INFO: 2,
  FENCE_BODY: 3,
  /** A complete inline code span, including its backtick markers */
  CODE_SPAN: 4,
  /** An inline code span whose closing run has not arrived yet */
  CODE_SPAN_OPEN: 5,
  /** A line of an indented code block, including its indentation */
  INDENTED_CODE: 6,
} as const;

export type Region = (typeof REGION)[keyof typeof REGION];

export interface OpenFence {
  char: "`" | "~";
  /** Length of the opening run; a closer must be at least this long */
  length: number;
  /**
   * Content column of the list item the opener line starts, measured after
   * the quote markers. Zero when the opener line starts no list item.
   */
  listIndent: number;
  /** Block quote markers before the opener; each body line must repeat them */
  quoteDepth: number;
}

export interface OpenSpan {
  /** Length of the opening run; the closer must match it exactly */
  runLength: number;
  /** Index of the first backtick of the opening run */
  start: number;
}

export interface TextScan {
  autolinkMask: Uint8Array | null;
  /** The autolink mask when URLs also end at CJK punctuation */
  autolinkMaskCjk: Uint8Array | null;
  htmlTagMask: Uint8Array | null;
  linkUrlMask: Uint8Array | null;
  /** Lazily computed; stays null until first needed */
  mathMask: Uint8Array | null;
  /** The math mask when a lone `$` is text, also lazily computed */
  mathMaskWithoutDollar: Uint8Array | null;
  openFence: OpenFence | null;
  openSpan: OpenSpan | null;
  regions: Uint8Array;
  text: string;
}

const FENCE_RUN_PATTERN = /^(`{3,}|~{3,})(.*)$/;

const isDigit = (char: string | undefined): boolean =>
  char !== undefined && char >= "0" && char <= "9";

// Index just past a list marker and its space at `start`, or -1
const skipListMarker = (text: string, start: number): number => {
  let i = start;
  if (text[i] === "-" || text[i] === "*" || text[i] === "+") {
    i += 1;
  } else {
    while (isDigit(text[i]) && i - start < 9) {
      i += 1;
    }
    if (i === start || (text[i] !== "." && text[i] !== ")")) {
      return -1;
    }
    i += 1;
  }
  return text[i] === " " ? i + 1 : -1;
};

export interface ContainerPrefix {
  /** Index of the first character after the markers and indentation */
  contentStart: number;
  listIndent: number;
  quoteDepth: number;
}

// Walks the block quote and list markers that open a line. A single forward
// pass: a regex with nested repetition over these markers backtracks
// exponentially on a line of repeated list markers.
export const skipContainerPrefix = (
  text: string,
  lineStart: number,
  lineEnd: number
): ContainerPrefix => {
  let quoteDepth = 0;
  let afterQuotes = lineStart;
  let startsItem = false;
  let i = lineStart;
  for (;;) {
    while (i < lineEnd && text[i] === " ") {
      i += 1;
    }
    if (text[i] === ">") {
      quoteDepth += 1;
      i += text[i + 1] === " " ? 2 : 1;
      afterQuotes = i;
      startsItem = false;
      continue;
    }
    const afterMarker = i < lineEnd ? skipListMarker(text, i) : -1;
    if (afterMarker === -1) {
      return {
        contentStart: i,
        listIndent: startsItem ? i - afterQuotes : 0,
        quoteDepth,
      };
    }
    i = afterMarker;
    startsItem = true;
  }
};

// Index just past up to `depth` block quote markers at the start of a line,
// or -1 if the line carries fewer
const skipQuoteMarkers = (
  text: string,
  lineStart: number,
  lineEnd: number,
  depth: number
): number => {
  let i = lineStart;
  for (let found = 0; found < depth; found += 1) {
    while (i < lineEnd && text[i] === " ") {
      i += 1;
    }
    if (text[i] !== ">") {
      return -1;
    }
    i += 1;
    if (text[i] === " ") {
      i += 1;
    }
  }
  return i;
};

const paintFenceOpener = (
  regions: Uint8Array,
  lineStart: number,
  lineEnd: number,
  indentLength: number,
  markerLength: number
): void => {
  const markerStart = lineStart + indentLength;
  regions.fill(REGION.FENCE_MARKER, markerStart, markerStart + markerLength);
  // Info string plus the line terminator belong to the fence.
  regions.fill(
    REGION.FENCE_INFO,
    markerStart + markerLength,
    Math.min(lineEnd + 1, regions.length)
  );
};

// Whether a line inside an open fence closes it: optional indent, then a run
// of the fence character at least as long as the opener, then only whitespace
const isFenceCloser = (
  text: string,
  contentStart: number,
  lineEnd: number,
  fence: OpenFence
): boolean => {
  let i = contentStart;
  while (i < lineEnd && text[i] === " ") {
    i += 1;
  }
  let runLength = 0;
  while (i < lineEnd && text[i] === fence.char) {
    i += 1;
    runLength += 1;
  }
  if (runLength < fence.length) {
    return false;
  }
  while (i < lineEnd) {
    if (text[i] !== " " && text[i] !== "\t" && text[i] !== "\r") {
      return false;
    }
    i += 1;
  }
  return true;
};

const openFenceAt = (
  text: string,
  regions: Uint8Array,
  lineStart: number,
  lineEnd: number
): OpenFence | null => {
  const contentEnd =
    lineEnd > lineStart && text[lineEnd - 1] === "\r" ? lineEnd - 1 : lineEnd;
  const prefix = skipContainerPrefix(text, lineStart, contentEnd);
  const opener = text
    .slice(prefix.contentStart, contentEnd)
    .match(FENCE_RUN_PATTERN);
  if (!opener) {
    return null;
  }
  const [, run, info] = opener;
  const char = run[0] as "`" | "~";
  // A backtick fence's info string cannot contain a backtick; such a line is
  // inline code instead
  if (char === "`" && info.includes("`")) {
    return null;
  }
  paintFenceOpener(
    regions,
    lineStart,
    lineEnd,
    prefix.contentStart - lineStart,
    run.length
  );
  return {
    char,
    length: run.length,
    listIndent: prefix.listIndent,
    quoteDepth: prefix.quoteDepth,
  };
};

// Index where a body line's content starts inside its fence's containers, or
// -1 if the line leaves them and so ends the fence
const fenceContentStart = (
  text: string,
  lineStart: number,
  lineEnd: number,
  fence: OpenFence
): number => {
  const contentStart = skipQuoteMarkers(
    text,
    lineStart,
    lineEnd,
    fence.quoteDepth
  );
  if (contentStart === -1 || fence.listIndent === 0) {
    return contentStart;
  }
  let i = contentStart;
  while (i < lineEnd && text[i] === " ") {
    i += 1;
  }
  const blank = i === lineEnd || (text[i] === "\r" && i + 1 === lineEnd);
  return blank || i - contentStart >= fence.listIndent ? contentStart : -1;
};

const paintFences = (text: string, regions: Uint8Array): OpenFence | null => {
  const n = text.length;
  let openFence: OpenFence | null = null;
  let lineStart = 0;

  while (lineStart < n) {
    let lineEnd = text.indexOf("\n", lineStart);
    if (lineEnd === -1) {
      lineEnd = n;
    }

    const contentStart = openFence
      ? fenceContentStart(text, lineStart, lineEnd, openFence)
      : -1;
    if (openFence && contentStart === -1) {
      // The block quote or list item ended, taking the fence with it
      openFence = null;
    }

    if (!openFence) {
      openFence = openFenceAt(text, regions, lineStart, lineEnd);
    } else if (isFenceCloser(text, contentStart, lineEnd, openFence)) {
      regions.fill(REGION.FENCE_MARKER, lineStart, lineEnd);
      openFence = null;
    } else {
      regions.fill(REGION.FENCE_BODY, lineStart, Math.min(lineEnd + 1, n));
    }

    lineStart = lineEnd + 1;
  }

  return openFence;
};

const INDENTED_LINE_HINT = /(?:^|\n)(?: {4}| {0,3}\t)/;
const INDENTED_LINE = /^(?: {4}| {0,3}\t)/;
const UNINDENTED_LINE = /^[^ \t]/;
const TAG_LINE = /^[ \t]*<[\w!/?-]/;
// A list marker or footnote label, whose content may be indented on later lines.
// The first star of a thematic break like * * * is not a marker.
const CONTAINER_LINE =
  /^[ \t>]*(?!(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,})\r?$)(?:(?:[-+*]|\d{1,9}[.)])(?:[ \t\r]|$)|\[\^[^\]\s]+\]:)/;
const HEADING_OR_BREAK =
  /^(?: {0,3}>)* {0,3}(?:#{1,6}(?:[ \t\r]|$)|(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})\r?$)/;
const DISPLAY_MATH_DELIMITER = /\$\$|\\[[\]]/g;

const isInDisplayMathAfter = (line: string, inMath: boolean): boolean => {
  let open = inMath;
  for (const [delimiter] of line.matchAll(DISPLAY_MATH_DELIMITER)) {
    open = delimiter === "$$" ? !open : delimiter === "\\[";
  }
  return open;
};

interface OpenBlocks {
  block: "none" | "paragraph" | "html" | "code";
  /** Whether a list item or footnote may still claim an indented line */
  inContainer: boolean;
  inMath: boolean;
}

// An indent of four columns is only code when no open block can claim it, and
// healing prose is the behavior to fall back on, so a line stays prose when it:
//
// - continues a paragraph or an HTML block
// - may belong to a list item or footnote. Telling an item's paragraph from
//   its code takes the item's content column, so nothing after a list marker
//   counts until an unindented line ends the list
// - is in display math that is still open
// - starts the block with a list marker, which reads as a nested item
// - starts the block with an HTML tag, which normalizeHtmlIndentation in
//   Streamdown turns back into markup
const isIndentedCodeLine = (line: string, open: OpenBlocks): boolean => {
  if (open.inContainer || open.inMath || !INDENTED_LINE.test(line)) {
    return false;
  }
  return (
    open.block === "code" ||
    (open.block === "none" &&
      !(TAG_LINE.test(line) || CONTAINER_LINE.test(line)))
  );
};

// Updates the open blocks after a line of prose. Only a blank line ends an
// HTML block.
const readProseLine = (line: string, open: OpenBlocks): void => {
  const isHtml = open.block === "html";
  const endsParagraph = !isHtml && HEADING_OR_BREAK.test(line);
  if (CONTAINER_LINE.test(line)) {
    open.inContainer = true;
  } else if (
    UNINDENTED_LINE.test(line) &&
    (endsParagraph || open.block === "none" || open.block === "code")
  ) {
    // Not a lazy continuation line, so it ends the list
    open.inContainer = false;
  }
  open.inMath = isInDisplayMathAfter(line, open.inMath);
  if (endsParagraph) {
    open.block = "none";
  } else if (!isHtml) {
    open.block = TAG_LINE.test(line) ? "html" : "paragraph";
  }
};

// Updates the open blocks after a line of a fence. A list marker may come
// before the opener, but markers in the body are code.
const readFenceLine = (
  line: string,
  startsInProse: boolean,
  open: OpenBlocks
): void => {
  if (startsInProse && CONTAINER_LINE.test(line)) {
    open.inContainer = true;
  } else if (UNINDENTED_LINE.test(line) && open.block !== "html") {
    open.inContainer = false;
  }
  if (open.block !== "html") {
    open.block = "none";
  }
};

const paintIndentedCode = (text: string, regions: Uint8Array): void => {
  if (!INDENTED_LINE_HINT.test(text)) {
    return;
  }
  const n = text.length;
  const open: OpenBlocks = { block: "none", inContainer: false, inMath: false };
  let lineStart = 0;

  while (lineStart < n) {
    let lineEnd = text.indexOf("\n", lineStart);
    if (lineEnd === -1) {
      lineEnd = n;
    }
    const line = text.slice(lineStart, lineEnd);

    if (line.trim() === "") {
      // Indented code continues past a blank line
      open.block = open.block === "code" ? "code" : "none";
    } else if (regions[lineEnd - 1] !== REGION.PROSE) {
      readFenceLine(line, regions[lineStart] === REGION.PROSE, open);
    } else if (isIndentedCodeLine(line, open)) {
      regions.fill(REGION.INDENTED_CODE, lineStart, Math.min(lineEnd + 1, n));
      open.block = "code";
    } else {
      readProseLine(line, open);
    }

    lineStart = lineEnd + 1;
  }
};

const measureBacktickRun = (text: string, start: number): number => {
  let end = start + 1;
  while (end < text.length && text[end] === "`") {
    end += 1;
  }
  return end;
};

// A blank line ends the paragraph, and with it any chance of closing a span
const isParagraphBreakAt = (text: string, newlineIndex: number): boolean => {
  let j = newlineIndex + 1;
  while (
    j < text.length &&
    (text[j] === " " || text[j] === "\t" || text[j] === "\r")
  ) {
    j += 1;
  }
  return j < text.length && text[j] === "\n";
};

// Outside a span only a backtick changes anything, so jump to the next prose
// backtick that could open one, applying the escape the scan would have seen
// on the character before it. Returns -1 when none remains.
const nextSpanOpener = (
  text: string,
  regions: Uint8Array,
  from: number
): number => {
  let i = from;
  for (;;) {
    const next = text.indexOf("`", i);
    if (next === -1) {
      return -1;
    }
    const escaped =
      next > i && regions[next - 1] === REGION.PROSE && isEscaped(text, next);
    if (regions[next] === REGION.PROSE && !escaped) {
      return next;
    }
    i = next + 1;
  }
};

const paintSpans = (text: string, regions: Uint8Array): OpenSpan | null => {
  const n = text.length;
  let spanStart = -1;
  let spanRunLength = 0;
  let i = 0;

  while (i < n) {
    if (spanStart < 0) {
      i = nextSpanOpener(text, regions, i);
      if (i === -1) {
        break;
      }
      const openerEnd = measureBacktickRun(text, i);
      spanStart = i;
      spanRunLength = openerEnd - i;
      i = openerEnd;
      continue;
    }

    // Inside a span from here on. Backslashes are literal in code.
    if (regions[i] !== REGION.PROSE) {
      // A span cannot cross into a fence, so leave it marked open up to here
      regions.fill(REGION.CODE_SPAN_OPEN, spanStart, i);
      spanStart = -1;
      i += 1;
      continue;
    }
    if (text[i] === "\n" && isParagraphBreakAt(text, i)) {
      // The unmatched opener stays literal prose in its finished paragraph
      spanStart = -1;
      i += 1;
      continue;
    }
    if (text[i] !== "`") {
      i += 1;
      continue;
    }

    const runEnd = measureBacktickRun(text, i);
    // A run of a different length is literal inside the open span
    if (runEnd - i === spanRunLength) {
      regions.fill(REGION.CODE_SPAN, spanStart, runEnd);
      spanStart = -1;
    }
    i = runEnd;
  }

  if (spanStart >= 0) {
    regions.fill(REGION.CODE_SPAN_OPEN, spanStart, n);
    return { start: spanStart, runLength: spanRunLength };
  }
  return null;
};

const scanText = (text: string): TextScan => {
  const regions = new Uint8Array(text.length);
  const openFence = paintFences(text, regions);
  paintIndentedCode(text, regions);
  const openSpan = paintSpans(text, regions);
  return {
    text,
    regions,
    openFence,
    openSpan,
    mathMask: null,
    mathMaskWithoutDollar: null,
    linkUrlMask: null,
    htmlTagMask: null,
    autolinkMask: null,
    autolinkMaskCjk: null,
  };
};

// Memoize the most recent scan. Handlers query many positions of the same
// string, and remend's handler chain passes each handler's output to the
// next, so a single-entry cache gives O(1) queries within a handler while
// staying O(n) per handler overall.
let cachedText: string | null = null;
let cachedScan: TextScan | null = null;

export const getScan = (text: string): TextScan => {
  if (cachedScan !== null && text === cachedText) {
    return cachedScan;
  }
  const scan = scanText(text);
  cachedText = text;
  cachedScan = scan;
  return scan;
};

// Drops the memoized scan so a long streamed message and its region array
// are not retained between remend() calls
export const clearScanCache = (): void => {
  cachedText = null;
  cachedScan = null;
};

/** A code construct here means a code block or inline span. */
export const isCodeAt = (scan: TextScan, position: number): boolean => {
  if (position >= scan.regions.length) {
    return scan.openFence !== null || scan.openSpan !== null;
  }
  if (position < 0) {
    return false;
  }
  return scan.regions[position] !== REGION.PROSE;
};

/** Whether the position is inside a fenced code block (marker, info, or body) */
export const isFenceAt = (scan: TextScan, position: number): boolean => {
  if (position >= scan.regions.length) {
    return scan.openFence !== null;
  }
  if (position < 0) {
    return false;
  }
  const region = scan.regions[position];
  return (
    region === REGION.FENCE_MARKER ||
    region === REGION.FENCE_INFO ||
    region === REGION.FENCE_BODY
  );
};

/** Whether the position is inside a code block, fenced or indented */
export const isCodeBlockAt = (scan: TextScan, position: number): boolean =>
  isFenceAt(scan, position) || scan.regions[position] === REGION.INDENTED_CODE;

export const isCompleteSpanAt = (scan: TextScan, position: number): boolean =>
  scan.regions[position] === REGION.CODE_SPAN;

/** Whether the character at position follows an odd run of backslashes */
export const isEscaped = (text: string, position: number): boolean => {
  let backslashes = 0;
  for (let i = position - 1; i >= 0 && text[i] === "\\"; i -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
};

/** Counts non-overlapping double-character pairs (**, ~~, $$) in prose */
export const countDoublePairs = (text: string, char: string): number => {
  const scan = getScan(text);
  const pair = char + char;
  let count = 0;

  for (let i = text.indexOf(pair); i !== -1; i = text.indexOf(pair, i)) {
    // Inside math a backslash is TeX, so only markdown markers can be escaped
    const escaped = char !== "$" && isEscaped(text, i);
    if (scan.regions[i] === REGION.PROSE && !escaped) {
      count += 1;
      i += 2;
    } else {
      i += 1;
    }
  }
  return count;
};

// The masks share the empty array when their trigger character is absent, so
// plain prose skips three allocations and passes per scan
const EMPTY_MASK = new Uint8Array(0);

type MathContext =
  | "none"
  | "inlineDollar"
  | "blockDollar"
  | "inlineLatex"
  | "blockLatex";

const isLatexMathContext = (context: MathContext): boolean =>
  context === "inlineLatex" || context === "blockLatex";

const getLatexMathContext = (
  context: MathContext,
  nextChar: string
): MathContext | null => {
  if (nextChar === "[" && context === "none") {
    return "blockLatex";
  }
  if (nextChar === "]" && context === "blockLatex") {
    return "none";
  }
  if (nextChar === "(" && context === "none") {
    return "inlineLatex";
  }
  if (nextChar === ")" && context === "inlineLatex") {
    return "none";
  }
  return null;
};

const getDollarMathContext = (
  context: MathContext,
  isBlockDelimiter: boolean
): MathContext => {
  if (isBlockDelimiter) {
    return context === "blockDollar" ? "none" : "blockDollar";
  }
  if (context === "blockDollar") {
    return context;
  }
  return context === "inlineDollar" ? "none" : "inlineDollar";
};

const hasMathDelimiters = (text: string): boolean =>
  text.includes("$") || text.includes("\\(") || text.includes("\\[");

// Recognizes a math delimiter or escaped dollar at position i
interface MathDelimiter {
  /** Context in effect after the delimiter */
  context: MathContext;
  length: 1 | 2;
}

const mathDelimiterAt = (
  text: string,
  i: number,
  context: MathContext,
  singleDollar: boolean
): MathDelimiter | null => {
  const next = text[i + 1];
  if (text[i] === "\\") {
    if (next === "$") {
      return { context, length: 2 };
    }
    const latexContext = getLatexMathContext(context, next);
    return latexContext === null ? null : { context: latexContext, length: 2 };
  }
  if (text[i] === "$" && !isLatexMathContext(context)) {
    const isBlockDelimiter = next === "$";
    if (!(isBlockDelimiter || singleDollar)) {
      return null;
    }
    return {
      context: getDollarMathContext(context, isBlockDelimiter),
      length: isBlockDelimiter ? 2 : 1,
    };
  }
  return null;
};

// Math mask: for each position, whether it is inside $...$, $$...$$,
// \(...\) or \[...\]. Delimiters inside code regions are literal and do
// not change math state. A two-character delimiter marks its second
// character with the context it establishes.
const buildMathMask = (scan: TextScan, singleDollar: boolean): Uint8Array => {
  const { text, regions } = scan;
  const n = text.length;
  const mask = new Uint8Array(n);
  let context: MathContext = "none";

  let i = 0;
  while (i < n) {
    mask[i] = context === "none" ? 0 : 1;
    const delimiter: MathDelimiter | null =
      regions[i] === REGION.PROSE
        ? mathDelimiterAt(text, i, context, singleDollar)
        : null;
    if (delimiter === null) {
      i += 1;
      continue;
    }
    context = delimiter.context;
    if (delimiter.length === 2) {
      mask[i + 1] = context === "none" ? 0 : 1;
    }
    i += delimiter.length;
  }

  return mask;
};

/** Whether position is in math, where `singleDollar` decides if a lone `$` opens it */
export const inMathAt = (
  scan: TextScan,
  position: number,
  singleDollar = true
): boolean => {
  if (position < 0 || position >= scan.text.length) {
    return false;
  }
  const key = singleDollar ? "mathMask" : "mathMaskWithoutDollar";
  let mask = scan[key];
  if (mask === null) {
    mask = hasMathDelimiters(scan.text)
      ? buildMathMask(scan, singleDollar)
      : EMPTY_MASK;
    scan[key] = mask;
  }
  return mask[position] === 1;
};

// Marks the URL positions of one line: those after a "](" opener, through the
// ")" that closes the link. The close comes from resolveLinkClose, so the mask
// ends each destination exactly where the link handler does, balanced and
// escaped parentheses included. A link that doesn't close on this line paints
// nothing, as before.
const paintLinkUrlLine = (
  scan: TextScan,
  lineStart: number,
  lineEnd: number,
  mask: Uint8Array
): void => {
  const { text, regions } = scan;
  // nextCloser[i - lineStart]: the first ")" at or after i on this line, or -1.
  // It answers resolveLinkClose's fallback without rescanning the line for
  // every opener.
  const nextCloser = new Int32Array(lineEnd - lineStart + 1);
  nextCloser[lineEnd - lineStart] = -1;
  for (let i = lineEnd - 1; i >= lineStart; i -= 1) {
    nextCloser[i - lineStart] =
      text[i] === ")" ? i : nextCloser[i - lineStart + 1];
  }

  let i = lineStart;
  while (i < lineEnd) {
    const isOpener =
      text[i] === "(" &&
      i > 0 &&
      text[i - 1] === "]" &&
      regions[i] === REGION.PROSE;
    if (!isOpener) {
      i += 1;
      continue;
    }
    const open = i;
    const close = resolveLinkClose(
      text,
      open,
      () => nextCloser[open + 1 - lineStart]
    );
    if (close === -1 || close >= lineEnd) {
      i += 1;
      continue;
    }
    mask.fill(1, open + 1, close + 1);
    i = close + 1;
  }
};

// Link/image URL mask: positions inside the (url) part of [text](url).
// Delimiters inside code regions are literal and never open or close a URL.
const buildLinkUrlMask = (scan: TextScan): Uint8Array => {
  const { text } = scan;
  const n = text.length;
  const mask = new Uint8Array(n);
  let lineStart = 0;

  while (lineStart < n) {
    let lineEnd = text.indexOf("\n", lineStart);
    if (lineEnd === -1) {
      lineEnd = n;
    }
    paintLinkUrlLine(scan, lineStart, lineEnd, mask);
    lineStart = lineEnd + 1;
  }

  return mask;
};

export const inLinkUrlAt = (scan: TextScan, position: number): boolean => {
  if (position < 0 || position >= scan.text.length) {
    return false;
  }
  if (scan.linkUrlMask === null) {
    scan.linkUrlMask = scan.text.includes("](")
      ? buildLinkUrlMask(scan)
      : EMPTY_MASK;
  }
  return scan.linkUrlMask[position] === 1;
};

// HTML tag mask: positions after a "<" that begins a plausible tag (letter
// or /), through the closing ">" inclusive, within a single line. Angle
// brackets inside code regions are literal and never open or close a tag.
const buildHtmlTagMask = (scan: TextScan): Uint8Array => {
  const { text, regions } = scan;
  const n = text.length;
  const mask = new Uint8Array(n);
  let inTag = false;

  for (let i = 0; i < n; i += 1) {
    if (text[i] === "\n") {
      inTag = false;
      continue;
    }
    mask[i] = inTag ? 1 : 0;
    if (regions[i] !== REGION.PROSE) {
      continue;
    }
    if (text[i] === ">") {
      inTag = false;
    } else if (text[i] === "<") {
      const next = text[i + 1];
      inTag =
        next !== undefined &&
        ((next >= "a" && next <= "z") ||
          (next >= "A" && next <= "Z") ||
          next === "/");
    }
  }

  return mask;
};

export const inHtmlTagAt = (scan: TextScan, position: number): boolean => {
  if (position < 0 || position >= scan.text.length) {
    return false;
  }
  if (scan.htmlTagMask === null) {
    scan.htmlTagMask = scan.text.includes("<")
      ? buildHtmlTagMask(scan)
      : EMPTY_MASK;
  }
  return scan.htmlTagMask[position] === 1;
};

// Literal autolink mask: positions inside a bare http://, https:// or www.
// URL, which GFM links without any markup. A marker there is part of the
// URL, like the _ in https://example.com/_next, but GFM leaves trailing
// punctuation out of the link, so the ** in **https://example.com** still
// closes. These are the rules of micromark's GFM autolink literals:
//
// - http:// and https:// can't follow an ASCII letter. www. only starts a
//   link at the start of a line or block quote, after a space or tab, or
//   after one of ( * _ [ ] ~.
// - The domain runs to whitespace or punctuation other than - . _, and isn't
//   linked when its last two segments have an underscore.
// - The URL runs to whitespace, a <, or a ] followed by ( or [, and leaves
//   out trailing ! " ' ) * , . : ; ? _ ~ ] and character references like
//   &amp;.
// - A URL in code, a tag or a link destination isn't a literal autolink.
//
// Like micromark, characters are tested as UTF-16 code units, so an emoji
// counts as neither whitespace nor punctuation.
//
// With the CJK boundary on, the URL also ends at the CJK punctuation
// @streamdown/cjk splits links at, so the ** in **https://example.com/**、
// closes there too. Without that plugin GFM links past it, so it's opt-in.
const AUTOLINK_START_PATTERN = /https?:\/\/|www\./gi;
const AUTOLINK_HINT_PATTERN = /:\/\/|www\./i;
// The first character that ends a URL: none of these are surrogates, so a
// search over the whole text agrees with a test per code unit
const AUTOLINK_END_PATTERN = /[\s<]|\][([]/g;
const AUTOLINK_END_CJK_PATTERN =
  /[\s<。．，、？！：；（）【】「」『』〈〉《》]|\][([]/g;
const AUTOLINK_TRAIL = "!\"')*,.:;?_~]";
const WWW_PREVIOUS = " \t\n\r(*_[]~";
const whitespaceOrPunctuationPattern = /[\s\p{P}\p{S}]/u;

const isAsciiLetter = (char: string | undefined): boolean =>
  char !== undefined &&
  ((char >= "a" && char <= "z") || (char >= "A" && char <= "Z"));

// Letters and digits skip the Unicode test, which dominates the scan
const isDomainChar = (char: string): boolean =>
  isAsciiLetter(char) ||
  (char >= "0" && char <= "9") ||
  char === "-" ||
  char === "." ||
  char === "_" ||
  !whitespaceOrPunctuationPattern.test(char);

// Whether a literal autolink can start at the http://, https:// or www. at
// `start`, given the character before it and the one after the prefix
const opensAutolink = (
  text: string,
  start: number,
  prefix: string
): boolean => {
  const previous = text[start - 1];
  const next = text[start + prefix.length];
  if (next === undefined) {
    return false;
  }
  if (prefix.length !== 4) {
    return (
      !isAsciiLetter(previous) &&
      next > " " &&
      next !== "\x7f" &&
      !whitespaceOrPunctuationPattern.test(next)
    );
  }
  if (previous === undefined || WWW_PREVIOUS.includes(previous)) {
    return true;
  }
  // Otherwise only block quote markers may come before it on its line
  let i = start;
  while (i > 0 && (text[i - 1] === ">" || text[i - 1] === " ")) {
    i -= 1;
  }
  return previous === ">" && (i === 0 || text[i - 1] === "\n");
};

// Where the punctuation GFM drops from the end of [start, end) begins
const trimAutolinkTrail = (
  text: string,
  start: number,
  end: number
): number => {
  let i = end;
  while (i > start) {
    if (text[i - 1] === ";") {
      // A character reference like &amp; trails as a whole
      let j = i - 2;
      while (j >= start && isAsciiLetter(text[j])) {
        j -= 1;
      }
      if (j < i - 2 && j >= start && text[j] === "&") {
        i = j;
        continue;
      }
    }
    if (!AUTOLINK_TRAIL.includes(text[i - 1])) {
      break;
    }
    i -= 1;
  }
  return i;
};

interface AutolinkRun {
  end: number;
  trimmedEnd: number;
}

// Where the literal autolink whose domain starts at `domainStart` ends, or -1
// when GFM doesn't link it, and where the next one can start
const measureAutolink = (
  text: string,
  domainStart: number,
  run: AutolinkRun,
  endPattern: RegExp
): { end: number; skipTo: number } => {
  let domainEnd = domainStart;
  while (domainEnd < text.length && isDomainChar(text[domainEnd])) {
    domainEnd += 1;
  }
  // Rejected domains can leave more candidates in the same URL run. Reuse
  // both its boundary and trimmed endpoint instead of rescanning the suffix.
  if (domainEnd > run.end) {
    endPattern.lastIndex = domainEnd;
    run.end = endPattern.exec(text)?.index ?? text.length;
    run.trimmedEnd = trimAutolinkTrail(text, domainStart, run.end);
  }
  const end = Math.max(domainStart, run.trimmedEnd);
  // An underscore in the domain's last two segments rejects the link. A www.
  // inside that domain can only link if it starts after the underscore.
  let dots = 0;
  for (let i = Math.min(domainEnd, end) - 1; i >= domainStart; i -= 1) {
    if (text[i] === "_") {
      return { end: -1, skipTo: i + 1 };
    }
    if (text[i] === "." && ++dots === 2) {
      break;
    }
  }
  return { end, skipTo: end };
};

const buildAutolinkMask = (
  scan: TextScan,
  cjkBoundary: boolean
): Uint8Array => {
  const { text, regions } = scan;
  const mask = new Uint8Array(text.length);
  const pattern = AUTOLINK_START_PATTERN;
  const endPattern = cjkBoundary
    ? AUTOLINK_END_CJK_PATTERN
    : AUTOLINK_END_PATTERN;
  const run: AutolinkRun = { end: -1, trimmedEnd: -1 };
  pattern.lastIndex = 0;

  for (let match = pattern.exec(text); match !== null; ) {
    const start = match.index;
    const prefix = match[0];
    // An unclosed code span is literal text
    const inProse =
      regions[start] === REGION.PROSE ||
      regions[start] === REGION.CODE_SPAN_OPEN;
    if (
      inProse &&
      opensAutolink(text, start, prefix) &&
      !inHtmlTagAt(scan, start) &&
      !inLinkUrlAt(scan, start)
    ) {
      const domainStart = prefix.length === 4 ? start : start + prefix.length;
      const { end, skipTo } = measureAutolink(
        text,
        domainStart,
        run,
        endPattern
      );
      if (end !== -1) {
        mask.fill(1, start, end);
      }
      // Resuming past each URL keeps the scan linear
      pattern.lastIndex = Math.max(pattern.lastIndex, skipTo);
    }
    match = pattern.exec(text);
  }

  return mask;
};

/** Whether position is in a bare URL, where `cjkBoundary` decides if CJK punctuation ends it */
export const inAutolinkAt = (
  scan: TextScan,
  position: number,
  cjkBoundary = false
): boolean => {
  if (position < 0 || position >= scan.text.length) {
    return false;
  }
  const key = cjkBoundary ? "autolinkMaskCjk" : "autolinkMask";
  let mask = scan[key];
  if (mask === null) {
    mask = AUTOLINK_HINT_PATTERN.test(scan.text)
      ? buildAutolinkMask(scan, cjkBoundary)
      : EMPTY_MASK;
    scan[key] = mask;
  }
  return mask[position] === 1;
};
