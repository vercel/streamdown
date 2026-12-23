import { Lexer, type Token } from "marked";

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

interface OpenFence {
  char: number;
  len: number;
  listIndent: number;
  quoteDepth: number;
}

interface OpenHtmlBlock {
  end: string;
  listIndent: number;
  quoteDepth: number;
}

interface FootnoteCheckpoint {
  def: boolean;
  fence: OpenFence | null;
  html: OpenHtmlBlock | null;
  inParagraph: boolean;
  listIndent: number;
  offset: number;
  ref: boolean;
}

interface FootnoteMemo {
  checkpoint: FootnoteCheckpoint;
  def: boolean;
  input: string;
  openParaLastTick: number;
  openParaListIndent: number;
  openParaUnmatched: boolean;
  prefix: string;
  ref: boolean;
}

const emptyFootnoteCheckpoint: FootnoteCheckpoint = {
  def: false,
  fence: null,
  html: null,
  inParagraph: false,
  listIndent: 0,
  offset: 0,
  ref: false,
};

let footnoteMemo: FootnoteMemo | null = null;
let noBracketMemo: { input: string; offset: number; prefix: string } | null =
  null;
let linkDefinitionMemo: ScanMemo | null = null;

// Footnote identifiers must be alphanumeric, underscore, or hyphen (1-200 chars).
const isFootnoteLabelChar = (c: number): boolean =>
  (c >= 48 && c <= 57) ||
  (c >= 65 && c <= 90) ||
  (c >= 97 && c <= 122) ||
  c === 95 ||
  c === 45;

const scanProseForFootnotes = (
  seg: string,
  start: number,
  end: number,
  flags: { def: boolean; ref: boolean }
): void => {
  for (let i = start; i < end && !(flags.ref && flags.def); ) {
    const hit = seg.indexOf("[^", i);
    if (hit === -1 || hit >= end) {
      return;
    }
    let j = hit + 2;
    const limit = Math.min(end, j + 200);
    while (j < limit && isFootnoteLabelChar(seg.charCodeAt(j))) {
      j += 1;
    }
    if (j > hit + 2 && j < end && seg.charCodeAt(j) === 93) {
      if (j + 1 < end && seg.charCodeAt(j + 1) === 58) {
        flags.def = true;
      } else {
        flags.ref = true;
      }
      i = j + 1;
    } else {
      i = hit + 2;
    }
  }
};

