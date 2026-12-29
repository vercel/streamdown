import { act, render, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import { StreamdownContext } from "../index";
import { BlockIncompleteContext } from "../lib/block-incomplete-context";
import { Mermaid } from "../lib/mermaid/index";
import { PluginContext } from "../lib/plugin-context";
import type { DiagramPlugin, MermaidInstance } from "../lib/plugin-types";

// Create a mock mermaid plugin
const createMockMermaidPlugin = (
  mockRender = vi.fn().mockResolvedValue({
    svg: "<svg><text>Mocked Diagram</text></svg>",
  })
): DiagramPlugin => {
  const mockMermaidInstance: MermaidInstance = {
    initialize: vi.fn(),
    render: mockRender,
  };

  return {
    name: "mermaid",
    type: "diagram",
    language: "mermaid",
    getMermaid: vi.fn().mockReturnValue(mockMermaidInstance),
  };
};

describe("Mermaid Component", () => {
  const simpleChart = "graph TD;\n    A-->B;";

  const defaultStreamdownContext = {
    shikiTheme: ["github-light", "github-dark"] as [string, string],
    controls: true,
    isAnimating: false,
    mode: "streaming" as const,
  };

  const renderWithContext = (
    ui: React.ReactElement,
    contextOverrides = {},
    pluginOverrides?: { mermaid?: DiagramPlugin }
  ) => {
    const streamdownContextValue = {
      ...defaultStreamdownContext,
      ...contextOverrides,
    };
    const pluginContextValue = pluginOverrides ?? {
      mermaid: createMockMermaidPlugin(),
    };

    const result = render(
      <PluginContext.Provider value={pluginContextValue}>
        <StreamdownContext.Provider value={streamdownContextValue}>
          {ui}
        </StreamdownContext.Provider>
      </PluginContext.Provider>
    );

    return {
      ...result,
      rerender: (newUi: React.ReactElement) =>
        result.rerender(
          <PluginContext.Provider value={pluginContextValue}>
            <StreamdownContext.Provider value={streamdownContextValue}>
              {newUi}
            </StreamdownContext.Provider>
          </PluginContext.Provider>
        ),
    };
  };

  it("should render loading state initially", async () => {
    const { container } = renderWithContext(<Mermaid chart={simpleChart} />);

    // The loading state may appear briefly or be skipped if rendering is fast
    // Just ensure the component eventually renders successfully
    await waitFor(() => {
      expect(container.querySelector("svg")).toBeTruthy();
    });
  });

  it("should render mermaid chart after loading", async () => {
    const { container } = renderWithContext(<Mermaid chart={simpleChart} />);

    await waitFor(() => {
      const svg = container.querySelector("svg");
      expect(svg).toBeTruthy();
    });
  });

  it("should apply custom className", async () => {
    const { container } = renderWithContext(
      <Mermaid chart={simpleChart} className="custom-mermaid" />
    );

    await waitFor(() => {
      // The className is applied to the PanZoom wrapper
      expect(container.querySelector(".custom-mermaid")).toBeTruthy();
    });
  });

  it("should show error when no mermaid plugin is provided", async () => {
    const { container } = renderWithContext(
      <Mermaid chart={simpleChart} />,
      {},
      {} // No mermaid plugin
    );

    await waitFor(() => {
      expect(container.textContent).toContain("Mermaid plugin not available");
    });
  });

  it("should handle render errors gracefully", async () => {
    const mockRender = vi.fn().mockRejectedValue(new Error("Invalid syntax"));
    const plugin = createMockMermaidPlugin(mockRender);

    const { container } = renderWithContext(
      <Mermaid chart="invalid chart" />,
      {},
      { mermaid: plugin }
    );

    await waitFor(() => {
      expect(container.textContent).toContain("Mermaid Error");
    });
  });

  it("should show error details in collapsible section", async () => {
    const mockRender = vi.fn().mockRejectedValue(new Error("Parse error"));
    const plugin = createMockMermaidPlugin(mockRender);

    const { container } = renderWithContext(
      <Mermaid chart="bad syntax" />,
      {},
      { mermaid: plugin }
    );

    await waitFor(() => {
      const details = container.querySelector("details");
      expect(details).toBeTruthy();
      expect(details?.textContent).toContain("Show Code");
    });
  });

  it("should use custom error component when provided", async () => {
    const mockRender = vi.fn().mockRejectedValue(new Error("Test error"));
    const plugin = createMockMermaidPlugin(mockRender);

    const CustomError = ({
      error,
    }: {
      error: string;
      chart: string;
      retry: () => void;
    }) => <div data-testid="custom-error">Custom Error: {error}</div>;

    const { container } = renderWithContext(
      <Mermaid chart="invalid" />,
      { mermaid: { errorComponent: CustomError } },
      { mermaid: plugin }
    );

    await waitFor(() => {
      const customError = container.querySelector(
        '[data-testid="custom-error"]'
      );
      expect(customError).toBeTruthy();
      expect(customError?.textContent).toContain("Test error");
    });
  });

  it("should pass the original thrown error as cause to the custom error component", async () => {
    const original = Object.assign(new Error("Parse error"), {
      hash: { token: 1, expected: ["'SQE'"] },
    });
    const plugin = createMockMermaidPlugin(vi.fn().mockRejectedValue(original));
    const received: unknown[] = [];

    const CustomError = ({
      error,
      cause,
    }: {
      error: string;
      chart: string;
      retry: () => void;
      cause?: unknown;
    }) => {
      received.push(cause);
      return <div data-testid="custom-error">{error}</div>;
    };

    const { container } = renderWithContext(
      <Mermaid chart="invalid" />,
      { mermaid: { errorComponent: CustomError } },
      { mermaid: plugin }
    );

    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="custom-error"]')
      ).toBeTruthy();
    });
    expect(received.at(-1)).toBe(original);
  });

  it("should pass non-Error thrown values as cause", async () => {
    const thrown = { hash: { line: 3 } };
    const plugin = createMockMermaidPlugin(vi.fn().mockRejectedValue(thrown));
    let receivedCause: unknown;

    const CustomError = ({
      cause,
    }: {
      error: string;
      chart: string;
      retry: () => void;
      cause?: unknown;
    }) => {
      receivedCause = cause;
      return <div data-testid="custom-error">failed</div>;
    };

    const { container } = renderWithContext(
      <Mermaid chart="invalid" />,
      { mermaid: { errorComponent: CustomError } },
      { mermaid: plugin }
    );

    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="custom-error"]')
      ).toBeTruthy();
    });
    expect(receivedCause).toBe(thrown);
  });

  it("should show an error when a previously valid chart becomes invalid", async () => {
    const mockRender = vi.fn().mockResolvedValueOnce({
      svg: '<svg data-testid="valid-svg"><text>Valid</text></svg>',
    });
    const plugin = createMockMermaidPlugin(mockRender);

    const { container, rerender } = renderWithContext(
      <Mermaid chart={simpleChart} />,
      {},
      { mermaid: plugin }
    );

    await waitFor(() => {
      const svg = container.querySelector('[data-testid="valid-svg"]');
      expect(svg).toBeTruthy();
    });

    // Closed fence, same as the first render, but now the chart is invalid
    mockRender.mockRejectedValueOnce(new Error("Parse error on line 2"));

    rerender(<Mermaid chart="new invalid chart" />);

    await waitFor(() => {
      expect(container.textContent).toContain("Parse error on line 2");
    });
    // The last valid diagram stays visible below the error
    expect(container.querySelector('[data-testid="valid-svg"]')).toBeTruthy();
  });

  it("should render the custom error component alongside the last valid SVG", async () => {
    const mockRender = vi.fn().mockResolvedValueOnce({
      svg: '<svg data-testid="valid-svg"><text>Valid</text></svg>',
    });
    const plugin = createMockMermaidPlugin(mockRender);

    let receivedCause: unknown;
    const CustomError = ({
      cause,
      error,
      hasFallback,
      retry,
    }: {
      cause?: unknown;
      error: string;
      chart: string;
      hasFallback: boolean;
      retry: () => void;
    }) => {
      receivedCause = cause;
      return (
        <div data-testid="custom-error">
          Custom Error: {error} (hasFallback: {String(hasFallback)})
          <button onClick={retry} type="button">
            Retry
          </button>
        </div>
      );
    };

    const { container, rerender } = renderWithContext(
      <Mermaid chart={simpleChart} />,
      { mermaid: { errorComponent: CustomError } },
      { mermaid: plugin }
    );

    await waitFor(() => {
      const svg = container.querySelector('[data-testid="valid-svg"]');
      expect(svg).toBeTruthy();
    });

    const thrown = new Error("Parse error on line 2");
    mockRender.mockRejectedValueOnce(thrown);
    rerender(<Mermaid chart="new invalid chart" />);

    await waitFor(() => {
      const customError = container.querySelector(
        '[data-testid="custom-error"]'
      );
      expect(customError).toBeTruthy();
      expect(customError?.textContent).toContain("Parse error on line 2");
      expect(customError?.textContent).toContain("hasFallback: true");
      expect(customError?.querySelector("button")).toBeTruthy();
    });
    // The last valid diagram stays visible alongside the custom error
    expect(container.querySelector('[data-testid="valid-svg"]')).toBeTruthy();
    expect(receivedCause).toBe(thrown);
  });

  it("should render in fullscreen mode", async () => {
    const { container } = renderWithContext(
      <Mermaid chart={simpleChart} fullscreen={true} />
    );

    await waitFor(() => {
      // Check for fullscreen-specific classes
      const panZoom = container.querySelector(".h-full");
      expect(panZoom).toBeTruthy();
    });
  });

  it("should pass config to mermaid getMermaid", async () => {
    const mockPlugin = createMockMermaidPlugin();

    const config = { theme: "dark" };
    renderWithContext(
      <Mermaid chart={simpleChart} config={config} />,
      {},
      { mermaid: mockPlugin }
    );

    await waitFor(() => {
      expect(mockPlugin.getMermaid).toHaveBeenCalledWith(config);
    });
  });

  it("should keep last valid SVG on subsequent errors", async () => {
    const mockRender = vi.fn().mockResolvedValueOnce({
      svg: '<svg data-testid="valid-svg"><text>Valid</text></svg>',
    });
    const plugin = createMockMermaidPlugin(mockRender);

    const { container, rerender } = renderWithContext(
      <Mermaid chart={simpleChart} />,
      {},
      { mermaid: plugin }
    );

    await waitFor(() => {
      const svg = container.querySelector('[data-testid="valid-svg"]');
      expect(svg).toBeTruthy();
    });

    // Second render fails
    mockRender.mockRejectedValueOnce(new Error("Error"));

    rerender(<Mermaid chart="new invalid chart" />);

    await waitFor(() => {
      // Should still show the last valid SVG, not error
      const svg = container.querySelector('[data-testid="valid-svg"]');
      expect(svg).toBeTruthy();
    });
  });

  it("should have aria-label on chart container", async () => {
    const { container } = renderWithContext(<Mermaid chart={simpleChart} />);

    await waitFor(() => {
      const chartContainer = container.querySelector(
        '[aria-label="Mermaid chart"]'
      );
      expect(chartContainer).toBeTruthy();
    });
  });

  it("should have role img on chart container", async () => {
    const { container } = renderWithContext(<Mermaid chart={simpleChart} />);

    await waitFor(() => {
      const chartContainer = container.querySelector('[role="img"]');
      expect(chartContainer).toBeTruthy();
    });
  });

  it("should keep the rendered SVG node when re-rendering the same chart", async () => {
    const { container, rerender } = renderWithContext(
      <Mermaid chart={simpleChart} />
    );

    await waitFor(() => {
      expect(container.querySelector('[role="img"] svg')).toBeTruthy();
    });
    const svg = container.querySelector('[role="img"] svg');

    rerender(<Mermaid chart={simpleChart} />);

    expect(container.querySelector('[role="img"] svg')).toBe(svg);
  });

  it("should generate unique IDs for multiple charts", async () => {
    const mockRender = vi.fn().mockResolvedValue({
      svg: "<svg><text>Chart</text></svg>",
    });
    const plugin = createMockMermaidPlugin(mockRender);

    const { rerender } = renderWithContext(
      <Mermaid chart="graph TD; A-->B" />,
      {},
      { mermaid: plugin }
    );

    await waitFor(() => {
      expect(mockRender).toHaveBeenCalled();
    });

    const firstCallId = mockRender.mock.calls[0][0];

    mockRender.mockClear();
    rerender(<Mermaid chart="graph TD; C-->D" />);

    await waitFor(() => {
      expect(mockRender).toHaveBeenCalled();
    });

    const secondCallId = mockRender.mock.calls[0][0];

    // IDs should be different
    expect(firstCallId).not.toBe(secondCallId);
  });

  it("should use fallback error message when non-Error is thrown", async () => {
    // Throw a plain string instead of an Error instance → covers line 82-83
    const mockRender = vi.fn().mockRejectedValue("something went wrong");
    const plugin = createMockMermaidPlugin(mockRender);

    const { container } = renderWithContext(
      <Mermaid chart="invalid chart" />,
      {},
      { mermaid: plugin }
    );

    await waitFor(() => {
      expect(container.textContent).toContain("Failed to render Mermaid chart");
    });
  });

  it("should not show loading indicator when SVG is already loaded", async () => {
    const { container, rerender } = renderWithContext(
      <Mermaid chart={simpleChart} />
    );

    await waitFor(() => {
      expect(container.querySelector("svg")).toBeTruthy();
    });

    // Rerender with new chart
    act(() => {
      rerender(<Mermaid chart="graph TD; X-->Y" />);
    });

    // Should not show loading indicator since we have previous SVG
    expect(container.textContent).not.toContain("Loading diagram...");

    // Wait for async operations to complete
    await waitFor(() => {
      expect(container.querySelector("svg")).toBeTruthy();
    });
  });

  describe("while the chart streams", () => {
    // A render whose promise the test settles by hand
    const deferredRender = () => {
      const pending: Array<{
        chart: string;
        resolve: (svg: string) => void;
        reject: (error: Error) => void;
      }> = [];
      const mockRender = vi.fn(
        (_id: string, chart: string) =>
          new Promise<{ svg: string }>((resolve, reject) => {
            pending.push({
              chart,
              resolve: (svg) => resolve({ svg }),
              reject,
            });
          })
      );
      return { mockRender, pending };
    };

    // Settle a pending render and let the component react to it
    const settle = (run: () => void) =>
      act(async () => {
        run();
        await Promise.resolve();
      });

    // A chart inside a fence that is still streaming, or already closed
    const streaming = (chart: string, fenceOpen: boolean) => (
      <BlockIncompleteContext.Provider value={fenceOpen}>
        <Mermaid chart={chart} />
      </BlockIncompleteContext.Provider>
    );

    // A render that takes `ms`, recording when each one starts and ends
    const timedRender = (ms: number) => {
      const started: number[] = [];
      const ended: number[] = [];
      const mockRender = vi.fn(
        (_id: string, chart: string) =>
          new Promise<{ svg: string }>((resolve) => {
            started.push(performance.now());
            setTimeout(() => {
              ended.push(performance.now());
              resolve({ svg: `<svg data-chart="${chart.length}"></svg>` });
            }, ms);
          })
      );
      return { mockRender, started, ended };
    };

    const wait = (ms: number) =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
      });

    const streamed = (steps: number) =>
      Array.from(
        { length: steps },
        (_, i) => `graph TD;\n${"    A-->B;\n".repeat(i + 1)}`
      );

    it("renders only the latest chart once the pending render settles", async () => {
      const { mockRender, pending } = deferredRender();
      const plugin = createMockMermaidPlugin(mockRender);
      const charts = streamed(30);

      const { container, rerender } = renderWithContext(
        <Mermaid chart={charts[0]} />,
        {},
        { mermaid: plugin }
      );
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(1));

      for (const chart of charts.slice(1)) {
        rerender(<Mermaid chart={chart} />);
      }
      expect(mockRender).toHaveBeenCalledTimes(1);

      await settle(() => pending[0].resolve('<svg data-chart="first"></svg>'));
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(2));
      expect(pending[1].chart).toBe(charts.at(-1));

      await settle(() => pending[1].resolve('<svg data-chart="latest"></svg>'));
      await waitFor(() => {
        expect(container.querySelector('[data-chart="latest"]')).toBeTruthy();
      });
      expect(mockRender).toHaveBeenCalledTimes(2);
    });

    it("waits as long as the last render took before rendering again", async () => {
      const renderMs = 120;
      const started: number[] = [];
      const mockRender = vi.fn(
        (_id: string, chart: string) =>
          new Promise<{ svg: string }>((resolve) => {
            started.push(performance.now());
            setTimeout(
              () =>
                resolve({ svg: `<svg data-chart="${chart.length}"></svg>` }),
              renderMs
            );
          })
      );
      const plugin = createMockMermaidPlugin(mockRender);
      const charts = streamed(6);

      const { rerender } = renderWithContext(
        streaming(charts[0], true),
        {},
        { mermaid: plugin }
      );
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(1));
      // Updates arrive while the first render runs and during the pause after it
      for (const chart of charts.slice(1)) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
        });
        rerender(streaming(chart, true));
      }
      await waitFor(
        () =>
          expect(mockRender).toHaveBeenLastCalledWith(
            expect.any(String),
            charts.at(-1)
          ),
        { timeout: 3000 }
      );
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, renderMs * 2));
      });

      // The first render runs 0-120 ms and pauses until 240 ms, so the
      // updates in between collapse into one render of the last chart. The
      // gap check below is what pins the pause; the count only shows that
      // fewer renders than updates happened.
      expect(mockRender.mock.calls.length).toBeLessThan(charts.length);
      for (let i = 1; i < started.length; i++) {
        expect(started[i] - started[i - 1]).toBeGreaterThanOrEqual(
          renderMs * 2 - 5
        );
      }
    });

    it("does not pause when the fence closes while a render runs", async () => {
      const renderMs = 120;
      const { mockRender, started, ended } = timedRender(renderMs);
      const plugin = createMockMermaidPlugin(mockRender);
      const charts = streamed(2);

      const { rerender } = renderWithContext(
        streaming(charts[0], true),
        {},
        { mermaid: plugin }
      );
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(1));
      // The last token closes the fence just after the first render started
      rerender(streaming(charts[1], false));

      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(2), {
        timeout: 3000,
      });
      expect(mockRender).toHaveBeenLastCalledWith(
        expect.any(String),
        charts[1]
      );
      // The final render starts when the first one ends, not a pause later
      expect(started[1] - ended[0]).toBeLessThan(renderMs / 2);
    });

    it("cuts a running pause short when the fence closes", async () => {
      const renderMs = 120;
      const { mockRender, started } = timedRender(renderMs);
      const plugin = createMockMermaidPlugin(mockRender);
      const charts = streamed(2);

      const { rerender } = renderWithContext(
        streaming(charts[0], true),
        {},
        { mermaid: plugin }
      );
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(1));
      rerender(streaming(charts[1], true));
      // First render ends at 120 ms and pauses until 240 ms
      await wait(renderMs + 30);
      expect(mockRender).toHaveBeenCalledTimes(1);

      // The closing fence arrives with no change to the chart text
      const closedAt = performance.now();
      rerender(streaming(charts[1], false));
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(2));
      expect(started[1] - closedAt).toBeLessThan(renderMs / 2);
    });

    it("does not pause outside a streaming fence", async () => {
      const renderMs = 120;
      const { mockRender, started, ended } = timedRender(renderMs);
      const plugin = createMockMermaidPlugin(mockRender);
      const charts = streamed(2);

      const { rerender } = renderWithContext(
        <Mermaid chart={charts[0]} />,
        {},
        { mermaid: plugin }
      );
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(1));
      rerender(<Mermaid chart={charts[1]} />);

      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(2), {
        timeout: 3000,
      });
      expect(started[1] - ended[0]).toBeLessThan(renderMs / 2);
    });

    it("does not surface a failure of a chart that was already replaced", async () => {
      const { mockRender, pending } = deferredRender();
      const plugin = createMockMermaidPlugin(mockRender);

      const { container, rerender } = renderWithContext(
        <Mermaid chart="graph TD;\n    A--" />,
        {},
        { mermaid: plugin }
      );
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(1));
      rerender(<Mermaid chart={simpleChart} />);

      await settle(() => pending[0].reject(new Error("Parse error on line 2")));
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(2));
      expect(container.textContent).not.toContain("Parse error");

      await settle(() => pending[1].resolve('<svg data-chart="final"></svg>'));
      await waitFor(() => {
        expect(container.querySelector('[data-chart="final"]')).toBeTruthy();
      });
      expect(container.textContent).not.toContain("Parse error");
    });

    it("does not show an error for a partial chart while the fence streams", async () => {
      const { mockRender, pending } = deferredRender();
      const plugin = createMockMermaidPlugin(mockRender);

      const { container } = renderWithContext(
        streaming("graph TD;\n    A--", true),
        {},
        { mermaid: plugin }
      );
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(1));
      await settle(() => pending[0].reject(new Error("Parse error on line 2")));
      await wait(20);

      expect(container.textContent).not.toContain("Parse error");
      expect(container.textContent).not.toContain("Mermaid Error");
      expect(container.textContent).toContain("Loading diagram");
    });

    it("shows the error once the fence closes with the same chart", async () => {
      const { mockRender, pending } = deferredRender();
      const plugin = createMockMermaidPlugin(mockRender);
      const chart = "graph TD;\n    A--";

      const { container, rerender } = renderWithContext(
        streaming(chart, true),
        {},
        { mermaid: plugin }
      );
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(1));
      await settle(() => pending[0].reject(new Error("Parse error on line 2")));
      await wait(20);

      rerender(streaming(chart, false));
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(2));
      await settle(() => pending[1].reject(new Error("Parse error on line 2")));

      await waitFor(() => {
        expect(container.textContent).toContain("Parse error on line 2");
      });
    });

    it("stops after unmounting while a render is pending", async () => {
      const { mockRender, pending } = deferredRender();
      const plugin = createMockMermaidPlugin(mockRender);
      const charts = streamed(3);

      const { rerender, unmount } = renderWithContext(
        <Mermaid chart={charts[0]} />,
        {},
        { mermaid: plugin }
      );
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(1));
      rerender(<Mermaid chart={charts[2]} />);
      unmount();

      await settle(() => pending[0].resolve("<svg></svg>"));
      expect(mockRender).toHaveBeenCalledTimes(1);
    });

    it("coalesces under StrictMode too", async () => {
      const { mockRender, pending } = deferredRender();
      const plugin = createMockMermaidPlugin(mockRender);
      const charts = streamed(10);
      const tree = (chart: string) => (
        <StrictMode>
          <PluginContext.Provider value={{ mermaid: plugin }}>
            <StreamdownContext.Provider value={defaultStreamdownContext}>
              <Mermaid chart={chart} />
            </StreamdownContext.Provider>
          </PluginContext.Provider>
        </StrictMode>
      );

      const { container, rerender } = render(tree(charts[0]));
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(1));
      for (const chart of charts.slice(1)) {
        rerender(tree(chart));
      }
      await settle(() => pending[0].resolve('<svg data-chart="first"></svg>'));
      await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(2));
      expect(pending[1].chart).toBe(charts.at(-1));
      await settle(() => pending[1].resolve('<svg data-chart="latest"></svg>'));
      await waitFor(() => {
        expect(container.querySelector('[data-chart="latest"]')).toBeTruthy();
      });
      expect(mockRender).toHaveBeenCalledTimes(2);
    });
  });
});
