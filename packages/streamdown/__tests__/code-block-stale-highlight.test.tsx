import { act, render } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { StreamdownContext } from "../index";
import { HighlightedCodeBlockBody } from "../lib/code-block/highlighted-body";
import { PluginContext } from "../lib/plugin-context";
import type { HighlightOptions, HighlightResult } from "../lib/plugin-types";
import { defaultShikiTheme } from "../lib/streamdown-context";

const resultFor = (content: string, color: string): HighlightResult => ({
  bg: "transparent",
  fg: "inherit",
  tokens: content.split("\n").map((line) => [{ content: line, color }]),
});

describe("HighlightedCodeBlockBody", () => {
  const setup = () => {
    const callbacks = new Map<string, (result: HighlightResult) => void>();
    const highlight = vi.fn(
      (
        options: HighlightOptions,
        callback?: (result: HighlightResult) => void
      ) => {
        if (callback) {
          callbacks.set(options.code, callback);
        }
        return null;
      }
    );
    const codePlugin = {
      name: "shiki" as const,
      type: "code-highlighter" as const,
      highlight,
      supportsLanguage: () => true,
      getSupportedLanguages: () => [],
      getThemes: () => ["github-light", "github-dark"],
    };

    const renderBody = (
      code: string,
      isIncomplete: boolean,
      isAnimating = true
    ) => (
      <PluginContext.Provider value={{ code: codePlugin as never }}>
        <StreamdownContext.Provider
          value={{
            codeBlockMaxHeight: 400,
            shikiTheme: defaultShikiTheme,
            controls: true,
            isAnimating,
            lineNumbers: true,
            mode: "streaming",
            tableMaxHeight: 300,
          }}
        >
          <HighlightedCodeBlockBody
            code={code}
            isIncomplete={isIncomplete}
            language="javascript"
            raw={resultFor(code, "inherit")}
          />
        </StreamdownContext.Provider>
      </PluginContext.Provider>
    );

    return { callbacks, highlight, renderBody };
  };

  it("shows new text while the first highlight is pending", () => {
    const { renderBody } = setup();
    const { container, rerender } = render(renderBody("const", true));
    rerender(renderBody("const a = 1;", true));
    expect(container.textContent).toBe("const a = 1;");
  });

  it("preserves highlighted tokens as more code streams in", async () => {
    const { callbacks, renderBody } = setup();
    const { container, rerender } = render(renderBody("const a", true));
    act(() => callbacks.get("const a")?.(resultFor("const a", "#00ff00")));
    const first = container.querySelector("code span span") as HTMLElement;

    await act(() => rerender(renderBody("const a = 1;\nreturn a;", true)));
    const rows = container.querySelectorAll("code > span");
    expect(Array.from(rows, (row) => row.textContent)).toEqual([
      "const a = 1;",
      "return a;",
    ]);
    expect(container.querySelector("code span span")).toBe(first);
    expect(first.style.getPropertyValue("--sdm-c")).toBe("#00ff00");

    rerender(renderBody("return b;", false));
    expect(container.textContent).toBe("return b;");
  });

  it.each([true, false])("keeps new rows as isAnimating becomes %s", (on) => {
    const { callbacks, highlight, renderBody } = setup();
    const { container, rerender } = render(renderBody("const a", true, !on));
    act(() => callbacks.get("const a")?.(resultFor("const a", "#00ff00")));

    const next = "const a\nconst b";
    const rows = () => container.querySelectorAll("code > span");
    rerender(renderBody(next, true, on));
    expect(rows()).toHaveLength(2);

    // A second render before the callback must not bring back the old rows.
    rerender(renderBody(next, true, on));
    expect(Array.from(rows(), (row) => row.textContent)).toEqual([
      "const a",
      "const b",
    ]);
    expect(highlight).toHaveBeenCalledTimes(2);

    act(() => callbacks.get(next)?.(resultFor(next, "#00ff00")));
    const token = rows()[1].firstElementChild as HTMLElement;
    expect(token.style.getPropertyValue("--sdm-c")).toBe("#00ff00");
  });

  it("does not insert an unstyled suffix when highlighting resolves immediately", async () => {
    const { highlight, renderBody } = setup();
    highlight.mockImplementation(({ code }, callback) => {
      queueMicrotask(() => callback?.(resultFor(code, "#00ff00")));
      return null;
    });
    const { container, rerender } = render(renderBody("const", true));
    await act(() => Promise.resolve());
    const row = container.querySelector("code > span") as HTMLElement;
    const changes = vi.fn();
    const observer = new MutationObserver(changes);
    observer.observe(row, { childList: true });
    await act(() => rerender(renderBody("const a", true)));
    observer.disconnect();
    expect(row.textContent).toBe("const a");
    expect(changes).not.toHaveBeenCalled();
  });

  it("commits the current code immediately without a plugin", () => {
    const host = document.createElement("div");
    const seen: string[] = [];
    const Preview = ({ code }: { code: string }) => {
      useLayoutEffect(() => {
        seen.push(host.textContent ?? "");
      });
      return (
        <HighlightedCodeBlockBody
          code={code}
          language="javascript"
          raw={resultFor(code, "inherit")}
        />
      );
    };
    const { rerender } = render(<Preview code="const" />, { container: host });
    rerender(<Preview code="const a" />);
    expect(seen).toEqual(["const", "const a"]);
  });

  it("passes isIncomplete and ignores results for code it moved past", () => {
    const { callbacks, highlight, renderBody } = setup();
    const { container, rerender } = render(renderBody("const a", true));
    rerender(renderBody("const a = 1;", false));

    expect(
      highlight.mock.calls.map(([options]) => options.isIncomplete)
    ).toEqual([true, false]);

    const token = () =>
      container.querySelector(
        '[data-streamdown="code-block-body"] code > span > span'
      ) as HTMLElement;

    act(() => {
      callbacks.get("const a = 1;")?.(resultFor("const a = 1;", "#00ff00"));
    });
    // The older request finishing last must not overwrite the newer result
    act(() => {
      callbacks.get("const a")?.(resultFor("const a", "#ff0000"));
    });

    expect(token().textContent).toBe("const a = 1;");
    expect(token().style.getPropertyValue("--sdm-c")).toBe("#00ff00");
  });
});
