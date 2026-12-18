// Handles incomplete setext heading underlines during streaming
// Setext headings use --- or === on the line below text to create headings
// During streaming, partial list items (like "-") can be misinterpreted as setext heading underlines

import { getScan } from "./scan";

// Regex patterns defined at top level for performance
const DASH_ONLY_PATTERN = /^-{1,2}$/;
const DASH_WITH_SPACE_PATTERN = /^[\s]*-{1,2}[\s]+$/;
const EMPTY_DASH_LIST_PATTERN = /^[ \t]*-[ \t]+$/;
const EQUALS_ONLY_PATTERN = /^={1,2}$/;
const EQUALS_WITH_SPACE_PATTERN = /^[\s]*={1,2}[\s]+$/;
const LIST_ITEM_PATTERN = /^ {0,3}(?:[-+*]|(\d{1,9})[.)])(?: +|\t)/;
const BLOCKQUOTE_PATTERN = /^ {0,3}>/;
const LEADING_WHITESPACE_PATTERN = /^[ \t]*/;
const LIST_MARKER_PATTERN = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;
const NON_PARAGRAPH_BLOCK_PATTERN = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|`{3}|~{3}|<)/;
const THEMATIC_BREAK_PATTERN = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

// Column width of leading whitespace, expanding tabs to the next multiple of 4.
const indentationWidth = (line: string): number => {
  let width = 0;
  for (const char of LEADING_WHITESPACE_PATTERN.exec(line)?.[0] ?? "") {
    width += char === "\t" ? 4 - (width % 4) : 1;
  }
  return width;
};

// An ordered marker other than 1 cannot interrupt a paragraph, so "2. item"
// right after prose is paragraph text rather than a list item. Walk back to
// the start of the ordered run and check what precedes it.
const startsOrderedList = (previousLines: string[]): boolean => {
  for (let index = previousLines.length - 1; index >= 0; index--) {
    const line = previousLines[index];
    const match = LIST_ITEM_PATTERN.exec(line);
    if (match?.[1] === undefined) {
      // Reached the line before the run: only a block boundary or another
      // container lets the run start a list.
      return (
        line.trim().length === 0 ||
        Boolean(match) ||
        BLOCKQUOTE_PATTERN.test(line)
      );
    }
    // CommonMark requires the literal marker "1" to interrupt a paragraph, so
    // zero-padded markers like "01." do not count.
    if (match[1] === "1") {
      return true;
    }
  }
  return true;
};

// A setext underline cannot be a lazy continuation line. When the previous
// line is a list item or block quote and the dash is not indented into it,
// the dash starts a new list item, so no heading can form.
const isOutsidePreviousContainer = (
  previousLine: string,
  lastLine: string,
  previousLines: string[]
): boolean => {
  const listItem = LIST_ITEM_PATTERN.exec(previousLine);
  if (listItem) {
    if (listItem[1] !== undefined && !startsOrderedList(previousLines)) {
      return false;
    }
    return indentationWidth(lastLine) < listItem[0].length;
  }
  return BLOCKQUOTE_PATTERN.test(previousLine);
};

// Counts up to `maxDepth` block quote markers that open a line, each after
// up to 3 spaces, and returns the rest of the line after them
const splitQuoteMarkers = (
  line: string,
  maxDepth = Number.POSITIVE_INFINITY
): { depth: number; rest: string } => {
  let depth = 0;
  let start = 0;
  while (depth < maxDepth) {
    let i = start;
    while (line[i] === " " && i - start < 3) {
      i += 1;
    }
    if (line[i] !== ">") {
      break;
    }
    depth += 1;
    start = line[i + 1] === " " ? i + 2 : i + 1;
  }
  return { depth, rest: line.slice(start) };
};

// Blank lines, headings, fences, HTML blocks and thematic breaks are not
// paragraph text, so they neither hold nor continue an open paragraph
const startsNonParagraphBlock = (line: string): boolean =>
  line.trim().length === 0 ||
  NON_PARAGRAPH_BLOCK_PATTERN.test(line) ||
  THEMATIC_BREAK_PATTERN.test(line);

// Finds the line an underline at the given quote depth would underline and
// returns its index, or -1 when no paragraph at that depth can be underlined.
// Lines with fewer quote markers in between are lazy continuation lines of
// a paragraph at that depth, as long as they don't start a block of their own.
const findUnderlinedLine = (lines: string[], depth: number): number => {
  for (let index = lines.length - 1; index >= 0; index--) {
    const quoted = splitQuoteMarkers(lines[index]);
    if (quoted.depth === depth) {
      // Lazy lines need an open paragraph to continue
      const isLazyTarget = index < lines.length - 1;
      return isLazyTarget && startsNonParagraphBlock(quoted.rest) ? -1 : index;
    }
    // A setext underline cannot be a lazy continuation line, so a line in a
    // deeper quote puts the underline in another container
    if (
      quoted.depth > depth ||
      startsNonParagraphBlock(quoted.rest) ||
      LIST_MARKER_PATTERN.test(quoted.rest)
    ) {
      return -1;
    }
  }
  return -1;
};

/**
 * Detects if the text ends with a potential incomplete setext heading underline
 * and adds a space to break the setext heading pattern
 */
export const handleIncompleteSetextHeading = (text: string): string => {
  if (!text || typeof text !== "string") {
    return text;
  }

  // Find the last line of the text
  const lastNewlineIndex = text.lastIndexOf("\n");

  // If there's no newline, we can't have a setext heading
  if (lastNewlineIndex === -1) {
    return text;
  }

  // An underline only belongs to a paragraph in the same block quote, so
  // compare the lines after their quote markers
  const last = splitQuoteMarkers(text.substring(lastNewlineIndex + 1));
  const lastLine = last.rest;

  // Check if last line is only dashes or equals (potential setext heading underline)
  // We need to check for patterns like: "-", "--", "=", "=="
  // But NOT "---" or "===" (which are valid horizontal rules / setext headings)
  // If there's trailing space after them, it already breaks the pattern,
  // except for a single dash: "- " is an empty list item, which can't
  // interrupt a paragraph, so it still underlines the line before it
  const trimmedLastLine = lastLine.trim();
  const isDashUnderline =
    DASH_ONLY_PATTERN.test(trimmedLastLine) &&
    (!lastLine.match(DASH_WITH_SPACE_PATTERN) ||
      EMPTY_DASH_LIST_PATTERN.test(lastLine));
  const isEqualsUnderline =
    EQUALS_ONLY_PATTERN.test(trimmedLastLine) &&
    !lastLine.match(EQUALS_WITH_SPACE_PATTERN);

  // Bail out before scanning the rest of the text, since this runs on every
  // streamed chunk
  if (!(isDashUnderline || isEqualsUnderline)) {
    return text;
  }

  // Inside an unterminated fenced code block every line is code, so nothing
  // can turn into a heading and a zero-width space would end up in the code
  if (getScan(text).openFence) {
    return text;
  }

  const rawLines = text.substring(0, lastNewlineIndex).split("\n");
  const underlinedIndex = findUnderlinedLine(rawLines, last.depth);
  if (underlinedIndex === -1) {
    return text;
  }
  // A line outside the quote ends any list inside it
  const precedingLines = rawLines.slice(0, underlinedIndex + 1);
  const quotedLines =
    last.depth === 0
      ? precedingLines
      : precedingLines.map((line) => {
          const quoted = splitQuoteMarkers(line, last.depth);
          return quoted.depth < last.depth ? "" : quoted.rest;
        });

  // Check if there's content on the previous line (required for setext heading)
  const previousLine = quotedLines.at(-1);

  // If the previous line has content, this could be interpreted as a setext heading
  if (
    previousLine &&
    previousLine.trim().length > 0 &&
    !isOutsidePreviousContainer(previousLine, lastLine, quotedLines)
  ) {
    // Add text to break the setext heading pattern
    // We add a zero-width space (\u200B) which breaks the pattern without being visible
    // This is better than adding a regular space which markdown parsers may still interpret
    // as a setext heading underline
    return `${text}\u200B`;
  }

  return text;
};
