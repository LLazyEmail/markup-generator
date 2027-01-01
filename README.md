
# markup-generator

A small, dependency-light module for writing generated content to files — handles directory creation, UTF-8 defaults, stable/unique filenames, and typed errors, so consuming projects don't have to hand-roll `mkdirSync`/`writeFileSync` logic. 

Written on TypeScript, can generate a uniquie filenames.

Arthur calling it **WRITE** because one of the main goals for this project was to write a file on a disk

## Installation

```bash
npm install markup-generator
```

Requires **Node 20+**. Ships as a dual CJS/ESM build with bundled TypeScript types.

## Packages (v4)

`npm install markup-generator` is the only install path. Version 4.x ships as a **self-contained** package: the monorepo's internal `@llazyemail/*` modules are built and **bundled into** this package's `dist/`. They are not published separately (and the `@llazyemail` npm scope does not need to exist).

| Import from | Contents |
|-------------|----------|
| `markup-generator` | Full API: fs / write / read / email / template / cli helpers |
| `markup-generator/browser` | Browser-safe `generateFileName` only |
| `markup-generator` bin | `npx markup-generator name|write …` |

Internal layout (contributors only): [`packages/`](packages/) holds `@llazyemail/{fs,write,read,email,template,cli,core}`.

Upgrading from 3.x? See [MIGRATION.md](MIGRATION.md). Monorepo layout: [docs/v4-monorepo.md](docs/v4-monorepo.md).


## Why

Several sibling projects independently reinvented the same file-writing boilerplate — manual directory creation, raw `fs` calls, and ad-hoc error handling. This module centralizes that logic so every consumer gets the same guarantees: missing directories are created automatically, content is validated before writing, and failures come back as a single typed error instead of inconsistent thrown exceptions.

## API

### `writeGeneratedFile({ content, fileName, dir })`

Writes `content` to `dir/fileName`, creating `dir` if it doesn't exist. Defaults to UTF-8 encoding.

```js
const { writeGeneratedFile } = require('markup-generator');

const outPath = await writeGeneratedFile({
  content: '<html>...</html>',
  fileName: 'newsletter.html',
  dir: 'generated',
});
```

