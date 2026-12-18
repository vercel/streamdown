import { cjk } from "@streamdown/cjk";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Streamdown } from "../index";

describe("pending inline markers", () => {
  it("hides pending bold markers while streaming and flushes literal markers on completion", () => {
    const { container, rerender } = render(
      <Streamdown isAnimating remend={{ pendingInlineMarkers: true }}>
        {"my name is **"}
      </Streamdown>
    );
    expect(container.textContent).toBe("my name is");
    rerender(
      <Streamdown isAnimating remend={{ pendingInlineMarkers: true }}>
        {"my name is **Ada"}
      </Streamdown>
    );
    expect(
      container.querySelector('[data-streamdown="strong"]')?.textContent
    ).toBe("Ada");
    rerender(
      <Streamdown isAnimating={false} remend={{ pendingInlineMarkers: true }}>
        {"my name is **"}
      </Streamdown>
    );
    expect(container.textContent).toBe("my name is **");
  });

  it("does not reinterpret an empty nested list marker as literal text", () => {
    const { container } = render(<Streamdown>{"- item\n - "}</Streamdown>);
    expect(container.textContent).not.toContain("-");
    expect(container.querySelectorAll("li")).toHaveLength(2);
  });

  it("combines pending markers with the CJK autolink boundary", () => {
    const content = "日本語版は **https://example.com/**、英語版は **";
    const props = {
      linkSafety: { enabled: false },
      mode: "streaming",
      plugins: { cjk },
      remend: { pendingInlineMarkers: true },
    } as const;
    const { container, rerender } = render(
      <Streamdown isAnimating {...props}>
        {content}
      </Streamdown>
    );
    const link = () =>
      container.querySelector(
        '[data-streamdown="strong"] > [data-streamdown="link"]'
      );
    expect(link()?.getAttribute("href")).toBe("https://example.com/");
    expect(container.textContent).toBe(
      "日本語版は https://example.com/、英語版は"
    );

    rerender(
      <Streamdown isAnimating={false} {...props}>
        {content}
      </Streamdown>
    );
    expect(link()?.getAttribute("href")).toBe("https://example.com/");
    expect(container.textContent).toBe(
      "日本語版は https://example.com/、英語版は **"
    );
  });
});
