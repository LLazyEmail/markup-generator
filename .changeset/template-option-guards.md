---
"markup-generator": minor
---

`validateTemplateData` now also checks `previewText` (warning if present and not a string). Validation messages are exported as `TEMPLATE_MESSAGES` so CLI and tests share the same wording.
