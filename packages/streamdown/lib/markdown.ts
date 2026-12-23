import type { Element, Nodes, Parents, Root } from "hast";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { urlAttributes } from "html-url-attributes";
import type { ComponentType, JSX, ReactElement } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import remarkParse from "remark-parse";
import type { Options as RemarkRehypeOptions } from "remark-rehype";
import remarkRehype from "remark-rehype";
import type { PluggableList } from "unified";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { hasRawHtmlPlugin } from "./raw-html-plugins";
import { remarkEscapeHtml } from "./remark/escape-html";
import { parseStreamingTable } from "./streaming-table";

export interface ExtraProps {
  node?: Element | undefined;
}

export type AllowElement = (
  element: Readonly<Element>,
  index: number,
  parent: Readonly<Parents> | undefined
) => boolean | null | undefined;

export type UrlTransform = (
  url: string,
  key: string,
  node: Readonly<Element>
) => string | null | undefined;

export type Components = {
  [Key in keyof JSX.IntrinsicElements]?:
    | ComponentType<JSX.IntrinsicElements[Key] & ExtraProps>
    | keyof JSX.IntrinsicElements
    | undefined;
} & {
  inlineCode?:
    | ComponentType<JSX.IntrinsicElements["code"] & ExtraProps>
    | undefined;
  [key: string]:
    | ComponentType<Record<string, unknown> & ExtraProps>
    | keyof JSX.IntrinsicElements
    | undefined;
};

export interface Options {
  allowElement?: AllowElement | undefined;
  allowedElements?: readonly string[] | undefined;
  children?: string | undefined;
  components?: Components | undefined;
  disallowedElements?: readonly string[] | undefined;
  rehypePlugins?: PluggableList | undefined;
  remarkPlugins?: PluggableList | undefined;
  remarkRehypeOptions?: Readonly<RemarkRehypeOptions> | undefined;
  skipHtml?: boolean | undefined;
  unwrapDisallowed?: boolean | undefined;
  urlTransform?: UrlTransform | undefined;
}

export type MarkdownProps = Options & {
  /** Every plugin treats table rows on their own, so finished rows can be kept. */
  reuseRows?: boolean | undefined;
};

// Stable references for common cases
const EMPTY_PLUGINS: PluggableList = [];
const DEFAULT_REMARK_REHYPE_OPTIONS = { allowDangerousHtml: true };

// Function names do not distinguish closures or minified plugins.
// biome-ignore lint/complexity/noBannedTypes: "Need Function type for plugin caching"
const pluginIds = new WeakMap<Function, number>();
let nextPluginId = 0;

// biome-ignore lint/complexity/noBannedTypes: "Need Function type for plugin caching"
const getPluginId = (plugin: Function): number => {
  const cached = pluginIds.get(plugin);
  if (cached !== undefined) {
    return cached;
  }
  const id = nextPluginId;
  nextPluginId += 1;
  pluginIds.set(plugin, id);
  return id;
};

const serializeOptions = (options: unknown): string => {
  const paths = new WeakMap<object, string[]>();
  const callbacks: [string[], number][] = [];
  const types: [string[], string][] = [];
  const data = JSON.stringify(
    options,
    function (this: object, key, value: unknown) {
      const parentPath = paths.get(this);
      const path = parentPath ? [...parentPath, key] : [];
      if (typeof value === "function") {
        callbacks.push([path, getPluginId(value)]);
        return value;
      }
      // JSON.stringify writes a RegExp, Map or Set as `{}`, so write its
      // pattern or contents instead and record its type.
      let serialized = value;
      if (value instanceof RegExp) {
        types.push([path, "RegExp"]);
        serialized = String(value);
      } else if (value instanceof Map || value instanceof Set) {
        types.push([path, value instanceof Map ? "Map" : "Set"]);
        serialized = [...value];
      }
      if (serialized !== null && typeof serialized === "object") {
        paths.set(serialized, path);
      }
      return serialized;
    }
  );
  // Separate callback and type paths from user data to avoid tag collisions.
  return JSON.stringify([data, callbacks, types]);
};

