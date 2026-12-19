"use client";

import type { Link, Paragraph, PhrasingContent, Root, Text } from "mdast";
import { gfmAutolinkLiteralFromMarkdown } from "mdast-util-gfm-autolink-literal";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkCjkFriendlyGfmStrikethrough from "remark-cjk-friendly-gfm-strikethrough";
import type { Pluggable, Plugin } from "unified";
import type { Parent } from "unist";
import { visit } from "unist-util-visit";

/**
 * Plugin for CJK text handling
 */
export interface CjkPlugin {
  name: "cjk";
  /**
   * @deprecated Use remarkPluginsBefore and remarkPluginsAfter instead
   * All remark plugins (for backwards compatibility)
   */
  remarkPlugins: Pluggable[];
  /**
   * Remark plugins that must run AFTER remarkGfm
   * (e.g., autolink boundary splitting, strikethrough enhancements)
   */
  remarkPluginsAfter: Pluggable[];
  /**
   * Remark plugins that must run BEFORE remarkGfm
   * (e.g., remark-cjk-friendly which modifies emphasis handling)
   */
  remarkPluginsBefore: Pluggable[];
  /**
   * Explicit single-tilde setting passed to `createCjkPlugin`.
   * `false` leaves `~text~` literal while `~~text~~` still renders as
   * strikethrough. Omitted when the factory uses the default behavior.
   */
  singleTilde?: boolean | undefined;
  type: "cjk";
}

/**
 * Options for creating a CJK plugin
 */
export interface CjkPluginOptions {
  /**
   * Enable single tilde for strikethrough (~...~)
   * @default true
   */
  singleTilde?: boolean | undefined;
}

// CJK punctuation characters that should not be part of autolinks
const CJK_AUTOLINK_BOUNDARY_CHARS = new Set<string>([
  "。",
  "．",
  "，",
  "、",
  "？",
  "！",
  "：",
  "；",
  "（",
  "）",
  "【",
  "】",
  "「",
  "」",
  "『",
  "』",
  "〈",
  "〉",
  "《",
  "》",
]);

const TRAILING_ASCII_PUNCT_CHARS = new Set("!\"'),.:;?]");

const AUTOLINK_PREFIX_PATTERN = /^(https?:\/\/|mailto:|www\.)/i;
const WEB_URL_PATTERN = /https?:\/\/|www\./i;
const WWW_PREFIX_PATTERN = /^www\./i;
const WHITESPACE_PATTERN = /\s/u;
const PUNCTUATION_PATTERN = /[\p{P}\p{S}]/u;
const CJK_LETTER_PATTERN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const ASCII_ALPHA_PATTERN = /[A-Za-z]/;

// If `value` ends with `&<ascii-alpha>;` at `end`, return the index of `&`.
const trailingEntityStart = (
  value: string,
  end: number,
  urlStart: number
): number | null => {
  if (value[end - 1] !== ";") {
    return null;
  }
  let amp = end - 2;
  while (amp >= urlStart && ASCII_ALPHA_PATTERN.test(value[amp])) {
    amp -= 1;
  }
  return amp < end - 2 && amp >= urlStart && value[amp] === "&" ? amp : null;
};

// GFM strips trailing ASCII punctuation (plus `&entity;` and unmatched `)`)
// from literal autolinks. Re-apply that at the new CJK boundary.
const trailingAsciiPunctuation = (value: string, urlStart = 0): string => {
  let start = value.length;
  while (start > urlStart) {
    const entityStart = trailingEntityStart(value, start, urlStart);
    if (entityStart !== null) {
      start = entityStart;
      continue;
    }
    if (!TRAILING_ASCII_PUNCT_CHARS.has(value[start - 1])) {
      break;
    }
    start -= 1;
  }
  if (start === value.length) {
    return "";
  }

  let balance = 0;
  for (let i = urlStart; i < start; i += 1) {
    if (value[i] === "(") {
      balance += 1;
    } else if (value[i] === ")") {
      balance -= 1;
    }
  }
  while (balance > 0) {
    const close = value.indexOf(")", start);
    if (close === -1) {
      break;
    }
    start = close + 1;
    balance -= 1;
  }

  return value.slice(start);
};

// Peel trailing ASCII punctuation only when more than the URL prefix remains.
const peelTrailingAscii = (
  value: string,
  minLength: number,
  urlStart = 0
): [head: string, punct: string] => {
  const punct = trailingAsciiPunctuation(value, urlStart);
  if (!punct || (minLength > 0 && value.length - punct.length <= minLength)) {
    return [value, ""];
  }
  return [value.slice(0, -punct.length), punct];
};

