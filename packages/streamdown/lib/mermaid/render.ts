import type { DiagramPlugin, MermaidConfig } from "../plugin-types";
import { createUrlResolver, type UrlPolicy } from "./harden";
import { sanitizeMermaidSource } from "./sanitize-source";
import { sanitizeMermaidSvg } from "./sanitize-svg";

// Chart content hash plus timestamp and randomness keeps ids unique
const createRenderId = (chart: string): string => {
  const chartHash = chart.split("").reduce((acc, char) => {
    // biome-ignore lint/suspicious/noBitwiseOperators: "Required for Mermaid"
    return ((acc << 5) - acc + char.charCodeAt(0)) | 0;
  }, 0);
  return `mermaid-${Math.abs(chartHash)}-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
};

// Keep attacker-controlled source work bounded before hashing or sanitization.
// This matches Mermaid's default maxTextSize; restrictive policies never raise it.
const MAX_HARDENED_SOURCE_LENGTH = 50_000;

// Mermaid's default secure keys; `secure` in the config replaces the list
const MERMAID_SECURE_KEYS = [
  "secure",
  "securityLevel",
  "startOnLoad",
  "maxTextSize",
  "suppressErrorRendering",
  "maxEdges",
];

/**
 * HTML labels let `<img>` and `<a>` in a label reach the DOM while Mermaid
 * lays the diagram out. They are turned off, and `htmlLabels` becomes a secure
 * key so `%%{init}%%` or frontmatter in the diagram cannot turn them back on
 * (Mermaid strips secure keys at every level, `flowchart.htmlLabels` too).
 */
const hardenConfig = (config: MermaidConfig | undefined): MermaidConfig => {
  const hardened: MermaidConfig = {
    ...config,
    htmlLabels: false,
    secure: [
      ...new Set([
        ...MERMAID_SECURE_KEYS,
        ...((config?.secure as string[] | undefined) ?? []),
        "htmlLabels",
      ]),
    ],
  };
  for (const [key, value] of Object.entries(hardened)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      "htmlLabels" in value
    ) {
      (hardened as Record<string, unknown>)[key] = {
        ...value,
        htmlLabels: false,
      };
    }
  }
  return hardened;
};

interface RenderOptions {
  chart: string;
  config?: MermaidConfig | undefined;
  plugin: DiagramPlugin;
  /** URL restrictions from `rehypePlugins`, if any. */
  urlPolicy?: UrlPolicy | undefined;
}

/**
 * Render a diagram to an SVG string. When the policy restricts URLs, HTML
 * labels are turned off, the source is cleaned before Mermaid sees it (Mermaid
 * loads images while it lays the diagram out) and the SVG is cleaned again
 * before it is returned.
 */
export const renderMermaidSvg = async ({
  chart,
  config,
  plugin,
  urlPolicy,
}: RenderOptions): Promise<string> => {
  if (!urlPolicy) {
    const { svg } = await plugin
      .getMermaid(config)
      .render(createRenderId(chart), chart);
    return svg;
  }

  if (chart.length > MAX_HARDENED_SOURCE_LENGTH) {
    throw new Error(
      "Mermaid source exceeds the URL-hardening limit of 50000 characters"
    );
  }

  const resolver = createUrlResolver(urlPolicy);
  const { svg } = await plugin
    .getMermaid(hardenConfig(config))
    .render(createRenderId(chart), sanitizeMermaidSource(chart, resolver));
  return svg ? sanitizeMermaidSvg(svg, resolver) : svg;
};
