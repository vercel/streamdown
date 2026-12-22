import { useCallback, useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useIcons } from "./icon-context";
import { resolvePortalTarget } from "./portal";
import { useCn } from "./prefix-context";
import { lockBodyScroll, unlockBodyScroll } from "./scroll-lock";
import { StreamdownContext } from "./streamdown-context";
import { useTranslations } from "./translations-context";
import { useDialogFocus } from "./use-dialog-focus";

interface LinkSafetyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  url: string;
}

export const LinkSafetyModal = ({
  url,
  isOpen,
  onClose,
  onConfirm,
}: LinkSafetyModalProps) => {
  const { CheckIcon, CopyIcon, ExternalLinkIcon, XIcon } = useIcons();
  const cn = useCn();
  const [copied, setCopied] = useState(false);
  const t = useTranslations();
  const { portal } = useContext(StreamdownContext);
  const { dialogRef, initialFocusRef } = useDialogFocus(isOpen);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API not available
    }
  }, [url]);

  const handleConfirm = useCallback(() => {
    onConfirm();
    onClose();
  }, [onConfirm, onClose]);

  useEffect(() => {
    if (isOpen) {
      lockBodyScroll();

      const handleEsc = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          onClose();
        }
      };

      document.addEventListener("keydown", handleEsc);
      return () => {
        document.removeEventListener("keydown", handleEsc);
        unlockBodyScroll();
      };
    }
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === "undefined") {
    return null;
  }

  const modal = (
    // biome-ignore lint/a11y/useSemanticElements: "div is used as a backdrop overlay"
    <div
      className={cn(
        "fixed inset-0 z-50 flex items-center justify-center bg-background/50 backdrop-blur-sm"
      )}
      data-streamdown="link-safety-modal"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
      ref={dialogRef}
      role="button"
      tabIndex={0}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: "div with role=presentation is used for event propagation control" */}
      <div
        className={cn(
          "relative mx-4 flex w-full max-w-md flex-col gap-4 rounded-xl border bg-background p-6 shadow-lg"
        )}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // Let Escape reach the backdrop so it closes from any focused control.
          if (e.key !== "Escape") {
            e.stopPropagation();
          }
        }}
        role="presentation"
      >
        <button
          className={cn(
            "absolute end-4 top-4 rounded-md p-1 text-muted-foreground transition-all hover:bg-muted hover:text-foreground"
          )}
          onClick={onClose}
          ref={initialFocusRef}
          title={t.close}
          type="button"
        >
          <XIcon size={16} />
        </button>

        <div className={cn("flex flex-col gap-2")}>
          <div className={cn("flex items-center gap-2 font-semibold text-lg")}>
            <ExternalLinkIcon size={20} />
            <span>{t.openExternalLink}</span>
          </div>
          <p className={cn("text-muted-foreground text-sm")}>
            {t.externalLinkWarning}
          </p>
        </div>

        <div
          className={cn([
            "break-all rounded-md bg-muted p-3 font-mono text-sm",
            url.length > 100 && "max-h-32 overflow-y-auto",
          ])}
        >
          {url}
        </div>

        <div className={cn("flex gap-2")}>
          <button
            className={cn(
              "flex flex-1 items-center justify-center gap-2 rounded-md border bg-background px-4 py-2 font-medium text-sm transition-all hover:bg-muted"
            )}
            onClick={handleCopy}
            type="button"
          >
            {copied ? (
              <>
                <CheckIcon size={14} />
                <span>{t.copied}</span>
              </>
            ) : (
              <>
                <CopyIcon size={14} />
                <span>{t.copyLink}</span>
              </>
            )}
          </button>
          <button
            className={cn(
              "flex flex-1 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground text-sm transition-all hover:bg-primary/90"
            )}
            onClick={handleConfirm}
            type="button"
          >
            <ExternalLinkIcon size={14} />
            <span>{t.openLink}</span>
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modal, resolvePortalTarget(portal));
};
