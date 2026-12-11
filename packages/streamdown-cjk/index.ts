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
const WWW_PREFIX_PATTERN = /^www\./i;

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

const autolinkTransforms = gfmAutolinkLiteralFromMarkdown().transforms ?? [];

/**
 * Re-linkify trailing text with GFM's own URL validation and destination
 * normalization, without interpreting the text as Markdown again.
 * Separate paragraphs prevent autolinks from spanning CJK boundaries.
 * Only their inline children are inserted back into the original tree.
 */
const relinkifyTrailingText = (value: string): PhrasingContent[] => {
  const nodes: PhrasingContent[] = [];
  const append = (text: string) => {
    if (!text) {
      return;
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
    nodes.push(...paragraph.children);
  };
  let start = 0;
  let index = 0;
  for (const char of value) {
    if (CJK_AUTOLINK_BOUNDARY_CHARS.has(char)) {
      append(value.slice(start, index));
      append(char);
      start = index + char.length;
    }
    index += char.length;
  }
  append(value.slice(start));

  return nodes;
};

/**
 * Remark plugin to split literal autolinks at CJK punctuation boundaries
 * so trailing text is not swallowed by the URL. When trailing text contains
 * further bare URLs (e.g. separated by fullwidth semicolons), those are
 * re-linkified as well.
 */
const remarkCjkAutolinkBoundary: Plugin<[], Root> = () => (tree) => {
  visit(
    tree,
    "link",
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

      const nodes = [
        buildAutolink(label.slice(0, boundaryIndex), protocol, node),
        ...relinkifyTrailingText(label.slice(boundaryIndex)),
      ];
      parent.children.splice(index, 1, ...nodes);
      return index + nodes.length;
    }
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
  // - remarkCjkAutolinkBoundary needs GFM autolinks to be created first
  // - remarkCjkFriendlyGfmStrikethrough enhances GFM strikethrough
  const remarkPluginsAfter: Pluggable[] = [
    remarkCjkAutolinkBoundary,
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
