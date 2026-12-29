"use client";

import {
  defaultRehypePlugins as coreDefaultRehypePlugins,
  createStreamdown,
} from "./lib/streamdown";

export type { AnimateOptions } from "./lib/animate";
// biome-ignore lint/performance/noBarrelFile: "required"
export { createAnimatePlugin } from "./lib/animate";
export { useIsCodeFenceIncomplete } from "./lib/block-incomplete-context";
export { CodeBlock } from "./lib/code-block";
export { CodeBlockContainer } from "./lib/code-block/container";
export { CodeBlockCopyButton } from "./lib/code-block/copy-button";
export { CodeBlockDownloadButton } from "./lib/code-block/download-button";
export { CodeBlockHeader } from "./lib/code-block/header";
export { CodeBlockSkeleton } from "./lib/code-block/skeleton";
export { detectTextDirection } from "./lib/detect-direction";
export type { IconMap } from "./lib/icon-context";

export type {
  AllowElement,
  Components,
  ExtraProps,
  UrlTransform,
} from "./lib/markdown";
export { defaultUrlTransform } from "./lib/markdown";
export { parseMarkdownIntoBlocks } from "./lib/parse-blocks";
export type {
  BundledLanguage,
  BundledTheme,
  CjkPlugin,
  CodeHighlighterPlugin,
  CustomRenderer,
  CustomRendererProps,
  DiagramPlugin,
  HighlightOptions,
  HighlightResult,
  HighlightToken,
  MathPlugin,
  PluginConfig,
  ThemeInput,
  ThemeRegistrationAny,
} from "./lib/plugin-types";
export { registerRawHtmlPlugin } from "./lib/raw-html-plugins";
// Only the public surface of the shared implementation. The internal
// `createStreamdown` factory stays private so the entry can never be rebuilt
// with a different plugin set by consumers.
export {
  type AllowedTags,
  Block,
  type BlockProps,
  type ControlsConfig,
  type CopyControlConfig,
  type DefaultComponents,
  type DownloadControlConfig,
  defaultComponents,
  defaultRehypePlugins,
  defaultRemarkPlugins,
  type LinkSafetyConfig,
  type LinkSafetyModalProps,
  type MermaidErrorComponentProps,
  type MermaidOptions,
  normalizeHtmlIndentation,
  type PortalTarget,
  StreamdownContext,
  type StreamdownContextType,
  type StreamdownProps,
} from "./lib/streamdown";
export {
  TableCopyDropdown,
  type TableCopyDropdownProps,
} from "./lib/table/copy-dropdown";
export {
  TableDownloadButton,
  type TableDownloadButtonProps,
  TableDownloadDropdown,
  type TableDownloadDropdownProps,
} from "./lib/table/download-dropdown";
export {
  type CSVSeparator,
  escapeMarkdownTableCell,
  extractTableDataFromElement,
  type TableData,
  tableDataToCSV,
  tableDataToMarkdown,
  tableDataToTSV,
} from "./lib/table/utils";
export type { StreamdownTranslations } from "./lib/translations-context";
export { defaultTranslations } from "./lib/translations-context";

export const Streamdown = createStreamdown({
  rehypePlugins: coreDefaultRehypePlugins,
});
