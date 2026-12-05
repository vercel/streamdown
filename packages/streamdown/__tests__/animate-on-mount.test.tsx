import { act, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Streamdown } from "../index";

afterEach(() => vi.restoreAllMocks());

const config = { duration: 250, stagger: 10 };

const message = (text: string, animateOnMount?: boolean) => (
  <StrictMode>
    <Streamdown animated={config} animateOnMount={animateOnMount} isAnimating>
      {text}
    </Streamdown>
  </StrictMode>
);

const durations = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>("[data-sd-animate]")].map(
    (word) => [word.textContent, word.style.getPropertyValue("--sd-duration")]
  );

describe("animateOnMount", () => {
  it("fades in the text present on mount by default", () => {
    vi.spyOn(performance, "now").mockReturnValue(1000);
    const { container } = render(message("Alpha beta"));
    expect(durations(container)).toEqual([
      ["Alpha ", "250ms"],
      ["beta", "250ms"],
    ]);
  });

  it("shows the text present on mount as is and fades in what arrives after", async () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(1000);
    const { container, rerender } = render(
      message("Alpha beta\n\nGamma", false)
    );
    expect(durations(container)).toEqual([
      ["Alpha ", "0ms"],
      ["beta", "0ms"],
      ["Gamma", "0ms"],
    ]);

    clock.mockReturnValue(1050);
    await act(() =>
      rerender(message("Alpha beta\n\nGamma delta\n\nEpsilon", false))
    );
    expect(durations(container)).toEqual([
      ["Alpha ", "0ms"],
      ["beta", "0ms"],
      ["Gamma ", "0ms"],
      ["delta", "250ms"],
      ["Epsilon", "250ms"],
    ]);
  });

  it("fades in the first words of a message mounted before its text", async () => {
    vi.spyOn(performance, "now").mockReturnValue(1000);
    const { container, rerender } = render(message("", false));
    await act(() => rerender(message("Alpha beta", false)));
    expect(durations(container)).toEqual([
      ["Alpha ", "250ms"],
      ["beta", "250ms"],
    ]);
  });
});
