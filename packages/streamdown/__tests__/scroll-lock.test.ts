import { afterEach, describe, expect, it, vi } from "vitest";

describe("scroll-lock reference counting", () => {
  afterEach(() => {
    // Reset module state between tests
    vi.resetModules();
    document.body.style.overflow = "";
  });

  it("locks and unlocks body scroll in a single cycle", async () => {
    const { lockBodyScroll, unlockBodyScroll } = await import(
      "../lib/scroll-lock"
    );

    lockBodyScroll();
    expect(document.body.style.overflow).toBe("hidden");

    unlockBodyScroll();
    expect(document.body.style.overflow).toBe("");
  });

  it("keeps scroll locked when nested (lock twice, unlock once)", async () => {
    const { lockBodyScroll, unlockBodyScroll } = await import(
      "../lib/scroll-lock"
    );

    lockBodyScroll();
    lockBodyScroll();
    expect(document.body.style.overflow).toBe("hidden");

    unlockBodyScroll();
    // Still locked because activeCount is 1
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("does not go below zero on extra unlock", async () => {
    const { unlockBodyScroll } = await import("../lib/scroll-lock");

    unlockBodyScroll();
    expect(document.body.style.overflow).toBe("");

    document.body.style.overflow = "hidden";
    unlockBodyScroll();
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("restores the host page's overflow after the last overlay closes", async () => {
    const { lockBodyScroll, unlockBodyScroll } = await import(
      "../lib/scroll-lock"
    );
    const { style } = document.body;
    style.overflow = "scroll";

    lockBodyScroll();
    lockBodyScroll();
    unlockBodyScroll();
    expect(style.overflow).toBe("hidden");

    unlockBodyScroll();
    expect(style.overflow).toBe("scroll");

    style.overflow = "auto";
    lockBodyScroll();
    unlockBodyScroll();
    expect(style.overflow).toBe("auto");
  });

  it("preserves an individual overflow axis and unrelated style updates", async () => {
    const { lockBodyScroll, unlockBodyScroll } = await import(
      "../lib/scroll-lock"
    );
    const { style } = document.body;
    style.overflowY = "scroll";
    try {
      lockBodyScroll();
      style.color = "red";
      unlockBodyScroll();

      expect(style.overflowX).toBe("");
      expect(style.overflowY).toBe("scroll");
      expect(style.color).toBe("red");
    } finally {
      style.overflowY = "";
      style.color = "";
    }
  });

  it("fully unwinds nested locks", async () => {
    const { lockBodyScroll, unlockBodyScroll } = await import(
      "../lib/scroll-lock"
    );

    lockBodyScroll();
    lockBodyScroll();
    lockBodyScroll();
    expect(document.body.style.overflow).toBe("hidden");

    unlockBodyScroll();
    expect(document.body.style.overflow).toBe("hidden");

    unlockBodyScroll();
    expect(document.body.style.overflow).toBe("hidden");

    unlockBodyScroll();
    expect(document.body.style.overflow).toBe("");
  });
});
