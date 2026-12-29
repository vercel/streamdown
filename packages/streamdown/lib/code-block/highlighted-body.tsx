import {
  type HTMLAttributes,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useCodePlugin } from "../plugin-context";
import type { BundledLanguage, HighlightResult } from "../plugin-types";
import { StreamdownContext } from "../streamdown-context";
import { CodeBlockBody } from "./body";

type HighlightedCodeBlockBodyProps = HTMLAttributes<HTMLDivElement> & {
  code: string;
  isIncomplete?: boolean;
  language: string;
  maxHeight?: number | string;
  raw: HighlightResult;
  startLine?: number;
  lineNumbers?: boolean;
};

export const HighlightedCodeBlockBody = ({
  code,
  isIncomplete = false,
  language,
  maxHeight,
  raw,
  className,
  startLine,
  lineNumbers,
  ...rest
}: HighlightedCodeBlockBodyProps) => {
  const { isAnimating, shikiTheme } = useContext(StreamdownContext);
  const codePlugin = useCodePlugin();
  const [highlight, setHighlight] = useState<{
    code: string;
    result: HighlightResult;
  }>();
  const [pending, setPending] = useState(false);
  const [wasAnimating, setWasAnimating] = useState(isAnimating);

  // The first and last scroll frames can run before Shiki replies.
  if (isAnimating !== wasAnimating) {
    setWasAnimating(isAnimating);
    if (codePlugin && highlight && highlight.code !== code) {
      setPending(true);
    }
  }

  const result = useMemo(() => {
    if (!(codePlugin && highlight)) {
      return raw;
    }
    if (!pending || highlight.code === code) {
      return highlight.result;
    }

    // Keep the colors on the prefix while the highlighter catches up.
    const rows = highlight.result.tokens;
    const last = rows.at(-1);
    if (!(last && code.startsWith(highlight.code))) {
      return raw;
    }
    const [tail, ...lines] = code.slice(highlight.code.length).split("\n");
    return {
      ...highlight.result,
      tokens: [
        ...rows.slice(0, -1),
        tail ? [...last, { content: tail }] : last,
        ...lines.map((content) => [{ content }]),
      ],
    };
  }, [code, codePlugin, highlight, pending, raw]);

  useEffect(() => {
    if (!codePlugin) {
      return;
    }

    // Ignore results for code this block has already moved past
    let current = true;
    let resolved = false;
    const accept = (value: HighlightResult) => {
      if (current) {
        resolved = true;
        setHighlight({ code, result: value });
        setPending(false);
      }
    };
    const cachedResult = codePlugin.highlight(
      {
        code,
        isIncomplete,
        language: language as BundledLanguage,
        themes: shikiTheme,
      },
      accept
    );

    if (cachedResult) {
      accept(cachedResult);
    } else {
      // A warm Shiki instance resolves in a microtask. Avoid rendering the
      // pending state and then immediately replacing it on every chunk.
      queueMicrotask(() => {
        if (current && !resolved) {
          setPending(true);
        }
      });
    }
    return () => {
      current = false;
    };
  }, [code, isIncomplete, language, shikiTheme, codePlugin]);

  return (
    <CodeBlockBody
      className={className}
      language={language}
      lineNumbers={lineNumbers}
      maxHeight={maxHeight}
      result={result}
      startLine={startLine}
      {...rest}
    />
  );
};
