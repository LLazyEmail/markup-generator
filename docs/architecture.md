# Architecture

How `markup-generator` is put together and what it does at runtime. Everything
below was checked against the source in `src/` and `packages/*/src` (v4.2.0).
Per-package API references live in [packages/](./packages/README.md); this page
ties them together: module layout, public API, the two template pipelines,
validation and error handling. Where behaviour is surprising it is called out
as *current behaviour* rather than changed.

## 1. Module layout

`markup-generator` is a pnpm + Turborepo monorepo. Only the root package is
published; the `@llazyemail/*` packages are private workspace modules that tsup
bundles into the root `dist/` (`noExternal: [/^@llazyemail\//]`). The only
runtime dependency installed from npm is `gray-matter`.

| Module | Path | Responsibility | Depends on |
|--------|------|----------------|------------|
| `@llazyemail/fs` | `packages/fs` | `ensureDir` (+ deprecated `isFolderExists`), `resolveFromCwd`, `pathExists`, `listTemplateFiles`, `MarkupGeneratorError`, `DEFAULT_MESSAGES`, `formatMarkupError`, `createConsoleLogger` | — (leaf) |
| `@llazyemail/write` | `packages/write` | `writeGeneratedFile`, `generateFileName`, deprecated `writeHTML`; re-exports the error type | fs |
| `@llazyemail/read` | `packages/read` | `readSourceFile`, `readFrontMatter` (gray-matter), `readJson`, `writeJson`, `loadData`, `loadContent`, `importEsm` | write (for the error type), gray-matter |
| `@llazyemail/email` | `packages/email` | `writeGeneratedEmail` | write |
| `@llazyemail/cli` | `packages/cli` | `parseArgv`, `runCli`, `formatCliError`, `isVerboseArgv` | write, fs |
| `@llazyemail/template` | `packages/template` | `generateTemplate`, `buildFallbackContent`, `TemplateGenerator` / `createGenerator`, `interpolate`, `wrapHtmlDocument`, `validateTemplateData`, `hasErrors` | cli, read, write, fs |
| `@llazyemail/core` | `packages/core` | Phase 0 stub (`PHASE0_STUB`), not used by the root | — |
| root | `src/index.ts`, `src/browser.ts`, `src/cli.ts` | Public barrel, browser subpath, bin | all of the above |

`MarkupGeneratorError` lives in `@llazyemail/fs` so that fs, read and write can
all throw the same class without a dependency cycle; `@llazyemail/write` and the
root barrel re-export it, so `instanceof` works across packages.

```mermaid
graph BT
  fs["@llazyemail/fs"]
  write["@llazyemail/write"] --> fs
  read["@llazyemail/read"] --> write
  read --> gm["gray-matter"]
  email["@llazyemail/email"] --> write
  cli["@llazyemail/cli"] --> write
  cli --> fs
  template["@llazyemail/template"] --> cli
  template --> read
  template --> write
  template --> fs
  root["markup-generator (src/)"] --> fs
  root --> write
  root --> read
  root --> email
  root --> cli
  root --> template
```

## 2. Public API

### Entry points (`package.json` `exports` / `bin`)

| Entry | Built from | Contents |
|-------|-----------|----------|
| `markup-generator` | `src/index.ts` | Node barrel (ESM + CJS + types) |
| `markup-generator/browser` | `src/browser.ts` | `generateFileName` only (no Node APIs) |
| bin `markup-generator` | `src/cli.ts` → `dist/cli.cjs` | runs `runCli()`; on rejection prints `formatCliError(error, verbose)` to stderr and exits 1 |

### Root barrel (`src/index.ts`)

- `export *` from fs, write, read, email and cli.
- From template, explicit named re-exports only: `buildFallbackContent`,
  `generateTemplate`, `TemplateGenerator`, `createGenerator`,
  `DEFAULT_OUT_DIR` and the types `RenderTemplate`, `GenerateTemplateOptions`,
  `TemplateCatalogEntry`, `GeneratorConfig`, `RenderOptions`, `WriteOptions`.
  The explicit list avoids duplicate `loadData` / `loadContent` /
  `TemplateData` exports that template also re-exports from read.

