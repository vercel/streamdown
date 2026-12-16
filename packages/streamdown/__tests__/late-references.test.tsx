import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Block, type BlockProps, Streamdown } from "../index";

const code = "~~~ts\nconst answer = 42;\n~~~";
const table = "| Item |\n| --- |\n| Apple |";
const prefix = ["\nRead [more][doc].", code, table, "Some text.", code].join(
  "\n\n"
);
const footnote = "\n\nFirst[^a], second[^b].\n\n[^a]: One.\n\n[^b]: Two.";
const link = "\n\n[doc]: https://example.com/docs";

describe("late reference definitions", () => {
  it.each([
    ["footnote", footnote],
    ["link", link],
  ])("keeps earlier code and table nodes for a late %s", (_, suffix) => {
    const message = (text: string) => (
      <Streamdown linkSafety={{ enabled: false }}>{text}</Streamdown>
    );
    const { container, rerender } = render(message(prefix));
    const codeBlocks = () =>
      container.querySelectorAll('[data-streamdown="code-block"]');
    const tableBox = () => container.querySelector("table")?.parentElement;
    const before = codeBlocks();
    const box = tableBox();
    expect(before).toHaveLength(2);
    expect(box).toBeTruthy();
    if (box) {
      box.scrollTop = 120;
    }

    rerender(message(prefix + suffix));

    if (suffix === footnote) {
      const refs = container.querySelectorAll("sup");
      expect(Array.from(refs, (el) => el.textContent)).toEqual(["1", "2"]);
      expect(
        container.querySelector("[data-footnotes]")?.textContent
      ).toContain("Two.");
    } else {
      expect(container.querySelector("a")?.getAttribute("href")).toBe(
        "https://example.com/docs"
      );
    }
    expect(codeBlocks()[0]).toBe(before[0]);
    expect(codeBlocks()[1]).toBe(before[1]);
    expect(tableBox()).toBe(box);
    expect(tableBox()?.scrollTop).toBe(120);
  });

  it("skips unchanged content when a root attribute changes", () => {
    const transform = vi.fn(() => undefined);
    const plugins = [() => transform];
    const message = (className: string) => (
      <Streamdown className={className} rehypePlugins={plugins}>
        {prefix + link}
      </Streamdown>
    );
    const { rerender } = render(message("before"));
    expect(transform).toHaveBeenCalled();
    transform.mockClear();
    rerender(message("after"));
    expect(transform).not.toHaveBeenCalled();
  });

  it("lets a custom BlockComponent edit a definition after its reference", () => {
    const Forward = (props: BlockProps) => (
      <Block {...props} content={props.content.replace("/docs", "/guide")} />
    );
    const { container } = render(
      <Streamdown BlockComponent={Forward} linkSafety={{ enabled: false }}>
        {prefix + link}
      </Streamdown>
    );
    expect(container.querySelector("a")?.getAttribute("href")).toBe(
      "https://example.com/guide"
    );
  });
});
