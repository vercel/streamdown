import { headingPattern, thematicBreakPattern } from "./inline-block";
import {
  getScan,
  inMathAt,
  isCodeAt,
  isFenceAt,
  skipContainerPrefix,
  type TextScan,
} from "./scan";

interface Line {
  content: string;
  contentStart: number;
  /** Columns before the content, inside the line's block quotes */
  indent: number;
  /** A heading or thematic break, which no other line belongs to */
  isWholeBlock: boolean;
  /** Where the content of the list item that the line starts belongs */
  itemIndent: number;
  /** Columns before the list marker, or before the content without one */
  outerIndent: number;
  quoteDepth: number;
  start: number;
  startsItem: boolean;
}

// The only ways a table's header or delimiter row can start here, or a line
// that has nothing on it yet
const tableLineStart = /^(?:[|:-]|\s*$)/;
const delimiterCell = /^[ \t]*:?-+:?[ \t]*$/;
const pipeOrColon = /[|:]/;

const readLine = (text: string, start: number, end: number): Line => {
  const contentEnd = end > start && text[end - 1] === "\r" ? end - 1 : end;
  const { contentStart, indent, listIndent, quoteDepth } = skipContainerPrefix(
    text,
    start,
    contentEnd
  );
  const content = text.slice(contentStart, contentEnd);
  const unquoted = text.slice(contentStart - indent, contentEnd);
  const outerIndent = unquoted.length - unquoted.trimStart().length;
  // The marker walk reads the first star of * * * as an item
  const isBreak = thematicBreakPattern.test(unquoted.trim());
  const startsItem = listIndent > 0 && !isBreak;
  const gap = indent - unquoted.slice(0, indent).trimEnd().length;
  return {
    content,
    contentStart,
    indent: startsItem ? indent : outerIndent,
    // Past 4 spaces after a marker, all but the first indent the content
    itemIndent: gap > 4 ? indent - gap + 1 : indent,
    isWholeBlock:
      isBreak ||
      headingPattern.test(content) ||
      thematicBreakPattern.test(content),
    outerIndent,
    quoteDepth,
    start,
    startsItem,
  };
};

const isBlank = (line: Line): boolean => line.content.trim() === "";

// The lines of the block the text ends in, in order
const readLastBlock = (scan: TextScan): Line[] => {
  const { text } = scan;
  let line = readLine(text, text.lastIndexOf("\n") + 1, text.length);
  const lines = [line];
  while (line.start > 1 && !line.startsItem) {
    const end = line.start - 1;
    const previous = readLine(text, text.lastIndexOf("\n", end - 1) + 1, end);
    if (
      isBlank(previous) ||
      previous.isWholeBlock ||
      isFenceAt(scan, previous.contentStart) ||
      // The quote markers of an empty last line may still be arriving
      (line.content !== "" && previous.quoteDepth !== line.quoteDepth)
    ) {
      break;
    }
    lines.push(previous);
    line = previous;
  }
  return lines.reverse();
};

// The column where the content of the list item that holds a line starts, or 0
const findItemIndent = (scan: TextScan, last: Line): number => {
  const { text } = scan;
  let items: number[] = [];
  let quoteDepth = 0;
  let inParagraph = false;
  for (let start = 0; start <= last.start; ) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline;
    const line = readLine(text, start, end);
    if (line.quoteDepth !== quoteDepth) {
      items = [];
      quoteDepth = line.quoteDepth;
    }
    const isParagraph = !(
      isBlank(line) ||
      line.isWholeBlock ||
      isFenceAt(scan, line.contentStart)
    );
    // A paragraph's next lines stay in its item at any indent
    const isContinued = inParagraph && isParagraph && !line.startsItem;
    if (!(isBlank(line) || isContinued)) {
      items = items.filter((indent) => indent <= line.outerIndent);
    }
    if (line.startsItem && line.outerIndent - (items.at(-1) ?? 0) < 4) {
      items.push(line.itemIndent);
    }
    inParagraph = isParagraph;
    start = end + 1;
  }
  return items.at(-1) ?? 0;
};

// A row's cells without the pipes around them. An escaped pipe is cell text.
const splitCells = (row: string): string[] => {
  const cells: string[] = [];
  let start = 0;
  for (let i = 0; i < row.length; i += 1) {
    if (row[i] === "\\") {
      i += 1;
    } else if (row[i] === "|") {
      cells.push(row.slice(start, i));
      start = i + 1;
    }
  }
  cells.push(row.slice(start));
  if (row.startsWith("|")) {
    cells.shift();
  }
  if (cells.at(-1)?.trim() === "") {
    cells.pop();
  }
  return cells;
};

// Whether two lines start a table, or still can once the second one finishes
const readTableStart = (
  header: Line,
  delimiter: Line,
  isFinished: boolean
): "table" | "pending" | "text" => {
  const columns = splitCells(header.content).length;
  const cells = splitCells(delimiter.content);
  if (columns === 0 || cells.length > columns) {
    return "text";
  }
  const isDelimiter = cells.every((cell) => delimiterCell.test(cell));
  // Dashes alone are a setext underline
  if (
    isDelimiter &&
    cells.length === columns &&
    pipeOrColon.test(delimiter.content)
  ) {
    return "table";
  }
  if (isFinished) {
    return "text";
  }
  // The dash after a cell's opening colon may not be here yet
  const startsCell =
    cells.at(-1)?.trim() === ":" && delimiter.content.endsWith(":");
  return isDelimiter ||
    (startsCell && cells.slice(0, -1).every((cell) => delimiterCell.test(cell)))
    ? "pending"
    : "text";
};

/**
 * Drops a table at the end of the text until its delimiter row has a cell for
 * every column. Until then GFM reads its rows as a paragraph of raw pipes.
 */
export const holdPendingTable = (
  text: string,
  options?: { inlineKatex?: boolean | undefined }
): string => {
  const lastLine = readLine(text, text.lastIndexOf("\n") + 1, text.length);
  if (!tableLineStart.test(lastLine.content)) {
    return text;
  }

  const scan = getScan(text);
  const lines = readLastBlock(scan);
  const itemIndent = lines.some((line) => line.indent >= 4)
    ? findItemIndent(scan, lines[0])
    : 0;
  // Indented by 4 or more, which makes code or a continued paragraph
  const isIndented = (line: Line): boolean => line.indent - itemIndent >= 4;
  let header = lastLine;
  for (let i = 1; i < lines.length; i += 1) {
    if (isIndented(lines[i - 1]) || isIndented(lines[i])) {
      continue;
    }
    const state = readTableStart(lines[i - 1], lines[i], i < lines.length - 1);
    // Every line after a delimiter row belongs to its table
    if (state === "table") {
      return text;
    }
    if (state === "pending" && lines[i - 1].content.startsWith("|")) {
      header = lines[i - 1];
    }
  }

  const start = header.contentStart;
  if (
    !header.content.startsWith("|") ||
    isIndented(header) ||
    isCodeAt(scan, start) ||
    // A lone `$` only opens math when inline KaTeX is enabled
    inMathAt(scan, start, options?.inlineKatex === true)
  ) {
    return text;
  }
  return text.slice(0, start);
};
