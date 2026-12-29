/**
 * Adapted from micromark-extension-math@3.1.0 (`lib/math-flow.js`) — MIT,
 * © Titus Wormer.
 *
 * Original: <https://github.com/micromark/micromark-extension-math>
 *
 * Ported to TypeScript so `@streamdown/math` no longer depends on
 * `micromark-extension-math` (and therefore `katex@^0.16`).
 */

import { ok as assert } from "devlop";
import { factorySpace } from "micromark-factory-space";
import { markdownLineEnding } from "micromark-util-character";
import { codes, constants, types } from "micromark-util-symbol";
import type {
  Construct,
  Effects,
  State,
  TokenizeContext,
} from "micromark-util-types";

/**
 * Math (flow) construct.
 */
export const mathFlow: Construct = {
  tokenize: tokenizeMathFenced,
  concrete: true,
  name: "mathFlow",
};

const nonLazyContinuation: Construct = {
  tokenize: tokenizeNonLazyContinuation,
  partial: true,
};

/**
 * Start of math.
 */
function tokenizeMathFenced(
  this: TokenizeContext,
  effects: Effects,
  ok: State,
  nok: State
): State {
  const self = this;
  const tail = self.events.at(-1);
  const initialSize =
    tail && tail[1].type === types.linePrefix
      ? tail[2].sliceSerialize(tail[1], true).length
      : 0;
  let sizeOpen = 0;

  return start;

  /**
   * Start of math.
   *
   * ```markdown
   * > | $$
   *     ^
   *   | \frac{1}{2}
   *   | $$
   * ```
   */
  function start(code: number | null): State | undefined {
    assert(code === codes.dollarSign, "expected `$`");
    effects.enter("mathFlow");
    effects.enter("mathFlowFence");
    effects.enter("mathFlowFenceSequence");
    return sequenceOpen(code);
  }

  /**
   * In opening fence sequence.
   *
   * ```markdown
   * > | $$
   *      ^
   *   | \frac{1}{2}
   *   | $$
   * ```
   */
  function sequenceOpen(code: number | null): State | undefined {
    if (code === codes.dollarSign) {
      effects.consume(code);
      sizeOpen++;
      return sequenceOpen;
    }

    if (sizeOpen < 2) {
      return nok(code);
    }

    effects.exit("mathFlowFenceSequence");
    return factorySpace(effects, metaBefore, types.whitespace)(code);
  }

  /**
   * In opening fence, before meta.
   *
   * ```markdown
   * > | $$asciimath
   *       ^
   *   | x < y
   *   | $$
   * ```
   */
  function metaBefore(code: number | null): State | undefined {
    if (code === codes.eof || markdownLineEnding(code)) {
      return metaAfter(code);
    }

    effects.enter("mathFlowFenceMeta");
    effects.enter(types.chunkString, {
      contentType: constants.contentTypeString,
    });
    return meta(code);
  }

  /**
   * In meta.
   *
   * ```markdown
   * > | $$asciimath
   *        ^
   *   | x < y
   *   | $$
   * ```
   */
  function meta(code: number | null): State | undefined {
    if (code === codes.eof || markdownLineEnding(code)) {
      effects.exit(types.chunkString);
      effects.exit("mathFlowFenceMeta");
      return metaAfter(code);
    }

    if (code === codes.dollarSign) {
      return nok(code);
    }

    effects.consume(code);
    return meta;
  }

  /**
   * After meta.
   *
   * ```markdown
   * > | $$
   *       ^
   *   | \frac{1}{2}
   *   | $$
   * ```
   */
  function metaAfter(code: number | null): State | undefined {
    // Guaranteed to be eol/eof.
    effects.exit("mathFlowFence");

    if (self.interrupt) {
      return ok(code);
    }

    return effects.attempt(
      nonLazyContinuation,
      beforeNonLazyContinuation,
      after
    )(code);
  }

  /**
   * After eol/eof in math, at a non-lazy closing fence or content.
   */
  function beforeNonLazyContinuation(code: number | null): State | undefined {
    return effects.attempt(
      { tokenize: tokenizeClosingFence, partial: true },
      after,
      contentStart
    )(code);
  }

  /**
   * Before math content, definitely not before a closing fence.
   */
  function contentStart(code: number | null): State | undefined {
    return (
      initialSize
        ? factorySpace(
            effects,
            beforeContentChunk,
            types.linePrefix,
            initialSize + 1
          )
        : beforeContentChunk
    )(code);
  }

  /**
   * Before math content, after optional prefix.
   */
  function beforeContentChunk(code: number | null): State | undefined {
    if (code === codes.eof) {
      return after(code);
    }

    if (markdownLineEnding(code)) {
      return effects.attempt(
        nonLazyContinuation,
        beforeNonLazyContinuation,
        after
      )(code);
    }

    effects.enter("mathFlowValue");
    return contentChunk(code);
  }

  /**
   * In math content.
   */
  function contentChunk(code: number | null): State | undefined {
    if (code === codes.eof || markdownLineEnding(code)) {
      effects.exit("mathFlowValue");
      return beforeContentChunk(code);
    }

    effects.consume(code);
    return contentChunk;
  }

  /**
   * After math (ha!).
   */
  function after(code: number | null): State | undefined {
    effects.exit("mathFlow");
    return ok(code);
  }

  function tokenizeClosingFence(
    this: TokenizeContext,
    effects: Effects,
    ok: State,
    nok: State
  ): State {
    let size = 0;

    assert(self.parser.constructs.disable.null, "expected `disable.null`");

    return factorySpace(
      effects,
      beforeSequenceClose,
      types.linePrefix,
      self.parser.constructs.disable.null.includes("codeIndented")
        ? undefined
        : constants.tabSize
    );

    /**
     * In closing fence, after optional whitespace, at sequence.
     */
    function beforeSequenceClose(code: number | null): State | undefined {
      effects.enter("mathFlowFence");
      effects.enter("mathFlowFenceSequence");
      return sequenceClose(code);
    }

    /**
     * In closing fence sequence.
     */
    function sequenceClose(code: number | null): State | undefined {
      if (code === codes.dollarSign) {
        size++;
        effects.consume(code);
        return sequenceClose;
      }

      if (size < sizeOpen) {
        return nok(code);
      }

      effects.exit("mathFlowFenceSequence");
      return factorySpace(effects, afterSequenceClose, types.whitespace)(code);
    }

    /**
     * After closing fence sequence, after optional whitespace.
     */
    function afterSequenceClose(code: number | null): State | undefined {
      if (code === codes.eof || markdownLineEnding(code)) {
        effects.exit("mathFlowFence");
        return ok(code);
      }

      return nok(code);
    }
  }
}

function tokenizeNonLazyContinuation(
  this: TokenizeContext,
  effects: Effects,
  ok: State,
  nok: State
): State {
  const self = this;

  return start;

  function start(code: number | null): State | undefined {
    if (code === null) {
      return ok(code);
    }

    assert(markdownLineEnding(code), "expected eol");
    effects.enter(types.lineEnding);
    effects.consume(code);
    effects.exit(types.lineEnding);
    return lineStart;
  }

  function lineStart(code: number | null): State | undefined {
    return self.parser.lazy[self.now().line] ? nok(code) : ok(code);
  }
}
