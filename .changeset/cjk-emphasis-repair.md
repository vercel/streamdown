---
"remend": patch
"streamdown": patch
---

Stop showing stray emphasis markers after CJK text while streaming with `@streamdown/cjk`. In `这是**“重点”**内容`, `` 运行**`ls`**命令 `` or `これは**「重要」**です`, remend followed CommonMark and read the closing `**` as an opener, so it appended another `**` that stayed at the end of the line until the paragraph finished. remend gets an opt-in `cjkEmphasis` option that opens and closes emphasis as `remark-cjk-friendly` does, which Streamdown turns on with `plugins.cjk`. Without the option remend still follows CommonMark.
