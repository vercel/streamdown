import { describe, expect, it } from "vitest";
import remend from "../src";
import { holdPendingTable } from "../src/pending-table";

describe("pending tables", () => {
  it("holds a table only when opted in", () => {
    const text = "Scores:\n\n| Name | Score |\n| --";
    expect(remend(text)).toBe(text);
    expect(remend(text, { pendingTables: false })).toBe(text);
    expect(remend(text, { pendingTables: true })).toBe("Scores:\n\n");
  });

  it.each([
    "|",
    "| Name | Sc",
    "| Name | Score |",
    "| Name | Score |\n",
    "| Name | Score |\r\n| -",
    "| Name | Score |\n|",
    "| Name | Score |\n-",
    "| Name | Score |\n| --- |",
    "| Name | Score |\n| --- | :",
    "| a \\| b | c |\n| --- |",
    "| a |\n-",
  ])("holds %j", (table) => {
    expect(holdPendingTable(table)).toBe("");
    expect(holdPendingTable(`Text\n${table}`)).toBe("Text\n");
  });

  it.each([
    ["> | a | b |\n> | -", "> "],
    ["> | a | b |\n", "> "],
    ["- | a | b |\n  | -", "- "],
    ["1. Step\n\n   | a | b |\n   | -", "1. Step\n\n   "],
    ["10. Step\n\n    | a | b |\n    | -", "10. Step\n\n    "],
    ["10. Step\nmore\n\n    | a | b |\n    | -", "10. Step\nmore\n\n    "],
    ["10. | a | b |\n    | -", "10. "],
    ["- a\n  - b\n\n    | a | b |\n    | -", "- a\n  - b\n\n    "],
    ["> 10. Step\n>\n>     | a | b |\n>     | -", "> 10. Step\n>\n>     "],
    ["| a |\n| - |\n| 1 |\n\n| b", "| a |\n| - |\n| 1 |\n\n"],
    ["| a |\n| - |\n# Next\n| b |\n| ", "| a |\n| - |\n# Next\n"],
    ["| a |\n| - |\n---\n| b |\n| ", "| a |\n| - |\n---\n"],
    ["| a |\n| - |\n* * *\n| b |\n| ", "| a |\n| - |\n* * *\n"],
    ["```\n| a |\n| - |\n```\n| b", "```\n| a |\n| - |\n```\n"],
  ])("keeps what comes before the table in %j", (text, held) => {
    expect(holdPendingTable(text)).toBe(held);
  });

  it.each([
    "| Name | Score |\n| --- | -",
    "| Name | Score |\n| --- | --- |\n",
    "| Name | Score |\n| --- | --- |\n| Ada",
    "| Name | Score |\n| --- | --- |\nAda\n| Bob",
    "| a |\n:-",
    "| a \\| b |\n| -",
  ])("shows %j once it is a table", (text) => {
    expect(holdPendingTable(text)).toBe(text);
  });

  it.each([
    "|x| is the absolute value\nof",
    "| Name | Score |\n\n",
    "| Name | Score |\n- item",
    "| Name | Score |\n- ",
    "| Name | Score |\n---\n",
    "Name | Score",
    "```\n| a | b |",
    "$$\n| a | b |",
    "Text\n\n    | a | b |",
    "10. Step\n\n        | a | b |",
    "-     | a | b |",
    "10. Step\n\nText\n\n    | a | b |",
    "10. Step\n# Next\n    | a | b |",
    "* * *\n\n    | a | b |",
  ])("leaves %j alone", (text) => {
    expect(holdPendingTable(text)).toBe(text);
  });
});
