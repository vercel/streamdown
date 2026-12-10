import type { PluggableList } from "unified";

// Plugins that turn raw HTML nodes into elements (e.g. rehype-raw). Kept as a
// registry instead of importing rehype-raw directly so `streamdown/core` does
// not pull rehype-raw (and parse5) into the bundle. The `streamdown` entry
// registers rehype-raw on load.
const rawHtmlPlugins = new Set<unknown>();

/**
 * Mark a rehype plugin as one that renders raw HTML (like `rehype-raw`).
 * When a registered plugin is in `rehypePlugins`, Streamdown stops escaping
 * HTML to text. The `streamdown` entry registers `rehype-raw` automatically;
 * call this when using `streamdown/core` with your own `rehype-raw` import.
 */
export const registerRawHtmlPlugin = (plugin: unknown): void => {
  rawHtmlPlugins.add(plugin);
};

export const hasRawHtmlPlugin = (plugins: PluggableList): boolean =>
  plugins.some((plugin) =>
    rawHtmlPlugins.has(Array.isArray(plugin) ? plugin[0] : plugin)
  );
