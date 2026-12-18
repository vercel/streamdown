import type { DiagramPlugin, MermaidConfig } from "../plugin-types";
import {
  createRenderResolvers,
  createUrlResolver,
  type UrlPolicy,
} from "./harden";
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

interface RenderOptions {
  chart: string;
  config?: MermaidConfig | undefined;
  plugin: DiagramPlugin;
  /** URL restrictions from `rehypePlugins` and `urlTransform`, if any. */
  urlPolicy?: UrlPolicy | undefined;
}

/**
 * Render a diagram to an SVG string. When the policy restricts URLs, the
 * source is cleaned before Mermaid sees it (Mermaid fetches images while it
 * lays the diagram out) and the SVG is cleaned again before it is returned.
 */
export const renderMermaidSvg = async ({
  chart,
  config,
  plugin,
  urlPolicy,
}: RenderOptions): Promise<string> => {
  const mermaid = plugin.getMermaid(config);
  const resolvers = urlPolicy
    ? createRenderResolvers(createUrlResolver(urlPolicy))
    : undefined;
  const source = resolvers
    ? sanitizeMermaidSource(chart, resolvers.source)
    : chart;

  const { svg } = await mermaid.render(createRenderId(chart), source);

  return resolvers && svg ? sanitizeMermaidSvg(svg, resolvers.svg) : svg;
};
