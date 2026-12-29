"use client";

import type { MermaidConfig } from "mermaid";
import mermaidLib from "mermaid";

/**
 * Mermaid instance interface
 */
export interface MermaidInstance {
  initialize: (config: MermaidConfig) => void;
  render: (id: string, source: string) => Promise<{ svg: string }>;
}

/**
 * Plugin for diagram rendering (Mermaid)
 */
export interface DiagramPlugin {
  /**
   * Get the mermaid instance (initialized with optional config)
   */
  getMermaid: (config?: MermaidConfig) => MermaidInstance;
  /**
   * Language identifier for code blocks
   */
  language: string;
  name: "mermaid";
  type: "diagram";
}

/**
 * Options for creating a Mermaid plugin
 */
export interface MermaidPluginOptions {
  /**
   * Default Mermaid configuration
   */
  config?: MermaidConfig | undefined;

  /**
   * Use Mermaid's native theme and font defaults
   */
  useMermaidDefaults?: boolean | undefined;
}

// Mermaid uses a shared singleton, so initialization and the entire async render
// must run together, even when callers use different plugin instances.
let renderQueue: Promise<unknown> = Promise.resolve();

/**
 * Create a Mermaid plugin with optional configuration
 */
export function createMermaidPlugin(
  options: MermaidPluginOptions = {}
): DiagramPlugin {
  const defaultConfig: MermaidConfig = {
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    ...(options.useMermaidDefaults
      ? {}
      : {
          theme: "default",
          fontFamily: "monospace",
        }),
  };

  return {
    name: "mermaid",
    type: "diagram",
    language: "mermaid",
    getMermaid(config?: MermaidConfig) {
      // Each view gets its own configuration, including defaults when omitted.
      let currentConfig: MermaidConfig = {
        ...defaultConfig,
        ...options.config,
        ...config,
      };

      return {
        initialize(nextConfig: MermaidConfig) {
          // Do not mutate the singleton while another view is rendering.
          currentConfig = {
            ...defaultConfig,
            ...options.config,
            ...nextConfig,
          };
        },
        render(id: string, source: string) {
          const renderConfig = currentConfig;
          const result = renderQueue.then(async () => {
            mermaidLib.initialize(renderConfig);
            return await mermaidLib.render(id, source);
          });
          // A failed render must not prevent subsequent views from rendering.
          renderQueue = result.catch(() => undefined);
          return result;
        },
      };
    },
  };
}

/**
 * Pre-configured Mermaid plugin with default settings
 */
export const mermaid = createMermaidPlugin();

// Re-export MermaidConfig for convenience
export type { MermaidConfig } from "mermaid";
