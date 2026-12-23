import { findInlineBlockStart } from "./inline-block";
import {
  getScan,
  inAutolinkAt,
  inHtmlTagAt,
  inLinkUrlAt,
  inMathAt,
  isEscaped,
  isFenceAt,
  REGION,
  skipContainerPrefix,
  type TextScan,
} from "./scan";
import { isWhitespaceChar } from "./utils";

export type EmphasisMarker = "*" | "_" | "~";

const MARKERS: readonly string[] = ["*", "_", "~"];

export interface MarkerRun {
  /** Whether the last opener this run closed is still partly open */
  closesPartially: boolean;
  /** Markers still unmatched */
  count: number;
  /** Index of the run's first unescaped marker */
  index: number;
  /** Unescaped length of the run before any were matched */
  length: number;
  marker: EmphasisMarker;
}

interface DelimiterRun extends MarkerRun {
  canClose: boolean;
  canOpen: boolean;
  nextChar: string;
  pairsClosed: number;
  pairsOpened: number;
  prevChar: string;
  /** Start of the link label holding the run, or -1 outside any label */
  scope: number;
}

interface DelimiterPair {
  closer: DelimiterRun;
  opener: DelimiterRun;
  used: number;
}

export interface DelimiterMatch {
  /** Markers that render as literal text */
  literal: number;
  /** Runs still open outside link labels, innermost first */
  open: MarkerRun[];
  pairs: DelimiterPair[];
  runs: MarkerRun[];
}

// Flanking compares whole characters, so a surrogate pair counts as one
const charBefore = (text: string, i: number): string => {
  if (i <= 0) {
    return "";
  }
  const code = text.charCodeAt(i - 1);
  return code >= 0xdc_00 && code <= 0xdf_ff && i >= 2
    ? text.slice(i - 2, i)
    : text[i - 1];
};

const charAt = (text: string, i: number): string =>
  i < text.length ? String.fromCodePoint(text.codePointAt(i) ?? 0) : "";

// The start and end of the text count as whitespace for flanking
const isWhitespaceOrEdge = (char: string): boolean =>
  char === "" || isWhitespaceChar(char);

const punctuationPattern = /[\p{P}\p{S}]/u;

const isPunctuationChar = (char: string): boolean =>
  char !== "" && punctuationPattern.test(char);

// The characters remark-cjk-friendly counts as CJK: wide, fullwidth and
// halfwidth ones except emoji, all of Hangul, and ideographic variation
// selectors
const cjkPattern =
  /(?!\p{Emoji_Presentation})[\u1100-\u11ff\u20a9\u2329\u232a\u2630-\u2637\u268a-\u268f\u2e80-\u303e\u3041-\u3247\u3250-\ua4c6\ua960-\ua97c\uac00-\ud7fb\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6b\uff01-\uffee\u{16fe0}-\u{1b2fb}\u{1d300}-\u{1d376}\u{1f200}-\u{1f265}\u{20000}-\u{3fffd}]|[\u{e0100}-\u{e01ef}]/u;

// Flanking per CommonMark, with the stricter underscore rules: a run that
// flanks on both sides opens only after punctuation and closes only before
// punctuation, so word-internal runs (snake__case) can't open or close.
// Tildes follow the asterisk rules, and a tilde run longer than 2 is inert.
// With `cjkEmphasis`, CJK punctuation counts as a letter and other punctuation
// flanks beside CJK text, which has no spaces to do it, as remark-cjk-friendly
// has it: both runs in 这是**“重点”**内容 flank on both sides.
const applyFlanking = (run: DelimiterRun, cjkEmphasis: boolean): void => {
  const { marker, nextChar, prevChar } = run;
  const isCjk = (char: string): boolean => cjkEmphasis && cjkPattern.test(char);
  const isPunctuation = (char: string): boolean =>
    isPunctuationChar(char) && !isCjk(char);
  const isBoundary = (char: string): boolean =>
    isWhitespaceOrEdge(char) || isPunctuationChar(char) || isCjk(char);
  // micromark treats every attention marker (* _ ~) as flanking punctuation,
  // so an asterisk or underscore run beside one can open or close that side.
  // remark-cjk-friendly does so only for a tilde.
  const besideMarker = (char: string): boolean =>
    marker !== "~" && (cjkEmphasis ? char === "~" : MARKERS.includes(char));
  const leftFlanking =
    besideMarker(nextChar) ||
    !(
      isWhitespaceOrEdge(nextChar) ||
      (isPunctuation(nextChar) && !isBoundary(prevChar))
    );
  const rightFlanking =
    besideMarker(prevChar) ||
    !(
      isWhitespaceOrEdge(prevChar) ||
      (isPunctuation(prevChar) && !isBoundary(nextChar))
    );
  if (marker === "_") {
    run.canClose =
      rightFlanking && (!leftFlanking || isPunctuationChar(nextChar));
    run.canOpen =
      leftFlanking && (!rightFlanking || isPunctuationChar(prevChar));
    return;
  }
  const inert = marker === "~" && run.length > 2;
  run.canClose = rightFlanking && !inert;
  run.canOpen = leftFlanking && !inert;
};

