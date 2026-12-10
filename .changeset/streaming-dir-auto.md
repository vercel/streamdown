---
"streamdown": patch
---

Keep a streaming paragraph on one side with `dir="auto"`. While `isAnimating` is true, the block that is still arriving takes its direction from its first letter, so text that mixes RTL and LTR words no longer jumps from side to side as tokens arrive. Once the block is finished it uses the letter count as before, so a paragraph that starts with an English word but is mostly Persian or Arabic can switch to RTL once, when it finishes.
