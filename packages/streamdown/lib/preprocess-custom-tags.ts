/**
 * Preprocesses markdown so custom tags can act as markdown containers.
 *
 * CommonMark HTML-block rules are the constraint:
 *
 * 1. **Same-line content** (`<tag>**bold**</tag>`) is left alone. The parser
 *    treats the tag as inline HTML inside a paragraph, so nested markdown still
 *    runs as phrasing content. So is a tag that follows text on its line
 *    (`Note: <tag>a\nb</tag>`): padding it would end the paragraph after the
 *    opening tag and leave the tag empty. Self-closing tags (`<tag />`) are
 *    left alone too.
 *
 * 2. **Multi-line content** must interrupt the HTML block for nested markdown
 *    to parse. HTML blocks end at a blank line, the same shape used by
 *    containers like `<details>`:
 *
 *        <tag>
 *
 *        **bold** and lists work here
 *
 *        </tag>
 *
 *    This function normalizes multi-line custom tags that start a block (see
 *    createStartsBlock) into that shape: a blank line after the opening tag
 *    and before the closing tag (with a trailing blank line so later markdown
 *    is not absorbed).
 *
 * 3. **Internal blank lines** are replaced with HTML comments (`<!---->`) so
 *    that, if the block is ever treated as a contiguous HTML unit (e.g. by a
 *    lexer that has not yet seen the blank-line interrupt), the tag is not
 *    split across tokens. Empty comments are invisible once nested markdown
 *    is parsing between the open/close tags.
 *
 * 4. **Streaming / unclosed tags**: while the close tag has not arrived yet,
 *    the same blank-line interruption is applied after an opening tag that
 *    starts a block, so nested markdown can parse incrementally. Without
 *    this, incomplete tags stay a single raw HTML block and `**bold**` renders
 *    as literal text.
 *
 * `parseMarkdownIntoBlocks` re-merges the interrupted open/content/close
 * tokens so streaming still treats the whole custom tag as one block.
 */

const LEADING_NEWLINES_RE = /^\n*/;
const TRAILING_NEWLINES_RE = /\n*$/;
const BLANK_LINE_RE = /\n\n/g;
const FENCE_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const SPAN_BREAK_RE =
  /[ \t\r]*\n|(?:^\uFEFF)? {0,3}(?:>[ \t]*|(?:[*+-]|\d{1,9}[.)])[ \t]+)*#{1,6}(?=[ \t\r\n]|$)/y;
// A thematic break needs three or more matching markers. Setext
// underlines can be shorter, but cannot have spaces between markers.
const SEPARATOR_LINE_RE =
  / {0,3}(?:>[ \t]*)*(?:=+|-+|(?:(?:[*+-]|\d{1,9}[.)])[ \t]+)?([*_-])(?:[ \t]*\1){2,})[ \t]*\r?(?=\n|$)/y;
// Short empty comments (<!--> and <!--->) already end at their first >.
const COMMENT_OPEN_RE = /<!--(?!-?>)/y;
// Only quoted attribute values can contain a backtick or a literal >.
const TAG_WITH_ATTRIBUTES_RE =
  /<[A-Za-z][\w:-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)+\s*\/?>/y;
const REGEXP_METACHAR_RE = /[.*+?^${}()|[\]\\]/g;

// Containers nested deeper than this are left as raw text in their ancestor's
// body. Each padded level re-reads its body, so depth multiplies the work, and
// legitimate documents do not nest custom tags anywhere near this deep.
const MAX_CONTAINER_DEPTH = 256;

const escapeRegExp = (value: string): string =>
  value.replace(REGEXP_METACHAR_RE, "\\$&");

// An opening tag that is not self-closing: matches `<tag>` and `<tag a="b">`,
// not `<tag />`.
const openTagSource = (tagName: string): string =>
  `<${escapeRegExp(tagName)}(?=[\\s>/])(?:[^>]*[^>/])?>`;

