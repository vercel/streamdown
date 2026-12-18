import type { Element, Root } from "hast";
import { type HardenOptions, harden } from "rehype-harden";
import type { PluggableList } from "unified";
import { unified } from "unified";
import type { UrlTransform } from "../markdown";
import { rehypeHarden } from "../rehype/harden";

/**
 * The URL restrictions Streamdown applies to markdown: every `rehype-harden`
 * entry in `rehypePlugins` (in order) followed by `urlTransform`. Diagrams are
 * rendered client-side and bypass the rehype pipeline, so they are checked
 * against this policy instead.
 */
export interface UrlPolicy {
  hardenOptions: readonly (HardenOptions | undefined)[];
  urlTransform?: UrlTransform | undefined;
}

/**
 * Read the active URL policy from `rehypePlugins` and `urlTransform`. Plugins
 * are collected by unified itself, so tuples, bare plugins, presets, disabled
 * (`false`) entries and repeated plugins behave exactly as in the pipeline.
 * Returns `undefined` when nothing restricts URLs.
 */
export const getUrlPolicy = (
  rehypePlugins: PluggableList | undefined,
  urlTransform: UrlTransform | undefined
): UrlPolicy | undefined => {
  const hardenOptions: (HardenOptions | undefined)[] = [];
  const { attachers } = unified().use(rehypePlugins ?? []);

  for (const [plugin, options] of attachers) {
    if (
      (plugin as unknown) !== harden &&
      (plugin as unknown) !== rehypeHarden
    ) {
      continue;
    }
    if (options === false) {
      continue;
    }
    hardenOptions.push(
      options === true || options === undefined
        ? undefined
        : (options as HardenOptions)
    );
  }

  if (hardenOptions.length === 0 && !urlTransform) {
    return undefined;
  }
  return { hardenOptions, urlTransform };
};

/** Stable identity for a policy's options, for memoizing inline plugin arrays. */
export const getUrlPolicyKey = (policy: UrlPolicy | undefined): string =>
  policy ? JSON.stringify(policy.hardenOptions) : "";

/** SVG presentation attributes whose CSS value can reference a resource. */
export const PRESENTATION_ATTRIBUTES = [
  "fill",
  "stroke",
  "clip-path",
  "mask",
  "mask-image",
  "filter",
  "marker",
  "marker-start",
  "marker-mid",
  "marker-end",
  "cursor",
  "shape-outside",
  "offset-path",
] as const;

export interface UrlResolver {
  /**
   * Sanitize CSS text. Disallowed `url(...)`, `@import` and similar are
   * removed; local `url(#id)` references are kept. Returns `""` when the CSS
   * cannot be sanitized safely.
   */
  css: (css: string) => string;
  /** Resolve an image or other subresource URL, or `null` if it is blocked. */
  image: (url: string) => string | null;
  /** Resolve a link URL, or `null` if it is blocked. */
  link: (url: string) => string | null;
  /** Whether `urlTransform` may rewrite URLs that `rehype-harden` allows. */
  transforms: boolean;
}

type UrlKind = "image" | "link";

const KIND_ELEMENT: Record<UrlKind, { key: string; tagName: string }> = {
  image: { tagName: "img", key: "src" },
  link: { tagName: "a", key: "href" },
};

