import { isInsideCodeBlock } from "./code-block-utils";
import { findInlineBlockStart } from "./inline-block";
import { handleIncompleteInlineCode } from "./inline-code-handler";
import {
  findLinkClose,
  MAX_DESTINATION_SCAN,
  resolveLinkClose,
} from "./link-destination";
import { getScan, isCompleteSpanAt, isFenceAt, type TextScan } from "./scan";

export type LinkMode = "protocol" | "text-only";

// Sentinel src for incomplete images during streaming. Mirrors
// streamdown:incomplete-link for incomplete links. Streamdown allowlists the
// `streamdown` protocol for img src in its sanitize schema so this marker
// survives rehype-sanitize + rehype-harden under default config (same as links).
export const INCOMPLETE_IMAGE_PLACEHOLDER = "streamdown:incomplete-image";

// Helper function to handle incomplete URLs in links/images
const handleIncompleteUrl = (
  text: string,
  lastParenIndex: number,
  linkMode: LinkMode,
  openBracketIndex: number
): string => {
  // Check if there's a ! before the [
  const isImage = openBracketIndex > 0 && text[openBracketIndex - 1] === "!";
  const startIndex = isImage ? openBracketIndex - 1 : openBracketIndex;

  // Extract everything before this link/image
  const beforeLink = text.substring(0, startIndex);

  // Extract the text between [ and ] (alt text for images, link text for links)
  const altOrLinkText = text.substring(openBracketIndex + 1, lastParenIndex);

  if (isImage) {
    // For images with incomplete URLs, replace with placeholder marker
    return `${beforeLink}![${altOrLinkText}](${INCOMPLETE_IMAGE_PLACEHOLDER})`;
  }

  // For links with incomplete URLs, handle based on linkMode
  if (linkMode === "text-only") {
    return `${beforeLink}${altOrLinkText}`;
  }
  return `${beforeLink}[${altOrLinkText}](streamdown:incomplete-link)`;
};

// Bracket structure of one text, computed in a single pass so the per-bracket
// probes below are O(1). Re-running findMatchingClosingBracket for every "["
// would make nested brackets quadratic.
interface BracketIndex {
  // A positive index is a matching "]", -1 is unmatched and 0 is literal.
  closeOf: Int32Array;
  // Last "]" and ")" anywhere in the raw text, or -1
  lastClose: number;
  // Matching "[" for the final "](", or -1.
  lastLabelStart: number;
  lastParen: number;
}

// When a bare destination is still streaming, another "](" can start
// inside it. Match the parentheses once so those starts don't each scan
// the same suffix. After whitespace or "<", leave titles and angle
// destinations to the full parser.
const unclosedBareParens = (text: string, start: number): Set<number> => {
  const open: number[] = [];
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (char === "\\") {
      i += 1;
    } else if (char === "(") {
      open.push(i);
    } else if (char === ")") {
      open.pop();
    } else if ("< \t\r\n".includes(char)) {
      open.length = 0;
    }
  }
  return new Set(open);
};

const indexBrackets = (
  text: string,
  scan: TextScan,
  blockStart: number,
  lastParenIndex: number
): BracketIndex => {
  const closeOf = new Int32Array(text.length);
  const lastParen = text.lastIndexOf(")");
  let lastLabelStart = -1;
  let nextParen = -1;
  let unclosed: Set<number> | undefined;
  const open: number[] = [];
  for (let i = blockStart; i < text.length; i += 1) {
    if (isCompleteSpanAt(scan, i)) {
      continue;
    }
    if (text[i] === "[") {
      closeOf[i] = -1;
      open.push(i);
      continue;
    }
    if (text[i] !== "]" || open.length === 0) {
      continue;
    }
    const start = open.pop() as number;
    closeOf[start] = i;
    if (i === lastParenIndex) {
      lastLabelStart = start;
    }

    if (text[i + 1] !== "(" || lastParen < i + 2 || unclosed?.has(i + 1)) {
      continue;
    }
    // Reuse the next ")" so a run of unclosed destinations doesn't scan
    // the full lookahead window from every "](".
    if (nextParen < i + 2) {
      nextParen = text.indexOf(")", i + 2);
    }
    if (nextParen > i + 1 + MAX_DESTINATION_SCAN) {
      continue;
    }
    // Brackets in a destination or title are literal, even in an image
    // nested inside a link. Falling back to any later ")" here could hide
    // an unrelated bracket after malformed input.
    const end = resolveLinkClose(text, i + 1, () => -1);
    if (end !== -1) {
      i = end;
    } else {
      unclosed ??= unclosedBareParens(text, i + 1);
    }
  }
  return {
    closeOf,
    lastLabelStart,
    lastClose: text.lastIndexOf("]"),
    lastParen,
  };
};