// A run that a tag may follow at the start of its line, or after the closing
// tag of a padded container, and still start a block: indentation, list or
// blockquote markers, and closing tags.
const BLOCK_PREFIX_RE =
  /[ \t]*(?:(?:[*+-]|\d{1,9}[.)])[ \t]+|>[ \t]*|<\/[A-Za-z][^<>\n]*>[ \t]*)*/y;

// Index of the last number in ascending `sorted` that is at most `value`.
const findLastAtMost = (sorted: number[], value: number): number => {
  let low = -1;
  let high = sorted.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (sorted[mid] <= value) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low;
};

// An allowed tag pair with a multi-line body, as offsets into the markdown.
interface Container {
  children: Container[];
  closeEnd: number;
  closeStart: number;
  open: number;
  openEnd: number;
  // Whether the opening tag starts a block, so the pair gets padded.
  padded: boolean;
}

/**
 * Fenced code blocks as `[start, end)` offsets: from the start of the opening
 * fence line to the end of the closing fence line (exclusive of its newline),
 * or to the end of the text while the fence is still open.
 */
const findFences = (text: string): [number, number][] => {
  const fences: [number, number][] = [];
  if (!(text.includes("```") || text.includes("~~~"))) {
    return fences;
  }

  let fenceStart = -1;
  let fenceChar = "";
  let fenceLength = 0;
  let lineStart = 0;

  while (lineStart <= text.length) {
    let lineEnd = text.indexOf("\n", lineStart);
    if (lineEnd === -1) {
      lineEnd = text.length;
    }
    const match = FENCE_RE.exec(text.slice(lineStart, lineEnd));

    if (match) {
      const run = match[1];
      const rest = match[2];
      if (fenceStart === -1) {
        // A backtick fence's info string cannot contain backticks.
        if (!(run[0] === "`" && rest.includes("`"))) {
          fenceStart = lineStart;
          fenceChar = run[0];
          fenceLength = run.length;
        }
      } else if (
        run[0] === fenceChar &&
        run.length >= fenceLength &&
        rest.trim() === ""
      ) {
        fences.push([fenceStart, lineEnd]);
        fenceStart = -1;
      }
    }

    lineStart = lineEnd + 1;
  }

  if (fenceStart !== -1) {
    fences.push([fenceStart, text.length]);
  }
  return fences;
};

const isEscaped = (text: string, index: number): boolean => {
  let escaped = false;
  for (let i = index - 1; text[i] === "\\"; i -= 1) {
    escaped = !escaped;
  }
  return escaped;
};

// A span cannot cross a blank line, a separator or either edge of an
// ATX heading. Separators contain no backticks, so check only one side.
const breaksSpan = (text: string, newline: number): boolean => {
  SPAN_BREAK_RE.lastIndex = newline + 1;
  SEPARATOR_LINE_RE.lastIndex = newline + 1;
  if (SPAN_BREAK_RE.test(text) || SEPARATOR_LINE_RE.test(text)) {
    return true;
  }
  SPAN_BREAK_RE.lastIndex = text.lastIndexOf("\n", newline - 1) + 1;
  return SPAN_BREAK_RE.test(text);
};

// At each possible opener, record the end of the next run of the same
// length. Searching backwards lets an unmatched opener stay literal without
// repeatedly scanning the rest of the paragraph for a closer.
const findCodeEnds = (text: string): Uint32Array => {
  const fences = findFences(text);
  const ends = new Uint32Array(text.length);
  const next = new Map<number, number>();
  let fence = fences.pop();
  let i = text.length;
  while (i > 0) {
    if (fence && i === fence[1]) {
      i = fence[0];
      ends[i] = fence[1];
      fence = fences.pop();
      next.clear();
      continue;
    }
    i -= 1;
    if (text[i] === "\n" && breaksSpan(text, i)) {
      next.clear();
    } else if (text[i] === "`") {
      const end = i + 1;
      while (text[i - 1] === "`") {
        i -= 1;
      }
      // Only the first backtick of an opener can be escaped. Backslashes
      // inside a span are literal, so a closer always uses the full run.
      const length = end - i - Number(isEscaped(text, i));
      ends[i] = next.get(length) ?? 0;
      next.set(end - i, end);
    }
  }
  return ends;
};