// LRU Cache for unified processors
class ProcessorCache {
  // biome-ignore lint/suspicious/noExplicitAny: Processor type is complex and varies with plugins
  private readonly cache = new Map<string, any>();
  private readonly keyCache = new WeakMap<Readonly<Options>, string>();
  private readonly maxSize = 100;

  generateCacheKey(options: Readonly<Options>): string {
    // Check WeakMap cache first for faster lookups (before any processing)
    const cachedKey = this.keyCache.get(options);
    if (cachedKey) {
      return cachedKey;
    }

    const rehypePlugins = options.rehypePlugins;
    const remarkPlugins = options.remarkPlugins;
    const remarkRehypeOptions = options.remarkRehypeOptions;

    // Fast path for no plugins (most common case)
    if (!(rehypePlugins || remarkPlugins || remarkRehypeOptions)) {
      const key = "default";
      this.keyCache.set(options, key);
      return key;
    }

    // Optimize serialization for plugins
    const serializePlugins = (plugins: PluggableList | undefined): string => {
      if (!plugins || plugins.length === 0) {
        return "";
      }

      let result = "";
      for (let i = 0; i < plugins.length; i += 1) {
        const plugin = plugins[i];
        if (i > 0) {
          result += ",";
        }

        if (Array.isArray(plugin)) {
          // Plugin with options: [plugin, options]
          const [pluginFn, pluginOptions] = plugin;
          if (typeof pluginFn === "function") {
            result += getPluginId(pluginFn);
          } else {
            result += String(pluginFn);
          }
          result += ":";
          result += serializeOptions(pluginOptions);
        } else if (typeof plugin === "function") {
          // Plugin without options
          result += getPluginId(plugin);
        } else {
          // Presets can contain nested plugins, options, and settings. String
          // coercion collapses every preset to the same "[object Object]" key.
          result += serializeOptions(plugin);
        }
      }
      return result;
    };

    const rehypeKey = serializePlugins(rehypePlugins);
    const remarkKey = serializePlugins(remarkPlugins);
    const optionsKey = remarkRehypeOptions
      ? serializeOptions(remarkRehypeOptions)
      : "";

    // Whether HTML is escaped depends on the raw-HTML plugin registry, so a
    // plugin registered after first render must not reuse an escaping processor.
    const rawKey =
      rehypePlugins && hasRawHtmlPlugin(rehypePlugins) ? "raw" : "";

    const key = `${remarkKey}::${rehypeKey}::${optionsKey}::${rawKey}`;

    // Cache the key in WeakMap for this options object
    this.keyCache.set(options, key);

    return key;
  }

  get(options: Readonly<Options>) {
    const key = this.generateCacheKey(options);
    const processor = this.cache.get(key);

    if (processor) {
      // Move to end (most recently used)
      this.cache.delete(key);
      this.cache.set(key, processor);
    }

    return processor;
  }

  // biome-ignore lint/suspicious/noExplicitAny: Processor type is complex and varies with plugins
  set(options: Readonly<Options>, processor: any): void {
    const key = this.generateCacheKey(options);

    // Remove oldest entry if cache is full
    if (this.cache.size >= this.maxSize) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey) {
        this.cache.delete(firstKey);
      }
    }

    this.cache.set(key, processor);
  }

  /* v8 ignore next */
  clear(): void {
    this.cache.clear();
    // Note: WeakMap doesn't need manual clearing
  }
}

// Global processor cache instance
const processorCache = new ProcessorCache();

export const Markdown = ({ reuseRows, ...options }: MarkdownProps) => {
  const processor = getCachedProcessor(options);
  const content = options.children || "";
  const parse = (markdown: string): Root =>
    processor.runSync(processor.parse(markdown), markdown);
  // Filtering edits the tree, so rows from an earlier update cannot go through
  // it again.
  const tree =
    reuseRows && !hasFiltering(options)
      ? parseStreamingTable(content, processor, parse)
      : parse(content);
  return post(tree, options);
};

