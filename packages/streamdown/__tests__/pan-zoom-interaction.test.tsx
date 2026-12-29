import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PanZoom } from "../lib/mermaid/pan-zoom";

describe("PanZoom pointer interactions", () => {
  afterEach(() => {
    document.body.style.userSelect = "";
  });

  it("should start panning on primary pointer down", () => {
    const { container } = render(
      <PanZoom>
        <div>Content</div>
      </PanZoom>
    );

    const content = container.querySelector(
      '[role="application"]'
    ) as HTMLElement;

    // Mock setPointerCapture
    content.setPointerCapture = vi.fn();

    fireEvent.pointerDown(content, {
      button: 0,
      isPrimary: true,
      clientX: 100,
      clientY: 100,
      pointerId: 1,
    });

    // Cursor should change to grabbing
    const parentStyle = container.firstElementChild?.getAttribute("style");
    expect(parentStyle).toContain("grabbing");
    expect(content.setPointerCapture).toHaveBeenCalledWith(1);
  });

  it("should not pan on non-primary pointer (isPrimary=false)", () => {
    const { container } = render(
      <PanZoom>
        <div>Content</div>
      </PanZoom>
    );

    const content = container.querySelector(
      '[role="application"]'
    ) as HTMLElement;
    content.setPointerCapture = vi.fn();

    fireEvent.pointerDown(content, {
      button: 0,
      isPrimary: false,
      clientX: 100,
      clientY: 100,
      pointerId: 1,
    });

    // Should still be grab, not grabbing
    const parentStyle = container.firstElementChild?.getAttribute("style");
    expect(parentStyle).toContain("grab");
    expect(parentStyle).not.toContain("grabbing");
  });

  it("should update pan on pointer move while panning", async () => {
    const { container } = render(
      <PanZoom>
        <div>Content</div>
      </PanZoom>
    );

    const content = container.querySelector(
      '[role="application"]'
    ) as HTMLElement;
    content.setPointerCapture = vi.fn();
    content.releasePointerCapture = vi.fn();

    // Start panning
    fireEvent.pointerDown(content, {
      button: 0,
      isPrimary: true,
      clientX: 100,
      clientY: 100,
      pointerId: 1,
    });

    // Move pointer - dispatch native event on content element
    act(() => {
      const moveEvent = new PointerEvent("pointermove", {
        clientX: 150,
        clientY: 120,
        bubbles: true,
        cancelable: true,
      });
      content.dispatchEvent(moveEvent);
    });

    await waitFor(() => {
      const transform = content.getAttribute("style");
      expect(transform).toContain("translate(50px, 20px)");
    });
  });

  it("should stop panning on pointer up", async () => {
    const { container } = render(
      <PanZoom>
        <div>Content</div>
      </PanZoom>
    );

    const content = container.querySelector(
      '[role="application"]'
    ) as HTMLElement;
    content.setPointerCapture = vi.fn();
    content.releasePointerCapture = vi.fn();

    // Start panning
    fireEvent.pointerDown(content, {
      button: 0,
      isPrimary: true,
      clientX: 100,
      clientY: 100,
      pointerId: 1,
    });

    // Pointer up
    act(() => {
      const upEvent = new PointerEvent("pointerup", {
        clientX: 150,
        clientY: 120,
        bubbles: true,
        pointerId: 1,
      });
      content.dispatchEvent(upEvent);
    });

    await waitFor(() => {
      const parentStyle = container.firstElementChild?.getAttribute("style");
      expect(parentStyle).toContain("grab");
    });
  });

  it("should handle pointer cancel", async () => {
    const { container } = render(
      <PanZoom>
        <div>Content</div>
      </PanZoom>
    );

    const content = container.querySelector(
      '[role="application"]'
    ) as HTMLElement;
    content.setPointerCapture = vi.fn();
    content.releasePointerCapture = vi.fn();

    // Start panning
    fireEvent.pointerDown(content, {
      button: 0,
      isPrimary: true,
      clientX: 100,
      clientY: 100,
      pointerId: 1,
    });

    // Cancel
    act(() => {
      const cancelEvent = new PointerEvent("pointercancel", {
        bubbles: true,
        pointerId: 1,
      });
      content.dispatchEvent(cancelEvent);
    });

    await waitFor(() => {
      const parentStyle = container.firstElementChild?.getAttribute("style");
      expect(parentStyle).toContain("grab");
    });
  });

  it("should prevent text selection while panning", () => {
    const { container } = render(
      <PanZoom>
        <div>Content</div>
      </PanZoom>
    );

    const content = container.querySelector(
      '[role="application"]'
    ) as HTMLElement;
    content.setPointerCapture = vi.fn();

    fireEvent.pointerDown(content, {
      button: 0,
      isPrimary: true,
      clientX: 100,
      clientY: 100,
      pointerId: 1,
    });

    expect(document.body.style.userSelect).toBe("none");
  });

  it("should handle wheel zoom down (zoom out) in fullscreen", async () => {
    const { container } = render(
      <PanZoom fullscreen initialZoom={1} zoomStep={0.1}>
        <div>Content</div>
      </PanZoom>
    );

    const containerDiv = container.firstElementChild;
    const content = container.querySelector('[role="application"]');

    // Wheel down = zoom out
    const wheelEvent = new WheelEvent("wheel", {
      deltaY: 100,
      bubbles: true,
      cancelable: true,
    });

    act(() => {
      containerDiv?.dispatchEvent(wheelEvent);
    });

    await waitFor(() => {
      const transform = content?.getAttribute("style");
      expect(transform).toContain("scale(0.9)");
    });
  });

  it("should let a plain wheel scroll the page over an inline diagram", () => {
    const { container } = render(
      <PanZoom initialZoom={1} zoomStep={0.1}>
        <div>Content</div>
      </PanZoom>
    );

    const wheelEvent = new WheelEvent("wheel", {
      deltaY: 100,
      bubbles: true,
      cancelable: true,
    });

    act(() => {
      container.firstElementChild?.dispatchEvent(wheelEvent);
    });

    expect(wheelEvent.defaultPrevented).toBe(false);
    expect(
      container.querySelector('[role="application"]')?.getAttribute("style")
    ).toContain("scale(1)");
  });

  it.each([
    { ctrlKey: true },
    { metaKey: true },
  ])("should zoom an inline diagram on wheel with %o", async (modifier) => {
    const { container } = render(
      <PanZoom initialZoom={1} zoomStep={0.1}>
        <div>Content</div>
      </PanZoom>
    );

    const wheelEvent = new WheelEvent("wheel", {
      ...modifier,
      deltaY: 100,
      bubbles: true,
      cancelable: true,
    });

    act(() => {
      container.firstElementChild?.dispatchEvent(wheelEvent);
    });

    expect(wheelEvent.defaultPrevented).toBe(true);
    await waitFor(() => {
      expect(
        container.querySelector('[role="application"]')?.getAttribute("style")
      ).toContain("scale(0.9)");
    });
  });

  it.each([
    { deltaX: 100, deltaY: 0 },
    // A trackpad swipe is rarely perfectly level
    { deltaX: -100, deltaY: 5 },
  ])("should not zoom in fullscreen on a sideways scroll %o", (delta) => {
    const { container } = render(
      <PanZoom fullscreen initialZoom={1} zoomStep={0.1}>
        <div>Content</div>
      </PanZoom>
    );

    act(() => {
      container.firstElementChild?.dispatchEvent(
        new WheelEvent("wheel", { ...delta, bubbles: true, cancelable: true })
      );
    });

    expect(
      container.querySelector('[role="application"]')?.getAttribute("style")
    ).toContain("scale(1)");
  });

  it("should let a plain wheel scroll the page when controls are hidden", () => {
    const { container } = render(
      <PanZoom initialZoom={1} showControls={false} zoomStep={0.1}>
        <div>Content</div>
      </PanZoom>
    );

    const containerDiv = container.firstElementChild;
    const content = container.querySelector('[role="application"]');

    const wheelEvent = new WheelEvent("wheel", {
      deltaY: 100,
      bubbles: true,
      cancelable: true,
    });

    act(() => {
      containerDiv?.dispatchEvent(wheelEvent);
    });

    expect(wheelEvent.defaultPrevented).toBe(false);
    expect(content?.getAttribute("style")).toContain("scale(1)");
  });

  it("should still zoom on ctrl + wheel when controls are hidden", async () => {
    const { container } = render(
      <PanZoom initialZoom={1} showControls={false} zoomStep={0.1}>
        <div>Content</div>
      </PanZoom>
    );

    const containerDiv = container.firstElementChild;
    const content = container.querySelector('[role="application"]');

    const wheelEvent = new WheelEvent("wheel", {
      deltaY: 100,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });

    act(() => {
      containerDiv?.dispatchEvent(wheelEvent);
    });

    expect(wheelEvent.defaultPrevented).toBe(true);
    await waitFor(() => {
      expect(content?.getAttribute("style")).toContain("scale(0.9)");
    });
  });

  it("should position controls based on fullscreen prop", () => {
    const { container } = render(
      <PanZoom fullscreen={true}>
        <div>Content</div>
      </PanZoom>
    );

    // Fullscreen controls should use bottom-4 start-4
    const controls = container.querySelector(".absolute.z-10");
    expect(controls?.className).toContain("bottom-4");
    expect(controls?.className).toContain("start-4");
  });

  it("should position controls at bottom-2 start-2 when not fullscreen", () => {
    const { container } = render(
      <PanZoom fullscreen={false}>
        <div>Content</div>
      </PanZoom>
    );

    const controls = container.querySelector(".absolute.z-10");
    expect(controls?.className).toContain("bottom-2");
    expect(controls?.className).toContain("start-2");
  });

  describe("touch", () => {
    const setup = (fullscreen = false) => {
      const { container, getByTitle } = render(
        <PanZoom fullscreen={fullscreen}>
          <div>Content</div>
        </PanZoom>
      );
      const content = container.querySelector(
        '[role="application"]'
      ) as HTMLElement;
      content.setPointerCapture = vi.fn();
      content.releasePointerCapture = vi.fn();
      const touch = (type: string, clientX: number, clientY: number) =>
        act(() => {
          content.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              button: 0,
              clientX,
              clientY,
              isPrimary: true,
              pointerId: 1,
              pointerType: "touch",
            })
          );
        });
      return { content, getByTitle, touch };
    };

    it("should leave vertical swipes on an inline diagram to the page", () => {
      const { content, touch } = setup();
      expect(content.style.touchAction).toBe("pan-y");

      touch("pointerdown", 100, 100);
      touch("pointermove", 103, 80);
      expect(content.style.transform).toContain("translate(3px, 0px)");

      // The browser takes over the swipe to scroll the page
      touch("pointercancel", 103, 80);
      expect(content.style.transform).toContain("translate(0px, 0px)");
    });

    it("should still pan an inline diagram sideways", () => {
      const { content, touch } = setup();
      touch("pointerdown", 100, 100);
      touch("pointermove", 160, 100);
      touch("pointerup", 160, 100);
      expect(content.style.transform).toContain("translate(60px, 0px)");
    });

    it("should pan in every direction once zoomed in", () => {
      const { content, getByTitle, touch } = setup();
      fireEvent.click(getByTitle("Zoom in"));
      expect(content.style.touchAction).toBe("none");
      touch("pointerdown", 100, 100);
      touch("pointermove", 110, 150);
      expect(content.style.transform).toContain("translate(10px, 50px)");
    });

    it("should scroll the page again after zooming in and back out", () => {
      const { container, getByTitle } = render(
        <PanZoom initialZoom={0.3} minZoom={0.1}>
          <div>Content</div>
        </PanZoom>
      );
      const content = container.querySelector(
        '[role="application"]'
      ) as HTMLElement;
      fireEvent.click(getByTitle("Zoom in"));
      expect(content.style.touchAction).toBe("none");
      // 0.3 + 0.1 - 0.1 is 0.30000000000000004
      fireEvent.click(getByTitle("Zoom out"));
      expect(content.style.touchAction).toBe("pan-y");
    });

    it("should pan in every direction in fullscreen", () => {
      const { content, touch } = setup(true);
      expect(content.style.touchAction).toBe("none");
      touch("pointerdown", 100, 100);
      touch("pointermove", 110, 150);
      expect(content.style.transform).toContain("translate(10px, 50px)");
    });
  });
});