So on `main` the template helpers `interpolate`, `wrapHtmlDocument`,
`DEFAULT_TEMPLATE_EXTENSIONS`, `validateTemplateData` and `hasErrors` are
reachable only through the internal `@llazyemail/template` module, not from
`markup-generator` (re-exporting the validation helpers is proposed in an open
PR). `writingFile` was removed in v4; `writeHTML` and `isFolderExists` are
deprecated aliases kept until v5.

## 3. Template generation pipelines

There are two independent pipelines.

### 3.1 `generateTemplate(options)` — argv-driven, caller-supplied renderer

`packages/template/src/generate-template.ts`. Options: `render` (required,
synchronous), `argv` (default `process.argv`), `cwd` (default
`process.cwd()`), `defaultTemplateId` (default `'hn'`), `defaultDataPath`
(default `'content/content2.js'`).

1. **Parse argv** with `parseArgv` and read `--template`, `--data`,
   `--content`, `--out`.
2. **Template id**: `--template` → `defaultTemplateId` → `'hn'`. The value
   must be a non-empty string and is trimmed; otherwise it throws a plain
   `Error('--template must be a non-empty string')`. A bare `--template` flag
   is `true` and therefore fails this check.
3. **Data path**: `resolve(cwd, --data)` or `resolve(cwd, defaultDataPath)`.
   A bare `--data` is truthy (`true`), so it becomes the path `"true"` and
   fails at load time.
4. **Load data** with `loadData`: `.json` (any case) is read and parsed;
   anything else is `import()`ed and resolves to `mod.default ?? mod`.
5. **Validate** with `validateTemplateData` (section 4). If any result is an
   error, it throws a plain
   `Error('template data validation failed: <level>: <message>; …')` that lists
   *all* results, warnings included. Nothing is rendered or written.
6. **Content**: `loadContent(--content, cwd)`; when no `--content` is given,
   or the file is empty, `buildFallbackContent(data)` is used. A missing
   content file throws `EREAD`.
7. **Render**: `options.render(templateId, { string: content, data })`. The
   result is written as-is; a non-string result fails later with
   `NOT_A_STRING`. Errors thrown by `render` propagate unchanged.
8. **Output path**: `--out` or `generated/<templateId>.html`, trimmed and
   required to be non-empty.
   - If `out` contains `/`, the file is
     `resolve(cwd, out, '..')/<basename>` (nested directories are created).
   - Otherwise the file is `resolve(cwd, 'generated')/<out>`.
   - *Current behaviour:* a trailing slash (`--out dist/`) gives an empty
     basename, and `writeGeneratedFile` then generates `file-<uuid>.html` in
     the parent directory. Backslash-only paths contain no `/`, so they stay
     under `generated/`.
9. **Write** through `writeGeneratedFile` (default: overwrite) and resolve to
   the absolute output path.

`buildFallbackContent(data)` returns a centred table with
`<h1>${data.title || '[Generated Template]'}</h1>` and
`<p>${data.preview || ''}</p>`. It does **not** HTML-escape its input.

### 3.2 `TemplateGenerator` / `createGenerator(config)` — catalog-style renderer

`packages/template/src/templateGenerator.ts`. Config defaults: `root` =
cwd, `templatesDir` = `<root>/src/templates`, `dataDir` =
`<root>/src/data`, `outDir` = `'generated'`, `skipFiles` =
`index.js, index2.js, registry.ts, registry.js`, `extensions` =
`/\.(ts|js|html)$/`. All resolved paths are stored as readonly properties.

**Payload resolution (`loadPayload`)**

1. `dataPath` (resolved against `root`) → `loadData`.
2. else `samplePayloads[templateId]` if the key exists (`in` check, so a key
   holding `undefined` still stops here and does not fall through).