// GFM leaves emphasis and strikethrough delimiters off the end of a URL. The
// URL now ends at the CJK punctuation, so they come off there too.
const trailingDelimiters = (value: string): string => {
  const marker = value.at(-1);
  if (marker !== "*" && marker !== "_" && marker !== "~") {
    return "";
  }

  // Scan only the final same-marker run. An unanchored greedy regex would
  // retry at every marker in a non-trailing run, taking quadratic time.
  let start = value.length - 1;
  while (start > 0 && value[start - 1] === marker) {
    start -= 1;
  }
  return value.slice(start);
};

// A literal autolink's source is just its text. An explicit link such as
// [www.example.com/a。b](http://www.example.com/a。b) can have the same text
// and URL, but its source also has the brackets and the destination.
const sourceIsOnlyText = (node: Link, text: string): boolean => {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) {
    return true;
  }
  return end - start === text.length;
};

const isAutolinkLiteral = (node: Link): node is Link & { children: [Text] } => {
  if (node.children.length !== 1) {
    return false;
  }

  const child = node.children[0];
  return (
    child.type === "text" &&
    sourceIsOnlyText(node, child.value) &&
    (child.value === node.url ||
      // GFM links a bare www. domain to http:// followed by the link text
      (WWW_PREFIX_PATTERN.test(child.value) &&
        node.url === `http://${child.value}`))
  );
};

const findCjkBoundaryIndex = (url: string): number | null => {
  let index = 0;
  for (const char of url) {
    if (CJK_AUTOLINK_BOUNDARY_CHARS.has(char)) {
      return index;
    }
    index += char.length;
  }
  return null;
};

const buildAutolink = (
  label: string,
  protocol: string,
  source: Link
): Link => ({
  ...source,
  url: `${protocol}${label}`,
  children: [{ type: "text", value: label }],
});

const buildTrailingText = (value: string): Text => ({
  type: "text",
  value,
});

const isSpaceOrPunctuation = (char: string | undefined): boolean =>
  char === undefined ||
  WHITESPACE_PATTERN.test(char) ||
  PUNCTUATION_PATTERN.test(char);

const canOpenDelimiter = (
  marker: string,
  charBefore: string | undefined,
  charAfter: string | undefined
): boolean => {
  if (charAfter === undefined || WHITESPACE_PATTERN.test(charAfter)) {
    return false;
  }
  if (
    !PUNCTUATION_PATTERN.test(charAfter) ||
    isSpaceOrPunctuation(charBefore)
  ) {
    return true;
  }
  // remark-cjk-friendly lets `*` and `~` open between CJK text and punctuation.
  return (
    marker !== "_" &&
    charBefore !== undefined &&
    CJK_LETTER_PATTERN.test(charBefore)
  );
};

/**
 * Count the unescaped run of `marker` ending at `end` in `source`, capped at
 * `maxInText` literal characters in the text node.
 */
const unescapedRunLength = (
  source: string,
  end: number,
  maxInText: number,
  marker: string
): number => {
  let start = end;
  while (start > 0 && source[start - 1] === marker) {
    start -= 1;
  }
  let backslashes = 0;
  while (source[start - backslashes - 1] === "\\") {
    backslashes += 1;
  }
  return Math.max(0, Math.min(end - start - (backslashes % 2), maxInText));
};

const canPairEmphasis = (
  marker: string,
  opening: number,
  closing: number,
  openerCanClose: boolean,
  closerCanOpen: boolean
): boolean => {
  if (marker === "_" && openerCanClose) {
    return false;
  }
  if (
    (openerCanClose || closerCanOpen) &&
    (opening + closing) % 3 === 0 &&
    (opening % 3 !== 0 || closing % 3 !== 0)
  ) {
    return false;
  }
  return true;
};

/**
 * Pair a closing run of `marker` with an opening run under CommonMark and
 * remark-cjk-friendly rules. Strikethrough pairs equal runs of `~~`, or of `~`
 * when `singleTilde` is on.
 */
