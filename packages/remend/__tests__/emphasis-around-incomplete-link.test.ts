import { fromMarkdown } from "mdast-util-from-markdown";
import { describe, expect, it } from "vitest";
import remend from "../src";

interface Node {
  children?: Node[];
  type: string;
}

const ENDS_WITH_LINK_PLACEHOLDER = /\]\(streamdown:incomplete-link\)$/;

const types = (node: Node): string[] => [
  node.type,
  ...(node.children ?? []).flatMap(types),
];

// Emphasis opened before an incomplete link wraps the link, so it has to be
// closed after the placeholder, or its markers render as literal text until
// the link's URL finishes streaming
describe("emphasis around an incomplete link", () => {
  it.each([
    ["**[link", "**[link](streamdown:incomplete-link)**"],
    ["**see [docs", "**see [docs](streamdown:incomplete-link)**"],
    [
      "**see [docs](https://example.com/pa",
      "**see [docs](streamdown:incomplete-link)**",
    ],
    ["*[link](https://exa", "*[link](streamdown:incomplete-link)*"],
    ["__[link](https://exa", "__[link](streamdown:incomplete-link)__"],
    ["~~[link](https://exa", "~~[link](streamdown:incomplete-link)~~"],
    ["***[link](https://exa", "***[link](streamdown:incomplete-link)***"],
    ["**![alt](https://exa", "**![alt](streamdown:incomplete-image)**"],
  ])("closes the emphasis around %j", (input, expected) => {
    expect(remend(input)).toBe(expected);
  });

  it("renders the link inside the emphasis", () => {
    const tree = fromMarkdown(remend("**see [docs](https://example.com/pa"));
    expect(types(tree)).toEqual([
      "root",
      "paragraph",
      "strong",
      "text",
      "link",
      "text",
    ]);
  });

  it.each([
    "[**bold link",
    "**done** and [link",
    "see [docs](https://exa",
    "**a** [b](https://exa",
  ])("leaves %j without extra closers", (input) => {
    expect(remend(input)).toMatch(ENDS_WITH_LINK_PLACEHOLDER);
  });
});
