"use client";

import { decodeNamedCharacterReference } from "decode-named-character-reference";
import {
  type AriaAttributes,
  Children,
  type ComponentProps,
  type ComponentType,
  type CSSProperties,
  cloneElement,
  createElement,
  Fragment,
  isValidElement,
  type JSX,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remend, { type RemendOptions } from "remend";
import type { Pluggable } from "unified";
import {
  type AnimateOptions,
  type AnimatePlugin,
  type AnimateTimeline,
  createAnimateTimeline,
  createRenderAnimatePlugin,
} from "./animate";
import { BlockIncompleteContext } from "./block-incomplete-context";
import { components as builtinComponents } from "./components";
import {
  detectStreamingTextDirection,
  detectTextDirection,
} from "./detect-direction";
import { type IconMap, IconProvider } from "./icon-context";
import { hasIncompleteCodeFence, hasTable } from "./incomplete-code-utils";
import {
  type Components,
  type ExtraProps,
  Markdown,
  type Options,
} from "./markdown";
import { getUrlPolicy, getUrlPolicyKey } from "./mermaid/harden";
import { parseMarkdownIntoBlocks } from "./parse-blocks";
import { PluginContext } from "./plugin-context";
import type { PluginConfig, ThemeInput } from "./plugin-types";
import { PrefixContext } from "./prefix-context";
import { preprocessCustomTags } from "./preprocess-custom-tags";
import { preprocessLiteralTagContent } from "./preprocess-literal-tag-content";
import { rehypeBlockDirection } from "./rehype/block-direction";
import { rehypeHarden } from "./rehype/harden";
import { rehypeLiteralTagContent } from "./rehype/literal-tag-content";
import { rehypeRootDirection } from "./rehype/root-direction";
import { remarkCodeMeta } from "./remark/code-meta";
import { remarkDisableAutolinkProtocols } from "./remark/disable-autolink-protocols";
import {
  advanceStableLength,
  repairStream,
  type StreamRepairState,
} from "./stream-repair";
import {
  type ControlsConfig,
  defaultLinkSafetyConfig,
  defaultShikiTheme,
  type LinkSafetyConfig,
  type MermaidOptions,
  type PortalTarget,
  StreamdownContext,
  type StreamdownContextType,
} from "./streamdown-context";
import {
  defaultTranslations,
  type StreamdownTranslations,
  TranslationsContext,
} from "./translations-context";
import { useAnimationDrain } from "./use-animation-drain";
import { useCaretHost } from "./use-caret-host";
import { useSmoothStream } from "./use-smooth-stream";
import { createCn } from "./utils";

// biome-ignore lint/performance/noBarrelFile: "required"
export {
  type ControlsConfig,
  type CopyControlConfig,
  type DownloadControlConfig,
  type LinkSafetyConfig,
  type LinkSafetyModalProps,
  type MermaidErrorComponentProps,
  type MermaidOptions,
  type PortalTarget,
  StreamdownContext,
  type StreamdownContextType,
} from "./streamdown-context";

/**
 * Element component typed against the real intrinsic props + `ExtraProps`.
 * Avoids `Components[K]`, whose string index signature collapses props into a
 * useless intersection (e.g. HTMLHeadingElement & SVGSymbolElement).
 */
type DefaultElementComponent<K extends keyof JSX.IntrinsicElements> =
  ComponentType<JSX.IntrinsicElements[K] & ExtraProps>;

/**
 * Built-in Streamdown components with known keys required.
 * Prefer composing these inside custom `components` overrides instead of
 * re-applying default styles by hand.
 */
export interface DefaultComponents {
  a: DefaultElementComponent<"a">;
  blockquote: DefaultElementComponent<"blockquote">;
  code: DefaultElementComponent<"code">;
  h1: DefaultElementComponent<"h1">;
  h2: DefaultElementComponent<"h2">;
  h3: DefaultElementComponent<"h3">;
  h4: DefaultElementComponent<"h4">;
  h5: DefaultElementComponent<"h5">;
  h6: DefaultElementComponent<"h6">;
  hr: DefaultElementComponent<"hr">;
  img: DefaultElementComponent<"img">;
  li: DefaultElementComponent<"li">;
  ol: DefaultElementComponent<"ol">;
  p: DefaultElementComponent<"p">;
  pre: DefaultElementComponent<"pre">;
  section: DefaultElementComponent<"section">;
  strong: DefaultElementComponent<"strong">;
  sub: DefaultElementComponent<"sub">;
  sup: DefaultElementComponent<"sup">;
  table: DefaultElementComponent<"table">;
  tbody: DefaultElementComponent<"tbody">;
  td: DefaultElementComponent<"td">;
  th: DefaultElementComponent<"th">;
  thead: DefaultElementComponent<"thead">;
  tr: DefaultElementComponent<"tr">;
  ul: DefaultElementComponent<"ul">;
}

export const defaultComponents = builtinComponents as DefaultComponents;

// Matches lowercase HTML / custom tag names (first char is a-z)
const LOWERCASE_TAG_PATTERN = /^[a-z]/;

// Patterns for HTML indentation normalization
// Matches if content starts with an HTML tag (possibly with leading whitespace)
const HTML_BLOCK_START_PATTERN = /^[ \t]*<[\w!/?-]/;
// Matches 4+ spaces/tabs before HTML tags at line starts
const HTML_LINE_INDENT_PATTERN = /(^|\n)[ \t]{4,}(?=<[\w!/?-])/g;

/**
 * Normalizes indentation in HTML blocks to prevent Markdown parsers from
 * treating indented HTML tags as code blocks (4+ spaces = code in Markdown).
 *
 * Useful when rendering AI-generated HTML content with nested tags that
 * are indented for readability.
 *
 * @param content - The raw HTML/Markdown string to normalize
 * @returns The normalized string with reduced indentation before HTML tags
 */
export const normalizeHtmlIndentation = (content: string): string => {
  if (typeof content !== "string" || content.length === 0) {
    return content;
  }
  // Only process if content starts with an HTML-like tag (possibly indented)
  if (!HTML_BLOCK_START_PATTERN.test(content)) {
    return content;
  }
  // Remove 4+ spaces/tabs before HTML tags at line starts
  return content.replace(HTML_LINE_INDENT_PATTERN, "$1");
};

export type AllowedTags = Record<string, string[]>;

export type StreamdownProps = Options & {
  mode?: "static" | "streaming" | undefined;
  /**
   * Text direction. `"ltr"` / `"rtl"` force a single direction.
   * `"auto"` detects direction per block: in streaming mode via parsed
   * markdown blocks, in static mode via a rehype pass on each semantic
   * block (headings, paragraphs, list items, table cells, etc.).
   * Detection uses a content-majority strong-character count with
   * first-strong as the tie-breaker; fenced/inline code is excluded from
   * the evidence and code blocks are always rendered LTR.
   */
  dir?: "auto" | "ltr" | "rtl" | undefined;
  BlockComponent?: React.ComponentType<BlockProps> | undefined;
  parseMarkdownIntoBlocksFn?: ((markdown: string) => string[]) | undefined;
  parseIncompleteMarkdown?: boolean | undefined;
  /** Normalize HTML block indentation to prevent 4+ spaces being treated as code blocks. @default false */
  normalizeHtmlIndentation?: boolean | undefined;
  className?: string | undefined;
  shikiTheme?: [ThemeInput, ThemeInput] | undefined;
  mermaid?: MermaidOptions | undefined;
  /**
   * Max height for fenced code blocks. Numbers are treated as px.
   * Set to `0` or `Infinity` to disable. @default 400
   */
  codeBlockMaxHeight?: number | string | undefined;
  controls?: ControlsConfig | undefined;
  isAnimating?: boolean | undefined;
  /**
   * Max height for tables. Numbers are treated as px.
   * Set to `0` or `Infinity` to disable. @default 300
   */
  tableMaxHeight?: number | string | undefined;
  animated?: boolean | AnimateOptions | undefined;
  /**
   * Pace bursty streams. Text that arrives in large chunks is revealed a word
   * at a time at the rate it has been arriving, instead of all at once.
   * Adds roughly one chunk interval of display latency. Uses `isAnimating`
   * to know when the stream ends. Until the held-back text is shown,
   * Streamdown stays in streaming mode (caret, animation, incomplete-Markdown
   * handling) even if `mode` is `"static"`, and `onAnimationEnd` waits for
   * it. @default false
   */
  smooth?: boolean | undefined;
  caret?: keyof typeof carets | undefined;
  plugins?: PluginConfig | undefined;
  remend?: RemendOptions | undefined;
  linkSafety?: LinkSafetyConfig | undefined;
  /**
   * DOM node for Streamdown overlays, or a function returning one.
   * Defaults to `document.body`.
   */
  portal?: PortalTarget | undefined;
  /** Custom tags to allow through sanitization with their permitted attributes */
  allowedTags?: AllowedTags | undefined;
  /**
   * Fallback component for HTML tags or `allowedTags` entries that have no
   * matching key in the `components` map. Built-in and explicit `components`
   * entries always win — this does not replace the default Tailwind renderers.
   *
   * When set, it applies to:
   * - Custom tags declared via `allowedTags` that have no matching key in
   *   `components`.
   * - Standard HTML tags absent from both the built-in map and `components`
   *   (e.g. `<span>`, `<em>`, `<div>`, `<br>`).
   *
   * @example
   * ```tsx
   * // Render missing map entries / allowedTags via a pass-through
   * <Streamdown
   *   allowedTags={{ mention: ["user_id"] }}
   *   fallbackComponent={({ node, children, ...props }) =>
   *     createElement(node!.tagName, props, children)
   *   }
   * >
   *   {markdown}
   * </Streamdown>
   * ```
   */
  fallbackComponent?:
    | React.ComponentType<Record<string, unknown> & ExtraProps>
    | undefined;
  /**
   * Tags whose children should be treated as plain text (no markdown parsing).
   * Useful for mention/entity tags in AI UIs where child content is a data
   * label rather than prose. Requires the tag to also be listed in `allowedTags`.
   *
   * @example
   * ```tsx
   * <Streamdown
   *   allowedTags={{ mention: ['user_id'] }}
   *   literalTagContent={['mention']}
   * >
   *   {`<mention user_id="123">@_some_username_</mention>`}
   * </Streamdown>
   * ```
   */
  literalTagContent?: string[] | undefined;
  /**
   * Disable GFM / CommonMark autolinking for specific URL protocols (e.g. bare
   * email addresses become `mailto:` autolinks). Accepts protocol names with
   * or without a trailing colon, case-insensitive (`"mailto"` and `"mailto:"`
   * are equivalent). Only affects autolinks (bare URLs/emails and `<...>`
   * forms) — explicit markdown links (`[text](url)`), including cases where
   * the label reconstructs the URL, are left as links.
   *
   * @example
   * ```tsx
   * <Streamdown disableAutolinkProtocols={["mailto"]}>
   *   {"Contact us at hello@example.com"}
   * </Streamdown>
   * ```
   */
  disableAutolinkProtocols?: string[] | undefined;
  /** Override UI strings for i18n / custom labels */
  translations?: Partial<StreamdownTranslations> | undefined;
  /** Custom icons to override the default icons used in controls */
  icons?: Partial<IconMap> | undefined;
  /** Tailwind CSS prefix to prepend to all utility classes (e.g. `"tw"` produces `tw:flex` instead of `flex`). Enables Tailwind v4's `prefix()` support. Note: user-supplied `className` values are also prefixed. */
  prefix?: string | undefined;
  /** Show line numbers in code blocks. @default true */
  lineNumbers?: boolean | undefined;
  /**
   * Code fence languages rendered verbatim as plain monospace text, without
   * syntax highlighting, line numbers or controls. Useful for ASCII / Unicode
   * box-drawing diagrams where column alignment matters.
   * Custom renderers and the Mermaid plugin take precedence for matching languages.
   * @default []
   */
  codeBlockRawLanguages?: string[] | undefined;
  /** Called when isAnimating transitions from false to true. Suppressed in mode="static". */
  onAnimationStart?: (() => void) | undefined;
  /** Called when isAnimating transitions from true to false. Suppressed in mode="static". */
  onAnimationEnd?: (() => void) | undefined;
  /** `data-*` attributes, like `aria-*` attributes, are set on the root element. */
  [dataAttribute: `data-${string}`]:
    | string
    | number
    | bigint
    | boolean
    | null
    | undefined;
} & AriaAttributes;

const CLOBBER_PREFIX = "user-content-";

interface HastNode {
  children?: HastNode[];
  properties?: { id?: unknown; href?: unknown };
  type?: string;
}

interface UndoubleClobberPrefixOptions {
  /**
   * Raw HTML ids declared elsewhere in the document. Streaming renders each
   * block separately, so a link can point at an id that lives in another block.
   */
  ids?: ReadonlySet<string>;
}

const RAW_HTML_ID_PATTERN = /\sid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const CHARACTER_REFERENCE_PATTERN =
  /&(?:#(\d+)|#x([\da-f]+)|([a-z][\da-z]*));/gi;

/** Decode HTML character references (`&amp;`, `&#233;`, `&#xe9;`) in an attribute value. */
function decodeCharacterReferences(value: string): string {
  return value.replace(
    CHARACTER_REFERENCE_PATTERN,
    (reference, decimal, hex, name) => {
      if (name) {
        return decodeNamedCharacterReference(name) || reference;
      }
      const codePoint = Number.parseInt(decimal ?? hex, decimal ? 10 : 16);
      return codePoint > 0 && codePoint <= 0x10_ff_ff
        ? String.fromCodePoint(codePoint)
        : reference;
    }
  );
}

/** Decode a percent-encoded URL fragment, falling back to the raw value. */
function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

/** Collect the ids declared by raw HTML attributes in a markdown document. */
function collectRawHtmlIds(markdown: string): ReadonlySet<string> {
  const ids = new Set<string>();
  if (!markdown.includes("id")) {
    return ids;
  }
  for (const match of markdown.matchAll(RAW_HTML_ID_PATTERN)) {
    const id = match[1] ?? match[2] ?? match[3];
    if (id) {
      ids.add(decodeCharacterReferences(id));
    }
  }
  return ids;
}

/**
 * Normalize sanitized ids and keep fragment links aligned with their targets.
 * Only links whose target was clobbered are rewritten; every other `#` link
 * (hash routes, anchors to ids the host app owns) is left as written.
 */
function rehypeUndoubleClobberPrefix(options?: UndoubleClobberPrefixOptions) {
  const doubled = `${CLOBBER_PREFIX}${CLOBBER_PREFIX}`;
  const visit = (node: HastNode, targets: Set<string>) => {
    const properties = node.type === "element" ? node.properties : undefined;
    if (typeof properties?.id === "string") {
      const id = properties.id.startsWith(doubled)
        ? properties.id.slice(CLOBBER_PREFIX.length)
        : properties.id;
      properties.id = id;
      if (id.startsWith(CLOBBER_PREFIX)) {
        targets.add(id.slice(CLOBBER_PREFIX.length));
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        visit(child, targets);
      }
    }
  };
  const rewrite = (node: HastNode, targets: Set<string>) => {
    // Fragment targets are sanitized too. Rewrite only when the target id was
    // clobbered (in this tree, or in another streaming block). Links that are
    // already prefixed, such as footnote refs, are left alone.
    if (
      node.type === "element" &&
      typeof node.properties?.href === "string" &&
      node.properties.href.startsWith("#") &&
      node.properties.href.length > 1 &&
      !node.properties.href.startsWith(`#${CLOBBER_PREFIX}`) &&
      // Hrefs are percent-encoded (non-ASCII ids), while ids are not.
      (targets.has(decodeFragment(node.properties.href.slice(1))) ||
        options?.ids?.has(decodeFragment(node.properties.href.slice(1))))
    ) {
      node.properties.href = `#${CLOBBER_PREFIX}${node.properties.href.slice(1)}`;
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        rewrite(child, targets);
      }
    }
  };
  return (tree: HastNode) => {
    // Keep tree-local additions separate: never copy or mutate the shared IDs.
    const targets = new Set<string>();
    visit(tree, targets);
    rewrite(tree, targets);
  };
}

const defaultSanitizeSchema = {
  ...defaultSchema,
  // Keep the default `user-content-` clobberPrefix so raw HTML ids (from
  // rehype-raw) cannot clobber `window`. remark-rehype already prefixes
  // footnote ids; `rehypeUndoubleClobberPrefix` strips the doubled prefix.
  protocols: {
    ...defaultSchema.protocols,
    // `streamdown:` is the remend sentinel scheme for incomplete links/images
    // during streaming (streamdown:incomplete-link / incomplete-image).
    href: [...(defaultSchema.protocols?.href ?? []), "tel", "streamdown"],
    src: [...(defaultSchema.protocols?.src ?? []), "streamdown"],
  },
  attributes: {
    ...defaultSchema.attributes,
    code: [...(defaultSchema.attributes?.code ?? []), "metastring"],
  },
};

// Default rehype plugins for `streamdown/core`. Raw HTML is not rendered (it is
// escaped to text). The `streamdown` entry prepends `rehype-raw` to these.
export const defaultRehypePlugins: Record<string, Pluggable> = {
  sanitize: [rehypeSanitize, defaultSanitizeSchema],
  undoubleClobberPrefix: rehypeUndoubleClobberPrefix,
  harden: [
    rehypeHarden,
    {
      allowedImagePrefixes: ["*"],
      allowedLinkPrefixes: ["*"],
      allowedProtocols: ["*"],
      defaultOrigin: undefined,
      allowDataImages: true,
    },
  ],
} as const;

export const defaultRemarkPlugins: Record<string, Pluggable> = {
  gfm: [remarkGfm, {}],
  codeMeta: remarkCodeMeta,
} as const;

// Stable plugin arrays for cache efficiency - created once at module level
const defaultRemarkPluginsArray = Object.values(defaultRemarkPlugins);

const carets = {
  block: " ▋",
  circle: " ●",
};

const serializeLanguages = (languages?: string[]): string =>
  languages?.length ? JSON.stringify(languages) : "";

const parseLanguages = (key: string): string[] | undefined =>
  key ? JSON.parse(key) : undefined;

const getAnimatedKey = (
  animated: StreamdownProps["animated"],
  smooth: boolean
): string => {
  if (!animated) {
    return "";
  }
  const options = animated === true ? "true" : JSON.stringify(animated);
  // Block plugins bake in a stagger default that depends on smooth.
  return smooth ? `${options}:smooth` : options;
};

/** Options for one block's animate plugin; maxBacklogMs goes to the timeline. */
const getBlockAnimateOptions = (
  animated: StreamdownProps["animated"],
  smooth: boolean
): AnimateOptions => {
  const { maxBacklogMs: _, ...options }: AnimateOptions =
    typeof animated === "object" ? animated : {};
  // Smooth already spaces words out; a stagger would queue them a second
  // time behind the reveal.
  return { ...options, stagger: options.stagger ?? (smooth ? 0 : undefined) };
};

export type BlockProps = Options & {
  content: string;
  shouldParseIncompleteMarkdown: boolean;
  shouldNormalizeHtmlIndentation: boolean;
  index: number;
  /** Whether this block is incomplete (still being streamed) */
  isIncomplete: boolean;
  /** Resolved text direction for this block */
  dir?: "ltr" | "rtl" | undefined;
  /** Animate plugin instance for tracking previous content length */
  animatePlugin?: AnimatePlugin | null | undefined;
};

const sameComponents = (
  prev: Options["components"],
  next: Options["components"]
): boolean => {
  if (prev === next) {
    return true;
  }
  const prevKeys = Object.keys(prev ?? {});
  return (
    prevKeys.length === Object.keys(next ?? {}).length &&
    prevKeys.every(
      (key) => Object.hasOwn(next ?? {}, key) && prev?.[key] === next?.[key]
    )
  );
};

const MAX_SAME_VALUE_DEPTH = 4;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  // React elements, memo/forwardRef components and similar tagged objects are
  // compared by reference.
  if ("$$typeof" in value) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

// Structural equality for config-like props (mermaid, controls, remend, icons,
// allowedTags, plugin arrays) so inline literals like `mermaid={{ ... }}` or
// `remarkPlugins={[[plugin, opts]]}` don't defeat memoization, while a real
// change still re-renders. Functions, components and DOM nodes use identity.
const sameValue = (
  prev: unknown,
  next: unknown,
  depth = MAX_SAME_VALUE_DEPTH
): boolean => {
  if (Object.is(prev, next)) {
    return true;
  }
  if (depth <= 0) {
    return false;
  }
  if (Array.isArray(prev) && Array.isArray(next)) {
    return (
      prev.length === next.length &&
      prev.every((item, index) => sameValue(item, next[index], depth - 1))
    );
  }
  if (isPlainObject(prev) && isPlainObject(next)) {
    const prevKeys = Object.keys(prev);
    return (
      prevKeys.length === Object.keys(next).length &&
      prevKeys.every(
        (key) =>
          Object.hasOwn(next, key) && sameValue(prev[key], next[key], depth - 1)
      )
    );
  }
  return false;
};

// react-markdown options that Streamdown forwards to `Markdown` untouched.
// Arrays and option objects are compared by value so inline literals like
// `disallowedElements={["em"]}` don't defeat memoization; functions use identity.
const sameMarkdownOptions = (prevProps: Options, nextProps: Options): boolean =>
  prevProps.urlTransform === nextProps.urlTransform &&
  prevProps.allowElement === nextProps.allowElement &&
  prevProps.unwrapDisallowed === nextProps.unwrapDisallowed &&
  sameValue(prevProps.allowedElements, nextProps.allowedElements) &&
  sameValue(prevProps.disallowedElements, nextProps.disallowedElements) &&
  sameValue(prevProps.remarkRehypeOptions, nextProps.remarkRehypeOptions);

const blockOptions = ({
  content,
  dir,
  rehypePlugins,
  shouldNormalizeHtmlIndentation,
  shouldParseIncompleteMarkdown: _parse,
  index: _index,
  isIncomplete: _incomplete,
  animatePlugin: _animate,
  ...props
}: BlockProps): Options => ({
  ...props,
  children:
    typeof content === "string" && shouldNormalizeHtmlIndentation
      ? normalizeHtmlIndentation(content)
      : content,
  // Apply direction without adding a wrapper that would break direct-child styles.
  rehypePlugins: dir
    ? [...(rehypePlugins ?? []), [rehypeRootDirection, { dir }] as Pluggable]
    : rehypePlugins,
});

const sameBlockProps = (prev: BlockProps, next: BlockProps) =>
  prev.content === next.content &&
  prev.shouldNormalizeHtmlIndentation === next.shouldNormalizeHtmlIndentation &&
  prev.index === next.index &&
  prev.isIncomplete === next.isIncomplete &&
  prev.dir === next.dir &&
  sameComponents(prev.components, next.components) &&
  prev.rehypePlugins === next.rehypePlugins &&
  prev.remarkPlugins === next.remarkPlugins &&
  sameMarkdownOptions(prev, next) &&
  // Settled blocks must drop their data-sd-animate spans (#570).
  !!prev.animatePlugin === !!next.animatePlugin;

export const Block = memo((props: BlockProps) => {
  // After rehype paints, commit the char count and pending animation timings
  // so the next render preserves their schedule. Commit lives outside the render
  // body so StrictMode double-invoke cannot wipe and re-seed prevContentLength
  // (#570 secondary). The plugin seeds prevContentLength from its own
  // committedCharCount at the start of every rehype run.
  //
  // Span teardown on settle (#570 primary) is handled by stamping
  // data-sd-animated on ancestors in the plugin and comparing that prop in
  // sameClassAndNode — no Markdown remount key needed.
  useLayoutEffect(() => {
    props.animatePlugin?.commit();
  });

  return (
    <BlockIncompleteContext.Provider value={props.isIncomplete}>
      <Markdown {...blockOptions(props)} />
    </BlockIncompleteContext.Provider>
  );
}, sameBlockProps);

Block.displayName = "Block";

interface RenderedBlock {
  elements: ReactNode[];
  end: number;
  props: BlockProps;
  start: number;
}

// Keys from the JSX runtime are local to one Markdown tree. A late reference
// can join many trees, so key the rendered elements across the whole message.
// Inter-block whitespace still renders but does not consume a key.
const renderBlock = (props: BlockProps, start: number): RenderedBlock => {
  const root = Markdown(blockOptions(props));
  let end = start;
  const elements: ReactNode[] = [];
  Children.forEach(
    isValidElement<{ children?: ReactNode }>(root) && root.type === Fragment
      ? root.props.children
      : root,
    (child) => {
      if (!isValidElement(child)) {
        elements.push(child);
        return;
      }
      // Keep local keys such as pre-0 and pre-1 from resetting a node inside its provider.
      const key = end++;
      elements.push(
        <BlockIncompleteContext.Provider key={key} value={props.isIncomplete}>
          {cloneElement(child, { key: null })}
        </BlockIncompleteContext.Provider>
      );
    }
  );
  return { props, elements, start, end };
};

// Reuse completed source blocks. Publish the cache only after React commits
// so an interrupted render cannot advance the animation timeline.
const RenderedBlocks = ({ blocks }: { blocks: BlockProps[] }) => {
  const committed = useRef<RenderedBlock[]>([]);
  let start = 0;
  const current = blocks.map((props, index) => {
    const previous = committed.current[index];
    const block =
      previous?.start === start && sameBlockProps(previous.props, props)
        ? previous
        : renderBlock(props, start);
    start = block.end;
    return block;
  });
  useLayoutEffect(() => {
    for (const [index, block] of current.entries()) {
      if (block !== committed.current[index]) {
        block.props.animatePlugin?.commit();
      }
    }
    committed.current = current;
  });
  return current.flatMap((block) => block.elements);
};

// TypeScript accepts any `data-*` or `aria-*` prop on a component, so these
// have to be picked out of the rest props to reach the DOM.
const getRootAttributes = (props: object): Record<string, unknown> => {
  const attributes: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith("data-") || name.startsWith("aria-")) {
      attributes[name] = value;
    }
  }
  return attributes;
};