// Helper to find the first incomplete [ (for text-only mode)
// Always returns a valid index since callers guarantee text[maxPos] is an incomplete [
const findFirstIncompleteBracket = (
  text: string,
  maxPos: number,
  blockStart: number,
  brackets: BracketIndex
): number => {
  for (let j = blockStart; j < maxPos; j++) {
    if (
      brackets.closeOf[j] === -1 &&
      text[j - 1] !== "!" &&
      !isInsideCodeBlock(text, j)
    ) {
      return j;
    }
  }
  // Fallback: the bracket at maxPos is always incomplete by contract
  return maxPos;
};

// Helper function to handle incomplete link text (unclosed brackets)
const handleIncompleteText = (
  text: string,
  i: number,
  linkMode: LinkMode,
  blockStart: number,
  brackets: BracketIndex
): string | null => {
  // Check if there's a ! before it
  const isImage = i > 0 && text[i - 1] === "!";
  const openIndex = isImage ? i - 1 : i;

  // Check if we have a closing bracket after this
  if (brackets.lastClose <= i) {
    // This is an incomplete link/image
    const beforeLink = text.substring(0, openIndex);

    if (isImage) {
      // For images with incomplete alt text, replace with placeholder marker
      const altText = text.substring(i + 1);
      return `${beforeLink}![${altText}](${INCOMPLETE_IMAGE_PLACEHOLDER})`;
    }

    // For links, handle based on linkMode
    if (linkMode === "text-only") {
      // Find the first incomplete [ and strip just that bracket
      const firstIncomplete = findFirstIncompleteBracket(
        text,
        i,
        blockStart,
        brackets
      );
      return (
        text.substring(0, firstIncomplete) + text.substring(firstIncomplete + 1)
      );
    }
    // Preserve the text and close the link with a placeholder URL
    return `${text}](streamdown:incomplete-link)`;
  }

  // If we found a closing bracket, we need to check if it's the matching one
  // (accounting for nested brackets)
  const closingIndex = brackets.closeOf[i];
  if (closingIndex === -1) {
    // No matching closing bracket
    const beforeLink = text.substring(0, openIndex);

    if (isImage) {
      // For images with no matching closing bracket, replace with placeholder marker
      const altText = text.substring(i + 1);
      return `${beforeLink}![${altText}](${INCOMPLETE_IMAGE_PLACEHOLDER})`;
    }

    if (linkMode === "text-only") {
      // Find the first incomplete [ and strip just that bracket
      const firstIncomplete = findFirstIncompleteBracket(
        text,
        i,
        blockStart,
        brackets
      );
      return (
        text.substring(0, firstIncomplete) + text.substring(firstIncomplete + 1)
      );
    }
    return `${text}](streamdown:incomplete-link)`;
  }

  return null;
};

const opensCompleteLink = (
  text: string,
  open: number,
  brackets: BracketIndex
): boolean => {
  const close = brackets.closeOf[open];
  return (
    close !== -1 &&
    text[close + 1] === "(" &&
    // Ask only when a ")" follows "](", so "no closing ) in the scanned region"
    // can't be read here as "still streaming"
    brackets.lastParen >= close + 2 &&
    findLinkClose(text, close + 1) !== -1
  );
};