3. else the first existing `<dataDir>/<templateId>.json|.js|.mjs|.cjs`.
4. else `undefined`.

**Rendering (`render(templateId, { payload?, dataPath? })`)**

1. Payload = `options.payload` when it is not `undefined` (so `null` skips
   loading), otherwise `loadPayload(templateId, options.dataPath)`.
2. `data` = the payload if it is a non-null object, else `{}`. Arrays are
   objects, but have no `title`, so they render like empty data.
3. A fallback fragment is built with `buildFallbackContent`, passing only
   string `title` / `preview`, HTML-escaped.
4. If `renderTemplate` is configured, return
   `renderTemplate(templateId, { string: fragment, data })` (raw `data`).
5. Else if `<templatesDir>/<templateId>.html` exists, return
   `interpolate(file, { templateId, ...data })`.
6. Else return `wrapHtmlDocument(fragment, title)`, where `title` is the
   string `data.title` or `templateId`.

**Interpolation and escaping**

- `{{key}}` / `{{ nested.key }}` insert the value HTML-escaped
  (`& < > " '` → `&amp; &lt; &gt; &quot; &#39;`); `{{{key}}}` inserts it raw.
- Objects/arrays are `JSON.stringify`ied; `null`, `undefined` and missing
  keys become `''`; numbers/booleans use `String()`.
- `wrapHtmlDocument(body, title = '')` emits a minimal HTML document and
  escapes the title only; the body is inserted as-is.

**Writing (`write(templateId, { out?, payload?, dataPath? })`)** renders, then
writes to `out` or `<outDir>/<templateId>.html`, resolved against `root`,
via `writeGeneratedFile`. An empty `out` falls back to the default.

Other methods: `listTemplateFiles()` delegates to fs (sorted; skip list and
`LATER.*` excluded; `[]` when the directory is missing);
`findCatalogEntry(id)` returns the first catalog entry whose `ids` contains
`id` (an entry without an `ids` array throws `TypeError`).

`TemplateGenerator` does **not** run `validateTemplateData`.

## 4. Validation flow

`packages/template/src/validate.ts`. `validateTemplateData(data)` is pure
and returns `ValidationResult[]` (`{ level: 'error' | 'warning', message,
field? }`); it never prints or throws.

| Input | Result |
|-------|--------|
| `null`, `undefined`, primitives | one error, "template data must be a non-null object", no `field` |
| object/array without a non-empty string `title` | error, `field: 'title'` |
| `preview` present (not `null`/`undefined`) and not a string | warning, `field: 'preview'` |
| `bodyContent` present (not `null`/`undefined`) and not a string | error, `field: 'bodyContent'` |

`hasErrors(results)` is true when any result has `level === 'error'`.
Only `generateTemplate` calls validation (step 5 above) and treats warnings as
non-fatal.

## 5. Reading and writing

- **`writeGeneratedFile({ content, dir?, fileName?, prefix?, ext?, overwrite? })`**
  returns the absolute path. `dir` defaults to `'generated'` (also when
  `''`) and is resolved from `process.cwd()`. Without `fileName` (or with
  `''`) the name is `generateFileName(prefix || 'file', ext || 'html')`.
  `overwrite: 'error'` throws `FILE_EXISTS` if the target exists, and this
  check runs **before** content validation. Falsy content → `EMPTY_CONTENT`;
  non-string content → `NOT_A_STRING`; whitespace-only content is accepted.
  Missing directories are created with `ensureDir`. Write failures →
  `WRITE_FAILED` with the fs error as `cause` (for example a `fileName`
  containing a sub-directory that does not exist).
- **`writeHTML`** (deprecated) shares the same validation and returns `void`.
- **`writeGeneratedEmail`** writes a stable `fileName` (no UUID) under
  `dir || 'generated'`. On `MarkupGeneratorError` or `Error` it logs
  through the optional logger, sets `process.exitCode = 1`, and returns
  `undefined`; non-Error throws are rethrown. It is silent without a logger.