// `dir="auto"` resolves per block, so the root container only carries an
// explicit direction and the blocks inherit it.
const resolveRootDir = (
  dir: StreamdownProps["dir"]
): "ltr" | "rtl" | undefined => (dir === "auto" ? undefined : dir);

const sameRootAttributes = (
  prevProps: StreamdownProps,
  nextProps: StreamdownProps
): boolean => {
  const prevAttributes = getRootAttributes(prevProps);
  const nextAttributes = getRootAttributes(nextProps);
  const names = Object.keys(prevAttributes);
  return (
    names.length === Object.keys(nextAttributes).length &&
    names.every(
      (name) =>
        Object.hasOwn(nextAttributes, name) &&
        prevAttributes[name] === nextAttributes[name]
    )
  );
};

const useStreamdown = (
  defaultRehypePluginsArray: Pluggable[],
  {
    children: childrenProp,
    mode: modeProp = "streaming",
    dir,
    parseIncompleteMarkdown: shouldParseIncompleteMarkdown = true,
    normalizeHtmlIndentation: shouldNormalizeHtmlIndentation = false,
    components,
    rehypePlugins = defaultRehypePluginsArray,
    remarkPlugins = defaultRemarkPluginsArray,
    className,
    shikiTheme,
    mermaid,
    codeBlockMaxHeight = 400,
    controls = true,
    isAnimating: isAnimatingProp = false,
    tableMaxHeight = 300,
    animated,
    smooth = false,
    BlockComponent = Block,
    parseMarkdownIntoBlocksFn = parseMarkdownIntoBlocks,
    caret,
    plugins,
    remend: remendOptions,
    linkSafety = defaultLinkSafetyConfig,
    portal,
    lineNumbers = true,
    codeBlockRawLanguages,
    allowedTags,
    fallbackComponent,
    literalTagContent,
    disableAutolinkProtocols,
    translations,
    icons: iconOverrides,
    prefix,
    onAnimationStart,
    onAnimationEnd,
    ...props
  }: StreamdownProps
) => {
  // All hooks must be called before any conditional returns
  const generatedId = useId();
  const rootAttributes = getRootAttributes(props);

  // Everything below renders the paced text and state, not the raw props.
  const {
    text: children,
    isAnimating,
    mode,
  } = useSmoothStream({
    children: childrenProp,
    isAnimating: isAnimatingProp,
    mode: modeProp,
    smooth,
  });

  const prefixedCn = useMemo(() => createCn(prefix), [prefix]);

  // null means "first render" — distinguishes from false so we can fire
  // onAnimationStart on mount when isAnimating={true} without firing
  // onAnimationEnd on mount when isAnimating={false}.
  const prevIsAnimatingRef = useRef<boolean | null>(null);

  // Store callbacks in refs so the effect doesn't re-run when they change
  const onAnimationStartRef = useRef(onAnimationStart);
  const onAnimationEndRef = useRef(onAnimationEnd);
  onAnimationStartRef.current = onAnimationStart;
  onAnimationEndRef.current = onAnimationEnd;

  useEffect(() => {
    if (mode === "static") {
      return;
    }

    const prev = prevIsAnimatingRef.current;
    prevIsAnimatingRef.current = isAnimating;

    // First render: only fire start (never end, since there's no prior state to end)
    if (prev === null) {
      if (isAnimating) {
        onAnimationStartRef.current?.();
      }
      return;
    }

    if (isAnimating && !prev) {
      onAnimationStartRef.current?.();
    } else if (!isAnimating && prev) {
      onAnimationEndRef.current?.();
    }
  }, [isAnimating, mode]);

  const allowedTagNames = useMemo(
    () => (allowedTags ? Object.keys(allowedTags) : []),
    [allowedTags]
  );

  // @streamdown/cjk ends bare URLs at CJK punctuation, so repair must too.
  // Pending inline markers are only held while streaming, so the last render
  // reveals any trailing marker that turned out to be literal.
  // Memoized so repairStream keeps its state while the props are unchanged.
  const hasCjk = Boolean(plugins?.cjk);
  const effectiveRemendOptions = useMemo(() => {
    const cjkBoundary =
      hasCjk && remendOptions?.cjkAutolinkBoundary === undefined;
    if (!(cjkBoundary || remendOptions?.pendingInlineMarkers)) {
      return remendOptions;
    }
    return {
      ...remendOptions,
      ...(cjkBoundary && { cjkAutolinkBoundary: true }),
      ...(remendOptions?.pendingInlineMarkers && {
        pendingInlineMarkers: isAnimating,
      }),
    };
  }, [hasCjk, remendOptions, isAnimating]);

  // Apply remend to fix incomplete markdown BEFORE parsing into blocks
  // This prevents partial list items from being interpreted as setext headings
  // Tail-bounded repair state for this message. It is checked against each
  // input, so a render React discards cannot affect a later one.
  const streamRepairRef = useRef<StreamRepairState | null>(null);
  const processedChildren = useMemo(() => {
    let result = children;
    if (mode === "streaming" && shouldParseIncompleteMarkdown) {
      // Block offsets come from the default parser and must match the
      // repaired text, so custom parsers and tag preprocessing repair whole.
      const canRepairTail =
        parseMarkdownIntoBlocksFn === parseMarkdownIntoBlocks &&
        !literalTagContent?.length &&
        allowedTagNames.length === 0;
      if (canRepairTail) {
        streamRepairRef.current = repairStream(
          streamRepairRef.current,
          children,
          effectiveRemendOptions
        );
        result = streamRepairRef.current.repaired;
      } else {
        result = remend(children, effectiveRemendOptions);
      }
    }

    // Escape markdown metacharacters inside literal-tag-content tags so that
    // children are rendered as plain text rather than parsed as markdown.
    // This must run BEFORE preprocessCustomTags so that the HTML comments
    // (<!---->) inserted to preserve blank lines are not themselves escaped.
    if (literalTagContent && literalTagContent.length > 0) {
      result = preprocessLiteralTagContent(result, literalTagContent);
    }

    // Normalize multi-line custom tags: blank-line sandwich so nested markdown
    // parses, plus <!----> placeholders for internal blank lines. Runs after
    // literal escaping so those markers are not corrupted.
    if (allowedTagNames.length > 0) {
      result = preprocessCustomTags(result, allowedTagNames);
    }

    return result;
  }, [
    children,
    mode,
    shouldParseIncompleteMarkdown,
    effectiveRemendOptions,
    allowedTagNames,
    literalTagContent,
    parseMarkdownIntoBlocksFn,
  ]);

  const blocks = useMemo(() => {
    const parsed = parseMarkdownIntoBlocksFn(processedChildren);
    const repair = streamRepairRef.current;
    if (repair?.repaired === processedChildren) {
      advanceStableLength(repair, parsed);
    }
    return parsed;
  }, [processedChildren, parseMarkdownIntoBlocksFn]);

  // Render blocks directly. The previous displayBlocks + useTransition path
  // could be starved by sibling urgent updates when animated was off (#550),
  // freezing markdown at the first parse. Eager updates are correct here.
  const blocksToRender = blocks;

  // Pre-compute per-block text directions when dir="auto" so detection
  // runs once per block change rather than on every render pass. The last
  // block keeps its first strong character's direction until it finishes.
  const blockDirections = useMemo(
    () =>
      dir === "auto"
        ? blocksToRender.map((block, index) =>
            isAnimating && index === blocksToRender.length - 1
              ? detectStreamingTextDirection(block)
              : detectTextDirection(block)
          )
        : undefined,
    [blocksToRender, dir, isAnimating]
  );

  // Generate stable keys based on index only
  // Don't use content hash - that causes unmount/remount when content changes
  // React will handle content updates via props changes and memo comparison
  // biome-ignore lint/correctness/useExhaustiveDependencies: "we're using the blocksToRender length"
  const blockKeys = useMemo(
    () => blocksToRender.map((_block, idx) => `${generatedId}-${idx}`),
    [blocksToRender.length, generatedId]
  );

  // Stable key derived from animated option values. This prevents the
  // plugin from being recreated when the user passes an inline object
  // literal (e.g. animated={{ animation: 'fadeIn' }}) whose reference
  // changes on every parent render.
  const animatedKey = useMemo(
    () => getAnimatedKey(animated, smooth),
    [animated, smooth]
  );

  const { containerRef: animationContainerRef, animateText } =
    useAnimationDrain(isAnimating, animatedKey, mode, children);

  // Shared wall-clock timeline: serializes stagger delays across sibling
  // blocks AND across streaming ticks (memoized earlier blocks don't
  // re-render, so a pure render-order counter would miss them). Fixes #482.
  const animateTimelineRef = useRef<AnimateTimeline | null>(null);
  // One AnimatePlugin per block so each tracks its own prevContentLength.
  const blockAnimatePluginsRef = useRef<AnimatePlugin[]>([]);
  // Per-block rehype plugin arrays (base + that block's animate plugin).
  // Stable references keep Block's memo from thrashing.
  const blockRehypePluginsRef = useRef<Pluggable[][]>([]);
  const prevMergedRehypePluginsRef = useRef<Pluggable[] | null>(null);
  const prevAnimatedKeyRef = useRef<string>("");

  if (animatedKey) {
    if (prevAnimatedKeyRef.current !== animatedKey) {
      prevAnimatedKeyRef.current = animatedKey;
      const backlog =
        typeof animated === "object" ? animated.maxBacklogMs : undefined;
      animateTimelineRef.current = createAnimateTimeline({
        maxBacklogMs: backlog,
      });
      blockAnimatePluginsRef.current = [];
      blockRehypePluginsRef.current = [];
    } else if (!animateTimelineRef.current) {
      animateTimelineRef.current = createAnimateTimeline();
    }
    // Reset the per-pass cursor from the last *committed* horizon so a
    // StrictMode double-render recomputes the same delays instead of
    // stacking (#482 + StrictMode).
    if (animateText && animateTimelineRef.current) {
      animateTimelineRef.current.beginPass(animateTimelineRef.current.now());
    }
  } else {
    animateTimelineRef.current = null;
    blockAnimatePluginsRef.current = [];
    blockRehypePluginsRef.current = [];
    prevAnimatedKeyRef.current = "";
  }

  // Commit the in-flight pass horizon after paint. Discarded concurrent
  // renders that called beginPass never reach this effect, so they can't
  // poison nextStartAt.
  useLayoutEffect(() => {
    // Removed blocks have no DOM animations to preserve. Keeping their
    // history makes a replay's first words look already settled.
    blockAnimatePluginsRef.current.length = Math.min(
      blockAnimatePluginsRef.current.length,
      blocksToRender.length
    );
    blockRehypePluginsRef.current.length = Math.min(
      blockRehypePluginsRef.current.length,
      blocksToRender.length
    );
    if (blocksToRender.length === 0) {
      animateTimelineRef.current = null;
      prevAnimatedKeyRef.current = "";
      return;
    }
    if (animateText) {
      animateTimelineRef.current?.commitPass();
    }
  });

  // Stable key so inline arrays don't defeat memoization.
  const rawLanguagesKey = serializeLanguages(codeBlockRawLanguages);

  // Diagrams are rendered by plugins, outside the rehype pipeline, so they get
  // the pipeline's URL restrictions through context. Keyed by value so inline
  // `rehypePlugins` arrays don't re-render every diagram on each update.
  const skipMermaidHardening = mermaid?.unsecureRawMermaidRender;
  const nextUrlPolicy = useMemo(
    () =>
      skipMermaidHardening
        ? undefined
        : getUrlPolicy(rehypePlugins, props.urlTransform),
    [rehypePlugins, skipMermaidHardening, props.urlTransform]
  );
  const urlPolicyKey = getUrlPolicyKey(nextUrlPolicy);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by urlPolicyKey for value equality
  const urlPolicy = useMemo(
    () => nextUrlPolicy,
    [urlPolicyKey, nextUrlPolicy?.urlTransform]
  );

  // Combined context value - single object reduces React tree overhead
  const contextValue = useMemo<StreamdownContextType>(
    () => ({
      codeBlockMaxHeight,
      codeBlockRawLanguages: parseLanguages(rawLanguagesKey),
      shikiTheme: shikiTheme ?? plugins?.code?.getThemes() ?? defaultShikiTheme,
      controls,
      isAnimating,
      lineNumbers,
      mode,
      mermaid,
      linkSafety,
      portal,
      tableMaxHeight,
      urlPolicy,
    }),
    [
      codeBlockMaxHeight,
      rawLanguagesKey,
      shikiTheme,
      controls,
      isAnimating,
      lineNumbers,
      mode,
      mermaid,
      linkSafety,
      portal,
      plugins?.code,
      tableMaxHeight,
      urlPolicy,
    ]
  );

  // Stable key derived from translations values so inline objects don't
  // defeat memoization (same pattern used for `animated` above).
  const translationsKey = useMemo(
    () => (translations ? JSON.stringify(translations) : ""),
    [translations]
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by translationsKey for value equality
  const translationsValue = useMemo(
    () => ({ ...defaultTranslations, ...translations }),
    [translationsKey]
  );

  // Memoize merged components to avoid recreating on every render
  const mergedComponents = useMemo(() => {
    const { inlineCode, ...userComponents } = components ?? {};

    const merged: Record<string, unknown> = {
      ...builtinComponents,
      ...userComponents,
    };

    if (inlineCode) {
      const BlockCode = merged.code as
        | ComponentType<ComponentProps<"code"> & ExtraProps>
        | undefined;
      merged.code = (props: ComponentProps<"code"> & ExtraProps) => {
        const isInline = !("data-block" in props);
        if (isInline) {
          return createElement(inlineCode, props);
        }
        return BlockCode ? createElement(BlockCode, props) : null;
      };
    }

    if (fallbackComponent) {
      // Eagerly register fallbackComponent for allowedTags entries that have
      // no explicit component in the user-supplied `components` map.
      if (allowedTags) {
        for (const tag of Object.keys(allowedTags)) {
          if (!Object.hasOwn(merged, tag)) {
            merged[tag] = fallbackComponent;
          }
        }
      }

      // Wrap in a Proxy so any other tag not explicitly covered (e.g. HTML
      // tags absent from defaultComponents like <span>, <em>, <div>)
      // also uses fallbackComponent instead of rendering as a bare intrinsic
      // element. hast-util-to-jsx-runtime resolves components via
      // hasOwnProperty (own.call), so we intercept getOwnPropertyDescriptor
      // as well as get to satisfy both the presence check and the lookup.
      const fallbackDesc: PropertyDescriptor = {
        configurable: true,
        enumerable: false,
        value: fallbackComponent,
        writable: false,
      };
      return new Proxy(merged as Components, {
        getOwnPropertyDescriptor(target, prop) {
          const ownProp = Object.getOwnPropertyDescriptor(target, prop);
          if (ownProp) {
            return ownProp;
          }
          // Intercept lowercase HTML / custom tag names only.
          if (typeof prop === "string" && LOWERCASE_TAG_PATTERN.test(prop)) {
            return fallbackDesc;
          }
          return undefined;
        },
        get(target, prop, receiver) {
          if (
            typeof prop === "string" &&
            LOWERCASE_TAG_PATTERN.test(prop) &&
            !Object.hasOwn(target, prop)
          ) {
            return fallbackComponent;
          }
          return Reflect.get(target, prop, receiver);
        },
      });
    }

    return merged as Components;
  }, [components, fallbackComponent, allowedTags]);

  // Merge plugin remark plugins (math, cjk)
  // Order: CJK before -> default (remarkGfm) -> CJK after -> math
  const mergedRemarkPlugins = useMemo(() => {
    let result: Pluggable[] = [];
    // CJK plugins that must run BEFORE remarkGfm (e.g., remark-cjk-friendly)
    if (plugins?.cjk) {
      result = [...result, ...plugins.cjk.remarkPluginsBefore];
    }
    // Default plugins (includes remarkGfm). A CJK `singleTilde` choice must
    // also reach GFM, which can parse a single tilde even if the CJK extension
    // rejects it.
    const singleTilde = plugins?.cjk?.singleTilde;
    if (singleTilde === undefined) {
      result = [...result, ...remarkPlugins];
    } else {
      const withGfmSingleTilde = (plugin: Pluggable): Pluggable => {
        if (plugin === remarkGfm) {
          return [remarkGfm, { singleTilde }];
        }
        if (!Array.isArray(plugin)) {
          return plugin;
        }
        const [attacher, options, ...rest] = plugin;
        if (attacher !== remarkGfm || options === false) {
          return plugin;
        }
        const existingOptions =
          options !== null && typeof options === "object" ? options : undefined;
        return [attacher, { ...existingOptions, singleTilde }, ...rest];
      };
      result = [...result, ...remarkPlugins.map(withGfmSingleTilde)];
    }
    // Optionally strip GFM autolink-literal links for disabled protocols
    // (e.g. mailto). Runs right after remarkGfm since it inspects the
    // link nodes remarkGfm's autolink-literal extension creates. Skipped
    // entirely when unset so default behavior/pipeline is unchanged.
    if (disableAutolinkProtocols && disableAutolinkProtocols.length > 0) {
      result = [
        ...result,
        [remarkDisableAutolinkProtocols, disableAutolinkProtocols],
      ];
    }
    // CJK plugins that must run AFTER remarkGfm (e.g., autolink boundary)
    if (plugins?.cjk) {
      result = [...result, ...plugins.cjk.remarkPluginsAfter];
    }
    // Math plugins
    if (plugins?.math) {
      result = [...result, plugins.math.remarkPlugin];
    }
    return result;
  }, [remarkPlugins, plugins?.math, plugins?.cjk, disableAutolinkProtocols]);

  // Raw HTML ids are clobbered per block; share them document-wide so links
  // in one streaming block still reach targets declared in another.
  const rawHtmlIdsKey = useMemo(
    () => JSON.stringify([...collectRawHtmlIds(processedChildren)]),
    [processedChildren]
  );
  const undoubleClobberPrefixPlugin = useMemo<Pluggable>(() => {
    const ids: ReadonlySet<string> = new Set<string>(JSON.parse(rawHtmlIdsKey));
    if (ids.size === 0) {
      return defaultRehypePlugins.undoubleClobberPrefix;
    }
    // Capture the lookup in a stable plugin instead of plugin options:
    // processor cache keys must not serialize every ID for every block.
    return () => rehypeUndoubleClobberPrefix({ ids });
  }, [rawHtmlIdsKey]);

  const mergedRehypePlugins = useMemo(() => {
    let result = rehypePlugins;

    // extend sanitization schema with allowedTags. only works with default plugins. if user provides a custom sanitize plugin, they can pass in the custom allowed tags via the plugins object.
    if (
      allowedTags &&
      Object.keys(allowedTags).length > 0 &&
      rehypePlugins === defaultRehypePluginsArray
    ) {
      const extendedSchema = {
        ...defaultSanitizeSchema,
        tagNames: [
          ...(defaultSanitizeSchema.tagNames ?? []),
          ...Object.keys(allowedTags),
        ],
        attributes: {
          ...defaultSanitizeSchema.attributes,
          ...allowedTags,
        },
      };

      result = defaultRehypePluginsArray.map((plugin) =>
        plugin === defaultRehypePlugins.sanitize
          ? ([rehypeSanitize, extendedSchema] as Pluggable)
          : plugin
      );
    }

    if (
      undoubleClobberPrefixPlugin !== defaultRehypePlugins.undoubleClobberPrefix
    ) {
      result = result.map((plugin) =>
        plugin === defaultRehypePlugins.undoubleClobberPrefix
          ? undoubleClobberPrefixPlugin
          : plugin
      );
    }

    if (literalTagContent && literalTagContent.length > 0) {
      result = [...result, [rehypeLiteralTagContent, literalTagContent]];
    }

    if (plugins?.math) {
      result = [...result, plugins.math.rehypePlugin];
    }

    // Animate plugins are attached per-block in getBlockPlugins() so each
    // block owns its prevContentLength while sharing one timeline.

    if (dir === "auto" && mode === "static") {
      result = [...result, rehypeBlockDirection];
    }

    return result;
  }, [
    rehypePlugins,
    plugins?.math,
    allowedTags,
    literalTagContent,
    dir,
    mode,
    undoubleClobberPrefixPlugin,
    defaultRehypePluginsArray,
  ]);

  const style = useMemo(
    () =>
      caret && isAnimating
        ? ({
            "--streamdown-caret": `"${carets[caret]}"`,
          } as CSSProperties)
        : undefined,
    [caret, isAnimating]
  );

  const shouldHideCaret = useMemo(() => {
    if (!isAnimating || blocksToRender.length === 0) {
      return false;
    }
    const lastBlock = blocksToRender.at(-1) as string;
    return hasIncompleteCodeFence(lastBlock) || hasTable(lastBlock);
  }, [isAnimating, blocksToRender]);

  const { containerRef, showCaret } = useCaretHost(shouldHideCaret);

  const rootRef = useCallback(
    (node: HTMLDivElement | null) => {
      animationContainerRef.current = node;
      containerRef.current = node;
    },
    [animationContainerRef, containerRef]
  );

  const getBlockPlugins = (
    index: number
  ): {
    blockAnimatePlugin: AnimatePlugin | null;
    blockRehypePlugins: Pluggable[];
  } => {
    let blockAnimatePlugin: AnimatePlugin | null = null;
    if (animateTimelineRef.current && animateText) {
      if (!blockAnimatePluginsRef.current[index]) {
        // maxBacklogMs is consumed by the timeline factory, not the plugin.
        blockAnimatePluginsRef.current[index] = createRenderAnimatePlugin({
          ...getBlockAnimateOptions(animated, smooth),
          timeline: animateTimelineRef.current,
        });
      }
      blockAnimatePlugin = blockAnimatePluginsRef.current[index];
    }

    if (prevMergedRehypePluginsRef.current !== mergedRehypePlugins) {
      blockRehypePluginsRef.current = [];
      prevMergedRehypePluginsRef.current = mergedRehypePlugins;
    }

    if (blockAnimatePlugin && !blockRehypePluginsRef.current[index]) {
      blockRehypePluginsRef.current[index] = [
        ...mergedRehypePlugins,
        blockAnimatePlugin.rehypePlugin,
      ];
    }

    const blockRehypePlugins =
      blockAnimatePlugin && blockRehypePluginsRef.current[index]
        ? blockRehypePluginsRef.current[index]
        : mergedRehypePlugins;

    return { blockAnimatePlugin, blockRehypePlugins };
  };

  // Static mode: simple rendering without streaming features
  if (mode === "static") {
    return (
      <TranslationsContext.Provider value={translationsValue}>
        <PluginContext.Provider value={plugins ?? null}>
          <StreamdownContext.Provider value={contextValue}>
            <IconProvider icons={iconOverrides}>
              <PrefixContext.Provider value={prefixedCn}>
                <div
                  {...rootAttributes}
                  className={prefixedCn(
                    // Use [&>*] arbitrary variant syntax for Tailwind v3 + v4 compat (v3 lacks the *: variant)
                    "space-y-4 whitespace-normal [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
                    className
                  )}
                  dir={resolveRootDir(dir)}
                >
                  <Markdown
                    components={mergedComponents}
                    rehypePlugins={mergedRehypePlugins}
                    remarkPlugins={mergedRemarkPlugins}
                    {...props}
                  >
                    {processedChildren}
                  </Markdown>
                </div>
              </PrefixContext.Provider>
            </IconProvider>
          </StreamdownContext.Provider>
        </PluginContext.Provider>
      </TranslationsContext.Provider>
    );
  }

  const getBlockProps = (block: string, index: number): BlockProps => {
    const isLastBlock = index === blocksToRender.length - 1;
    const isIncomplete =
      isAnimating && isLastBlock && hasIncompleteCodeFence(block);
    const { blockAnimatePlugin, blockRehypePlugins } = getBlockPlugins(index);
    return {
      animatePlugin: blockAnimatePlugin,
      components: mergedComponents,
      content: block,
      dir: blockDirections?.[index],
      index,
      isIncomplete,
      rehypePlugins: blockRehypePlugins,
      remarkPlugins: mergedRemarkPlugins,
      shouldNormalizeHtmlIndentation,
      shouldParseIncompleteMarkdown,
      ...props,
    };
  };
  // Streaming mode: parse into blocks with memoization and incomplete markdown handling
  return (
    <TranslationsContext.Provider value={translationsValue}>
      <PluginContext.Provider value={plugins ?? null}>
        <StreamdownContext.Provider value={contextValue}>
          <IconProvider icons={iconOverrides}>
            <PrefixContext.Provider value={prefixedCn}>
              <div
                {...rootAttributes}
                className={prefixedCn(
                  // Use [&>*] arbitrary variant syntax for Tailwind v3 + v4 compat (v3 lacks the *: variant)
                  "space-y-4 whitespace-normal [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
                  caret && showCaret
                    ? "[&>*:last-child:not([data-sd-caret-hidden])]:after:inline [&>*:last-child:not([data-sd-caret-hidden])]:after:align-baseline [&>*:last-child:not([data-sd-caret-hidden])]:after:content-[var(--streamdown-caret)]"
                    : null,
                  className
                )}
                dir={resolveRootDir(dir)}
                ref={rootRef}
                style={style}
              >
                {blocksToRender.length === 0 && caret && isAnimating && (
                  <span />
                )}
                {BlockComponent === Block &&
                parseMarkdownIntoBlocksFn === parseMarkdownIntoBlocks ? (
                  <RenderedBlocks blocks={blocksToRender.map(getBlockProps)} />
                ) : (
                  blocksToRender.map((block, index) => (
                    <BlockComponent
                      {...getBlockProps(block, index)}
                      key={blockKeys[index]}
                    />
                  ))
                )}
              </div>
            </PrefixContext.Provider>
          </IconProvider>
        </StreamdownContext.Provider>
      </PluginContext.Provider>
    </TranslationsContext.Provider>
  );
};

const areStreamdownPropsEqual = (
  prevProps: StreamdownProps,
  nextProps: StreamdownProps
): boolean =>
  prevProps.children === nextProps.children &&
  sameComponents(prevProps.components, nextProps.components) &&
  prevProps.shikiTheme === nextProps.shikiTheme &&
  prevProps.isAnimating === nextProps.isAnimating &&
  prevProps.animated === nextProps.animated &&
  prevProps.smooth === nextProps.smooth &&
  prevProps.mode === nextProps.mode &&
  prevProps.plugins === nextProps.plugins &&
  prevProps.className === nextProps.className &&
  prevProps.linkSafety === nextProps.linkSafety &&
  prevProps.lineNumbers === nextProps.lineNumbers &&
  JSON.stringify(prevProps.codeBlockRawLanguages) ===
    JSON.stringify(nextProps.codeBlockRawLanguages) &&
  prevProps.codeBlockMaxHeight === nextProps.codeBlockMaxHeight &&
  prevProps.tableMaxHeight === nextProps.tableMaxHeight &&
  prevProps.normalizeHtmlIndentation === nextProps.normalizeHtmlIndentation &&
  prevProps.literalTagContent === nextProps.literalTagContent &&
  prevProps.disableAutolinkProtocols === nextProps.disableAutolinkProtocols &&
  JSON.stringify(prevProps.translations) ===
    JSON.stringify(nextProps.translations) &&
  prevProps.prefix === nextProps.prefix &&
  prevProps.dir === nextProps.dir &&
  prevProps.fallbackComponent === nextProps.fallbackComponent &&
  prevProps.parseIncompleteMarkdown === nextProps.parseIncompleteMarkdown &&
  prevProps.BlockComponent === nextProps.BlockComponent &&
  prevProps.parseMarkdownIntoBlocksFn === nextProps.parseMarkdownIntoBlocksFn &&
  prevProps.caret === nextProps.caret &&
  prevProps.portal === nextProps.portal &&
  sameValue(prevProps.mermaid, nextProps.mermaid) &&
  sameValue(prevProps.controls, nextProps.controls) &&
  sameValue(prevProps.remarkPlugins, nextProps.remarkPlugins) &&
  sameValue(prevProps.rehypePlugins, nextProps.rehypePlugins) &&
  sameValue(prevProps.allowedTags, nextProps.allowedTags) &&
  sameValue(prevProps.icons, nextProps.icons) &&
  sameValue(prevProps.remend, nextProps.remend) &&
  sameMarkdownOptions(prevProps, nextProps) &&
  sameRootAttributes(prevProps, nextProps);

interface StreamdownDefaults {
  /**
   * Default rehype plugins used when `rehypePlugins` is not passed. Must
   * include `defaultRehypePlugins.sanitize` for `allowedTags` to apply.
   */
  rehypePlugins: Record<string, Pluggable>;
}

/**
 * Create a `Streamdown` component with its own default plugins. Used by the
 * `streamdown` entry to add `rehype-raw` on top of `streamdown/core`.
 *
 * Internal: deliberately not part of the `streamdown` / `streamdown/core`
 * public API, so the shipped component always owns its plugin defaults.
 */
export const createStreamdown = ({
  rehypePlugins: defaultRehypePluginsRecord,
}: StreamdownDefaults) => {
  // Stable array for cache efficiency - created once per factory call
  const defaultRehypePluginsArray = Object.values(defaultRehypePluginsRecord);

  const StreamdownComponent = memo(
    (props: StreamdownProps) => useStreamdown(defaultRehypePluginsArray, props),
    areStreamdownPropsEqual
  );
  StreamdownComponent.displayName = "Streamdown";
  return StreamdownComponent;
};
