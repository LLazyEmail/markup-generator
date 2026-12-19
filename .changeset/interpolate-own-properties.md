---
"markup-generator": patch
---

fix(template): `interpolate` only reads own properties, so inherited keys such as `{{constructor}}` or `{{toString}}` render as an empty string instead of leaking prototype functions into the output
