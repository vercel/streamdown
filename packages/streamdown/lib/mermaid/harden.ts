import type { Element, Root } from "hast";
import { type HardenOptions, harden } from "rehype-harden";
import type { PluggableList } from "unified";
import { unified } from "unified";
import type { UrlTransform } from "../markdown";
import { rehypeHarden } from "../rehype/harden";

/**
 * The `rehype-harden` options in order, plus the caller URL transform. Diagrams are
 * rendered client-side and bypass the rehype pipeline, so their URLs are
 * checked against these instead.
 */
export interface UrlPolicy {
  hardenOptions: readonly (HardenOptions | undefined)[];
  urlTransform?: UrlTransform | undefined;
}

const includesWildcard = (list: readonly string[] | undefined) =>
  list?.includes("*") ?? false;

// An entry that allows every URL (such as `defaultRehypePlugins.harden`)
// restricts nothing, so it does not turn diagram hardening on.
const isUnrestricted = (options: HardenOptions | undefined): boolean =>
  options !== undefined &&
  includesWildcard(options.allowedImagePrefixes) &&
  includesWildcard(options.allowedLinkPrefixes) &&
  includesWildcard(options.allowedProtocols) &&
  options.allowDataImages === true;

/**
 * Read the URL policy from `rehypePlugins`. Plugins are collected by unified
 * itself, so tuples, presets and disabled (`false`) entries behave as in the
 * pipeline. A caller URL transform also enables hardening, even without a
 * restrictive plugin entry.
 */
export const getUrlPolicy = (
  rehypePlugins: PluggableList | undefined,
  urlTransform?: UrlTransform
): UrlPolicy | undefined => {
  const hardenOptions: (HardenOptions | undefined)[] = [];
  const { attachers } = unified().use(rehypePlugins ?? []);

  for (const [plugin, options] of attachers) {
    if (
      ((plugin as unknown) !== harden &&
        (plugin as unknown) !== rehypeHarden) ||
      options === false
    ) {
      continue;
    }
    hardenOptions.push(
      options === true || options === undefined
        ? undefined
        : (options as HardenOptions)
    );
  }

  if (!urlTransform && hardenOptions.every(isUnrestricted)) {
    return undefined;
  }
  return urlTransform ? { hardenOptions, urlTransform } : { hardenOptions };
};

/** Value key for inline plugin arrays; compare callback identity separately. */
export const getUrlPolicyKey = (policy: UrlPolicy | undefined): string =>
  policy ? JSON.stringify(policy.hardenOptions) : "";

export interface UrlResolver {
  /** Resolve an image URL, or `null` if it is blocked. */
  image: (url: string) => string | null;
  /** Resolve a link URL, or `null` if it is blocked. */
  link: (url: string) => string | null;
}

const KIND_ELEMENT = {
  image: { tagName: "img", key: "src" },
  link: { tagName: "a", key: "href" },
} as const;

/**
 * Check URLs by running a one-element tree through every `rehype-harden`
 * entry, so URL parsing and every option (`defaultOrigin`, prefixes,
 * protocols, `allowDataImages`) give the same answer as for Markdown.
 */
export const createUrlResolver = (policy: UrlPolicy): UrlResolver => {
  const transforms = policy.hardenOptions.map((options) => harden(options));
  const cache = new Map<string, string | null>();

  const resolve = (kind: keyof typeof KIND_ELEMENT, url: string) => {
    const cacheKey = `${kind}:${url}`;
    const cached = cache.get(cacheKey);
    if (cached !== undefined || cache.has(cacheKey)) {
      return cached ?? null;
    }
    const { tagName, key } = KIND_ELEMENT[kind];
    let current: string | null = url;
    for (const transform of transforms) {
      const element: Element = {
        type: "element",
        tagName,
        properties: { [key]: current },
        children: [],
      };
      const [child] = transform({
        type: "root",
        children: [element],
      } as Root).children;
      const next: unknown =
        child?.type === "element" && child.tagName === tagName
          ? child.properties[key]
          : undefined;
      if (typeof next !== "string") {
        current = null;
        break;
      }
      current = next;
    }
    if (current !== null && policy.urlTransform) {
      // Match Markdown's callback API and ordering (after rehype-harden).
      const element: Element = {
        type: "element",
        tagName,
        properties: { [key]: current },
        children: [],
      };
      current = policy.urlTransform(current, key, element) || null;
    }
    cache.set(cacheKey, current);
    if (current !== null) {
      // Source rewriting and SVG cleanup share this resolver. A proxy URL
      // already approved for this kind must not be transformed a second time.
      cache.set(`${kind}:${current}`, current);
    }
    return current;
  };

  return {
    image: (url) => resolve("image", url),
    link: (url) => resolve("link", url),
  };
};