const markupEndAt = (text: string, start: number, lastCommentEnd: number) => {
  if (text[start] !== "<" || isEscaped(text, start)) {
    return 0;
  }
  // Avoid rescanning the suffix for every unterminated comment opener.
  COMMENT_OPEN_RE.lastIndex = start;
  if (start + 4 <= lastCommentEnd && COMMENT_OPEN_RE.test(text)) {
    return text.indexOf("-->", start + 4) + 3;
  }
  TAG_WITH_ATTRIBUTES_RE.lastIndex = start;
  return TAG_WITH_ATTRIBUTES_RE.test(text)
    ? TAG_WITH_ATTRIBUTES_RE.lastIndex
    : 0;
};

const createInCode = (text: string) => {
  if (!(text.includes("`") || text.includes("~~~"))) {
    return () => false;
  }
  // Mark each fence or span in document order. The first matched opener
  // wins, so runs inside a span cannot open another one past its end.
  const ends = findCodeEnds(text);
  const lastCommentEnd = text.lastIndexOf("-->");
  for (let start = 0; start < text.length; ) {
    const end = ends[start];
    if (end) {
      ends.fill(end, start, end);
      start = end;
      continue;
    }
    // Only skip HTML outside code. A backtick in a comment or quoted
    // attribute cannot open a span, but it can close one that started first.
    const markupEnd = markupEndAt(text, start, lastCommentEnd);
    if (markupEnd) {
      ends.fill(0, start, markupEnd);
    }
    start = markupEnd || start + 1;
  }
  return (index: number): boolean => Boolean(ends[index]);
};

const SELF_CLOSING_END_RE = /\/\s*>$/;
const TAG_NAME_RE = /^<([A-Za-z][\w:-]*)/;

// Every allowed pair with a multi-line body, in document order with an outer
// pair before the pairs it contains. One scan pairs each closing tag with the
// nearest unmatched opening tag of the same name, so an outer tag is not
// stopped at an inner tag's closing tag. Matching each tag name on its own
// does that, and then which pairs are seen depends on the allowedTags order.
// Tags inside fences and code spans are code text, so they are skipped.
const multilinePairs = (
  markdown: string,
  tagNames: string[],
  inCode: (index: number) => boolean
): Container[] => {
  const boundary = new RegExp(
    `<(/?)(${tagNames.map(escapeRegExp).join("|")})(?=[\\s>/])[^>]*>`,
    "gi"
  );
  const pairs: Container[] = [];
  // One stack per tag name: a closing tag pairs with the nearest unmatched
  // opening tag of its own name, whatever other tags are open in between.
  const openStacks = new Map<string, { index: number; end: number }[]>();
  let lastNewline = -1;
  let nextNewline = markdown.indexOf("\n");

  for (const match of markdown.matchAll(boundary)) {
    if (inCode(match.index)) {
      continue;
    }
    const name = match[2].toLowerCase();
    const isClose = match[1] === "/";
    const end = match.index + match[0].length;
    const isSelfClosing = !isClose && SELF_CLOSING_END_RE.test(match[0]);
    if (isSelfClosing) {
      continue;
    }
    let openStack = openStacks.get(name);
    if (!isClose) {
      if (!openStack) {
        openStack = [];
        openStacks.set(name, openStack);
      }
      openStack.push({ index: match.index, end });
      continue;
    }
    const opener = openStack?.pop();
    if (!opener) {
      continue;
    }
    const { index: open, end: openEnd } = opener;
    // Closing tags arrive in document order. Advance through newlines once,
    // rather than rescanning the remaining document for every inline pair.
    while (nextNewline !== -1 && nextNewline < match.index) {
      lastNewline = nextNewline;
      nextNewline = markdown.indexOf("\n", nextNewline + 1);
    }
    if (lastNewline >= open) {
      pairs.push({
        open,
        openEnd,
        closeStart: match.index,
        closeEnd: end,
        children: [],
        padded: false,
      });
    }
  }

  return pairs.sort((a, b) => a.open - b.open || b.closeEnd - a.closeEnd);
};

