import { render } from "@testing-library/react";
import type { Root } from "hast";
import { StrictMode } from "react";
import { unified } from "unified";
import { describe, expect, it, vi } from "vitest";
import { Streamdown } from "../index";

describe("streaming lists", () => {
  it("parses only the open item and new items in a growing list", () => {
    const prefix = Array.from(
      { length: 100 },
      (_, i) => `- **Item ${i}**\n`
    ).join("");
    const { container, rerender } = render(
      <Streamdown isAnimating>{`${prefix}- open`}</Streamdown>
    );
    const parse = vi.spyOn(Object.getPrototypeOf(unified), "parse");
    try {
      rerender(
        <Streamdown isAnimating>{`${prefix}- open now\n- more`}</Streamdown>
      );
      expect(container.querySelectorAll("li")).toHaveLength(102);
      expect(container.querySelector("li:last-child")?.textContent).toBe(
        "more"
      );
      expect(parse).toHaveBeenCalledTimes(1);
      expect(parse).toHaveBeenCalledWith("- open now\n- more");
    } finally {
      parse.mockRestore();
    }
  });

  it.each([
    "8. first\n9. **second**\n10. 三\n11. four",
    "0) first\n1) second\n2) third",
    "- first\n- second\n- third\n\n- loose",
    "* first\n* second\n  * nested\n* third",
    "+ first\n+ next\n+ [x] done",
    "- one\n- two\n- [late][ref]\n\n[ref]: /docs",
    "- one\n- two\n- <em>three</em>",
  ])("matches a full render at every step of %j", (markdown) => {
    const view = (text: string) => (
      <StrictMode>
        <Streamdown isAnimating>{text}</Streamdown>
        <Streamdown isAnimating remarkRehypeOptions={{}}>
          {text}
        </Streamdown>
      </StrictMode>
    );
    const { container, rerender } = render(view(""));
    for (let i = 1; i <= markdown.length; i += 1) {
      const text = markdown.slice(0, i);
      rerender(view(text));
      expect(container.children[0].innerHTML, text).toBe(
        container.children[1].innerHTML
      );
    }
  });

  it("discards the prefix after an edit", () => {
    const { container, rerender } = render(
      <Streamdown isAnimating>{"- first\n- second\n- third"}</Streamdown>
    );
    rerender(
      <Streamdown isAnimating>{"- FIRST\n- second\n- third!"}</Streamdown>
    );
    expect(container.querySelector("li")?.textContent).toBe("FIRST");
  });

  it("passes the entire list to a custom plugin", () => {
    const seen: string[] = [];
    const record = () => (_tree: Root, file: { value: unknown }) => {
      seen.push(String(file.value));
    };
    const view = (text: string) => (
      <Streamdown isAnimating rehypePlugins={[record]}>
        {text}
      </Streamdown>
    );
    const { rerender } = render(view("- one\n- two"));
    rerender(view("- one\n- two\n- three"));
    expect(seen.at(-1)).toBe("- one\n- two\n- three");
  });
});
