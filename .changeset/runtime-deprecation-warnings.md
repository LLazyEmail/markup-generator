---
"markup-generator": minor
---

`writeHTML` and `isFolderExists` now emit a one-time `DeprecationWarning` when called. They still work; the warning points at the v5 replacements (`writeGeneratedFile` and `ensureDir`).