const createRun = (
  marker: EmphasisMarker,
  index: number,
  length: number,
  prevChar: string,
  nextChar: string,
  scope: number,
  cjkEmphasis: boolean
): DelimiterRun => {
  const run = {
    canClose: false,
    canOpen: false,
    closesPartially: false,
    count: length,
    index,
    length,
    marker,
    nextChar,
    pairsClosed: 0,
    pairsOpened: 0,
    prevChar,
    scope,
  };
  applyFlanking(run, cjkEmphasis);
  return run;
};

const findOpenInlineMath = (scan: TextScan, inlineMath: boolean): number => {
  const { text } = scan;
  let start = text.length;
  while (start > 0 && inMathAt(scan, start - 1, inlineMath)) {
    start -= 1;
  }
  const isInlineDollar =
    start < text.length && text[start - 1] === "$" && text[start] !== "$";
  return isInlineDollar ? start : text.length;
};

// An unclosed code span or inline math span renders as literal text, so its
// markers still count. Markers inside a bare URL are part of the link.
const isProseAt = (
  scan: TextScan,
  i: number,
  openMath: number,
  inlineMath: boolean,
  cjkAutolinkBoundary: boolean
): boolean =>
  (scan.regions[i] === REGION.PROSE ||
    scan.regions[i] === REGION.CODE_SPAN_OPEN) &&
  !(i < openMath && inMathAt(scan, i, inlineMath)) &&
  !inLinkUrlAt(scan, i) &&
  !inHtmlTagAt(scan, i) &&
  !inAutolinkAt(scan, i, cjkAutolinkBoundary);

interface LinkLabel {
  end: number;
  start: number;
}

// Emphasis inside a completed link's text resolves on its own, so the label
// walls its runs off from the rest of the block
const findLinkLabels = (
  scan: TextScan,
  from: number,
  openMath: number,
  inlineMath: boolean,
  cjkAutolinkBoundary: boolean
): LinkLabel[] => {
  const { text } = scan;
  const labels: LinkLabel[] = [];
  const openers: number[] = [];
  let inactiveThrough = -1;
  for (let i = from; i < text.length; i += 1) {
    const char = text[i];
    if (
      (char !== "[" && char !== "]") ||
      isEscaped(text, i) ||
      !isProseAt(scan, i, openMath, inlineMath, cjkAutolinkBoundary)
    ) {
      continue;
    }
    if (char === "[") {
      openers.push(i);
      continue;
    }
    const opener = openers.pop();
    if (
      opener !== undefined &&
      opener > inactiveThrough &&
      text[i + 1] === "(" &&
      inLinkUrlAt(scan, i + 2)
    ) {
      labels.push({ end: i, start: opener });
      // Links cannot contain links. All remaining openers precede this one,
      // so a boundary deactivates them without revisiting the retained prefix.
      // Keep inactive openers on the stack to consume their closing brackets.
      if (text[opener - 1] !== "!" || isEscaped(text, opener - 1)) {
        inactiveThrough = opener;
      }
    }
  }
  return labels;
};