const getCachedProcessor = (options: Readonly<Options>) => {
  // Try to get from cache first
  const cached = processorCache.get(options);
  if (cached) {
    return cached;
  }

  // Create new processor and cache it
  const processor = createProcessor(options);
  processorCache.set(options, processor);
  return processor;
};

const createProcessor = (options: Readonly<Options>) => {
  const rehypePlugins = options.rehypePlugins || EMPTY_PLUGINS;
  const remarkPlugins = options.remarkPlugins || EMPTY_PLUGINS;

  // When rehype-raw is NOT present, escape HTML to display it as text
  // When rehype-raw IS present, HTML is processed normally
  const finalRemarkPlugins = hasRawHtmlPlugin(rehypePlugins)
    ? remarkPlugins
    : [...remarkPlugins, remarkEscapeHtml];

  const remarkRehypeOptions = options.remarkRehypeOptions
    ? { ...DEFAULT_REMARK_REHYPE_OPTIONS, ...options.remarkRehypeOptions }
    : DEFAULT_REMARK_REHYPE_OPTIONS;

  return unified()
    .use(remarkParse)
    .use(finalRemarkPlugins)
    .use(remarkRehype, remarkRehypeOptions)
    .use(rehypePlugins);
};

export const defaultUrlTransform: UrlTransform = (value) => value;

/* v8 ignore next */
const handleRawNode = (
  parent: Parents,
  index: number,
  skipHtml: boolean | undefined,
  value: string
): void => {
  /* v8 ignore next 5 */
  if (skipHtml) {
    parent.children.splice(index, 1);
  } else {
    parent.children[index] = { type: "text", value } as never;
  }
};

const transformUrls = (node: Element, transform: UrlTransform): void => {
  for (const key in urlAttributes) {
    if (
      Object.hasOwn(urlAttributes, key) &&
      Object.hasOwn(node.properties, key)
    ) {
      const value = node.properties[key];
      const test = urlAttributes[key];
      if (test === null || test.includes(node.tagName)) {
        node.properties[key] =
          transform(String(value || ""), key, node) ?? undefined;
      }
    }
  }
};

const shouldRemoveElement = (
  node: Readonly<Element>,
  index: number | undefined,
  parent: Readonly<Parents> | undefined,
  allowedElements: readonly string[] | undefined,
  disallowedElements: readonly string[] | undefined,
  allowElement: AllowElement | undefined
): boolean => {
  let remove = false;

  if (allowedElements) {
    remove = !allowedElements.includes(node.tagName);
  } else if (disallowedElements) {
    remove = disallowedElements.includes(node.tagName);
  }

  if (!remove && allowElement && typeof index === "number") {
    remove = !allowElement(node, index, parent);
  }

  return remove;
};

const hasFiltering = (options: Readonly<Options>): boolean =>
  !!(
    options.allowElement ||
    options.allowedElements ||
    options.disallowedElements ||
    options.skipHtml ||
    options.urlTransform
  );

const post = (tree: Nodes, options: Readonly<Options>): ReactElement => {
  const {
    allowElement,
    allowedElements,
    disallowedElements,
    skipHtml,
    unwrapDisallowed,
    urlTransform,
  } = options;

  if (hasFiltering(options)) {
    const transform = urlTransform || defaultUrlTransform;

    visit(tree as Root, (node, index, parent) => {
      /* v8 ignore next */
      if (node.type === "raw" && parent && typeof index === "number") {
        /* v8 ignore next */
        handleRawNode(parent, index, skipHtml, node.value);
        return index;
      }

      if (node.type === "element") {
        transformUrls(node, transform);

        const remove = shouldRemoveElement(
          node,
          index,
          parent,
          allowedElements,
          disallowedElements,
          allowElement
        );

        if (remove && parent && typeof index === "number") {
          if (unwrapDisallowed && node.children) {
            parent.children.splice(index, 1, ...node.children);
          } else {
            parent.children.splice(index, 1);
          }
          return index;
        }
      }
    });
  }

  return toJsxRuntime(tree, {
    Fragment,
    components: options.components,
    ignoreInvalidStyle: true,
    jsx,
    jsxs,
    passKeys: true,
    passNode: true,
  });
};
