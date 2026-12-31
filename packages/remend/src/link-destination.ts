// Real URLs stay far below this. Past it we fall back to "any ) closes the
// link", which keeps every scan bounded however adversarial the input is.
const MAX_DESTINATION_SCAN = 2048;

// Scan results that aren't positions
const OPEN = -1; // ran out of scanned text: the link may still be streaming
const INVALID = -2; // not a link destination per CommonMark

const isSpace = (char: string | undefined): boolean =>
  char === " " || char === "\t" || char === "\n" || char === "\r";

// Whitespace between the parts of an inline link. CommonMark allows at most one
// line ending there; blank lines are accepted too. Crossing one can't change an
// answer: a blank line ends the inline block that holds "](", so past it the
// scan can only produce a ")" that the block-unaware indexOf fallback (used
// whenever the destination doesn't parse) would find as well.
const skipSpaces = (text: string, i: number, limit: number): number => {
  let j = i;
  while (j < limit && isSpace(text[j])) {
    j += 1;
  }
  return j;
};

// Index just past a <...> destination starting at i, OPEN or INVALID
const scanAngleDestination = (
  text: string,
  i: number,
  limit: number
): number => {
  let j = i + 1;
  while (j < limit && text[j] !== ">") {
    if (text[j] === "\n" || text[j] === "<") {
      return INVALID;
    }
    j += text[j] === "\\" ? 2 : 1;
  }
  return j < limit ? j + 1 : OPEN;
};

// Scans a destination without <...>, where parentheses must be balanced or
// escaped. CommonMark only bans "<" at the start of a bare destination, plus
// whitespace and control characters, so a "<" or ">" here is allowed on
// purpose: only the <...> form above excludes them. `closes` is true when an
// unmatched ")" ends the link right there.
const scanBareDestination = (
  text: string,
  i: number,
  limit: number
): { end: number; closes: boolean; depth: number } => {
  let depth = 0;
  let j = i;
  while (j < limit && !isSpace(text[j])) {
    if (text[j] === "\\") {
      j += 2;
      continue;
    }
    if (text[j] === "(") {
      depth += 1;
    } else if (text[j] === ")") {
      if (depth === 0) {
        return { end: j, closes: true, depth };
      }
      depth -= 1;
    }
    j += 1;
  }
  return { end: j, closes: false, depth };
};

const TITLE_CLOSERS: Record<string, string> = { '"': '"', "'": "'", "(": ")" };

// Index just past a "...", '...' or (...) title starting at i, OPEN or INVALID
const scanTitle = (text: string, i: number, limit: number): number => {
  const closer = TITLE_CLOSERS[text[i]];
  if (!closer) {
    return INVALID;
  }
  let j = i + 1;
  while (j < limit && text[j] !== closer) {
    j += text[j] === "\\" ? 2 : 1;
  }
  return j < limit ? j + 1 : OPEN;
};

// A bare destination in a definition has no wrapping ")" to end the
// scan. Parentheses must balance and a backslash cannot escape a space.
const invalidBareChar = /[\p{Cc} ]/u;

const definitionDestinationEnd = (line: string, start: number): number => {
  if (line[start] === "<") {
    return scanAngleDestination(line, start, line.length);
  }
  const dest = scanBareDestination(line, start, line.length);
  if (
    dest.closes ||
    dest.depth !== 0 ||
    invalidBareChar.test(line.slice(start, dest.end))
  ) {
    return INVALID;
  }
  return Math.min(dest.end, line.length);
};

// A complete one-line reference definition ends the inline block. Leave
// [^label] to the footnote renderer, whose body can contain emphasis.
const definitionLabel = /^\[(?!\^)((?:\\.|[^[\]\\])+)\]:[ \t]*/;

export const isLinkDefinition = (line: string): boolean => {
  const label = definitionLabel.exec(line);
  if (!label || label[1].length > 999 || !label[1].trim()) {
    return false;
  }
  const start = label[0].length;
  if (start === line.length) {
    return false;
  }

  const end = definitionDestinationEnd(line, start);
  if (end < 0) {
    return false;
  }
  const title = skipSpaces(line, end, line.length);
  if (title === line.length) {
    return true;
  }
  const afterTitle = scanTitle(line, title, line.length);
  return (
    title > end &&
    afterTitle >= 0 &&
    skipSpaces(line, afterTitle, line.length) === line.length
  );
};

// The index of the ")" that ends the link whose "(" is at `open`, following
// CommonMark's inline link rules: the destination may contain balanced or
// backslash-escaped parentheses, or anything inside <...>, and an optional
// title may sit before the closing ")". OPEN when the scan reaches `limit`
// first, INVALID when the text isn't a link destination.
const scanLinkClose = (text: string, open: number, limit: number): number => {
  let i = skipSpaces(text, open + 1, limit);
  if (text[i] === "<") {
    const next = scanAngleDestination(text, i, limit);
    if (next < 0) {
      return next;
    }
    i = next;
  } else {
    const destination = scanBareDestination(text, i, limit);
    if (destination.closes) {
      return destination.end;
    }
    i = destination.end;
  }

  i = skipSpaces(text, i, limit);
  if (i >= limit) {
    return OPEN;
  }
  if (text[i] === ")") {
    return i;
  }
  const afterTitle = scanTitle(text, i, limit);
  if (afterTitle < 0) {
    return afterTitle;
  }
  i = skipSpaces(text, afterTitle, limit);
  if (i >= limit) {
    return OPEN;
  }
  return text[i] === ")" ? i : INVALID;
};

// findLinkClose with the fallback lookup supplied by the caller.
// `firstCloser` returns the first ")" after `open`, so a caller that resolves
// many links can answer it from a precomputed table instead of rescanning.
export const resolveLinkClose = (
  text: string,
  open: number,
  firstCloser: () => number
): number => {
  const limit = Math.min(text.length, open + 1 + MAX_DESTINATION_SCAN);
  const close = scanLinkClose(text, open, limit);
  if (close >= 0) {
    return close;
  }
  // Anything the scan can't settle — a destination that isn't valid CommonMark,
  // or one cut short by the cap — falls back to the first ")" in the text, as
  // the code did before. For invalid syntax that matches the final render, which
  // leaves it literal too. Past the cap it deliberately restores the old "any )
  // closes the link" reading: the cap bounds adversarial work, it doesn't claim
  // the link ends there, so a >2KB destination can still flash raw syntax while
  // it streams. Running out of text is the only case that means the link may
  // still be streaming, and that is the -1 case.
  return close === OPEN && limit === text.length ? -1 : firstCloser();
};

// Where the link whose "(" is at `open` ends. Returns that index, or -1 when
// no closing ")" was found in the scanned region; callers only need to tell
// those two apart.
export const findLinkClose = (text: string, open: number): number =>
  resolveLinkClose(text, open, () => text.indexOf(")", open + 1));
