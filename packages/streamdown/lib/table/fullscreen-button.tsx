import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useIcons } from "../icon-context";
import { resolvePortalTarget } from "../portal";
import { useCn } from "../prefix-context";
import { lockBodyScroll, unlockBodyScroll } from "../scroll-lock";
import { StreamdownContext } from "../streamdown-context";
import { useTranslations } from "../translations-context";
import { useDialogFocus } from "../use-dialog-focus";
import { TableCopyDropdown } from "./copy-dropdown";
import { TableDownloadDropdown } from "./download-dropdown";

interface TableFullscreenButtonProps {
  children: React.ReactNode;
  className?: string;
  showCopy?: boolean;
  showDownload?: boolean;
}

export const TableFullscreenButton = ({
  children,
  className,
  showCopy = true,
  showDownload = true,
}: TableFullscreenButtonProps) => {
  const { Maximize2Icon, XIcon } = useIcons();
  const cn = useCn();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const { isAnimating, portal } = useContext(StreamdownContext);
  const t = useTranslations();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { dialogRef, initialFocusRef } = useDialogFocus(
    isFullscreen,
    triggerRef
  );

  const handleOpen = () => {
    setIsFullscreen(true);
  };

  const handleClose = () => {
    setIsFullscreen(false);
  };

  useEffect(() => {
    if (isFullscreen) {
      lockBodyScroll();

      const handleEsc = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          setIsFullscreen(false);
        }
      };

      document.addEventListener("keydown", handleEsc);
      return () => {
        document.removeEventListener("keydown", handleEsc);
        unlockBodyScroll();
      };
    }
  }, [isFullscreen]);

  return (
    <>
      <button
        className={cn(
          "cursor-pointer p-1 text-muted-foreground transition-all hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        disabled={isAnimating}
        onClick={handleOpen}
        ref={triggerRef}
        title={t.viewFullscreen}
        type="button"
      >
        <Maximize2Icon size={14} />
      </button>

      {isFullscreen
        ? createPortal(
            // biome-ignore lint/a11y/noNoninteractiveElementInteractions: "dialog overlay needs click-to-dismiss"
            <div
              aria-label={t.viewFullscreen}
              aria-modal="true"
              className={cn("fixed inset-0 z-50 flex flex-col bg-background")}
              data-streamdown="table-fullscreen"
              onClick={handleClose}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  // Handle it here only, so the document listener does not run too.
                  e.stopPropagation();
                  handleClose();
                }
              }}
              ref={dialogRef}
              role="dialog"
            >
              {/* biome-ignore lint/a11y/noStaticElementInteractions: "div with role=presentation is used for event propagation control" */}
              <div
                className={cn("flex h-full flex-col")}
                data-streamdown="table-wrapper"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  // Let Escape reach the dialog so it closes from any focused control.
                  if (e.key !== "Escape") {
                    e.stopPropagation();
                  }
                }}
                role="presentation"
              >
                <div className={cn("flex items-center justify-end gap-1 p-4")}>
                  {showCopy ? <TableCopyDropdown /> : null}
                  {showDownload ? <TableDownloadDropdown /> : null}
                  <button
                    className={cn(
                      "rounded-md p-1 text-muted-foreground transition-all hover:bg-muted hover:text-foreground"
                    )}
                    onClick={handleClose}
                    ref={initialFocusRef}
                    title={t.exitFullscreen}
                    type="button"
                  >
                    <XIcon size={20} />
                  </button>
                </div>
                <div
                  className={cn(
                    "flex-1 overflow-auto p-4 pt-0 [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10"
                  )}
                >
                  <table
                    className={cn(
                      "w-full border-collapse border border-border"
                    )}
                    data-streamdown="table"
                  >
                    {children}
                  </table>
                </div>
              </div>
            </div>,
            resolvePortalTarget(portal)
          )
        : null}
    </>
  );
};
