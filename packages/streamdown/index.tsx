"use client";

import rehypeRaw from "rehype-raw";
import type { Pluggable } from "unified";
import {
  defaultRehypePlugins as coreDefaultRehypePlugins,
  createStreamdown,
  registerRawHtmlPlugin,
} from "./core";

// biome-ignore lint/performance/noBarrelFile: "required"
export * from "./core";

// Let the markdown pipeline know rehype-raw renders HTML, so it does not
// escape HTML to text when rehype-raw is in `rehypePlugins`.
registerRawHtmlPlugin(rehypeRaw);

// Same as `streamdown/core`, plus rehype-raw (which must run before sanitize).
export const defaultRehypePlugins: Record<string, Pluggable> = {
  raw: rehypeRaw,
  ...coreDefaultRehypePlugins,
};

export const Streamdown = createStreamdown({
  rehypePlugins: defaultRehypePlugins,
});