const wrapInDelimiters = (
  children: PhrasingContent[],
  marker: string,
  opening: number,
  closing: number,
  charBeforeOpening: string | undefined,
  singleTilde: boolean,
  charBeforeClosing: string,
  charAfterClosing: string
): { node: PhrasingContent; used: number } => {
  if (marker === "~") {
    return opening === closing &&
      (opening === 2 || (singleTilde && opening === 1))
      ? { node: { type: "delete", children }, used: opening }
      : { node: children[0], used: 0 };
  }
  const openerCanClose = !isSpaceOrPunctuation(charBeforeOpening);
  // Under remark-cjk-friendly, `*` before CJK punctuation is also left-flanking.
  const closerCanOpen =
    PUNCTUATION_PATTERN.test(charBeforeClosing) ||
    (marker === "*" && CJK_AUTOLINK_BOUNDARY_CHARS.has(charAfterClosing));
  if (
    !canPairEmphasis(marker, opening, closing, openerCanClose, closerCanOpen)
  ) {
    return { node: children[0], used: 0 };
  }
  let current = children;
  let used = 0;
  while (opening - used > 0 && closing - used > 0) {
    const size = opening - used >= 2 && closing - used >= 2 ? 2 : 1;
    current = [
      size === 2
        ? { type: "strong", children: current }
        : { type: "emphasis", children: current },
    ];
    used += size;
  }
  return { node: current[0], used };
};

interface OpenerScanContext {
  charAfterClosing: string;
  charBeforeClosing: string;
  closingLength: number;
  content: PhrasingContent[];
  linkIndex: number;
  marker: string;
  siblings: PhrasingContent[];
  singleTilde: boolean;
  source: string;
}

const findOpenerInText = (
  sibling: Text,
  nodeIndex: number,
  cursor: number,
  ctx: OpenerScanContext
): { beforePrefix: string; node: PhrasingContent; used: number } | null => {
  const { marker, source } = ctx;
  const text = sibling.value;
  for (let i = text.length; i > 0; ) {
    if (text[i - 1] !== marker) {
      i -= 1;
      continue;
    }
    let runStart = i - 1;
    while (runStart > 0 && text[runStart - 1] === marker) {
      runStart -= 1;
    }
    const innerText = text.slice(i);
    const sourceRunEnd = cursor - innerText.length;
    if (
      sourceRunEnd <= 0 ||
      (innerText && source.slice(sourceRunEnd, cursor) !== innerText)
    ) {
      break;
    }
    const opening = unescapedRunLength(
      source,
      sourceRunEnd,
      i - runStart,
      marker
    );
    const charBefore = source[sourceRunEnd - opening - 1];
    if (
      opening > 0 &&
      canOpenDelimiter(marker, charBefore, source[sourceRunEnd])
    ) {
      const innerChildren: PhrasingContent[] = [
        ...(innerText ? [buildTrailingText(innerText)] : []),
        ...ctx.siblings.slice(nodeIndex + 1, ctx.linkIndex),
        ...ctx.content,
      ];
      const { node, used } = wrapInDelimiters(
        innerChildren,
        marker,
        opening,
        ctx.closingLength,
        charBefore,
        ctx.singleTilde,
        ctx.charBeforeClosing,
        ctx.charAfterClosing
      );
      if (used > 0) {
        return { beforePrefix: text.slice(0, i - used), node, used };
      }
    }
    i = runStart;
  }
  return null;
};

/**
 * Pair `closing` delimiters peeled from `link` with the nearest valid unescaped
 * opening run in preceding `siblings`, wrapping everything from that opener
 * through `link` (and any `innerPunct`).
 */
const pairDelimiters = (
  siblings: PhrasingContent[],
  linkIndex: number,
  link: Link,
  closing: string,
  source: string,
  singleTilde: boolean,
  start = link.position?.start.offset,
  innerPunct = "",
  charAfterClosing = ""
): { nodes: PhrasingContent[]; replaceStart: number } => {
  const content: PhrasingContent[] = innerPunct
    ? [link, buildTrailingText(innerPunct)]
    : [link];
  const fallback = (): { nodes: PhrasingContent[]; replaceStart: number } => ({
    nodes: closing ? [...content, buildTrailingText(closing)] : content,
    replaceStart: linkIndex,
  });
  const marker = closing[0];
  if (!(marker && linkIndex > 0 && start !== undefined && source)) {
    return fallback();
  }

  const ctx: OpenerScanContext = {
    charAfterClosing,
    charBeforeClosing: innerPunct.at(-1) ?? link.url.at(-1) ?? "",
    closingLength: closing.length,
    content,
    linkIndex,
    marker,
    siblings,
    singleTilde,
    source,
  };
  for (let nodeIndex = linkIndex - 1; nodeIndex >= 0; nodeIndex -= 1) {
    const sibling = siblings[nodeIndex];
    if (sibling.type !== "text") {
      continue;
    }
    const cursor =
      nodeIndex === linkIndex - 1 ? start : sibling.position?.end.offset;
    if (cursor === undefined) {
      break;
    }
    const match = findOpenerInText(sibling, nodeIndex, cursor, ctx);
    if (!match) {
      continue;
    }
    const replaceStart = match.beforePrefix ? nodeIndex + 1 : nodeIndex;
    if (match.beforePrefix) {
      sibling.value = match.beforePrefix;
    }
    const rest = closing.slice(match.used);
    return {
      nodes: rest ? [match.node, buildTrailingText(rest)] : [match.node],
      replaceStart,
    };
  }

  return fallback();
};