// Bracket matching only produces nested or disjoint labels, so the label
// holding a position is the innermost one that started before it and has not
// ended, which a sorted sweep finds without scanning every label per run
const scopeAt = (
  labels: readonly LinkLabel[],
  index: number,
  cursor: { at: number },
  active: LinkLabel[]
): number => {
  while (cursor.at < labels.length && labels[cursor.at].start < index) {
    active.push(labels[cursor.at]);
    cursor.at += 1;
  }
  let end = active.length;
  while (end > 0 && active[end - 1].end <= index) {
    end -= 1;
  }
  // An ended outer label can't sit above a live inner one, but a partial
  // overlap would, so drop every label that has ended
  if (end < active.length) {
    let write = 0;
    for (let i = 0; i < end; i += 1) {
      if (active[i].end > index) {
        active[write] = active[i];
        write += 1;
      }
    }
    active.length = write;
  }
  return active.at(-1)?.start ?? -1;
};

const collectDelimiterRuns = (
  scan: TextScan,
  from: number,
  inlineMath: boolean,
  cjkAutolinkBoundary: boolean,
  cjkEmphasis: boolean
): DelimiterRun[] => {
  const { text } = scan;
  const runs: DelimiterRun[] = [];
  const openMath = findOpenInlineMath(scan, inlineMath);
  const labels = findLinkLabels(
    scan,
    from,
    openMath,
    inlineMath,
    cjkAutolinkBoundary
  ).sort((a, b) => a.start - b.start || b.end - a.end);
  const scope = { at: 0 };
  const activeLabels: LinkLabel[] = [];
  const isRunMarker = (i: number, marker: string): boolean =>
    text[i] === marker &&
    isProseAt(scan, i, openMath, inlineMath, cjkAutolinkBoundary);

  for (let i = from; i < text.length; i += 1) {
    const marker = text[i];
    if (!(MARKERS.includes(marker) && isRunMarker(i, marker))) {
      continue;
    }

    let end = i + 1;
    while (end < text.length && isRunMarker(end, marker)) {
      end += 1;
    }

    // A backslash escapes the run's first marker, which stays literal
    // punctuation before the rest of the run
    const escaped = isEscaped(text, i);
    const start = escaped ? i + 1 : i;
    if (end > start) {
      runs.push(
        createRun(
          marker as EmphasisMarker,
          start,
          end - start,
          escaped ? marker : charBefore(text, i),
          charAt(text, end),
          scopeAt(labels, start, scope, activeLabels),
          cjkEmphasis
        )
      );
    }
    i = end - 1;
  }

  return runs;
};

// The "rule of 3": when either run can both open and close, they match only
// if their combined length is not a multiple of 3, unless both lengths are.
// Lengths are what remains of each run after earlier partial matches.
const violatesRuleOfThree = (
  opener: DelimiterRun,
  closer: DelimiterRun
): boolean =>
  (closer.canOpen || opener.canClose) &&
  (opener.count + closer.count) % 3 === 0 &&
  !(opener.count % 3 === 0 && closer.count % 3 === 0);

const canMatch = (opener: DelimiterRun, closer: DelimiterRun): boolean => {
  if (opener.marker !== closer.marker) {
    return false;
  }
  if (closer.marker === "~") {
    return opener.count === closer.count;
  }
  return !violatesRuleOfThree(opener, closer);
};

// A closer's class is everything a match can depend on besides the opener:
// marker, whether the closer can itself open, and its length modulo 3. Tildes
// match only equal lengths, and a tilde run longer than 2 never reaches here.
// One entry per class records the lowest opener a search of that class has
// already proven can't match, so the next closer doesn't rescan it.
const OPENER_CLASSES = 14;

const closerClass = (closer: DelimiterRun): number => {
  if (closer.marker === "~") {
    return 12 + closer.count - 1;
  }
  const kind = closer.marker === "_" ? 6 : 0;
  return kind + (closer.canOpen ? 3 : 0) + (closer.count % 3);
};

const openerBottoms = (floor: number): number[] =>
  Array.from({ length: OPENER_CLASSES }, () => floor);

const markerRange = (marker: string): [number, number] => {
  if (marker === "~") {
    return [12, 14];
  }
  return marker === "_" ? [6, 12] : [0, 6];
};