- **`readJson` / `writeJson`**: `readJson` throws `JSON_READ` /
  `JSON_PARSE`. `writeJson` creates parent directories and writes pretty
  JSON (2-space indent + newline) or compact JSON. Values with no JSON form
  (`undefined`, functions, symbols) throw `JSON_WRITE` before anything is
  created; circular structures and `BigInt` throw `JSON_WRITE` with the
  `TypeError` as `cause`.
- **`readFrontMatter`** returns `{ frontMatter, markdown }` via gray-matter.
  Unlike the other readers it does not wrap failures: a missing file throws the
  raw `ENOENT` error and invalid YAML throws gray-matter's `YAMLException`.
- **`loadData`** does not check the shape of JSON data: arrays or `null`
  are returned as-is (and then rejected by validation in `generateTemplate`).
  A UTF-8 BOM makes JSON parsing fail with `JSON_PARSE`.

## 6. Error handling

`MarkupGeneratorError` has `name === 'MarkupGeneratorError'`, a readonly
`code`, and an optional non-enumerable `cause` (so `JSON.stringify` shows
only `name` and `code`). When no message is given, `DEFAULT_MESSAGES[code]`
is used.

| Code | Thrown by |
|------|-----------|
| `EMPTY_CONTENT`, `NOT_A_STRING`, `FILE_EXISTS`, `WRITE_FAILED` | `writeGeneratedFile`, `writeHTML` |
| `JSON_READ`, `JSON_PARSE` | `readJson` (also via `loadData` for `.json`) |
| `JSON_WRITE` | `writeJson` |
| `EIMPORT` | `loadData` for non-JSON modules |
| `EREAD` | `readSourceFile`, `loadContent`, `listTemplateFiles` |

Not everything throws `MarkupGeneratorError`: `generateTemplate` throws plain
`Error`s for bad flags and validation failures, `readFrontMatter` throws raw
errors, and `render` errors propagate as-is. Callers that branch on `code`
should check `instanceof MarkupGeneratorError` first.

Formatting helpers:

- `formatMarkupError(err)` → `[CODE] message (cause: …)` for
  `MarkupGeneratorError` (cause shown only when it is an `Error`),
  `message` for other `Error`s, `String(err)` otherwise.
- `formatCliError(err, verbose)` → `[CODE] message`, plus stack and
  `Caused by:` when verbose; used by `src/cli.ts`.
- `createConsoleLogger({ verbose })` writes info to stdout and formatted
  errors to stderr; `debug` exists only when verbose.

## 7. CLI

`runCli(argv = process.argv)` handles two commands:

- `name [--prefix p] [--ext e]` prints `generateFileName(p, e)`.
- `write --file <path> [--prefix p] [--dir d] [--ext e]` reads the file and
  writes it with a generated name; without `--file` it logs usage to stderr.

Any other command prints usage. Errors are logged and set
`process.exitCode = 1`; the library never calls `process.exit` (the bin
wrapper in `src/cli.ts` does, only for rejections from `runCli`).
`parseArgv` supports `--key=value`, `--key value` and bare `--key`
(`true`); repeated flags keep the last value; single-dash tokens and
positionals (other than the command) are ignored.

## 8. Build, test and release

- Build: `pnpm build` (tsup) produces `dist/index.*`, `dist/browser.*` and
  `dist/cli.cjs`.
- Tests: root `tests/` plus `packages/*/tests`, run by
  `pnpm exec turbo run build test`. Root vitest aliases `@llazyemail/*` to
  package sources so coverage measures the TypeScript that runs.
- CI (`.github/workflows/ci.yml`): lint (soft), typecheck, turbo build + test
  on Node 22/24/26, coverage on Node 22.
- Releases use Changesets; see [AGENTS.md](../AGENTS.md).