const autolinkTransforms = gfmAutolinkLiteralFromMarkdown().transforms ?? [];

/**
 * Re-linkify trailing text with GFM's own URL validation and destination
 * normalization, without interpreting the text as Markdown again.
 * Separate paragraphs prevent autolinks from spanning CJK boundaries.
 * Only their inline children are inserted back into the original tree.
 */
const relinkifyTrailingText = (
  value: string,
  singleTilde: boolean
): PhrasingContent[] => {
  const nodes: PhrasingContent[] = [];
  const linkify = (text: string) => {
    if (!text) {
      return [];
    }
    const paragraph: Paragraph = {
      type: "paragraph",
      children: [buildTrailingText(text)],
    };
    // Prefix-only segments have no host/address. In particular, GFM's text
    // transform would otherwise turn a bare `www.` into `http://www`.
    if (AUTOLINK_PREFIX_PATTERN.exec(text)?.[0] !== text) {
      const tree: Root = { type: "root", children: [paragraph] };
      for (const transform of autolinkTransforms) {
        transform(tree);
      }
    }
    return paragraph.children;
  };

  const append = (text: string, boundaryChar: string) => {
    // GFM's text transform keeps trailing stars inside URLs and can reject
    // hosts ending in underscores. Only trim a candidate closer when its
    // marker precedes the first URL, leaving ordinary paths intact.
    const prefix = WEB_URL_PATTERN.exec(text);
    if (!prefix || prefix.index === 0) {
      nodes.push(...linkify(text));
      return;
    }

    const [body, outerPunct] = peelTrailingAscii(text, 0, prefix.index);
    const closing = trailingDelimiters(body);
    if (!closing || body[prefix.index - 1] !== closing[0]) {
      nodes.push(...linkify(text));
      return;
    }

    const head = body.slice(0, -closing.length);
    // A wrapped bare prefix such as **www.** is still incomplete.
    if (head.length === prefix.index + prefix[0].length) {
      nodes.push(buildTrailingText(text));
      return;
    }

    const children = linkify(head);
    const last = children.at(-1);
    let innerPunct = "";
    let linkIndex = children.length - 1;
    if (
      last?.type === "text" &&
      children.length >= 3 &&
      children.at(-2)?.type === "link" &&
      trailingAsciiPunctuation(last.value) === last.value
    ) {
      innerPunct = last.value;
      linkIndex = children.length - 2;
    } else if (last?.type === "text") {
      last.value += `${closing}${outerPunct}`;
      nodes.push(...children);
      return;
    }

    const link = children[linkIndex];
    const before = children[linkIndex - 1];
    if (
      link?.type !== "link" ||
      !isAutolinkLiteral(link) ||
      link.children[0].value.length + innerPunct.length !==
        head.length - prefix.index ||
      before?.type !== "text"
    ) {
      nodes.push(...children, buildTrailingText(`${closing}${outerPunct}`));
      return;
    }

    const { nodes: wrapped, replaceStart } = pairDelimiters(
      children,
      linkIndex,
      link,
      closing,
      body,
      singleTilde,
      prefix.index,
      innerPunct,
      outerPunct[0] ?? boundaryChar
    );
    nodes.push(...children.slice(0, replaceStart), ...wrapped);
    if (outerPunct) {
      nodes.push(buildTrailingText(outerPunct));
    }
  };

  let start = 0;
  let index = 0;
  for (const char of value) {
    if (CJK_AUTOLINK_BOUNDARY_CHARS.has(char)) {
      append(value.slice(start, index), char);
      nodes.push(buildTrailingText(char));
      start = index + char.length;
    }
    index += char.length;
  }
  // GFM already handled delimiters at the real end of the autolink.
  nodes.push(...linkify(value.slice(start)));

  return nodes;
};

/**
 * Build the nodes that replace a literal autolink cut at `boundaryIndex`.
 * Trailing ASCII punctuation and closing delimiters left at the new end of the
 * URL are peeled off and paired with an opening run in preceding siblings.
 */
