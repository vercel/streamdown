import { render } from "@testing-library/react";
import type { Root } from "hast";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import rehypeParse from "rehype-parse";
import { unified } from "unified";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AnimateOptions,
  type AnimatePlugin,
  type AnimateTimeline,
  createAnimatePlugin,
  createAnimateTimeline,
  createRenderAnimatePlugin,
} from "../lib/animate";

afterEach(() => vi.restoreAllMocks());

const html =
  "<p>Some <strong>bold words</strong> and a <a href='#'>link</a>.</p><ul><li>item one</li></ul>";

const renderWith = (plugin: AnimatePlugin): string => {
  const processor = unified()
    .use(rehypeParse, { fragment: true })
    .use(plugin.rehypePlugin);
  const tree = processor.runSync(processor.parse(html)) as Root;
  return render(
    toJsxRuntime(tree, { Fragment, jsx, jsxs, ignoreInvalidStyle: true })
  ).container.innerHTML;
};

// Streamdown's plugin hands React style objects, which must render the same
// markup as the CSS strings the exported plugin writes.
describe("createRenderAnimatePlugin", () => {
  it.each<{ name: string; options?: AnimateOptions }>([
    { name: "the defaults" },
    {
      name: "a cubic-bezier easing",
      options: { easing: "cubic-bezier(0.4, 0, 0.2, 1)" },
    },
    {
      name: "an easing with outer whitespace",
      options: { easing: " ease-in " },
    },
    {
      name: "an easing with a declaration break",
      options: { easing: "ease;color:red" },
    },
    { name: "an empty easing", options: { easing: "" } },
    {
      name: "character splitting",
      options: { sep: "char", animation: "blurIn" },
    },
  ])("renders $name like the exported plugin", ({ options }) => {
    expect(renderWith(createRenderAnimatePlugin(options))).toBe(
      renderWith(createAnimatePlugin(options))
    );
  });
});

// Render one streaming tick exactly like Streamdown does: the plugin runs as a
// rehype pass, then commits its timings (Block) before the pass commits its
// timeline horizon (the root component).
const streamTick = (
  plugin: AnimatePlugin,
  timeline: AnimateTimeline,
  content: string
): HTMLElement => {
  timeline.beginPass(timeline.now());
  const processor = unified()
    .use(rehypeParse, { fragment: true })
    .use(plugin.rehypePlugin);
  const tree = processor.runSync(processor.parse(content)) as Root;
  const { container } = render(
    toJsxRuntime(tree, { Fragment, jsx, jsxs, ignoreInvalidStyle: true })
  );
  plugin.commit();
  timeline.commitPass();
  return container;
};

const wordSpans = (container: HTMLElement): HTMLElement[] => [
  ...container.querySelectorAll<HTMLElement>("[data-sd-animate]"),
];

const durationOf = (span: HTMLElement): string =>
  span.style.getPropertyValue("--sd-duration");

const delayOf = (span: HTMLElement): number =>
  Number.parseFloat(span.style.getPropertyValue("--sd-delay") || "0");

describe("createRenderAnimatePlugin across streaming ticks", () => {
  it("matches the CSS-string plugin while preserving in-flight, new, and settled timings", () => {
    const options = { duration: 250, stagger: 40 };
    const ticks = [
      { content: "<p>Alpha beta</p>", now: 1000 },
      // 50ms later a third word arrives; the first two fades are still running.
      { content: "<p>Alpha beta gamma</p>", now: 1050 },
      // Past the first batch's end: those fades settled, gamma is still in flight.
      { content: "<p>Alpha beta gamma delta</p>", now: 1300 },
    ];
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const runTicks = (
      createPlugin: (timeline: AnimateTimeline) => AnimatePlugin
    ): HTMLElement[] => {
      const timeline = createAnimateTimeline();
      const plugin = createPlugin(timeline);
      return ticks.map((tick) => {
        now = tick.now;
        return streamTick(plugin, timeline, tick.content);
      });
    };

    const css = runTicks((timeline) =>
      createAnimatePlugin({ ...options, timeline })
    );
    const objects = runTicks((timeline) =>
      createRenderAnimatePlugin({ ...options, timeline })
    );
    expect(objects.map((container) => container.innerHTML)).toEqual(
      css.map((container) => container.innerHTML)
    );

    const first = wordSpans(objects[0]);
    expect(first.map((span) => span.textContent)).toEqual(["Alpha ", "beta"]);
    expect(first.map(durationOf)).toEqual(["250ms", "250ms"]);

    const second = wordSpans(objects[1]);
    expect(second.map((span) => span.textContent)).toEqual([
      "Alpha ",
      "beta ",
      "gamma",
    ]);
    // In-flight words keep the exact CSS timing they were painted with.
    expect(second[0]?.getAttribute("style")).toBe(
      first[0]?.getAttribute("style")
    );
    expect(second[1]?.getAttribute("style")).toBe(
      first[1]?.getAttribute("style")
    );
    // The arriving word continues the timeline after the original batch.
    expect(durationOf(second[2])).toBe("250ms");
    expect(delayOf(second[2])).toBe(30);

    const third = wordSpans(objects[2]);
    expect(third.map((span) => span.textContent)).toEqual([
      "Alpha ",
      "beta ",
      "gamma ",
      "delta",
    ]);
    // Settled words stop animating...
    expect(durationOf(third[0])).toBe("0ms");
    expect(durationOf(third[1])).toBe("0ms");
    // ...while gamma is still mid-fade and keeps its original timing.
    expect(third[2]?.getAttribute("style")).toBe(
      second[2]?.getAttribute("style")
    );
    expect(durationOf(third[2])).toBe("250ms");
    expect(delayOf(third[2])).toBe(30);
    // The newest word fades in from the current clock.
    expect(durationOf(third[3])).toBe("250ms");
    expect(delayOf(third[3])).toBe(0);
  });
});
