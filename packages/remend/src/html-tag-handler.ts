import { isInsideCodeBlock } from "./code-block-utils";
import { findInlineBlockStart } from "./inline-block";
import { getScan } from "./scan";
import { isWithinMathBlock } from "./utils";

// Matches an incomplete HTML tag at the end of the string.
// Must start with < followed by a letter (opening tag) or / (closing tag),
// and must NOT contain a > (which would close the tag).
const incompleteHtmlTagPattern = /<[a-zA-Z/][^>]*$/;

// Matches an open tag that ends inside a quoted attribute value
const openAttributeValuePattern =
  /<[a-zA-Z](?:[^<>"']|"[^"]*"|'[^']*')*=\s*(?:"[^"]*|'[^']*)$/;

const tagNameStartPattern = /[a-zA-Z/]/;

const hasMathDelimiters = (text: string): boolean =>
  text.includes("$") || text.includes("\\(") || text.includes("\\[");

const startsTag = (text: string, index: number): boolean => {
  const nextChar = text[index + 1];
  return nextChar !== undefined && tagNameStartPattern.test(nextChar);
};

export const handleIncompleteHtmlTag = (text: string): string => {
  const match = text.match(incompleteHtmlTagPattern);

  if (!match || match.index === undefined) {
    return text;
  }

  // The pattern is leftmost-matching and always runs to the end of the string,
  // so every later < that starts a tag name is an equally valid candidate.
  // Walk forward until we find one that is not inside code or math: a comparison
  // operator such as \sum_{j<k} must not swallow the rest of the message.
  const checkMath = hasMathDelimiters(text);

  // A tag can't cross into another block, so a < before the last one stays text.
  // A line in a quoted attribute value can look like a block but is still the tag.
  const blockStart = findInlineBlockStart(getScan(text));
  const openTag = text.slice(0, blockStart).search(openAttributeValuePattern);
  const start = Math.max(match.index, openTag === -1 ? blockStart : openTag);

  for (let index = start; index < text.length; index += 1) {
    if (text[index] !== "<" || !startsTag(text, index)) {
      continue;
    }

    if (isInsideCodeBlock(text, index)) {
      continue;
    }

    if (checkMath && isWithinMathBlock(text, index)) {
      continue;
    }

    // Strip the incomplete tag and any trailing whitespace before it
    return text.substring(0, index).trimEnd();
  }

  return text;
};