const createLineScanner = (markdown: string) => {
  const prefixEnds = new Map<number, number>();
  let lineStarts: number[] | undefined;

  const lineStartOf = (index: number): number => {
    if (!lineStarts) {
      // remark drops a byte order mark at the start of the document.
      lineStarts = [markdown.startsWith("\uFEFF") ? 1 : 0];
      for (
        let newline = markdown.indexOf("\n");
        newline !== -1;
        newline = markdown.indexOf("\n", newline + 1)
      ) {
        lineStarts.push(newline + 1);
      }
    }
    return lineStarts[findLastAtMost(lineStarts, index)];
  };

  // Where the block prefix run that begins at `start` ends.
  const prefixEnd = (start: number): number => {
    let end = prefixEnds.get(start);
    if (end === undefined) {
      BLOCK_PREFIX_RE.lastIndex = start;
      end = start + (BLOCK_PREFIX_RE.exec(markdown)?.[0].length ?? 0);
      prefixEnds.set(start, end);
    }
    return end;
  };

  /**
   * Whether the tag at `index` starts a block. It does when only a block
   * prefix run (see BLOCK_PREFIX_RE) precedes it on its line, or separates it
   * from the closing tag of a padded container: padding puts a blank line
   * after that closing tag. `paddedEnd` is the nearest padded closing tag end
   * at or before `index`; a padded close further back would have to reach the
   * tag through it, so it settles the second case. Otherwise the tag follows
   * text, which makes it inline HTML rather than a container.
   */
  const startsBlock = (index: number, paddedEnd: number): boolean => {
    const lineStart = lineStartOf(index);
    return (
      prefixEnd(lineStart) === index ||
      (paddedEnd > lineStart && prefixEnd(paddedEnd) === index)
    );
  };

  return startsBlock;
};

/**
 * Builds the tree of multi-line containers and decides which are padded. A
 * container only depends on containers that close before it opens, and those
 * are already decided when containers are visited in document order. A pair
 * that crosses an open container (`<a>\n<b>\n</a>\n</b>`) cannot nest, so it
 * is left as is, and so is a pair nested deeper than MAX_CONTAINER_DEPTH.
 */
const parseContainers = (
  markdown: string,
  tagNames: string[],
  inCode = createInCode(markdown)
) => {
  const startsBlock = createLineScanner(markdown);
  const roots: Container[] = [];
  const stack: Container[] = [];
  const paddedEnds: number[] = [];
  let paddedEnd = -1;

  const close = (container: Container) => {
    if (container.padded) {
      paddedEnds.push(container.closeEnd);
      paddedEnd = Math.max(paddedEnd, container.closeEnd);
    }
  };

  for (const pair of multilinePairs(markdown, tagNames, inCode)) {
    let parent = stack.at(-1);
    while (parent && parent.closeEnd <= pair.open) {
      close(parent);
      stack.pop();
      parent = stack.at(-1);
    }
    if (
      (parent && pair.closeEnd > parent.closeStart) ||
      stack.length >= MAX_CONTAINER_DEPTH
    ) {
      continue;
    }
    pair.padded = startsBlock(pair.open, paddedEnd);
    (parent ? parent.children : roots).push(pair);
    stack.push(pair);
  }
  for (const container of stack) {
    close(container);
  }
  paddedEnds.sort((a, b) => a - b);

  return {
    roots,
    startsBlock: (index: number): boolean => {
      const i = findLastAtMost(paddedEnds, index);
      return startsBlock(index, i === -1 ? -1 : paddedEnds[i]);
    },
  };
};

