---
"markup-generator": minor
---

Add `checkHtmlSanity(html)` in `@llazyemail/template`. Pure function returning structured `{ level, message, field? }` results (empty, no tag, missing `<table>`, very short). Does not print.
