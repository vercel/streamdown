/**
 * React-level coverage for animating non-text elements (list markers,
 * task-list checkboxes, images, horizontal rules).
 *
 * The animate plugin emits these as HAST properties with a *string* style.
 * These tests confirm react-markdown converts that string into real DOM
 * attributes / CSS custom properties through the memo'd components — something
 * the plugin-level (rehype string) tests in animate.test.ts can't verify.
 */

import { act, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Streamdown } from "../index";

afterEach(() => vi.restoreAllMocks());

const animated = {
  animation: "fadeIn" as const,
  duration: 500,
  easing: "ease",
};

const renderAnimated = async (markdown: string) => {
  const result = render(
    <Streamdown animated={animated} isAnimating={true}>
      {markdown}
    </Streamdown>
  );
  await act(() => Promise.resolve());
  return result;
};

describe("void element animation (React render)", () => {
  it("stamps the marker timing onto a list item", async () => {
    const { container } = await renderAnimated("- First item\n");
    const li = container.querySelector('[data-streamdown="list-item"]');
    expect(li).not.toBeNull();
    expect(li?.getAttribute("data-sd-animate-marker")).not.toBeNull();
    const style = li?.getAttribute("style") ?? "";
    expect(style).toContain("--sd-marker-duration");
    expect(style).toContain("--sd-marker-easing");
  });

  it("animates a task-list checkbox", async () => {
    const { container } = await renderAnimated("- [ ] A task item\n");
    const input = container.querySelector('input[type="checkbox"]');
    expect(input).not.toBeNull();
    expect(input?.getAttribute("data-sd-animate")).not.toBeNull();
    expect(input?.getAttribute("style") ?? "").toContain("--sd-animation");
  });

  it("animates an image", async () => {
    const { container } = await renderAnimated(
      "![alt](https://example.com/a.png)\n"
    );
    const img = container.querySelector('[data-streamdown="image"]');
    expect(img).not.toBeNull();
    expect(img?.getAttribute("data-sd-animate")).not.toBeNull();
    expect(img?.getAttribute("style") ?? "").toContain("--sd-animation");
  });

  it("animates a horizontal rule", async () => {
    const { container } = await renderAnimated("Above\n\n---\n\nBelow\n");
    const hr = container.querySelector('[data-streamdown="horizontal-rule"]');
    expect(hr).not.toBeNull();
    expect(hr?.getAttribute("data-sd-animate")).not.toBeNull();
    expect(hr?.getAttribute("style") ?? "").toContain("--sd-animation");
  });
});

interface MockAnimation {
  animationName: string;
  effect: { getComputedTiming: () => { endTime: number } };
  finished: Promise<void>;
  playState: string;
}

// jsdom has no Web Animations API, so the drain reads whatever we install.
function pendingAnimation(): {
  animation: MockAnimation;
  finish: () => void;
} {
  let finish: () => void = () => undefined;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return {
    animation: {
      animationName: "sd-fadeIn",
      playState: "running",
      effect: { getComputedTiming: () => ({ endTime: 500 }) },
      finished,
    },
    finish,
  };
}

const mockAnimations = (
  container: HTMLElement,
  ...animations: MockAnimation[]
): void => {
  Object.defineProperty(
    container.firstElementChild as HTMLElement,
    "getAnimations",
    {
      value: () => animations,
    }
  );
};

const delayOf = (element: HTMLElement | null): number =>
  Number.parseFloat(element?.style.getPropertyValue("--sd-delay") || "0");

interface NestedFenceCase {
  markdown: string;
  name: string;
}

const nestedFences: NestedFenceCase[] = [
  { name: "blockquote", markdown: "> ```js\n> const x = 1\n> ```\n" },
  { name: "list item", markdown: "- ```js\n  const x = 1\n  ```\n" },
];