const splitAutolink = (
  siblings: PhrasingContent[],
  linkIndex: number,
  node: Link & { children: [Text] },
  protocol: string,
  boundaryIndex: number,
  source: string,
  singleTilde: boolean
): { nodes: PhrasingContent[]; replaceStart: number } => {
  const label = node.children[0].value;
  const rawHead = label.slice(0, boundaryIndex);
  const prefixLength = AUTOLINK_PREFIX_PATTERN.exec(rawHead)?.[0].length ?? 0;

  let [head, outerPunct] = peelTrailingAscii(rawHead, prefixLength);
  let closing = trailingDelimiters(head);
  if (prefixLength > 0 && head.length - closing.length <= prefixLength) {
    closing = "";
  }
  head = head.slice(0, head.length - closing.length);

  let innerPunct = "";
  if (closing) {
    [head, innerPunct] = peelTrailingAscii(head, prefixLength);
  }

  const link = buildAutolink(head, protocol, node);
  const { nodes: paired, replaceStart } = pairDelimiters(
    siblings,
    linkIndex,
    link,
    closing,
    source,
    singleTilde,
    node.position?.start.offset,
    innerPunct,
    outerPunct[0] ?? label[boundaryIndex] ?? ""
  );

  return {
    nodes: [
      ...paired,
      ...(outerPunct ? [buildTrailingText(outerPunct)] : []),
      ...relinkifyTrailingText(label.slice(boundaryIndex), singleTilde),
    ],
    replaceStart,
  };
};

// Builds the visitor that splits each literal autolink at its first CJK
// punctuation, given the source and the single-tilde setting
const splitCjkAutolinks =
  (source: string, singleTilde: boolean) =>
  (node: Link, index: number | null | undefined, parent?: Parent) => {
    if (
      !parent ||
      typeof index !== "number" ||
      !isAutolinkLiteral(node) ||
      !AUTOLINK_PREFIX_PATTERN.test(node.url)
    ) {
      return;
    }

    // Split the text rather than the URL, which has an extra http:// for
    // www. links, then put that protocol back on the shortened URL
    const label = node.children[0].value;
    const protocol = node.url.slice(0, node.url.length - label.length);
    const boundaryIndex = findCjkBoundaryIndex(label);
    if (boundaryIndex === null || boundaryIndex === 0) {
      return;
    }

    const siblings = parent.children as PhrasingContent[];
    const { nodes, replaceStart } = splitAutolink(
      siblings,
      index,
      node,
      protocol,
      boundaryIndex,
      source,
      singleTilde
    );
    siblings.splice(replaceStart, index - replaceStart + 1, ...nodes);
    return replaceStart + nodes.length;
  };

/**
 * Remark plugin to split literal autolinks at CJK punctuation boundaries
 * so trailing text is not swallowed by the URL. When trailing text contains
 * further bare URLs (e.g. separated by fullwidth semicolons), those are
 * re-linkified as well. `singleTilde` decides if a lone `~` pair around the
 * URL is strikethrough, as it does for remark-gfm.
 */
const createRemarkCjkAutolinkBoundary =
  (singleTilde: boolean): Plugin<[], Root> =>
  () =>
  (tree, file) => {
    visit(
      tree,
      "link",
      splitCjkAutolinks(String(file?.value ?? ""), singleTilde)
    );
  };

/**
 * Create a CJK plugin with optional configuration
 */
export function createCjkPlugin(options: CjkPluginOptions = {}): CjkPlugin {
  const { singleTilde } = options;

  // Plugins that must run BEFORE remarkGfm
  // remark-cjk-friendly modifies emphasis handling and must come before GFM
  const remarkPluginsBefore: Pluggable[] = [remarkCjkFriendly];

  // Plugins that must run AFTER remarkGfm
  // - the autolink boundary plugin needs GFM autolinks to be created first,
  //   and is a bare plugin bound to singleTilde rather than a tuple
  // - remarkCjkFriendlyGfmStrikethrough enhances GFM strikethrough
  const remarkPluginsAfter: Pluggable[] = [
    createRemarkCjkAutolinkBoundary(singleTilde !== false),
    singleTilde === undefined
      ? remarkCjkFriendlyGfmStrikethrough
      : [remarkCjkFriendlyGfmStrikethrough, { singleTilde }],
  ];

  // Combined array for backwards compatibility
  const remarkPlugins: Pluggable[] = [
    ...remarkPluginsBefore,
    ...remarkPluginsAfter,
  ];

  return {
    name: "cjk",
    type: "cjk",
    remarkPluginsBefore,
    remarkPluginsAfter,
    remarkPlugins,
    ...(singleTilde === undefined ? {} : { singleTilde }),
  };
}

/**
 * Pre-configured CJK plugin with default settings
 */
export const cjk = createCjkPlugin();
