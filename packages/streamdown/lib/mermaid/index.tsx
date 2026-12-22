import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useDeferredRender } from "../../hooks/use-deferred-render";
import { useIsCodeFenceIncomplete } from "../block-incomplete-context";
import { useMermaidPlugin } from "../plugin-context";
import type { MermaidConfig } from "../plugin-types";
import { useCn } from "../prefix-context";
import { StreamdownContext } from "../streamdown-context";
import { useTranslations } from "../translations-context";
import type { UrlPolicy } from "./harden";
import { PanZoom } from "./pan-zoom";
import { renderMermaidSvg } from "./render";
import { getMermaidSvgSize, normalizeMermaidInlineSvg } from "./utils";

interface MermaidProps {
  chart: string;
  className?: string;
  config?: MermaidConfig;
  fullscreen?: boolean;
  showControls?: boolean;
}

// Resolves after `ms`, or as soon as the function handed to `onWake` is called
const pause = (ms: number, onWake: (wake: () => void) => void) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    onWake(() => {
      clearTimeout(timer);
      resolve();
    });
  });

interface RenderRequest {
  chart: string;
  config?: MermaidConfig;
  urlPolicy?: UrlPolicy | undefined;
}

type RenderOutcome =
  | { ok: true; svg: string; size: { height: number; width: number } | null }
  | { ok: false; error: string; cause?: unknown };

const renderChart = async (
  plugin: NonNullable<ReturnType<typeof useMermaidPlugin>>,
  { chart, config, urlPolicy }: RenderRequest,
  fullscreen: boolean,
  fallbackError: string
): Promise<RenderOutcome> => {
  try {
    const svg = await renderMermaidSvg({ plugin, chart, config, urlPolicy });
    const size = getMermaidSvgSize(svg);
    return {
      ok: true,
      svg: fullscreen ? svg : normalizeMermaidInlineSvg(svg),
      size,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : fallbackError,
      cause: err,
    };
  }
};