// One healing step over the trailing incomplete link or image, if any
const healTrailingLinkOrImage = (text: string, linkMode: LinkMode): string => {
  // Look for patterns like [text]( or ![text]( at the end of text
  // We need to handle nested brackets in the link text

  // Link text cannot cross blocks, so brackets before the last inline block
  // are literal. Healing them would append a closer to the wrong block, or
  // drop every block after them.
  const scan = getScan(text);
  const blockStart = findInlineBlockStart(scan);

  // Start from the end and look for ]( pattern
  const lastParenIndex = text.lastIndexOf("](");
  const brackets = indexBrackets(text, scan, blockStart, lastParenIndex);
  if (
    brackets.lastLabelStart !== -1 &&
    !isInsideCodeBlock(text, lastParenIndex) &&
    !isInsideCodeBlock(text, brackets.lastLabelStart) &&
    findLinkClose(text, lastParenIndex + 1) === -1
  ) {
    return handleIncompleteUrl(
      text,
      lastParenIndex,
      linkMode,
      brackets.lastLabelStart
    );
  }

  // Search backwards for an unmatched opener in the last block.
  let enclosesLink = false;
  for (
    let i = text.lastIndexOf("[");
    i >= blockStart;
    i = i === 0 ? -1 : text.lastIndexOf("[", i - 1)
  ) {
    if (brackets.closeOf[i] === 0) {
      continue;
    }
    // An unclosed backtick renders as text, so a link after one still counts
    const isLink = !(
      (i > 0 && text[i - 1] === "!") ||
      isFenceAt(scan, i) ||
      isCompleteSpanAt(scan, i)
    );
    // Links can't contain links, so a link bracket before one is literal text.
    // Skip its completed-link probe too: unmatched prefixes would otherwise
    // each rescan the remaining suffix, making this loop quadratic.
    if (isLink && enclosesLink) {
      continue;
    }
    const closesHere = isLink && opensCompleteLink(text, i, brackets);
    enclosesLink ||= closesHere;
    if (!(closesHere || isInsideCodeBlock(text, i))) {
      const result = handleIncompleteText(
        text,
        i,
        linkMode,
        blockStart,
        brackets
      );
      if (result !== null) {
        return result;
      }
    }
  }

  return text;
};

// A pass costs a full rescan of the shortened text, so an adversarial tail
// of thousands of nested incomplete constructs would turn healing quadratic
// without a bound. Realistic nesting depth is single digits.
const MAX_HEAL_PASSES = 32;

const healLinksAndImages = (text: string, linkMode: LinkMode): string => {
  let current = text;

  // Removing a trailing incomplete image can expose another incomplete
  // construct that ended immediately before it (an input ending in "![!["
  // heals to "![", which is itself incomplete). Completing one can leave the
  // link around it open too: "[![alt" heals to "[![alt](…)", whose "[" still
  // needs closing. Iterate until healed text re-heals to itself, so healing
  // is idempotent. Each step heals the innermost open construct, and the
  // pass bound keeps the loop finite.
  for (let pass = 0; pass < MAX_HEAL_PASSES; pass += 1) {
    const next = healTrailingLinkOrImage(current, linkMode);
    if (next === current) {
      return next;
    }
    current = next;
  }
  return current;
};

const endsWithPlaceholder = (text: string): boolean =>
  text.endsWith("](streamdown:incomplete-link)") ||
  text.endsWith(`](${INCOMPLETE_IMAGE_PLACEHOLDER})`);

// Preserves incomplete links and images with a special marker.
export const handleIncompleteLinksAndImages = (
  text: string,
  linkMode: LinkMode = "protocol",
  closeInlineCode = false
): string => {
  const healed = healLinksAndImages(text, linkMode);
  if (healed !== text || !closeInlineCode || endsWithPlaceholder(text)) {
    return healed;
  }
  const span = getScan(text).openSpan;
  if (!span || text.lastIndexOf("[", span.start) === -1) {
    return text;
  }

  // Code spans bind tighter than links, so closing an open span can swallow
  // brackets and leave a link opener unclosed. Heal against the span the
  // inline code handler will close, and keep that only when a link needed it.
  // Trailing whitespace stays outside the closers, as the inline code
  // handler leaves it
  const body = text.trimEnd();
  const closed = handleIncompleteInlineCode(body);
  if (closed === body) {
    return text;
  }
  const relinked = healLinksAndImages(closed, linkMode);
  return relinked === closed ? text : relinked + text.slice(body.length);
};
