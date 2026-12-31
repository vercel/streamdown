import { isLinkDefinition } from "./link-destination";
import {
  type ContainerPrefix,
  isFenceAt,
  skipContainerPrefix,
  type TextScan,
} from "./scan";

const headingPattern = /^#{1,6}(?:[ \t]|$)/;
const thematicBreakPattern =
  /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const setextUnderlinePattern = /^(?:=+|-+)[ \t]*$/;
const emptyItemPattern = /^(?:[*+-]|\d{1,9}[.)])$/;
// The setext handler's zero-width space after a streaming dash stands in for
// the list item or thematic break that dash usually starts
const dashPlaceholderPattern = /^-{1,2}\u200B$/;

type Paragraph = "none" | "top" | "contained";

const paragraphIn = (prefix: ContainerPrefix): Paragraph =>
  prefix.listIndent > 0 || prefix.quoteDepth > 0 ? "contained" : "top";

// An empty item can't interrupt a paragraph, but a paragraph inside a quote or
// list item ends at an unindented line, which isn't lazy continuation text
const startsEmptyItem = (
  content: string,
  paragraph: Paragraph,
  prefix: ContainerPrefix,
  lineStart: number
): boolean =>
  emptyItemPattern.test(content) &&
  (paragraph === "none" ||
    (paragraph === "contained" &&
      prefix.quoteDepth === 0 &&
      prefix.contentStart === lineStart));

// A definition cannot interrupt a paragraph. A deeper quote starts its own block.
const startsDefinition = (
  line: string,
  paragraph: Paragraph,
  newQuote: boolean
): boolean =>
  (paragraph === "none" || newQuote) &&
  line[0] === "[" &&
  isLinkDefinition(line);

/**
 * Index where the text's last inline block starts, since emphasis never
 * pairs across paragraphs, list items, headings, table rows or code blocks
 */
export const findInlineBlockStart = (scan: TextScan): number => {
  const { text } = scan;
  let start = 0;
  let quoteDepth = 0;
  let endsBlock = false;
  let paragraph: Paragraph = "none";

  for (let lineStart = 0; lineStart <= text.length; ) {
    let lineEnd = text.indexOf("\n", lineStart);
    if (lineEnd === -1) {
      lineEnd = text.length;
    }
    const next = lineEnd + 1;
    const prefix = skipContainerPrefix(text, lineStart, lineEnd);
    const line = text.slice(prefix.contentStart, lineEnd);
    const content = line.trim();
    const newQuote = prefix.quoteDepth > quoteDepth;
    const heading = headingPattern.test(content);

    // The unterminated last line is where the paragraph keeps streaming
    if (lineEnd === text.length && content === "") {
      break;
    }
    if (
      content === "" ||
      isFenceAt(scan, prefix.contentStart) ||
      // A list marker walk would read the first star of * * * as an item
      thematicBreakPattern.test(text.slice(lineStart, lineEnd).trim()) ||
      thematicBreakPattern.test(content) ||
      startsDefinition(line, paragraph, newQuote) ||
      (setextUnderlinePattern.test(content) && !endsBlock) ||
      (lineEnd < text.length &&
        startsEmptyItem(content, paragraph, prefix, lineStart))
    ) {
      start = next;
      endsBlock = false;
      paragraph = "none";
    } else if (
      endsBlock ||
      prefix.listIndent > 0 ||
      newQuote ||
      dashPlaceholderPattern.test(content) ||
      heading ||
      content.startsWith("|")
    ) {
      start = prefix.contentStart;
      endsBlock = heading || content.startsWith("|");
      // A pipe can also start ordinary prose or a table with a continuing row.
      paragraph = heading ? "none" : paragraphIn(prefix);
    } else if (paragraph === "none") {
      paragraph = paragraphIn(prefix);
    }
    quoteDepth = prefix.quoteDepth;
    lineStart = next;
  }

  return Math.min(start, text.length);
};
