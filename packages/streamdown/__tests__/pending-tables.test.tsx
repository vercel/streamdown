import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Streamdown } from "../index";

const table = "| Name | Score |\n| --- | --- |\n| Ada | 3 |";

describe("pending tables", () => {
  it("never shows raw pipes while a table streams in", () => {
    const text = `Scores:\n\n${table}`;
    const { container, rerender } = render(<Streamdown isAnimating />);
    for (let end = 1; end <= text.length; end += 1) {
      rerender(
        <Streamdown isAnimating remend={{ pendingTables: true }}>
          {text.slice(0, end)}
        </Streamdown>
      );
      expect(container.textContent).not.toContain("|");
    }
    expect(container.querySelectorAll("tbody tr")).toHaveLength(1);
  });

  it("reveals an unfinished table when the stream stops", () => {
    const text = "| Name | Score |";
    const { container, rerender } = render(
      <Streamdown isAnimating remend={{ pendingTables: true }}>
        {text}
      </Streamdown>
    );
    expect(container.textContent).toBe("");
    rerender(
      <Streamdown isAnimating={false} remend={{ pendingTables: true }}>
        {text}
      </Streamdown>
    );
    expect(container.textContent).toBe(text);
  });
});
