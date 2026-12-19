---
"markup-generator": patch
---

`writeJson` now throws `MarkupGeneratorError('JSON_WRITE')` for values that have no JSON representation (`undefined`, functions, symbols). Previously pretty mode (the default) silently wrote the invalid text `undefined` to the file.