const UNSAFE_CSS_URL_REGEX = /["'()\\\s]/;
const CSS_URL_TOKEN_REGEX =
  /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi;

// Allows every URL; used only for how `rehype-harden` rewrites CSS
const NORMALIZE_CSS_OPTIONS: HardenOptions = {
  allowedImagePrefixes: ["*"],
  allowedLinkPrefixes: ["*"],
  allowedProtocols: ["*"],
  allowDataImages: true,
};

const syntheticElement = (tagName: string, properties: Element["properties"]) =>
  ({ type: "element", tagName, properties, children: [] }) as Element;

const runHarden = (
  transform: (tree: Root) => Root,
  element: Element
): Element | undefined => {
  const result = transform({ type: "root", children: [element] });
  const [child] = result.children;
  return child?.type === "element" ? child : undefined;
};

/**
 * Build a resolver that gives the same answers as the policy would for
 * markdown. URLs are checked by running a one-element tree through
 * `rehype-harden`, so URL parsing and every option (`defaultOrigin`, prefixes,
 * protocols, `allowDataImages`, wildcards) match exactly. Invalid options
 * throw, as they do when the plugin runs in the markdown pipeline.
 */
export const createUrlResolver = (policy: UrlPolicy): UrlResolver => {
  const transforms = policy.hardenOptions.map((options) => harden(options));
  const { urlTransform } = policy;
  const cache = new Map<string, string | null>();

  const hardenUrl = (kind: UrlKind, url: string): string | null => {
    let current: string | null = url;
    const { tagName, key } = KIND_ELEMENT[kind];
    for (const transform of transforms) {
      const element = runHarden(
        transform,
        syntheticElement(tagName, { [key]: current })
      );
      const next: unknown = element?.properties[key];
      if (element?.tagName !== tagName || typeof next !== "string") {
        return null;
      }
      current = next;
    }
    return current;
  };

  const transformUrl = (kind: UrlKind, url: string): string | null => {
    if (!urlTransform) {
      return url;
    }
    const { tagName, key } = KIND_ELEMENT[kind];
    const result = urlTransform(
      url,
      key,
      syntheticElement(tagName, { [key]: url })
    );
    return result || null;
  };

  const resolve = (kind: UrlKind, url: string): string | null => {
    const cacheKey = `${kind}:${url}`;
    if (cache.has(cacheKey)) {
      return cache.get(cacheKey) ?? null;
    }
    const hardened = hardenUrl(kind, url);
    const resolved = hardened === null ? null : transformUrl(kind, hardened);
    cache.set(cacheKey, resolved);
    return resolved;
  };

  // `urlTransform` is only applied to plain `url(...)` tokens. `rehype-harden`
  // rewrites every other way to reference a URL in CSS (escapes, comments,
  // `@import`, `image-set()`, `src()`, ...) into those tokens or removes it,
  // so CSS always goes through it at least once when URLs are transformed.
  const cssTransforms =
    transforms.length === 0 && urlTransform
      ? [harden(NORMALIZE_CSS_OPTIONS)]
      : transforms;

  // `rehype-harden` keeps local `url(#id)` references in SVG presentation
  // attributes, so CSS is checked as the value of one (`mask`).
  const hardenCss = (css: string): string => {
    let current = css;
    for (const transform of cssTransforms) {
      const element = runHarden(
        transform,
        syntheticElement("g", { mask: current })
      );
      const next: unknown = element?.properties.mask;
      if (typeof next !== "string") {
        return "";
      }
      current = next;
    }
    return current;
  };

  const transformCssUrls = (css: string): string =>
    urlTransform
      ? css.replace(
          CSS_URL_TOKEN_REGEX,
          (token, doubleQuoted, singleQuoted, bare) => {
            const url: string = doubleQuoted ?? singleQuoted ?? bare ?? "";
            if (url.startsWith("#")) {
              return token;
            }
            const transformed = transformUrl("image", url);
            return transformed === null ||
              UNSAFE_CSS_URL_REGEX.test(transformed)
              ? "none"
              : `url(${transformed})`;
          }
        )
      : css;

  return {
    image: (url) => resolve("image", url),
    link: (url) => resolve("link", url),
    transforms: Boolean(urlTransform),
    css: (css) => {
      const hardened = hardenCss(css);
      return hardened && transformCssUrls(hardened);
    },
  };
};

/**
 * Resolvers for one render: one for the diagram source and one for the SVG
 * Mermaid makes from it. Image URLs rewritten in the source are already the
 * result of the policy, so the SVG check accepts them as they are instead of
 * checking them (and rewriting them with `urlTransform`) a second time.
 */
export const createRenderResolvers = (
  resolver: UrlResolver
): { source: UrlResolver; svg: UrlResolver } => {
  const rewritten = new Set<string>();
  return {
    source: {
      ...resolver,
      image: (url) => {
        const resolved = resolver.image(url);
        if (resolved !== null && resolved !== url) {
          rewritten.add(resolved);
        }
        return resolved;
      },
    },
    svg: {
      ...resolver,
      image: (url) => (rewritten.has(url) ? url : resolver.image(url)),
    },
  };
};
