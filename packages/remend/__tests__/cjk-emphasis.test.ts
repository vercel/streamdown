import { describe, expect, it } from "vitest";
import remend from "../src";

const options = { cjkEmphasis: true };

describe("cjkEmphasis", () => {
  it.each([
    { name: "Chinese quotes", input: "这是**“重点”**内容" },
    { name: "Chinese parentheses", input: "请看**（重要）**说明" },
    { name: "Japanese brackets", input: "これは**「重要」**です" },
    { name: "Korean quotes", input: '이것은**"중요"**입니다' },
    { name: "a code span", input: "运行**`ls`**命令" },
    { name: "a closer after a colon", input: "**注意：**请先备份" },
    { name: "ASCII punctuation", input: "上涨**(100%)**左右" },
    { name: "italic", input: "这是*“重点”*内容" },
    { name: "bold italic", input: "这是***“重点”***内容" },
    { name: "strikethrough", input: "价格~~“旧的”~~新的" },
    { name: "a character outside the BMP", input: "𠮷**“重点”**𠮷" },
  ])("leaves complete emphasis alone: $name", ({ input }) => {
    expect(remend(input, options)).toBe(input);
  });

  it.each([
    { input: "这是**“重点", expected: "这是**“重点**" },
    { input: "这是**“重点”", expected: "这是**“重点”**" },
    { input: "运行**`ls", expected: "运行**`ls`**" },
    { input: "这是*“重点", expected: "这是*“重点*" },
    { input: "价格~~“旧的", expected: "价格~~“旧的~~" },
    {
      input: "这是**“重点”**内容，还有**“第二处",
      expected: "这是**“重点”**内容，还有**“第二处**",
    },
  ])("closes open emphasis: $input", ({ input, expected }) => {
    expect(remend(input, options)).toBe(expected);
    expect(remend(expected, options)).toBe(expected);
  });

  it("keeps the CommonMark rules away from CJK text", () => {
    for (const input of ['a**"b"**c', "a**(b)**c **d", "**Note:**This is"]) {
      expect(remend(input, options)).toBe(remend(input));
    }
  });

  it("is off by default", () => {
    // CommonMark reads the second ** as an opener
    expect(remend("这是**“重点”**内容")).toBe("这是**“重点”**内容**");
  });
});
