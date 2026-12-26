import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Streamdown } from "../index";

describe("list item paragraph wrapping", () => {
  it("does not keep paragraph wrappers for loose list items", () => {
    const markdown = `
## Test

- hello

- world
`;
    const { container } = render(<Streamdown>{markdown}</Streamdown>);

    const items = container.querySelectorAll('[data-streamdown="list-item"]');

    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.querySelector("p")).toBeNull();
    }
  });

  it("starts later paragraphs of an item on their own line", () => {
    const { container } = render(
      <Streamdown>{"1. **Title**\n\n   Details.\n\n2. Next"}</Streamdown>
    );

    const item = container.querySelector('[data-streamdown="list-item"]');
    const paragraphs = item?.querySelectorAll(":scope > p");

    expect(paragraphs).toHaveLength(2);
    // Only the first paragraph is inline, so it stays beside the list marker.
    expect(item).toHaveClass(
      "[&>p:first-of-type]:inline",
      "[&>p:not(:first-of-type)]:mt-1"
    );
    expect(item).not.toHaveClass("[&>p]:inline");
  });
});