// A match changed an opener's length, which can let a closer class that
// already passed it match it now, so that opener must be searched again
const reopen = (
  bottoms: number[],
  opener: DelimiterRun,
  index: number
): void => {
  const [from, to] = markerRange(opener.marker);
  for (let cls = from; cls < to; cls += 1) {
    if (bottoms[cls] > index) {
      bottoms[cls] = index;
    }
  }
};

const clampBottoms = (bottoms: number[], length: number): void => {
  for (let cls = 0; cls < bottoms.length; cls += 1) {
    if (bottoms[cls] > length) {
      bottoms[cls] = length;
    }
  }
};

const matchCloser = (
  stack: DelimiterRun[],
  floor: number,
  bottoms: number[],
  closer: DelimiterRun,
  pairs: DelimiterPair[]
): void => {
  while (closer.count > 0) {
    const cls = closerClass(closer);
    let openerIndex = stack.length - 1;
    const limit = Math.max(floor, bottoms[cls]);
    while (openerIndex >= limit && !canMatch(stack[openerIndex], closer)) {
      openerIndex -= 1;
    }
    if (openerIndex < limit) {
      // Everything above this point failed for this class, and a later closer
      // of it can only see more openers, so it can start there
      bottoms[cls] = stack.length;
      return;
    }

    const opener = stack[openerIndex];
    let used = 1;
    if (closer.marker === "~") {
      used = closer.count;
    } else if (opener.count >= 2 && closer.count >= 2) {
      used = 2;
    }
    opener.count -= used;
    closer.count -= used;
    opener.pairsOpened += 1;
    closer.pairsClosed += 1;
    closer.closesPartially = opener.count > 0;
    pairs.push({ closer, opener, used });
    if (opener.count > 0) {
      // The opener's new length can match a class that already skipped it
      reopen(bottoms, opener, openerIndex);
      stack.length = openerIndex + 1;
    } else {
      stack.length = openerIndex;
    }
    clampBottoms(bottoms, stack.length);
  }
};

// Pairs an earlier pass matched wall off the runs between them, so a run
// inside a pair can't match one outside it.
const matchPass = (
  runs: DelimiterRun[],
  inPass: (run: DelimiterRun) => boolean,
  pairs: DelimiterPair[]
): DelimiterRun[] => {
  const stack: DelimiterRun[] = [];
  const floors: number[] = [];
  // Bounds recorded inside a link label don't apply outside it, so each pair
  // an earlier pass opened gets its own bounds, above that pair's floor
  const bounds: number[][] = [openerBottoms(0)];

  for (const run of runs) {
    if (!inPass(run)) {
      for (let i = 0; i < run.pairsClosed; i += 1) {
        stack.length = floors.pop() ?? 0;
        bounds.pop();
        clampBottoms(bounds.at(-1) ?? [], stack.length);
      }
      for (let i = 0; i < run.pairsOpened; i += 1) {
        floors.push(stack.length);
        bounds.push(openerBottoms(stack.length));
      }
      continue;
    }
    if (run.canClose) {
      matchCloser(
        stack,
        floors.at(-1) ?? 0,
        bounds.at(-1) ?? openerBottoms(0),
        run,
        pairs
      );
    }
    if (run.canOpen && run.count > 0) {
      stack.push(run);
    }
  }

  return stack;
};

const isTilde = (run: DelimiterRun): boolean => run.marker === "~";
const isAttention = (run: DelimiterRun): boolean => run.marker !== "~";

// micromark resolves attention and strikethrough in the order each first
// appears in the block, link text included, and an inert tilde run never
// reaches the strikethrough resolver
const passOrder = (runs: readonly DelimiterRun[]) => {
  const first = runs.find((run) => !isTilde(run) || run.length <= 2);
  return first && isTilde(first)
    ? [isTilde, isAttention]
    : [isAttention, isTilde];
};