/**
 * Replaces blank lines with `<!---->` placeholders, except inside fenced code
 * blocks. A comment inside a fence is not markup, it is literal code text, so
 * it would show up in the rendered code. Blank lines inside a fence cannot end
 * the surrounding HTML block anyway.
 */
// A nested tag padded before its parent already has the blank lines this
// replacement would add. Mark a doubled newline that follows or precedes a tag
// so only the parent's own blank lines become placeholders.
const ALREADY_PADDED_RE = /(?<=<[^<>\n]*>)\n\n|\n\n(?=<)/g;

const replaceBlankLines = (text: string): string => {
  const protect = (value: string): string =>
    value.replace(ALREADY_PADDED_RE, (run) => run.replace("\n\n", "\n\0"));
  const restore = (value: string): string => value.replaceAll("\0", "\n");

  const replace = (value: string): string =>
    restore(protect(value).replace(BLANK_LINE_RE, "\n<!---->\n"));

  let result = "";
  let cursor = 0;
  for (const [start, end] of findFences(text)) {
    result += replace(text.slice(cursor, start)) + text.slice(start, end);
    cursor = end;
  }
  return result + replace(text.slice(cursor));
};

const normalizeClosedTag = (
  open: string,
  content: string,
  close: string
): string => {
  // Inline/same-line tags keep working as phrasing content.
  if (!content.includes("\n")) {
    return open + content + close;
  }

  // Preserve blank-line placeholders so the tag cannot be silently split
  // if any consumer still treats the body as raw HTML text.
  const fixedContent = replaceBlankLines(content);

  // Blank-line sandwich: interrupt the HTML block after open / before close
  // so nested markdown (emphasis, lists, …) can parse.
  const paddedContent = fixedContent
    .replace(LEADING_NEWLINES_RE, "\n\n")
    .replace(TRAILING_NEWLINES_RE, "\n\n");

  // Trailing blank line after the close tag ends the HTML block so
  // subsequent markdown (headings, paragraphs, etc.) is not absorbed.
  return `${open}${paddedContent}${close}\n\n`;
};

/**
 * For unclosed opening tags that start a block (still streaming), ensure a
 * blank line follows the open tag when body content has started on a later
 * line. That ends the HTML block so the body can parse as markdown before the
 * close tag arrives. Internal blank lines are also replaced with `<!---->` for
 * consistency.
 */
