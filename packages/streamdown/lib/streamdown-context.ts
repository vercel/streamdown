import { createContext } from "react";
import type { UrlPolicy } from "./mermaid/harden";
import type { MermaidConfig, ThemeInput } from "./plugin-types";
import type { CSVSeparator } from "./table/utils";

export type DownloadControlConfig = boolean | { filename: string };

export type CopyControlConfig =
  | boolean
  | {
      onCopy?: (() => void) | undefined;
      onError?: ((error: Error) => void) | undefined;
    };

export type ControlsConfig =
  | boolean
  | {
      table?:
        | boolean
        | {
            copy?: boolean | undefined;
            csvSeparator?: CSVSeparator | undefined;
            download?: DownloadControlConfig | undefined;
            fullscreen?: boolean | undefined;
          }
        | undefined;
      code?:
        | boolean
        | {
            copy?: CopyControlConfig | undefined;
            download?: DownloadControlConfig | undefined;
          }
        | undefined;
      mermaid?:
        | boolean
        | {
            download?: DownloadControlConfig | undefined;
            copy?: CopyControlConfig | undefined;
            fullscreen?: boolean | undefined;
            panZoom?: boolean | undefined;
          }
        | undefined;
      image?: boolean | { download?: boolean | undefined } | undefined;
    };

export interface LinkSafetyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  url: string;
}

export interface LinkSafetyConfig {
  enabled: boolean;
  onLinkCheck?: ((url: string) => Promise<boolean> | boolean) | undefined;
  renderModal?: ((props: LinkSafetyModalProps) => React.ReactNode) | undefined;
}

export interface MermaidErrorComponentProps {
  cause?: unknown;
  chart: string;
  error: string;
  retry: () => void;
}

export interface MermaidOptions {
  config?: MermaidConfig | undefined;
  errorComponent?: React.ComponentType<MermaidErrorComponentProps> | undefined;
  /**
   * Render diagrams exactly as Mermaid produces them, without applying the
   * `rehype-harden` URL restrictions from `rehypePlugins` (HTML labels stay
   * on, and images and links are not checked). Only use this when you
   * restrict requests yourself, for example with a Content Security Policy:
   * otherwise a diagram can load any image URL, which can leak data.
   * @default false
   */
  unsecureRawMermaidRender?: boolean | undefined;
}

export type PortalTarget = HTMLElement | null | (() => HTMLElement | null);

// Combined context for better performance - reduces React tree depth from 5 nested providers to 1
export interface StreamdownContextType {
  /** Max height for fenced code blocks. @default 400 */
  codeBlockMaxHeight: number | string;
  /** Code fence languages rendered verbatim without highlighting. */
  codeBlockRawLanguages?: string[] | undefined;
  controls: ControlsConfig;
  isAnimating: boolean;
  /** Show line numbers in code blocks. @default true */
  lineNumbers: boolean;
  linkSafety?: LinkSafetyConfig | undefined;
  mermaid?: MermaidOptions | undefined;
  mode: "static" | "streaming";
  portal?: PortalTarget | undefined;
  shikiTheme: [ThemeInput, ThemeInput];
  /** Max height for tables. @default 300 */
  tableMaxHeight: number | string;
  /** Render without Streamdown's own Tailwind classes. @default false */
  unstyled?: boolean | undefined;
  /**
   * URL restrictions from `rehypePlugins` (`rehype-harden`), which diagrams
   * rendered by plugins must follow as well. `undefined` when nothing
   * restricts URLs or `mermaid.unsecureRawMermaidRender` is set.
   */
  urlPolicy?: UrlPolicy | undefined;
}

export const defaultShikiTheme: [ThemeInput, ThemeInput] = [
  "github-light",
  "github-dark",
];

export const defaultLinkSafetyConfig: LinkSafetyConfig = {
  enabled: true,
};

const defaultStreamdownContext: StreamdownContextType = {
  codeBlockMaxHeight: 400,
  shikiTheme: defaultShikiTheme,
  controls: true,
  isAnimating: false,
  lineNumbers: true,
  mode: "streaming",
  mermaid: undefined,
  linkSafety: defaultLinkSafetyConfig,
  portal: undefined,
  tableMaxHeight: 300,
  urlPolicy: undefined,
};

export const StreamdownContext = createContext<StreamdownContextType>(
  defaultStreamdownContext
);