// Pre-index maximal backtick runs in one O(n) pass so inline code span
// matching stays strictly linear even on adversarial backtick inputs.
const indexBacktickRuns = (
  seg: string,
  firstTick: number
): Map<number, number[]> => {
  const runs = new Map<number, number[]>();
  for (let i = firstTick; i < seg.length; ) {
    const t = seg.indexOf("`", i);
    if (t === -1) {
      break;
    }
    let j = t + 1;
    while (j < seg.length && seg.charCodeAt(j) === 96) {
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

// Scans prose outside CommonMark inline code spans. Slicing to [start, end)
// keeps every indexOf bounded to this segment so total work stays O(n).
// Returns true when an unmatched backtick run remains open in this segment.
const scanInlineForFootnotes = (
  text: string,
  start: number,
  end: number,
  flags: { def: boolean; ref: boolean }
): boolean => {
  const seg = text.slice(start, end);
  const firstTick = seg.indexOf("`");
  if (firstTick === -1) {
    scanProseForFootnotes(seg, 0, seg.length, flags);
    return false;
  }
  const runs = indexBacktickRuns(seg, firstTick);
  const cursors = new Map<number, number>();
  let unmatched = false;
  let proseStart = 0;
  for (let i = 0; i < seg.length; ) {
    const ch = seg.charCodeAt(i);
    if (ch === 92 && i + 1 < seg.length) {
      i += 2;
      continue;
    }
    if (ch !== 96) {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < seg.length && seg.charCodeAt(j) === 96) {
      j += 1;
    }
    const len = j - i;
    const closerStart = findNextRun(runs, cursors, len, j);
    if (closerStart !== -1) {
      scanProseForFootnotes(seg, proseStart, i, flags);
      i = closerStart + len;
      proseStart = i;
    } else {
      unmatched = true;
      i = j;
    }
  }
  scanProseForFootnotes(seg, proseStart, seg.length, flags);
  return unmatched;
};

const isSpacesOnly = (text: string, start: number, end: number): boolean => {
  for (let i = start; i < end; i += 1) {
    const ch = text.charCodeAt(i);
    if (ch !== 32 && ch !== 9) {
      return false;
    }
  }
  return true;
};

const skipQuoteMarkers = (
  text: string,
  start: number,
  end: number,
  maxDepth = Number.POSITIVE_INFINITY
): { depth: number; pos: number } => {
  let pos = start;
  let depth = 0;
  while (pos < end && depth < maxDepth) {
    let i = pos;
    let spaces = 0;
    while (i < end && text.charCodeAt(i) === 32 && spaces < 4) {
      i += 1;
      spaces += 1;
    }
    if (spaces > 3 || i >= end || text.charCodeAt(i) !== 62) {
      break;
    }
    depth += 1;
    pos = i + 1;
    if (
      pos < end &&
      (text.charCodeAt(pos) === 32 || text.charCodeAt(pos) === 9)
    ) {
      pos += 1;
    }
  }
  return { depth, pos };
};

const measureIndent = (
  text: string,
  start: number,
  end: number
): { indent: number; pos: number } => {
  let pos = start;
  let indent = 0;
  for (; pos < end; pos += 1) {
    const ch = text.charCodeAt(pos);
    if (ch === 32) {
      indent += 1;
    } else if (ch === 9) {
      indent += 4 - (indent % 4);
    } else {
      break;
    }
  }
  return { indent, pos };
};

const matchFenceRun = (
  text: string,
  pos: number,
  end: number
): { after: number; char: number; len: number } | null => {
  const ch = text.charCodeAt(pos);
  if (ch !== 96 && ch !== 126) {
    return null;
  }
  let after = pos + 1;
  while (after < end && text.charCodeAt(after) === ch) {
    after += 1;
  }
  return after - pos >= 3 ? { after, char: ch, len: after - pos } : null;
};

const atxHeadingPattern = /^#{1,6}(?:[ \t]|$)/;
const listMarkerPattern = /^(?:[-+*]|(\d{1,9})[.)])(?:[ \t]+|$)/;
const htmlTagPattern = /^<(\/?)([a-z][a-z0-9]{0,11})(?:[ \t>]|(\/)>|$)/i;
const htmlRawBlockTags = new Set(["pre", "script", "style", "textarea"]);
const htmlBlockTags = new Set(
  "address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link main menu menuitem nav noframes ol optgroup option p param search section summary table tbody td tfoot th thead title tr track ul".split(
    " "
  )
);

const isBlockBreakLine = (
  text: string,
  pos: number,
  end: number,
  inParagraph: boolean
): boolean => {
  const ch = text.charCodeAt(pos);
  if (ch === 61 && inParagraph) {
    let i = pos + 1;
    while (i < end && text.charCodeAt(i) === 61) {
      i += 1;
    }
    return isSpacesOnly(text, i, end);
  }
  if (ch !== 45 && ch !== 42 && ch !== 95) {
    return false;
  }
  let count = 0;
  let sawSpace = false;
  let splitBySpace = false;
  for (let i = pos; i < end; i += 1) {
    const c = text.charCodeAt(i);
    if (c === ch) {
      if (sawSpace) {
        splitBySpace = true;
      }
      count += 1;
    } else if (c === 32 || c === 9) {
      sawSpace = true;
    } else {
      return false;
    }
  }
  return count >= 3 || (inParagraph && ch === 45 && !splitBySpace);
};

const matchListMarkerLen = (
  text: string,
  pos: number,
  end: number,
  inParagraph: boolean
): number => {
  const match = listMarkerPattern.exec(text.slice(pos, end));
  if (!match) {
    return 0;
  }
  const len = match[0].length;
  if (
    inParagraph &&
    (pos + len === end || (match[1] !== undefined && Number(match[1]) !== 1))
  ) {
    return 0;
  }
  return len;
};

const isHtmlTagNameChar = (c: number): boolean =>
  (c >= 65 && c <= 90) ||
  (c >= 97 && c <= 122) ||
  (c >= 48 && c <= 57) ||
  c === 45;

const isStandaloneOpenTagTail = (
  text: string,
  start: number,
  end: number
): boolean => {
  const boundary = text.charCodeAt(start);
  if (boundary !== 32 && boundary !== 9 && boundary !== 47 && boundary !== 62) {
    return false;
  }
  let quote = 0;
  for (let i = start; i < end; i += 1) {
    const c = text.charCodeAt(i);
    if (quote !== 0) {
      if (c === quote) {
        quote = 0;
      }
      continue;
    }
    if (c === 34 || c === 39) {
      quote = c;
    } else if (c === 60) {
      return false;
    } else if (c === 62) {
      return isSpacesOnly(text, i + 1, end);
    }
  }
  return false;
};

// CommonMark Section 4.6 Type 7: a complete open or close HTML tag alone on a
// line (followed only by spaces/tabs), which cannot interrupt a paragraph.
const isStandaloneHtmlTag = (
  text: string,
  pos: number,
  end: number
): boolean => {
  if (pos + 2 >= end || text.charCodeAt(pos) !== 60) {
    return false;
  }
  const closing = text.charCodeAt(pos + 1) === 47;
  let i = closing ? pos + 2 : pos + 1;
  const first = i < end ? text.charCodeAt(i) : 0;
  if (!((first >= 65 && first <= 90) || (first >= 97 && first <= 122))) {
    return false;
  }
  i += 1;
  while (i < end && isHtmlTagNameChar(text.charCodeAt(i))) {
    i += 1;
  }
  if (i >= end) {
    return false;
  }
  if (!closing) {
    return isStandaloneOpenTagTail(text, i, end);
  }
  while (i < end && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) {
    i += 1;
  }
  return i < end && text.charCodeAt(i) === 62 && isSpacesOnly(text, i + 1, end);
};

const matchBangHtmlEnd = (text: string, pos: number, end: number): string => {
  if (text.startsWith("<!--", pos)) {
    return "-->";
  }
  if (text.startsWith("<![CDATA[", pos)) {
    return "]]>";
  }
  const third = pos + 2 < end ? text.charCodeAt(pos + 2) : 0;
  return (third >= 65 && third <= 90) || (third >= 97 && third <= 122)
    ? ">"
    : "";
};

// Matches CommonMark Section 4.6 HTML block types 1-7 and returns the closing
// delimiter ("-->", "?>", ">", "]]>", "</pre>", etc., or "\n" for blank line).
const matchHtmlBlockEnd = (
  text: string,
  pos: number,
  end: number,
  inParagraph: boolean
): string => {
  if (pos + 1 >= end || text.charCodeAt(pos) !== 60) {
    return "";
  }
  const next = text.charCodeAt(pos + 1);
  if (next === 63) {
    return "?>";
  }
  if (next === 33) {
    return matchBangHtmlEnd(text, pos, end);
  }
  const match = htmlTagPattern.exec(text.slice(pos, Math.min(end, pos + 18)));
  if (match) {
    const tag = match[2].toLowerCase();
    if (!(match[1] || match[3]) && htmlRawBlockTags.has(tag)) {
      return `</${tag}>`;
    }
    if (htmlBlockTags.has(tag)) {
      return "\n";
    }
  }
  return !inParagraph && isStandaloneHtmlTag(text, pos, end) ? "\n" : "";
};

const lineClosesHtmlBlock = (
  input: string,
  start: number,
  end: number,
  endMarker: string
): boolean => {
  const seg = input.slice(start, end);
  return endMarker.startsWith("</")
    ? seg.toLowerCase().includes(endMarker)
    : seg.includes(endMarker);
};

const stepHtmlLine = (
  input: string,
  lineStart: number,
  lineEnd: number,
  s: FootnoteCheckpoint
): boolean => {
  const html = s.html as OpenHtmlBlock;
  const q = skipQuoteMarkers(input, lineStart, lineEnd, html.quoteDepth);
  const { indent, pos } = measureIndent(input, q.pos, lineEnd);
  if (
    q.depth < html.quoteDepth ||
    (pos < lineEnd && html.listIndent > 0 && indent < html.listIndent)
  ) {
    s.html = null;
    s.inParagraph = false;
    s.listIndent = 0;
    return false;
  }
  if (html.end === "\n") {
    if (pos === lineEnd) {
      s.html = null;
      s.inParagraph = false;
    }
    return true;
  }
  if (lineClosesHtmlBlock(input, pos, lineEnd, html.end)) {
    s.html = null;
    s.inParagraph = false;
  }
  return true;
};

const stepFenceLine = (
  input: string,
  lineStart: number,
  lineEnd: number,
  s: FootnoteCheckpoint
): boolean => {
  const fence = s.fence as OpenFence;
  const q = skipQuoteMarkers(input, lineStart, lineEnd, fence.quoteDepth);
  const { indent, pos } = measureIndent(input, q.pos, lineEnd);
  if (
    q.depth < fence.quoteDepth ||
    (pos < lineEnd && fence.listIndent > 0 && indent < fence.listIndent)
  ) {
    s.fence = null;
    s.inParagraph = false;
    s.listIndent = 0;
    return false;
  }
  if (pos < lineEnd && indent - fence.listIndent <= 3) {
    const run = matchFenceRun(input, pos, lineEnd);
    if (
      run &&
      run.char === fence.char &&
      run.len >= fence.len &&
      isSpacesOnly(input, run.after, lineEnd)
    ) {
      s.fence = null;
      s.inParagraph = false;
    }
  }
  return true;
};

const openFenceOrHeading = (
  input: string,
  lineStart: number,
  lineEnd: number,
  pos: number,
  quoteDepth: number,
  endBlock: () => void,
  s: FootnoteCheckpoint
): boolean => {
  const htmlEnd = matchHtmlBlockEnd(input, pos, lineEnd, s.inParagraph);
  if (htmlEnd !== "") {
    endBlock();
    const closesSameLine =
      htmlEnd !== "\n" && lineClosesHtmlBlock(input, pos, lineEnd, htmlEnd);
    if (!closesSameLine) {
      s.html = { end: htmlEnd, listIndent: s.listIndent, quoteDepth };
    }
    return true;
  }
  const run = matchFenceRun(input, pos, lineEnd);
  if (
    run &&
    (run.char === 126 || !input.slice(run.after, lineEnd).includes("`"))
  ) {
    endBlock();
    s.fence = {
      char: run.char,
      len: run.len,
      listIndent: s.listIndent,
      quoteDepth,
    };
    return true;
  }
  if (atxHeadingPattern.test(input.slice(pos, Math.min(lineEnd, pos + 8)))) {
    endBlock();
    scanInlineForFootnotes(input, lineStart, lineEnd, s);
    return true;
  }
  return false;
};

const stepBlockLine = (
  input: string,
  lineStart: number,
  lineEnd: number,
  s: FootnoteCheckpoint,
  flush: () => void
): boolean => {
  const q = skipQuoteMarkers(input, lineStart, lineEnd);
  const { indent, pos: contentStart } = measureIndent(input, q.pos, lineEnd);
  const endBlock = (resetList = false): void => {
    flush();
    s.inParagraph = false;
    if (resetList && indent < s.listIndent) {
      s.listIndent = 0;
    }
  };
  if (contentStart === lineEnd) {
    endBlock();
    return true;
  }
  if (!s.inParagraph && indent < s.listIndent) {
    s.listIndent = 0;
  }
  const relIndent = Math.max(0, indent - s.listIndent);
  if (!s.inParagraph && relIndent >= 4) {
    return true;
  }
  if (relIndent > 3) {
    return false;
  }
  if (isBlockBreakLine(input, contentStart, lineEnd, s.inParagraph)) {
    endBlock(true);
    return true;
  }
  let pos = contentStart;
  const listLen = matchListMarkerLen(input, pos, lineEnd, s.inParagraph);
  if (listLen > 0) {
    endBlock();
    s.listIndent = indent + listLen;
    pos += listLen;
    if (pos === lineEnd) {
      return true;
    }
  }
  return openFenceOrHeading(
    input,
    lineStart,
    lineEnd,
    pos,
    q.depth,
    () => endBlock(listLen === 0),
    s
  );
};

// Monotonic line scanner: caches the next LF and CR positions so mixed line
// endings never scan to EOF repeatedly.
const createLineScanner = (input: string, start: number) => {
  let nextNl = input.indexOf("\n", start);
  let nextCr = input.indexOf("\r", start);
  return (pos: number) => {
    if (nextNl !== -1 && nextNl < pos) {
      nextNl = input.indexOf("\n", pos);
    }
    if (nextCr !== -1 && nextCr < pos) {
      nextCr = input.indexOf("\r", pos);
    }
    if (nextCr !== -1 && (nextNl === -1 || nextCr < nextNl)) {
      const crlf =
        nextCr + 1 < input.length && input.charCodeAt(nextCr + 1) === 10;
      return {
        committable: crlf || nextCr + 1 < input.length,
        lineEnd: nextCr,
        next: crlf ? nextCr + 2 : nextCr + 1,
      };
    }
    return nextNl !== -1
      ? { committable: true, lineEnd: nextNl, next: nextNl + 1 }
      : { committable: false, lineEnd: input.length, next: input.length };
  };
};

const midLineCheckpoint = (
  input: string,
  paraStart: number,
  paraEnd: number,
  s: FootnoteCheckpoint,
  checkpoint: FootnoteCheckpoint
): FootnoteCheckpoint => {
  if (paraStart !== checkpoint.offset || paraEnd - paraStart <= 512) {
    return checkpoint;
  }
  let cut = paraEnd - 205;
  const open = input.lastIndexOf("[^", cut - 1);
  if (open >= paraStart && cut - open < 205) {
    cut = open;
  }
  while (
    cut > paraStart &&
    (input.charCodeAt(cut - 1) === 92 ||
      input.charCodeAt(cut - 1) === 96 ||
      input.charCodeAt(cut) === 96)
  ) {
    cut -= 1;
  }
  if (cut <= paraStart) {
    return checkpoint;
  }
  const committed = { def: checkpoint.def, ref: checkpoint.ref };
  return scanInlineForFootnotes(input, paraStart, cut, committed)
    ? checkpoint
    : { ...s, def: committed.def, offset: cut, ref: committed.ref };
};

const stepFootnoteLine = (
  input: string,
  lineStart: number,
  lineEnd: number,
  s: FootnoteCheckpoint,
  flush: () => void
): boolean => {
  if (s.fence !== null && stepFenceLine(input, lineStart, lineEnd, s)) {
    return true;
  }
  if (s.html !== null && stepHtmlLine(input, lineStart, lineEnd, s)) {
    return true;
  }
  return stepBlockLine(input, lineStart, lineEnd, s, flush);
};

const isMidLineStart = (
  input: string,
  lineStart: number,
  startOffset: number
): boolean =>
  lineStart === startOffset &&
  lineStart > 0 &&
  input.charCodeAt(lineStart - 1) !== 10 &&
  input.charCodeAt(lineStart - 1) !== 13;

const stepMidLine = (
  input: string,
  lineStart: number,
  lineEnd: number,
  s: FootnoteCheckpoint
): boolean => {
  if (s.html !== null && s.html.end !== "\n") {
    if (lineClosesHtmlBlock(input, lineStart, lineEnd, s.html.end)) {
      s.html = null;
      s.inParagraph = false;
    }
    return true;
  }
  return false;
};

const advanceBlockCheckpoint = (
  s: FootnoteCheckpoint,
  committable: boolean,
  lineStart: number,
  lineEnd: number,
  next: number,
  checkpoint: FootnoteCheckpoint
): FootnoteCheckpoint => {
  if (committable) {
    return { ...s, offset: next };
  }
  if (s.html !== null && s.html.end !== "\n" && lineEnd - lineStart > 512) {
    return { ...s, offset: lineEnd - s.html.end.length };
  }
  return checkpoint;
};

const scanFootnoteLines = (
  input: string,
  start: FootnoteCheckpoint
): {
  checkpoint: FootnoteCheckpoint;
  def: boolean;
  openParaListIndent: number;
  openParaUnmatched: boolean;
  ref: boolean;
} => {
  const nextLine = createLineScanner(input, start.offset);
  const s: FootnoteCheckpoint = { ...start };
  let checkpoint = start;
  let paraStart = -1;
  let paraEnd = -1;
  let paraHasUnmatched = false;
  const flush = (): void => {
    if (paraStart !== -1) {
      scanInlineForFootnotes(input, paraStart, paraEnd, s);
      paraStart = -1;
      paraEnd = -1;
      paraHasUnmatched = false;
    }
  };

  for (let cursor = start.offset; cursor < input.length; ) {
    const lineStart = cursor;
    const { committable, lineEnd, next } = nextLine(lineStart);
    cursor = next;
    const midLine = isMidLineStart(input, lineStart, start.offset);
    const blockDone = midLine
      ? stepMidLine(input, lineStart, lineEnd, s)
      : stepFootnoteLine(input, lineStart, lineEnd, s, flush);
    if (blockDone) {
      checkpoint = advanceBlockCheckpoint(
        s,
        committable,
        lineStart,
        lineEnd,
        next,
        checkpoint
      );
      continue;
    }
    if (paraStart === -1) {
      paraStart = lineStart;
      paraHasUnmatched = false;
    }
    paraEnd = lineEnd;
    s.inParagraph = true;
    if (committable && !paraHasUnmatched) {
      const tentative = { def: s.def, ref: s.ref };
      if (scanInlineForFootnotes(input, paraStart, paraEnd, tentative)) {
        paraHasUnmatched = true;
      } else {
        s.ref = tentative.ref;
        s.def = tentative.def;
        paraStart = -1;
        paraEnd = -1;
        checkpoint = { ...s, offset: next };
      }
    }
  }

  let openParaUnmatched = false;
  if (paraStart !== -1) {
    checkpoint = midLineCheckpoint(input, paraStart, paraEnd, s, checkpoint);
    openParaUnmatched = scanInlineForFootnotes(input, paraStart, paraEnd, s);
  }
  return {
    checkpoint,
    def: s.def,
    openParaListIndent: s.listIndent,
    openParaUnmatched,
    ref: s.ref,
  };
};

const finishOpenParaMemo = (
  prev: FootnoteMemo,
  markdown: string,
  scanFrom: number
): { hasDefinition: boolean; hasReference: boolean; resumedFrom: number } => {
  const flags = { def: prev.def, ref: prev.ref };
  scanProseForFootnotes(markdown, scanFrom, markdown.length, flags);
  const prefix =
    prev.checkpoint.offset > 0 ? markdown.slice(0, prev.checkpoint.offset) : "";
  footnoteMemo = {
    checkpoint: prev.checkpoint,
    def: flags.def,
    input: markdown,
    openParaLastTick: prev.openParaLastTick,
    openParaListIndent: prev.openParaListIndent,
    openParaUnmatched: true,
    prefix,
    ref: flags.ref,
  };
  return {
    hasDefinition: flags.def,
    hasReference: flags.ref,
    resumedFrom: scanFrom,
  };
};

const findFirstBreakAfter = (text: string, from: number): number => {
  const nl = text.indexOf("\n", from);
  const cr = text.indexOf("\r", from);
  if (nl !== -1 && (cr === -1 || nl < cr)) {
    return nl + 1;
  }
  if (cr === -1) {
    return -1;
  }
  return cr + 1 < text.length && text.charCodeAt(cr + 1) === 10
    ? cr + 2
    : cr + 1;
};

// Fast path when streaming appends non-backtick text to an open paragraph with
// an unmatched backtick: checks only the new tail lines instead of rescanning
// the whole paragraph from paraStart.
const tryExtendOpenPara = (
  prev: FootnoteMemo,
  markdown: string
): {
  hasDefinition: boolean;
  hasReference: boolean;
  resumedFrom: number;
} | null => {
  const prevLen = prev.input.length;
  if (
    !prev.openParaUnmatched ||
    markdown.length <= prevLen ||
    markdown.slice(0, prevLen) !== prev.input ||
    markdown.indexOf("`", prevLen) !== -1 ||
    (prev.ref &&
      prev.input.charCodeAt(prevLen - 1) === 93 &&
      markdown.charCodeAt(prevLen) === 58)
  ) {
    return null;
  }
  const scanFrom = Math.max(
    prev.checkpoint.offset,
    prev.openParaLastTick + 1,
    prevLen - 205
  );
  const lastNl = Math.max(
    prev.input.lastIndexOf("\n"),
    prev.input.lastIndexOf("\r")
  );
  let lineCursor = Math.max(prev.checkpoint.offset, lastNl + 1);
  if (lineCursor === prev.checkpoint.offset) {
    lineCursor = findFirstBreakAfter(markdown, prevLen);
    if (lineCursor === -1) {
      return finishOpenParaMemo(prev, markdown, scanFrom);
    }
  }

  const nextLine = createLineScanner(markdown, lineCursor);
  const probe: FootnoteCheckpoint = {
    def: prev.def,
    fence: null,
    html: null,
    inParagraph: true,
    listIndent: prev.openParaListIndent,
    offset: lineCursor,
    ref: prev.ref,
  };
  const noop = (): void => undefined;
  let breakAt = -1;
  for (let c = lineCursor; c < markdown.length; ) {
    const { committable, lineEnd, next } = nextLine(c);
    if (stepBlockLine(markdown, c, lineEnd, probe, noop)) {
      if (!committable) {
        return null;
      }
      breakAt = c;
      break;
    }
    c = next;
  }

  if (breakAt === -1) {
    return finishOpenParaMemo(prev, markdown, scanFrom);
  }

  // Paragraph ended: unmatched backtick is now permanently literal.
  const flags = { def: prev.def, ref: prev.ref };
  scanProseForFootnotes(markdown, scanFrom, breakAt, flags);
  const res = scanFootnoteLines(markdown, {
    def: flags.def,
    fence: null,
    html: null,
    inParagraph: true,
    listIndent: prev.openParaListIndent,
    offset: breakAt,
    ref: flags.ref,
  });
  const prefix =
    res.checkpoint.offset > 0 ? markdown.slice(0, res.checkpoint.offset) : "";
  footnoteMemo = {
    checkpoint: res.checkpoint,
    def: res.def,
    input: markdown,
    openParaLastTick: res.openParaUnmatched ? markdown.lastIndexOf("`") : -1,
    openParaListIndent: res.openParaListIndent,
    openParaUnmatched: res.openParaUnmatched,
    prefix,
    ref: res.ref,
  };
  return {
    hasDefinition: res.def,
    hasReference: res.ref,
    resumedFrom: scanFrom,
  };
};

// Fast path when the input contains no "[^" at all: remember the prefix already
// checked so streaming chunks only inspect the new tail (zero-copy slice from
// the current input, never pinning an older larger string).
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
  const offset = Math.max(0, nl > 0 ? nl + 1 : 0, input.length - 64);
  const prefix = offset > 0 ? input.slice(0, offset) : "";
  noBracketMemo = { input, offset, prefix };
  return from;
};

// Incremental, non-recursive code-aware footnote scan. Commits checkpoints at
// completed lines (and mid-line on very long lines) so streaming updates scan
// only the new tail with strict O(n) worst-case bounds.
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
  if (prev !== null) {
    const extended = tryExtendOpenPara(prev, markdown);
    if (extended !== null) {
      noBracketMemo = null;
      return extended;
    }
  }
  const resumed =
    prev !== null &&
    prev.checkpoint.offset > 0 &&
    markdown.length >= prev.checkpoint.offset &&
    markdown.slice(0, prev.checkpoint.offset) === prev.prefix;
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
  noBracketMemo = null;
  const start = resumed ? prev.checkpoint : emptyFootnoteCheckpoint;
  if (start.ref && start.def) {
    const prefix = start.offset > 0 ? markdown.slice(0, start.offset) : "";
    footnoteMemo = {
      checkpoint: start,
      def: true,
      input: markdown,
      openParaLastTick: -1,
      openParaListIndent: 0,
      openParaUnmatched: false,
      prefix,
      ref: true,
    };
    return {
      hasDefinition: true,
      hasReference: true,
      resumedFrom: start.offset,
    };
  }

  const res = scanFootnoteLines(markdown, start);
  const prefix =
    res.checkpoint.offset > 0 ? markdown.slice(0, res.checkpoint.offset) : "";
  footnoteMemo = {
    checkpoint: res.checkpoint,
    def: res.def,
    input: markdown,
    openParaLastTick: res.openParaUnmatched ? markdown.lastIndexOf("`") : -1,
    openParaListIndent: res.openParaListIndent,
    openParaUnmatched: res.openParaUnmatched,
    prefix,
    ref: res.ref,
  };
  return {
    hasDefinition: res.def,
    hasReference: res.ref,
    resumedFrom: start.offset,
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