const normalizeUnclosedOpenTags = (
  markdown: string,
  tagNames: string[]
): string => {
  const openOnly = new RegExp(tagNames.map(openTagSource).join("|"), "gi");
  const inCode = createInCode(markdown);
  let startsBlock: ((index: number) => boolean) | undefined;
  let lastCloses: Map<string, number> | undefined;
  // Where the last closing tag of each name starts, so checking for a tag's
  // own close does not rescan the rest of the document for every open tag.
  const findLastCloses = (): Map<string, number> => {
    const closes = new Map<string, number>();
    const closeRe = new RegExp(
      `</(${tagNames.map(escapeRegExp).join("|")})\\s*>`,
      "gi"
    );
    for (const close of markdown.matchAll(closeRe)) {
      if (!inCode(close.index)) {
        closes.set(close[1].toLowerCase(), close.index);
      }
    }
    return closes;
  };
  const nonSpace = /\S/g;

  let result = "";
  let lastIndex = 0;
  let match = openOnly.exec(markdown);

  // Text after the first handled tag is inside an unclosed body, so its blank
  // lines become placeholders. Text before it is outside every tag.
  // The segment keeps the `<` of the tag that ends it, so a blank line right
  // before that tag is still recognized as padding (see ALREADY_PADDED_RE).
  const appendUpTo = (index: number) => {
    result +=
      lastIndex === 0
        ? markdown.slice(0, index)
        : replaceBlankLines(markdown.slice(lastIndex, index + 1)).slice(0, -1);
  };

  while (match) {
    const fullOpen = match[0];
    const openEnd = match.index + fullOpen.length;

    if (inCode(match.index)) {
      match = openOnly.exec(markdown);
      continue;
    }

    // A tag that follows text on its line is inline HTML, not a streaming
    // container.
    startsBlock ??= parseContainers(markdown, tagNames, inCode).startsBlock;
    if (!startsBlock(match.index)) {
      match = openOnly.exec(markdown);
      continue;
    }

    // The tag's own close tag, not any allowed one. A nested tag whose
    // container is still unclosed has no close of its own and still needs the
    // interrupt; checking any close skips it.
    const name = (TAG_NAME_RE.exec(fullOpen)?.[1] ?? "").toLowerCase();
    lastCloses ??= findLastCloses();
    if ((lastCloses.get(name) ?? -1) >= openEnd) {
      match = openOnly.exec(markdown);
      continue;
    }

    appendUpTo(match.index);

    // Already blank-line interrupted, or no body yet — leave the interrupt
    // intact, but still normalize further blank lines inside the body.
    if (openEnd === markdown.length) {
      result += fullOpen;
      lastIndex = openEnd;
      match = openOnly.exec(markdown);
      continue;
    }
    if (markdown.startsWith("\n\n", openEnd)) {
      // Keep the leading "\n\n" interrupt; later blanks become placeholders.
      // Keep scanning: a nested unclosed tag in the body needs its own
      // interrupt.
      result += `${fullOpen}\n\n`;
      lastIndex = openEnd + 2;
      match = openOnly.exec(markdown);
      continue;
    }

    // Body on same line as open (inline incomplete) — leave as-is so
    // phrasing content can still bold once complete.
    if (markdown[openEnd] !== "\n") {
      result += fullOpen;
      lastIndex = openEnd;
      match = openOnly.exec(markdown);
      continue;
    }

    // Open + newline but no real body yet (still waiting for first chars).
    nonSpace.lastIndex = openEnd + 1;
    if (!nonSpace.test(markdown)) {
      result += fullOpen;
      lastIndex = openEnd;
      match = openOnly.exec(markdown);
      continue;
    }

    // Multi-line body without blank after open: insert blank line and keep
    // scanning. A nested tag starts after this one and needs its own interrupt;
    // stopping here leaves it unpadded.
    result += `${fullOpen}\n\n`;
    lastIndex = openEnd + 1;
    openOnly.lastIndex = lastIndex;
    match = openOnly.exec(markdown);
  }

  if (lastIndex === 0) {
    return markdown;
  }

  return result + replaceBlankLines(markdown.slice(lastIndex));
};

// Pad a range, and the containers nested inside it. Children are padded first,
// so the text a container reads as its body already contains their padding.
const padRange = (
  markdown: string,
  from: number,
  to: number,
  containers: Container[]
): string => {
  let result = "";
  let cursor = from;
  for (const container of containers) {
    const { open, openEnd, closeStart, closeEnd } = container;
    const openTag = markdown.slice(open, openEnd);
    const closeTag = markdown.slice(closeStart, closeEnd);
    const inner = padRange(markdown, openEnd, closeStart, container.children);
    result +=
      markdown.slice(cursor, open) +
      (container.padded
        ? normalizeClosedTag(openTag, inner, closeTag)
        : openTag + inner + closeTag);
    cursor = closeEnd;
  }
  return result + markdown.slice(cursor, to);
};

const normalizeClosedTags = (markdown: string, tagNames: string[]): string => {
  const { roots } = parseContainers(markdown, tagNames);
  if (!roots.length) {
    return markdown;
  }
  return padRange(markdown, 0, markdown.length, roots);
};

export const preprocessCustomTags = (
  markdown: string,
  tagNames: string[]
): string => {
  if (!(tagNames.length && markdown.includes("<"))) {
    return markdown;
  }

  return normalizeUnclosedOpenTags(
    normalizeClosedTags(markdown, tagNames),
    tagNames
  );
};
