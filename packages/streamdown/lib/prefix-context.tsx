"use client";

import { createContext, useContext } from "react";
import { type CnFunction, cn as defaultCn } from "./utils";

/**
 * Context for providing the `cn` function that applies the `prefix` and
 * `unstyled` props to all components. Defaults to the standard `cn` (no
 * prefix) for zero-overhead when unused.
 */
export const PrefixContext = createContext<CnFunction>(defaultCn);

/**
 * Hook to access the `cn` function.
 * When a prefix is set via `<Streamdown prefix="...">`, this returns
 * a `cn` that prepends the prefix to all class names. With
 * `<Streamdown unstyled>`, it returns a `cn` that drops Streamdown's own
 * classes and keeps the `className` argument.
 */
export const useCn = (): CnFunction => useContext(PrefixContext);
