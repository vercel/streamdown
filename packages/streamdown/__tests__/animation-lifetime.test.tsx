import { act, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Streamdown } from "../index";

afterEach(() => vi.restoreAllMocks());

describe("animation history after clearing content", () => {
  it("restarts the opening batch at delay 0 with a custom backlog cap after a drain", async () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const config = { duration: 250, maxBacklogMs: 60, stagger: 40 };
    const batch = "Alpha beta gamma delta epsilon zeta eta theta";
    const message = (text: string, streaming: boolean) => (
      <StrictMode>
        <Streamdown animated={config} isAnimating={streaming}>
          {text}
        </Streamdown>
      </StrictMode>
    );
    const { container, rerender } = render(message(batch, true));
    const read = () => [
      ...container.querySelectorAll<HTMLElement>("[data-sd-animate]"),
    ];
    const delays = () =>
      read().map((word) =>
        Number.parseFloat(word.style.getPropertyValue("--sd-delay") || "0")
      );

    const first = delays();
    expect(first).toHaveLength(8);
    expect(first[0]).toBe(0);
    // Eight words at 40ms would end at 280ms; the custom cap compresses it.
    expect(Math.max(...first)).toBe(60);

    // Stop streaming: a pending fade holds the words until it settles.
    let finish: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    Object.defineProperty(container.firstElementChild, "getAnimations", {
      value: () => [
        {
          animationName: "sd-fadeIn",
          playState: "running",
          effect: { getComputedTiming: () => ({ endTime: 500 }) },
          finished,
        },
      ],
    });
    now += 1200;
    await act(() => rerender(message(batch, false)));
    expect(read()).toHaveLength(8);
    await act(async () => finish());
    expect(read()).toHaveLength(0);

    // Clear the message, then stream it again from the beginning.
    await act(() => rerender(message("", false)));
    now += 100;
    await act(() => rerender(message(batch, true)));

    const replay = read();
    expect(replay).toHaveLength(8);
    for (const word of replay) {
      expect(word.style.getPropertyValue("--sd-duration")).toBe("250ms");
    }
    // The reset timeline starts over (delay 0) and keeps the custom cap.
    expect(delays()).toEqual(first);
  });

  it.each([
    50, 1000,
  ])("animates the first batch again after clearing at %i ms", async (elapsed) => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const message = (text: string) => (
      <StrictMode>
        <Streamdown animated={{ duration: 250, stagger: 40 }} isAnimating>
          {text}
        </Streamdown>
      </StrictMode>
    );
    const batch = "Alpha beta gamma delta epsilon zeta eta theta";
    const { container, rerender } = render(message(batch));
    now += elapsed;
    await act(() => rerender(message("")));
    await act(() => rerender(message(batch)));
    const words = [
      ...container.querySelectorAll<HTMLElement>("[data-sd-animate]"),
    ];
    expect(words).toHaveLength(8);
    for (const [index, word] of words.entries()) {
      expect(word.style.getPropertyValue("--sd-duration")).toBe("250ms");
      expect(word.style.getPropertyValue("--sd-delay") || "0ms").toBe(
        `${index * 40}ms`
      );
    }
  });
});

describe.each([
  false,
  true,
])("animation lifetime (StrictMode: %s)", (strict) => {
  it("preserves pending and active fades across fast updates, then settles them", async () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const config = { duration: 250, stagger: 100 };
    const message = (text: string) => {
      const content = (
        <Streamdown animated={config} isAnimating>
          {text}
        </Streamdown>
      );
      return strict ? <StrictMode>{content}</StrictMode> : content;
    };
    const { container, rerender } = render(message("One two three"));
    const words = [
      ...container.querySelectorAll<HTMLElement>("[data-sd-animate]"),
    ];
    const styles = words.map((word) => word.getAttribute("style"));
    expect(words).toHaveLength(3);

    now += 50;
    await act(() => rerender(message("One two three four")));
    const updated = [
      ...container.querySelectorAll<HTMLElement>("[data-sd-animate]"),
    ];
    for (const [index, word] of words.entries()) {
      expect(updated[index]).toBe(word);
      expect(word.getAttribute("style")).toBe(styles[index]);
    }

    now += 50;
    await act(() => rerender(message("One two three four five")));
    for (const [index, word] of words.entries()) {
      expect(word.getAttribute("style")).toBe(styles[index]);
    }

    now = 1600;
    await act(() => rerender(message("One two three four five six")));
    for (const word of words) {
      expect(word.style.getPropertyValue("--sd-duration")).toBe("0ms");
    }
    const last = container.querySelector<HTMLElement>(
      "[data-sd-animate]:last-child"
    );
    expect(last?.textContent?.trim()).toBe("six");
    expect(last?.style.getPropertyValue("--sd-duration")).toBe("250ms");
  });

  it("keeps a partial word's fade while tokens extend that word", async () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const message = (text: string) => {
      const content = (
        <Streamdown animated={{ duration: 250 }} isAnimating>
          {text}
        </Streamdown>
      );
      return strict ? <StrictMode>{content}</StrictMode> : content;
    };
    const { container, rerender } = render(message("Hel"));
    const word = container.querySelector<HTMLElement>("[data-sd-animate]");
    const style = word?.getAttribute("style");
    now += 50;
    await act(() => rerender(message("Hello")));
    expect(container.querySelector("[data-sd-animate]")).toBe(word);
    expect(word?.textContent).toBe("Hello");
    expect(word?.getAttribute("style")).toBe(style);
  });
});