it("keeps the animated code wrapper when a streamed fence grows", async () => {
  const prefix = "### Code example\n\n```js\nconst x = 1";
  const { container, rerender } = await renderAnimated(prefix);
  const code = container.querySelector('[data-streamdown="code-block"]');
  const wrapper = code?.closest("[data-sd-animate]");
  expect(wrapper).not.toBeNull();
  const style = wrapper?.getAttribute("style");
  expect(style).toContain("--sd-duration: 500ms");
  expect(code?.querySelector("[data-sd-animate]")).toBeNull();

  rerender(
    <Streamdown animated={animated} isAnimating={true}>
      {`${prefix}\nconst y = 2\n\`\`\``}
    </Streamdown>
  );
  await act(() => Promise.resolve());
  expect(container.querySelector('[data-streamdown="code-block"]')).toBe(code);
  expect(code?.closest("[data-sd-animate]")).toBe(wrapper);
  expect(wrapper?.getAttribute("style")).toBe(style);
  expect(code?.textContent).toContain("const y = 2");
});

describe("code block drain", () => {
  const markdown = "### Code example\n\n```js\nconst x = 1\n```\n";

  it("keeps the wrapper animated until the fade finishes, then settles without a remount", async () => {
    const pending = pendingAnimation();
    const message = (streaming: boolean) => (
      <StrictMode>
        <Streamdown animated={{ duration: 250 }} isAnimating={streaming}>
          {markdown}
        </Streamdown>
      </StrictMode>
    );
    const { container, rerender } = render(message(true));
    await act(() => Promise.resolve());

    const code = container.querySelector('[data-streamdown="code-block"]');
    const wrapper = code?.parentElement ?? null;
    expect(wrapper?.getAttribute("data-sd-animate")).not.toBeNull();
    expect(wrapper?.getAttribute("style")).toContain("--sd-duration: 250ms");
    mockAnimations(container, pending.animation);

    await act(() => rerender(message(false)));
    // Draining: the final frame keeps fading, and nothing is swapped out.
    expect(container.querySelector('[data-streamdown="code-block"]')).toBe(
      code
    );
    expect(code?.parentElement).toBe(wrapper);
    expect(wrapper?.getAttribute("data-sd-animate")).not.toBeNull();
    expect(wrapper?.getAttribute("style")).toContain("--sd-duration: 250ms");

    await act(async () => pending.finish());
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(0);
    expect(wrapper?.getAttribute("data-sd-animate")).toBeNull();
    expect(container.querySelector('[data-streamdown="code-block"]')).toBe(
      code
    );
    expect(code?.parentElement).toBe(wrapper);
  });

  it.each(
    nestedFences
  )("animates a fence in a $name on the shared timeline and drains it cleanly", async ({
    markdown,
  }) => {
    vi.spyOn(performance, "now").mockReturnValue(1000);
    const pending = pendingAnimation();
    const message = (text: string, streaming: boolean) => (
      <Streamdown animated={{ duration: 250 }} isAnimating={streaming}>
        {text}
      </Streamdown>
    );
    const content = `${markdown}\nAfter words`;
    const { container, rerender } = render(message(content, true));
    await act(() => Promise.resolve());

    const code = container.querySelector('[data-streamdown="code-block"]');
    const wrapper = code?.parentElement ?? null;
    const style = wrapper?.getAttribute("style");
    expect(style).toContain("--sd-duration: 250ms");
    // The whole fence is a single timeline slot, so it starts the pass and
    // the siblings that follow cascade after it.
    expect(style).toContain("--sd-delay: 0ms");
    expect(code?.querySelector("[data-sd-animate]")).toBeNull();
    const arrived = [
      ...container.querySelectorAll<HTMLElement>("p [data-sd-animate]"),
    ];
    expect(arrived.map((word) => word.textContent).join("")).toBe(
      "After words"
    );
    expect(arrived.map(delayOf)).toEqual([40, 80]);

    mockAnimations(container, pending.animation);
    await act(() => rerender(message(content, false)));
    expect(wrapper?.getAttribute("data-sd-animate")).not.toBeNull();
    expect(wrapper?.getAttribute("style")).toBe(style);
    expect(code?.parentElement).toBe(wrapper);

    await act(async () => pending.finish());
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(0);
    expect(container.querySelector('[data-streamdown="code-block"]')).toBe(
      code
    );
    expect(code?.parentElement).toBe(wrapper);
  });
});
