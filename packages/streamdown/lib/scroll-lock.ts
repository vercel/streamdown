// Shared scroll lock utility with reference counting.
// Prevents bugs when multiple overlays (e.g. link modal inside fullscreen) are open simultaneously.
let activeCount = 0;
let previousOverflow: [string, string, string][] = [];

export const lockBodyScroll = () => {
  activeCount += 1;
  if (activeCount === 1) {
    const { style } = document.body;
    // A single axis or mixed priorities cannot be read back as a shorthand.
    const properties = style.overflow
      ? ["overflow"]
      : ["overflow-x", "overflow-y"];
    previousOverflow = properties.map((property) => [
      property,
      style.getPropertyValue(property),
      style.getPropertyPriority(property),
    ]);
    style.overflow = "hidden";
  }
};

export const unlockBodyScroll = () => {
  if (activeCount === 0) {
    return;
  }
  activeCount -= 1;
  if (activeCount === 0) {
    const { style } = document.body;
    style.removeProperty("overflow");
    for (const declaration of previousOverflow) {
      style.setProperty(...declaration);
    }
    previousOverflow = [];
  }
};
