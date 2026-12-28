# Test fixtures

Trimmed real-world inputs for tests. Not part of the published package.

- `newsletter.md` — short HackerNoon-style source with title / preview
- `recipes.md` — front-matter list of cards (title, subtitle, image, link)

Use these from Vitest with `readFileSync` + `readFrontMatter` / `loadContent`.
Do not treat them as production templates.
