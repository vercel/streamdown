import { describe, expect, it } from "vitest";
import remend from "../src";

describe("a marker alone inside brackets or quotes", () => {
  it.each([
    "별표(*)는 필수 입력 항목입니다.",
    "(*) 표시는 필수",
    "SELECT COUNT(*) FROM users",
    "배열 [*] 표기",
    "「*」 표시는 필수",
    "'*' 표시는 필수",
    '검색어에 "*" 입력',
    "각주 (**) 참고",
    "빈칸 (_) 채우기",
    "물결 (~~) 표시",
    "“*” 표시는 필수",
    "‘*’ 표시는 필수",
    'text.split("*") 호출',
    "**필수** 항목은 (*) 표시",
  ])("is literal text in %s", (text) => {
    expect(remend(text)).toBe(text);
  });

  it("still closes emphasis opened after it", () => {
    expect(remend("(*) 표시는 *필수")).toBe("(*) 표시는 *필수*");
    expect(remend("COUNT(*)는 **전체 행")).toBe("COUNT(*)는 **전체 행**");
  });

  it("still closes emphasis that starts inside brackets or quotes", () => {
    expect(remend("(*필수")).toBe("(*필수*");
    expect(remend('**"인용')).toBe('**"인용**');
    expect(remend('"첫째"**"둘째')).toBe('"첫째"**"둘째**');
  });
});
