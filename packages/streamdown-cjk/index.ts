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

const AUTOLINK_PREFIX_PATTERN = /^(https?:\/\/|mailto:|www\.)/i;
const WEB_URL_PATTERN = /https?:\/\/|www\./i;
const WWW_PREFIX_PATTERN = /^www\./i;
const WHITESPACE_PATTERN = /\s/u;
const PUNCTUATION_PATTERN = /[\p{P}\p{S}]/u;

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
  children: [
    {
      type: "text",
      value: label,
    },
  ],
});

const buildTrailingText = (value: string): Text => ({
  type: "text",
  value,
});

const isSpaceOrPunctuation = (char: string | undefined): boolean =>
  char === undefined ||
  WHITESPACE_PATTERN.test(char) ||
  PUNCTUATION_PATTERN.test(char);

/**
 * Count the unescaped run of `marker` that ends at `end` in the source and is
 * still literal text at the end of `before`.
 */
const openingRunLength = (
  source: string,
  end: number,
  before: Text,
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
  let inText = 0;
  while (before.value.at(-inText - 1) === marker) {
    inText += 1;
  }
  return Math.min(end - start - (backslashes % 2), inText);
};

/**
 * Pair the delimiters cut off the end of the URL with an opening run right
 * before the link, following the CommonMark rules that apply when the opener
 * is followed by a URL and the closer by CJK punctuation. Strikethrough
 * pairs equal runs of `~~`, or of `~` when `singleTilde` is on.
 */
const wrapInDelimiters = (
  link: Link,
  marker: string,
  opening: number,
  closing: number,
  charBeforeOpening: string | undefined,
  singleTilde: boolean
): { node: PhrasingContent; used: number } => {
  const openerCanClose = !isSpaceOrPunctuation(charBeforeOpening);
  const closerCanOpen = PUNCTUATION_PATTERN.test(link.url.at(-1) ?? "");
  if (marker === "~") {
    return opening === closing &&
      (opening === 2 || (singleTilde && opening === 1))
      ? { node: { type: "delete", children: [link] }, used: opening }
      : { node: link, used: 0 };
  }
  if (
    (marker === "_" && openerCanClose) ||
    ((openerCanClose || closerCanOpen) &&
      (opening + closing) % 3 === 0 &&
      (opening % 3 !== 0 || closing % 3 !== 0))
  ) {
    return { node: link, used: 0 };
  }
  let node: PhrasingContent = link;
  let used = 0;
  while (opening - used > 0 && closing - used > 0) {
    const size = opening - used >= 2 && closing - used >= 2 ? 2 : 1;
    node =
      size === 2
        ? { type: "strong", children: [node] }
        : { type: "emphasis", children: [node] };
    used += size;
  }
  return { node, used };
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

  const append = (text: string) => {
    // GFM's text transform keeps trailing stars inside URLs and can reject
    // hosts ending in underscores. Only trim a candidate closer when its
    // marker precedes the first URL, leaving ordinary paths intact.
    const closing = trailingDelimiters(text);
    const prefix = closing && WEB_URL_PATTERN.exec(text);
    if (!prefix || text[prefix.index - 1] !== closing[0]) {
      nodes.push(...linkify(text));
      return;
    }

    const head = text.slice(0, -closing.length);
    // A wrapped bare prefix such as **www.** is still incomplete.
    if (head.length === prefix.index + prefix[0].length) {
      nodes.push(buildTrailingText(text));
      return;
    }

    const children = linkify(head);
    const link = children.at(-1);
    if (link?.type === "text") {
      link.value += closing;
      nodes.push(...children);
      return;
    }
    const before = children.at(-2);
    if (
      link?.type !== "link" ||
      !isAutolinkLiteral(link) ||
      link.children[0].value.length !== head.length - prefix.index ||
      before?.type !== "text"
    ) {
      nodes.push(...children, buildTrailingText(closing));
      return;
    }

    const wrapped = pairDelimiters(
      link,
      closing,
      before,
      text,
      singleTilde,
      prefix.index
    );
    children.pop();
    if (!before.value) {
      children.pop();
    }
    nodes.push(...children, ...wrapped);
  };

  let start = 0;
  let index = 0;
  for (const char of value) {
    if (CJK_AUTOLINK_BOUNDARY_CHARS.has(char)) {
      append(value.slice(start, index));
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
 * Delimiters left at the new end of the URL are paired with an opening run at
 * the end of `before`, which loses the delimiters it gives up.
 */
const splitAutolink = (
  node: Link & { children: [Text] },
  protocol: string,
  boundaryIndex: number,
  before: Text | undefined,
  source: string,
  singleTilde: boolean
): PhrasingContent[] => {
  const label = node.children[0].value;
  let head = label.slice(0, boundaryIndex);
  let closing = trailingDelimiters(head);
  if (
    AUTOLINK_PREFIX_PATTERN.exec(head)?.[0].length ===
    head.length - closing.length
  ) {
    closing = "";
  }
  head = head.slice(0, head.length - closing.length);
  const link = buildAutolink(head, protocol, node);

  return [
    ...pairDelimiters(link, closing, before, source, singleTilde),
    ...relinkifyTrailingText(label.slice(boundaryIndex), singleTilde),
  ];
};

const pairDelimiters = (
  link: Link,
  closing: string,
  before: Text | undefined,
  source: string,
  singleTilde: boolean,
  start = link.position?.start.offset
): PhrasingContent[] => {
  // A delimiter run right before the link only opens if it is literal in the
  // source, so the source is needed to tell `**` from `\*\*`
  const marker = closing[0];
  let wrapped: PhrasingContent = link;
  let used = 0;
  if (marker && before && start !== undefined && source) {
    const opening = openingRunLength(source, start, before, marker);
    if (opening) {
      ({ node: wrapped, used } = wrapInDelimiters(
        link,
        marker,
        opening,
        closing.length,
        source[start - opening - 1],
        singleTilde
      ));
      before.value = before.value.slice(0, -used || undefined);
    }
  }

  return used === closing.length
    ? [wrapped]
    : [wrapped, buildTrailingText(closing.slice(used))];
};

// Builds the visitor that splits each literal autolink at its first CJK
// punctuation, given the source and the single-tilde setting
const splitCjkAutolinks =
  (source: string, singleTilde: boolean) =>
  (node: Link, index: number | null | undefined, parent?: Parent) => {
    if (!parent || typeof index !== "number") {
      return;
    }

    if (!isAutolinkLiteral(node)) {
      return;
    }

    if (!AUTOLINK_PREFIX_PATTERN.test(node.url)) {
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

    const previous = parent.children[index - 1];
    const before = previous?.type === "text" ? (previous as Text) : undefined;
    const nodes = splitAutolink(
      node,
      protocol,
      boundaryIndex,
      before,
      source,
      singleTilde
    );
    if (before?.value === "") {
      parent.children.splice(index - 1, 2, ...nodes);
      return index - 1 + nodes.length;
    }
    parent.children.splice(index, 1, ...nodes);
    return index + nodes.length;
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