const matchRuns = (runs: DelimiterRun[]): DelimiterMatch => {
  const scopes = new Map<number, DelimiterRun[]>();
  for (const run of runs) {
    const scope = scopes.get(run.scope);
    if (scope) {
      scope.push(run);
    } else {
      scopes.set(run.scope, [run]);
    }
  }
  const pairs: DelimiterPair[] = [];
  const passes = passOrder(runs);
  let open: DelimiterRun[] = [];
  for (const [scope, scoped] of scopes) {
    const left = passes.flatMap((inPass) => matchPass(scoped, inPass, pairs));
    if (scope === -1) {
      open = left;
    }
  }

  return {
    literal: runs.reduce((sum, run) => sum + run.count, 0),
    open: open.sort((a, b) => b.index - a.index),
    pairs,
    runs,
  };
};

/**
 * Matches the delimiter runs of the text's last inline block as micromark
 * does, per CommonMark and GFM strikethrough
 */
/**
 * Matches the runs of the text's last block, where `inlineMath` decides if a
 * lone `$` opens math, `cjkAutolinkBoundary` if CJK punctuation ends a URL and
 * `cjkEmphasis` if markers flank beside CJK text
 */
export const matchDelimiterRuns = (
  text: string,
  inlineMath: boolean,
  cjkAutolinkBoundary = false,
  cjkEmphasis = false
): DelimiterMatch => {
  const scan = getScan(text);
  return matchRuns(
    collectDelimiterRuns(
      scan,
      findInlineBlockStart(scan),
      inlineMath,
      cjkAutolinkBoundary,
      cjkEmphasis
    )
  );
};

/** The authored text's runs, reused to match each candidate heal */
export interface HealBase {
  cjkAutolinkBoundary: boolean;
  cjkEmphasis: boolean;
  inlineMath: boolean;
  insertAt: number;
  runs: readonly DelimiterRun[];
  /** Whether closers would land where runs aren't collected */
  slow: boolean;
  text: string;
}

export const prepareHeal = (
  text: string,
  insertAt: number,
  inlineMath: boolean,
  cjkAutolinkBoundary = false,
  cjkEmphasis = false
): HealBase => {
  const scan = getScan(text);
  const from = findInlineBlockStart(scan);
  return {
    cjkAutolinkBoundary,
    cjkEmphasis,
    inlineMath,
    insertAt,
    runs: collectDelimiterRuns(
      scan,
      from,
      inlineMath,
      cjkAutolinkBoundary,
      cjkEmphasis
    ),
    // Past a trailing blank line the closers would start a block of their
    // own, and inside a tag, math or a fence their markers aren't collected
    slow:
      from > insertAt ||
      (insertAt > 0 &&
        (inHtmlTagAt(scan, insertAt - 1) ||
          inMathAt(scan, insertAt - 1, inlineMath) ||
          isFenceAt(scan, insertAt - 1))),
    text,
  };
};

const insertClosers = (base: HealBase, closers: string): string =>
  base.text.slice(0, base.insertAt) + closers + base.text.slice(base.insertAt);

// Only the runs beside the insertion point change, so just those are rebuilt
export const matchHealed = (
  base: HealBase,
  closers: string
): DelimiterMatch => {
  if (base.slow) {
    return matchDelimiterRuns(
      insertClosers(base, closers),
      base.inlineMath,
      base.cjkAutolinkBoundary,
      base.cjkEmphasis
    );
  }
  const { insertAt, text } = base;
  const runs = base.runs.map((run) => ({
    ...run,
    closesPartially: false,
    count: run.length,
    pairsClosed: 0,
    pairsOpened: 0,
  }));
  const after = charAt(text, insertAt);
  const charAfter = (i: number): string =>
    i < closers.length ? closers[i] : after;

  let start = 0;
  const last = runs.at(-1);
  if (last && last.scope === -1 && last.index + last.length === insertAt) {
    while (closers[start] === last.marker) {
      start += 1;
    }
    last.length += start;
    last.count = last.length;
    last.nextChar = charAfter(start);
    applyFlanking(last, base.cjkEmphasis);
  }

  while (start < closers.length) {
    let end = start + 1;
    while (closers[end] === closers[start]) {
      end += 1;
    }
    runs.push(
      createRun(
        closers[start] as EmphasisMarker,
        insertAt + start,
        end - start,
        start === 0 ? charBefore(text, insertAt) : closers[start - 1],
        charAfter(end),
        -1,
        base.cjkEmphasis
      )
    );
    start = end;
  }

  return matchRuns(runs);
};