export const Mermaid = ({
  chart,
  className,
  config,
  fullscreen = false,
  showControls = true,
}: MermaidProps) => {
  const cn = useCn();
  const [error, setError] = useState<string | null>(null);
  const [errorCause, setErrorCause] = useState<unknown>(undefined);
  const [isLoading, setIsLoading] = useState(false);
  const [svgContent, setSvgContent] = useState<string>("");
  const [svgSize, setSvgSize] = useState<{
    height: number;
    width: number;
  } | null>(null);
  const t = useTranslations();
  const [lastValidSvg, setLastValidSvg] = useState<string>("");
  const [retryCount, setRetryCount] = useState(0);
  const { mermaid: mermaidContext, urlPolicy } = useContext(StreamdownContext);
  const mermaidPlugin = useMermaidPlugin();
  const ErrorComponent = mermaidContext?.errorComponent;

  // Use deferred render hook for optimal performance
  const { shouldRender, containerRef } = useDeferredRender({
    immediate: fullscreen,
  });

  // Mermaid runs renders one after another. While a chart streams, every
  // token used to queue another full parse and layout of the growing chart,
  // so the finished diagram appeared long after the stream ended. Only one
  // render runs at a time here; when it settles, the latest chart is rendered
  // if it changed meanwhile, and the ones in between are skipped.
  const latestRequestRef = useRef<RenderRequest | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(false);
  const isStreaming = useIsCodeFenceIncomplete();
  const isStreamingRef = useRef(isStreaming);
  const wakeRef = useRef<(() => void) | null>(null);
  const urlPolicyRef = useRef(urlPolicy);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      wakeRef.current?.();
    };
  }, []);

  // Once the fence is closed (or the stream stopped) the chart is final, so
  // a pause that is still running must not delay the last render
  useEffect(() => {
    isStreamingRef.current = isStreaming;
    if (!isStreaming) {
      wakeRef.current?.();
    }
  }, [isStreaming]);

  const pauseWhileStreaming = async (ms: number) => {
    if (!isStreamingRef.current) {
      return;
    }
    await pause(ms, (wake) => {
      wakeRef.current = wake;
    });
    wakeRef.current = null;
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: "Required for Mermaid"
  useEffect(() => {
    // A diagram rendered under another URL policy must not stay on screen
    if (urlPolicyRef.current !== urlPolicy) {
      urlPolicyRef.current = urlPolicy;
      setSvgContent("");
      setLastValidSvg("");
      setSvgSize(null);
    }

    // Only render when shouldRender is true
    if (!shouldRender) {
      return;
    }

    // If no mermaid plugin, show error
    if (!mermaidPlugin) {
      setError(
        "Mermaid plugin not available. Please add the mermaid plugin to enable diagram rendering."
      );
      setErrorCause(undefined);
      return;
    }

    latestRequestRef.current = { chart, config, urlPolicy };
    if (inFlightRef.current) {
      // The running loop picks up the latest request when it settles
      return;
    }

    const commit = (request: RenderRequest, rendered: RenderOutcome) => {
      if (request.urlPolicy !== latestRequestRef.current?.urlPolicy) {
        // Rendered under a policy that has since changed
        return;
      }
      if (rendered.ok) {
        // Update both current and last valid SVG
        setSvgContent(rendered.svg);
        setSvgSize(rendered.size);
        setLastValidSvg(rendered.svg);
      } else if (
        request === latestRequestRef.current &&
        !isStreamingRef.current
      ) {
        // A partial chart fails to parse while its fence streams, and the
        // rest of the chart is still on its way. Keep showing the loader
        // instead; the error shows once the fence closes and the final
        // chart fails. Keep the last valid SVG; the error shows alongside
        // it (or on its own when there is nothing to display), and only
        // for the latest chart
        setError(rendered.error);
        setErrorCause(rendered.cause);
      }
    };

    const renderLatest = async () => {
      inFlightRef.current = true;
      setError(null);
      setErrorCause(undefined);
      setIsLoading(true);
      try {
        let request = latestRequestRef.current;
        while (request) {
          const startedAt = performance.now();
          const rendered = await renderChart(
            mermaidPlugin,
            request,
            fullscreen,
            t.errorMermaid
          );
          if (!mountedRef.current) {
            return;
          }
          commit(request, rendered);
          // Mermaid lays out on the main thread. While the fence streams,
          // yield after a layout for as long as it took so streamed updates
          // keep flowing at their own pace and only the latest chart is
          // rendered next. A failed parse did no layout, so there is nothing
          // to yield for.
          if (rendered.ok) {
            await pauseWhileStreaming(performance.now() - startedAt);
          }
          if (!mountedRef.current || request === latestRequestRef.current) {
            return;
          }
          request = latestRequestRef.current;
        }
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current) {
          setIsLoading(false);
        }
      }
    };

    renderLatest();
    // Closing the fence re-renders the final chart, even when its text is
    // the same as the last partial one that failed
  }, [
    chart,
    config,
    retryCount,
    shouldRender,
    mermaidPlugin,
    isStreaming,
    urlPolicy,
  ]);

  // Always render the SVG if we have content (either current or last valid)
  const displaySvg = svgContent || lastValidSvg;
  // react-dom 19.2 rewrites innerHTML whenever this object's identity changes
  const svgHtml = useMemo(() => ({ __html: displaySvg }), [displaySvg]);

  // Show placeholder when not scheduled to render
  if (!(shouldRender || svgContent || lastValidSvg)) {
    return (
      <div className={cn("my-4 min-h-[200px]", className)} ref={containerRef} />
    );
  }

  if ((isLoading || isStreaming) && !svgContent && !lastValidSvg) {
    return (
      <div
        className={cn("my-4 flex justify-center p-4", className)}
        ref={containerRef}
      >
        <div
          className={cn("flex items-center space-x-2 text-muted-foreground")}
        >
          <div
            className={cn(
              "h-4 w-4 animate-spin rounded-full border-current border-b-2"
            )}
          />
          <span className={cn("text-sm")}>Loading diagram...</span>
        </div>
      </div>
    );
  }

  const retry = () => setRetryCount((count) => count + 1);

  // Only show the full-page error if we have no valid SVG to fall back on
  if (error && !displaySvg) {
    // Use custom error component if provided
    if (ErrorComponent) {
      return (
        <div ref={containerRef}>
          <ErrorComponent
            cause={errorCause}
            chart={chart}
            error={error}
            hasFallback={false}
            retry={retry}
          />
        </div>
      );
    }

    // Default error display
    return (
      <div
        className={cn("rounded-md bg-red-50 p-4", className)}
        ref={containerRef}
      >
        <p className={cn("font-mono text-red-700 text-sm")}>
          Mermaid Error: {error}
        </p>
        <details className={cn("mt-2")}>
          <summary className={cn("cursor-pointer text-red-600 text-xs")}>
            Show Code
          </summary>
          <pre
            className={cn(
              "mt-2 overflow-x-auto rounded bg-red-100 p-2 text-red-800 text-xs"
            )}
          >
            {chart}
          </pre>
        </details>
      </div>
    );
  }

  return (
    <div
      className={cn(
        fullscreen ? "flex size-full flex-col" : "w-full",
        className
      )}
      data-streamdown="mermaid"
      ref={containerRef}
    >
      {/* The chart changed to an invalid one; keep the last valid diagram
          below but flag that it no longer matches the current source */}
      {error &&
        displaySvg &&
        (ErrorComponent ? (
          <ErrorComponent
            cause={errorCause}
            chart={chart}
            error={error}
            hasFallback={true}
            retry={retry}
          />
        ) : (
          <div className={cn("mb-2 shrink-0 rounded-md bg-red-50 p-2")}>
            <p className={cn("font-mono text-red-700 text-xs")}>
              Mermaid Error: {error}
            </p>
            <button
              className={cn(
                "mt-1 cursor-pointer text-red-600 text-xs underline"
              )}
              onClick={retry}
              type="button"
            >
              Retry
            </button>
          </div>
        ))}
      <PanZoom
        className={
          // In fullscreen the wrapper is a flex column, so PanZoom takes the
          // height left below an inline error. The overrides come after
          // className so its size-full doesn't win over them.
          fullscreen
            ? cn(className, "h-auto min-h-0 w-full flex-1 overflow-hidden")
            : cn("max-h-[min(70vh,40rem)] overflow-hidden", className)
        }
        contentSize={svgSize}
        fitKey={chart}
        fullscreen={fullscreen}
        isAutoFit={true}
        maxZoom={3}
        minZoom={0.1}
        showControls={showControls}
        zoomStep={0.1}
      >
        <div
          aria-label={t.mermaidAriaLabel}
          className={cn(
            "flex justify-center",
            fullscreen ? "size-full items-center" : null
          )}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: "Required for Mermaid"
          dangerouslySetInnerHTML={svgHtml}
          role="img"
        />
      </PanZoom>
    </div>
  );
};