Resolves with the absolute path written to. Throws `MarkupGeneratorError` on failure (see [Error handling](#error-handling)).

### `writeGeneratedEmail({ content, fileName, label, dir })`

A higher-level wrapper around `writeGeneratedFile`, purpose-built for email-generation scripts, with graceful failure handling. **Silent by default since 4.0.0** — pass `logger: console` to get the success / failure lines.

```js
const { writeGeneratedEmail } = require('markup-generator');

await writeGeneratedEmail({
  content: renderedHtml,
  fileName: 'hackernoon-email.html',
  label: 'Hackernoon',
  logger: console, // optional; omit for silent
});
```

- On success: writes the file and (with a logger) logs a confirmation.
- On `MarkupGeneratorError`: logs (with a logger) `❌ Failed to write <file> [<code>]: <message>`, sets `process.exitCode = 1`, and resolves `undefined` — **does not throw**.
- Any other error type still throws, so unexpected failures aren't silently swallowed.

### `generateFileName(prefix)`

Generates a unique filename by appending a UUID to `prefix`.

```js
const { generateFileName } = require('markup-generator');

generateFileName('hackernoon-email');
// → 'hackernoon-email-3f9c2a10-....html' (illustrative — check exact format in source)
```

> ⚠️ Because this appends a UUID, it produces a **different filename on every call**. Don't use it where a caller expects a stable, predictable filename — pass `fileName` explicitly to `writeGeneratedFile`/`writeGeneratedEmail` instead in that case.

### `readJson(path)` / `writeJson(path, data)`

Typed JSON read/write helpers (included in `markup-generator`).

```js
const { readJson, writeJson } = require('markup-generator');

const config = await readJson('config.json');
await writeJson('output.json', { updated: true });
```

Throws `MarkupGeneratorError` with code `JSON_READ` (file couldn't be read) or `JSON_PARSE` (invalid JSON) on failure.

### `loadData(path)`

Loads a data module — `.json` files are parsed via `readJson`; `.js`/`.mjs`/`.cjs` files are loaded via dynamic import (CJS-safe, so it works correctly even when bundled/transpiled to CommonJS). Resolved relative to `process.cwd()` unless the path is already absolute.

```js
const { loadData } = require('markup-generator');

const data = await loadData('content/data.js');
```

### `loadContent(path)`

Reads a plain content file (HTML, text, markdown) as a UTF-8 string. Resolved relative to `process.cwd()` unless already absolute.

```js
const { loadContent } = require('markup-generator');

const html = loadContent('templates/fallback.html');
```

### `resolveFromCwd(path)`

Resolves a path relative to `process.cwd()`, unless it's already absolute. Used internally by the read/write helpers above; exported for consumers who want the same resolution behavior in their own scripts.

```js
const { resolveFromCwd } = require('markup-generator');

resolveFromCwd('output/file.html'); // → absolute path
```

### `generateTemplate({ render, argv, cwd, defaultTemplateId, defaultDataPath })`

An end-to-end CLI helper for "render a template, write the result" scripts — parses CLI arguments, loads data/content, calls your `render` function, and writes the output, all in one call.

```js
const { generateTemplate } = require('markup-generator');
const { renderTemplate } = require('./dist/index.cjs.js');

generateTemplate({
  render: renderTemplate,
  argv: process.argv,
  defaultDataPath: 'content/content2.js',
}).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
```

> This bundles CLI parsing, data loading, and rendering-orchestration into one call. If your script's argument format or fallback-content logic diverges from the built-in defaults, use the lower-level `parseArgv`/`loadData`/`loadContent`/`writeGeneratedFile` pieces directly instead.

### Deprecated / removed in 4.0.0

- `writeHTML(fileName, data, dir)` — **deprecated**, use `writeGeneratedFile({ fileName, content, dir })`. Removed in v5.
- `isFolderExists(dir)` — **deprecated** alias of `ensureDir(dir)`. Removed in v5.
- `writeHTML` and `isFolderExists` each still work and emit a Node.js `DeprecationWarning` once per process, on the first call. `writeGeneratedFile` and `ensureDir` do not emit these warnings.
- The removal plan, affected repos and steps for 5.0.0 are in [docs/v5-deprecation-plan.md](docs/v5-deprecation-plan.md).
- `writingFile(content, prefix)` — **removed**, use `writeGeneratedFile({ content, prefix })`.

## Error handling

Every failure from this module is a `MarkupGeneratorError` — a single error class with a `code` field, so callers can branch on failure type without parsing message strings.

```ts
import { MarkupGeneratorError } from 'markup-generator';

try {
  await writeGeneratedFile({ content: '', fileName: 'out.html', dir: 'generated' });
} catch (error) {
  if (error instanceof MarkupGeneratorError) {
    console.error(`[${error.code}] ${error.message}`);
  } else {
    throw error;
  }
}
```

| Code | Meaning |
|---|---|
| `EMPTY_CONTENT` | `content` was an empty string |
| `NOT_A_STRING` | `content` was not a string |
| `FILE_EXISTS` | Target file already exists and wasn't expected to |
| `WRITE_FAILED` | The underlying file write failed |
| `JSON_READ` | A JSON file couldn't be read from disk |
| `JSON_PARSE` | A file's contents were not valid JSON |

## Development

```bash
pnpm install
pnpm exec turbo run build test lint   # all workspace packages
pnpm exec tsc --noEmit                # root typecheck
pnpm run publish:dry                  # pnpm -r publish --dry-run (never publishes)
```

Test runner: **Vitest** (migrated from Jest). Build tool: **tsup**.

## CI / GitHub Actions

| Workflow | File | Runs on | What it does |
| --- | --- | --- | --- |
| CI | `ci.yml` | Push and PRs to `main` | On Node 22, 24 and 26: `pnpm install --frozen-lockfile`, lint, root typecheck, Turbo build and test for every workspace package, then `pnpm run test:coverage`. |
| Render with email-template-workflows | `render-with-action.yml` | Push and PRs to `main`, manual | Builds, renders a smoke HTML file with the built CLI and library, and uploads it as the `smoke-rendered` artifact. On PRs it also comments the file list; the run summary shows the same table. |
| Version packages | `changesets.yml` | Push to `main` | While unreleased `.changeset/*.md` files exist, keeps a *Version packages* PR open (`changeset version`). Merging it runs `pnpm run release` (`scripts/release-tag.sh`), which tags `markup-generator@<version>` and creates the GitHub Release, then dispatches `npm-publish.yml`. |
| Publish to npm | `npm-publish.yml` | A published GitHub release, a dispatch from `changesets.yml`, or manual | Typecheck, Turbo build/test/lint, a `--dry-run` pack, then `pnpm -r publish --provenance` of the root `markup-generator` package using npm trusted publishing (OIDC). The `@llazyemail/*` workspace packages are private and bundled into it, so they are never published. A version that is already on npm is skipped. No `NPM_TOKEN` is used. |

There are no scheduled jobs or report issues in this repo.

## Migration

See `MIGRATION.md` for breaking-change notes between major versions.

## License

See `LICENSE`.

See also [docs/using-as-core-of-larger-project.md](docs/using-as-core-of-larger-project.md) for integration patterns.
## Typed errors

All failures throw or return `MarkupGeneratorError` with a stable `code`. See the Error handling section.


## Release

Versions are managed with [Changesets](https://github.com/changesets/changesets), and npm publishing goes through **npm trusted publishing** (OIDC) in `npm-publish.yml`. No `NPM_TOKEN` secret is used anywhere. The next planned versions (4.2.0 for the `[Unreleased]` work, then 5.0.0 removing deprecated APIs) are described in [docs/v5-deprecation-plan.md](docs/v5-deprecation-plan.md).

1. **Add a changeset** for every user-facing change: `pnpm changeset` (commit the `.changeset/*.md` file with your PR).
2. **Version packages PR.** On every push to `main`, `changesets.yml` (changesets/action v2) keeps a *Version packages* PR open while fragments are pending. It runs `changeset version`, which bumps `package.json` and writes `CHANGELOG.md`.
3. **Tag and GitHub Release.** When you merge that PR, the same workflow runs `pnpm run release` (`scripts/release-tag.sh`). If the new version isn't on npm yet, it runs `changeset git-tag`, and the action pushes the tag `markup-generator@<version>` and creates the GitHub Release from the changelog entry. If the version is already on npm, nothing is tagged.
4. **Publish.** `changesets.yml` then dispatches `npm-publish.yml` on that tag with `dry_run=false`. That workflow typechecks, builds, tests, does a dry-run pack and runs `pnpm -r publish --provenance`. Only the root `markup-generator` package is published; the `@llazyemail/*` workspace packages are private and bundled into it. A version already on npm is skipped.

Why the dispatch: npm's trusted publisher for `markup-generator` is registered for `npm-publish.yml`, so `changesets.yml` can't publish itself, and a GitHub Release created with `GITHUB_TOKEN` doesn't fire `release: published`.

Other ways to run `npm-publish.yml`:

- Publish a GitHub Release by hand (fires `release: published`).
- Run it manually from the Actions tab. `dry_run` defaults to **true**, so a manual run only packs unless you untick it.

Tags: releases up to 4.1.0 used `v<version>` tags. From the next release on, tags are `markup-generator@<version>` (the Changesets monorepo format).

Never hand-edit `version` in `package.json` or released sections of `CHANGELOG.md`, and don't publish from a local machine.

## Examples

Runnable usage examples live in [`examples/`](examples/). Each one is a small
TypeScript script that uses the public API:

```bash
pnpm install
pnpm run build                  # needed by examples that import 'markup-generator'
pnpm exec tsx examples/write-newsletter.ts
pnpm exec tsx examples/read-frontmatter.ts
pnpm exec tsx examples/validate-and-write.ts
pnpm exec tsx examples/error-handling.ts
pnpm exec tsx examples/write-generated-email.ts
```

| Script | Shows |
| --- | --- |
| `write-newsletter.ts` | `writeGeneratedFile` with a unique `prefix` filename (`pnpm run example` runs this one) |
| `read-frontmatter.ts` | `readFrontMatter` |
| `validate-and-write.ts` | `validateTemplateData` / `hasErrors`, then `writeGeneratedFile` |
| `error-handling.ts` | `MarkupGeneratorError` codes `EMPTY_CONTENT` and `FILE_EXISTS` |
| `write-generated-email.ts` | `writeGeneratedEmail` with a `logger`, success and handled failure |

See [`examples/README.md`](examples/README.md) for the expected output of each script.
`tests/examples.test.ts` runs all of them during `pnpm test`, so the examples stay working.

### Structured validation

`validateTemplateData(data)` and `hasErrors(results)` are exported from `markup-generator`.
They return structured `{ level, message, field? }` results and never print anything themselves:

```ts
import { validateTemplateData, hasErrors } from 'markup-generator';

const results = validateTemplateData({ title: '', preview: 123 });
if (hasErrors(results)) {
  console.error(results);
}
```

`validateTemplateData` also returns a warning when `previewText` is present, non-null, and not a string.
The shared validation messages are exported from `markup-generator` as `TEMPLATE_MESSAGES`.

### HTML sanity checks

`checkHtmlSanity(html)` is exported from `markup-generator`. It is a pure check
for generated email HTML and returns the same structured results without printing:

```ts
import { checkHtmlSanity, hasErrors } from 'markup-generator';

const issues = checkHtmlSanity('<table width="100%"><tr><td>Hello</td></tr></table>');
if (hasErrors(issues)) {
  console.error(issues);
}
```

Empty or non-string input and text without an HTML tag produce errors. HTML without
a `<table>`, or shorter than 40 characters, produces warnings. An empty result
array means that all checks passed.