const kindOf = (pair: DelimiterPair): string =>
  pair.opener.marker === "~" ? "~" : pair.opener.marker + pair.used;

// Each pair's parent is the innermost pair whose opener comes strictly before
// its own and whose closer is not before its own. Matched pairs never cross,
// so a sweep in opener order with a stack of enclosing pairs finds every
// parent at once instead of scanning all pairs for each one.
const parentsOf = (
  pairs: readonly DelimiterPair[]
): Map<DelimiterPair, DelimiterPair | undefined> => {
  const sorted = [...pairs].sort(
    (a, b) => a.opener.index - b.opener.index || b.closer.index - a.closer.index
  );
  const parents = new Map<DelimiterPair, DelimiterPair | undefined>();
  const stack: DelimiterPair[] = [];
  for (const pair of sorted) {
    while (
      (stack.at(-1)?.closer.index ?? Number.POSITIVE_INFINITY) <
      pair.closer.index
    ) {
      stack.pop();
    }
    const top = stack.at(-1);
    // A pair sharing this opener encloses it but can't be its parent, and
    // anything enclosing that pair encloses this one, so they share a parent
    parents.set(
      pair,
      top && top.opener.index === pair.opener.index ? parents.get(top) : top
    );
    // Of pairs spanning the same runs, the first matched is the parent of
    // what they enclose, and the stable sort already pushed it
    if (top?.opener.index !== pair.opener.index || top.closer !== pair.closer) {
      stack.push(pair);
    }
  }
  return parents;
};

// An authored pair whose opener follows punctuation, as in **注意：**这是, is
// usually a closer that failed flanking, so emphasis around it is intended
const opensAfterPunctuation = (pair: DelimiterPair): boolean =>
  isPunctuationChar(pair.opener.prevChar) &&
  !isWhitespaceOrEdge(pair.opener.nextChar) &&
  !isPunctuationChar(pair.opener.nextChar);

// Authors don't nest emphasis directly inside the same emphasis, so a heal
// that needs that is closing runs written as literal text
const nestsSameKind = (match: DelimiterMatch, insertAt: number): boolean => {
  const healed = (pair: DelimiterPair): boolean =>
    pair.closer.index + pair.closer.length > insertAt;
  const parents = parentsOf(match.pairs);
  return match.pairs.some((pair) => {
    const parent = parents.get(pair);
    return (
      parent !== undefined &&
      kindOf(parent) === kindOf(pair) &&
      (healed(pair) || (healed(parent) && !opensAfterPunctuation(pair)))
    );
  });
};

const lineContentPattern = /[^\s*_~]/;

// Closers on a line with nothing else would turn it into a thematic break or
// a fence
const leavesLineBare = (base: HealBase): boolean => {
  const lineStart = base.text.lastIndexOf("\n", base.insertAt - 1) + 1;
  const { contentStart } = skipContainerPrefix(
    base.text,
    lineStart,
    base.insertAt
  );
  return !lineContentPattern.test(base.text.slice(contentStart, base.insertAt));
};

/**
 * The healed text's literal marker count, or undefined when healing left a
 * target opener open, left a marker it added literal, changed how many
 * markers any other run leaves unmatched, nested emphasis directly inside
 * the same emphasis, or closed fewer literal markers than it added
 */
export const literalAfterHeal = (
  before: DelimiterMatch,
  literalBefore: number,
  base: HealBase,
  closers: string,
  targets: ReadonlySet<number>
): number | undefined => {
  if (leavesLineBare(base)) {
    return undefined;
  }
  const after = matchHealed(base, closers);
  if (after.literal > literalBefore - closers.length) {
    return undefined;
  }
  const countBefore = new Map(before.runs.map((run) => [run.index, run.count]));
  const matchesOnlyTargets = after.runs.every((run) => {
    if (targets.has(run.index) || run.index + run.length > base.insertAt) {
      return run.count === 0;
    }
    return run.count === (countBefore.get(run.index) ?? 0);
  });
  return matchesOnlyTargets && !nestsSameKind(after, base.insertAt)
    ? after.literal
    : undefined;
};
