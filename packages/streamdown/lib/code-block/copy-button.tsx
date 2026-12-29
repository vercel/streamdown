import {
  type ComponentProps,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useIcons } from "../icon-context";
import { useCn } from "../prefix-context";
import { StreamdownContext } from "../streamdown-context";
import { useTranslations } from "../translations-context";
import { useCodeBlockContext } from "./context";

export type CodeBlockCopyButtonProps = ComponentProps<"button"> & {
  onCopy?: () => void;
  onError?: (error: Error) => void;
  timeout?: number;
};

export const CodeBlockCopyButton = ({
  onCopy,
  onError,
  timeout = 2000,
  children,
  className,
  code: propCode,
  ...props
}: CodeBlockCopyButtonProps & { code?: string }) => {
  const cn = useCn();
  const [copiedCode, setCopiedCode] = useState<string>();
  const latestWrite = useRef(0);
  const { code: contextCode } = useCodeBlockContext();
  const { isAnimating } = useContext(StreamdownContext);
  const t = useTranslations();
  const code = propCode ?? contextCode;
  const isCopied = copiedCode === code;

  const copyToClipboard = async () => {
    if (typeof window === "undefined" || !navigator?.clipboard?.writeText) {
      onError?.(new Error("Clipboard API not available"));
      return;
    }

    try {
      if (!isCopied) {
        const write = ++latestWrite.current;
        await navigator.clipboard.writeText(code);
        // A slower write for the previous snippet can finish after this one.
        if (write === latestWrite.current) {
          setCopiedCode(code);
        }
        onCopy?.();
      }
    } catch (error) {
      onError?.(error as Error);
    }
  };

  useEffect(() => {
    if (copiedCode === undefined) {
      return;
    }
    const timer = window.setTimeout(() => setCopiedCode(undefined), timeout);
    return () => window.clearTimeout(timer);
  }, [copiedCode, timeout]);

  const icons = useIcons();
  const Icon = isCopied ? icons.CheckIcon : icons.CopyIcon;

  return (
    <>
      <button
        aria-label={t.copyCode}
        className={cn(
          "cursor-pointer p-1 text-muted-foreground transition-all hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        data-streamdown="code-block-copy-button"
        disabled={isAnimating}
        onClick={copyToClipboard}
        title={t.copyCode}
        type="button"
        {...props}
      >
        {children ?? <Icon aria-hidden="true" size={14} />}
      </button>
      {isCopied && (
        <output aria-live="polite" className="sr-only">
          {t.copied}
        </output>
      )}
    </>
  );
};
