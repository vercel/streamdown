import process from "node:process";
import { act, render } from "@testing-library/react";
import { Profiler, StrictMode } from "react";
import { describe, expect, it } from "vitest";
import { Streamdown } from "../index";

function pendingAnimation() {
  let finish: () => void = () => undefined;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return {
    animation: {
      animationName: "sd-fadeIn",
      playState: "running",
      effect: { getComputedTiming: () => ({ endTime: 500 }) },
      finished,
    },
    finish,
  };
}

function message(text: string, streaming: boolean) {
  return (
    <StrictMode>
      <Streamdown animated={{ duration: 250 }} isAnimating={streaming}>
        {text}
      </Streamdown>
    </StrictMode>
  );
}

describe("animation drain", () => {
  it.each([
    { animated: false, isAnimating: true, mode: "streaming" },
    { animated: true, isAnimating: true, mode: "streaming" },
    { animated: true, isAnimating: false, mode: "streaming" },
    { animated: true, isAnimating: false, mode: "static" },
  ] as const)("avoids nested commits on content updates ($mode, animated=$animated, isAnimating=$isAnimating)", (props) => {
    const phases: string[] = [];
    const renderText = (text: string) => (
      <Profiler id="stream" onRender={(_, phase) => phases.push(phase)}>
        <Streamdown {...props}>{text}</Streamdown>
      </Profiler>
    );
    const { container, rerender } = render(renderText("A"));
    // Starting an animation can legitimately update the retained state.
    phases.length = 0;
    for (const text of ["Al", "Alp", "Alph", "Alpha"]) {
      rerender(renderText(text));
      expect(container.textContent).toBe(text);
    }
    expect(phases).toContain("update");
    expect(phases).not.toContain("nested-update");
  });

  it("retains pending words after streaming ends and cleans up after every animation finishes", async () => {
    const first = pendingAnimation();
    const last = pendingAnimation();
    const { container, rerender } = render(message("Alpha beta", true));
    Object.defineProperty(container.firstElementChild, "getAnimations", {
      value: () => [first.animation, last.animation],
    });
    const word = container.querySelector("[data-sd-animate]");
    await act(() => rerender(message("Alpha beta gamma", false)));
    expect(container.querySelector("[data-sd-animate]")).toBe(word);
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(3);

    await act(async () => first.finish());
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(3);
    await act(async () => last.finish());
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(0);
    expect(container.textContent).toBe("Alpha beta gamma");
  });

  it("does not let completion of an earlier drain tear down a resumed stream", async () => {
    const previous = pendingAnimation();
    const current = pendingAnimation();
    let animations = [previous.animation];
    const { container, rerender } = render(message("Alpha", true));
    Object.defineProperty(container.firstElementChild, "getAnimations", {
      value: () => animations,
    });
    await act(() => rerender(message("Alpha", false)));
    await act(() => rerender(message("Alpha beta", true)));
    await act(async () => previous.finish());
    animations = [current.animation];
    await act(() => rerender(message("Alpha beta gamma", false)));
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(3);
    await act(async () => current.finish());
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(0);
  });

  it("resamples animations when the final content changes during a drain", async () => {
    const previous = pendingAnimation();
    const current = pendingAnimation();
    let animations = [previous.animation];
    const { container, rerender } = render(message("Alpha", true));
    Object.defineProperty(container.firstElementChild, "getAnimations", {
      value: () => animations,
    });
    await act(() => rerender(message("Alpha", false)));
    animations = [previous.animation, current.animation];
    await act(() => rerender(message("Alpha beta", false)));
    await act(async () => previous.finish());
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(2);
    await act(async () => current.finish());
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(0);
  });

  it("does not wait for unrelated or infinite animations", async () => {
    const unrelated = pendingAnimation();
    unrelated.animation.animationName = "spinner";
    const infinite = pendingAnimation();
    infinite.animation.effect.getComputedTiming = () => ({
      endTime: Number.POSITIVE_INFINITY,
    });
    const { container, rerender } = render(message("Alpha", true));
    Object.defineProperty(container.firstElementChild, "getAnimations", {
      value: () => [unrelated.animation, infinite.animation],
    });
    await act(() => rerender(message("Alpha", false)));
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(0);
  });

  it("settles the drain when a cancelled animation rejects", async () => {
    const rejections: unknown[] = [];
    const track = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", track);
    try {
      let cancel: (error: unknown) => void = () => undefined;
      const cancelled = {
        animationName: "sd-fadeIn",
        playState: "running",
        effect: { getComputedTiming: () => ({ endTime: 500 }) },
        finished: new Promise<void>((_resolve, reject) => {
          cancel = reject;
        }),
      };
      const { container, rerender } = render(message("Alpha", true));
      Object.defineProperty(container.firstElementChild, "getAnimations", {
        value: () => [cancelled],
      });
      await act(() => rerender(message("Alpha", false)));
      expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(1);

      await act(async () => {
        cancel(new DOMException("The animation was cancelled", "AbortError"));
        // Let Node surface an unhandled rejection if there is one.
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      // `allSettled` still tears the drain down...
      expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(0);
      expect(container.textContent).toBe("Alpha");
      // ...without leaving an unhandled rejection behind.
      expect(rejections).toHaveLength(0);
    } finally {
      process.off("unhandledRejection", track);
    }
  });

  it("cleans up immediately when the container has no getAnimations", async () => {
    const { container, rerender } = render(message("Alpha beta", true));
    await act(() => Promise.resolve());
    Object.defineProperty(container.firstElementChild, "getAnimations", {
      value: undefined,
    });

    await act(() => rerender(message("Alpha beta", false)));
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(0);
    expect(container.textContent).toBe("Alpha beta");
  });
});

describe("animation drain opt-out", () => {
  const configurableMessage = (props: {
    animated: boolean;
    mode: "static" | "streaming";
    streaming: boolean;
  }) => (
    <StrictMode>
      <Streamdown
        animated={props.animated ? { duration: 250 } : false}
        isAnimating={props.streaming}
        mode={props.mode}
      >
        {"Alpha beta"}
      </Streamdown>
    </StrictMode>
  );

  it("drops retained animations when animated is turned off mid-drain", async () => {
    const pending = pendingAnimation();
    const { container, rerender } = render(
      configurableMessage({
        animated: true,
        mode: "streaming",
        streaming: true,
      })
    );
    Object.defineProperty(container.firstElementChild, "getAnimations", {
      value: () => [pending.animation],
    });
    await act(() =>
      rerender(
        configurableMessage({
          animated: true,
          mode: "streaming",
          streaming: false,
        })
      )
    );
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(2);

    // No waiting on animation.finished: opting out wins over the drain.
    await act(() =>
      rerender(
        configurableMessage({
          animated: false,
          mode: "streaming",
          streaming: false,
        })
      )
    );
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(0);

    // The abandoned drain must not resurrect the spans once it settles.
    await act(async () => pending.finish());
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(0);
  });

  it("drops retained animations when the mode switches to static mid-drain", async () => {
    const pending = pendingAnimation();
    const { container, rerender } = render(
      configurableMessage({
        animated: true,
        mode: "streaming",
        streaming: true,
      })
    );
    Object.defineProperty(container.firstElementChild, "getAnimations", {
      value: () => [pending.animation],
    });
    await act(() =>
      rerender(
        configurableMessage({
          animated: true,
          mode: "streaming",
          streaming: false,
        })
      )
    );
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(2);

    await act(() =>
      rerender(
        configurableMessage({
          animated: true,
          mode: "static",
          streaming: false,
        })
      )
    );
    expect(container.querySelectorAll("[data-sd-animate]")).toHaveLength(0);
    expect(container.textContent).toBe("Alpha beta");
  });
});
