# CLI, validation and errors reference

This page is a hands-on reference for the `markup-generator` command line,
the structured validation helpers, every `MarkupGeneratorError` code, and the
front-matter / Markdown readers. Every command, flag, message and exit code
below was checked against the sources in `src/` and `packages/*/src` and by
running the built `dist/cli.cjs`. The behaviour is also locked in by
[`tests/cli-and-errors-edge-cases.test.ts`](../tests/cli-and-errors-edge-cases.test.ts).

For the overall module layout and pipeline design, see the package docs under
[`docs/packages/`](packages/README.md).

## Contents

- [1. CLI binary](#1-cli-binary)
- [2. Commands, flags and exit codes](#2-commands-flags-and-exit-codes)
- [3. Argument parsing rules](#3-argument-parsing-rules)
- [4. CLI error output and verbose mode](#4-cli-error-output-and-verbose-mode)
- [5. `generateTemplate` command-line flags](#5-generatetemplate-command-line-flags)
- [6. Validation rules](#6-validation-rules)
- [7. `MarkupGeneratorError` codes](#7-markupgeneratorerror-codes)
- [8. Front matter and Markdown reading](#8-front-matter-and-markdown-reading)
- [9. Other readers: `readSourceFile`, `readJson`, `loadData`, `loadContent`](#9-other-readers-readsourcefile-readjson-loaddata-loadcontent)
- [10. Browser entry (`markup-generator/browser`)](#10-browser-entry-markup-generatorbrowser)
- [11. Known quirks](#11-known-quirks)

## 1. CLI binary

`package.json` declares one binary:

```json
"bin": { "markup-generator": "./dist/cli.cjs" }
```

`dist/cli.cjs` is built from [`src/cli.ts`](../src/cli.ts), a thin wrapper
around `runCli()` from `@llazyemail/cli`
([`packages/cli/src/bin.ts`](../packages/cli/src/bin.ts)):

```ts
const verbose = isVerboseArgv(process.argv);
runCli().catch((error) => {
  console.error(formatCliError(error, verbose));
  process.exit(1);
});
```

Run it without installing globally:

```bash
npx markup-generator --help
# from a checkout, after pnpm install && pnpm build:
node dist/cli.cjs --help
```

The command is always `argv[2]` (the first argument after the script name).

## 2. Commands, flags and exit codes

### Usage text

Running the binary with no command, with `--help`, `-h`, `help`, or with any
unknown command prints this usage text to **stdout** and exits with **0**:

```text
usage:
  markup-generator name --prefix newsletter --ext html
  markup-generator write --file ./in.html --prefix newsletter --dir generated
```

There is no dedicated `--help` flag; `--help` simply is not a known command,
so it falls through to the usage text. Commands are case-sensitive (`WRITE`
prints usage).

### `name`

Prints a unique file name `{prefix}-{uuid}.{ext}` to stdout. Nothing is written
to disk.

| Flag | Default | Notes |
|------|---------|-------|
| `--prefix` | `file` | Used as-is; an empty or bare flag falls back to the default. |
| `--ext` | `html` | Leading dots are stripped (`--ext .md` → `.md`). If nothing is left after stripping (for example `--ext ...`), `html` is used. |

```bash
npx markup-generator name
# file-3f0c…-….html
npx markup-generator name --prefix newsletter --ext txt
# newsletter-3f0c…-….txt
npx markup-generator name --prefix=news --ext=.md
# news-3f0c…-….md
```

Exit code: **0**.

### `write`

Reads `--file` as UTF-8 and writes its content to a new unique file through
`writeGeneratedFile`, then prints the absolute path of the written file to
stdout.

| Flag | Default | Notes |
|------|---------|-------|
| `--file` | *(required)* | Path of the input file, resolved from the current working directory. |
| `--prefix` | `file` | Prefix of the generated file name. |
| `--dir` | `generated` | Output directory, resolved from the current working directory. Missing (nested) directories are created. |
| `--ext` | `html` | Output extension; same normalisation as `name`. |

```bash
npx markup-generator write --file ./in.html --prefix newsletter --dir generated
# /abs/path/generated/newsletter-<uuid>.html
npx markup-generator write --file=./in.html --dir out/nested
# /abs/path/out/nested/file-<uuid>.html
```

`write` always generates a new UUID name; it never overwrites an existing
generated file and has no flag for a fixed output name. Content is copied
byte-for-byte as text; whitespace-only input is accepted, but a completely
empty input file fails with `EMPTY_CONTENT`.

### Exit codes

| Situation | Stream | Exit code |
|-----------|--------|-----------|
| No command / unknown command / `--help` | usage on stdout | 0 |
| `name` succeeds | file name on stdout | 0 |
| `write` succeeds | absolute output path on stdout | 0 |
| `write` without `--file` (or `--file` bare / empty) | `usage: markup-generator write --file ./in.html [--prefix newsletter] [--dir generated]` on stderr | 1 |
| `write --file` points to a missing file | `ENOENT: no such file or directory, open '<path>'` on stderr | 1 |
| `write --file` points to a directory | `EISDIR: illegal operation on a directory, read` on stderr | 1 |
| `write --file` is an empty file | `[EMPTY_CONTENT] content variable is empty` on stderr | 1 |
| `--dir` points to an existing regular file | `[WRITE_FAILED] file not written (cause: ENOTDIR: …)` on stderr | 1 |

On failure `runCli` catches the error, writes it to stderr and sets
`process.exitCode = 1`. The wrapper in `src/cli.ts` only calls
`process.exit(1)` if `runCli` itself rejects, which does not happen for
normal command failures.

## 3. Argument parsing rules

Both `runCli` and `generateTemplate` use the same parser, `parseArgv`
([`packages/cli/src/parseArgv.ts`](../packages/cli/src/parseArgv.ts)):

- `--key=value` → `'value'`. Only the first `=` splits, so `--q=a=b` gives
  `'a=b'`; `--key=` gives `''`.
- `--key value` → `'value'`, as long as the next token does **not** start
  with `--`. A following single-dash token is taken as the value
  (`--a -b` → `{ a: '-b' }`).
- A bare `--key` (last token, or followed by another `--flag`) → `true`.
- Tokens that do not start with `--` are ignored, except the command in
  `argv[2]`.
- If a flag is repeated, the last occurrence wins.
- Values are never converted to numbers or booleans.

The CLI treats bare flags (`true`) and empty values (`''`) as "not given", so
they fall back to the defaults in the tables above. Unknown flags are ignored
silently.

Global flags: `--verbose` / `-v` switch on detailed error output (see next
section). Because the command is `argv[2]`, these flags must come **after**
the command: `markup-generator write --file x.html --verbose`. Putting
`--verbose` first makes it the command, which prints usage and exits 0.

## 4. CLI error output and verbose mode

Command failures are formatted by the CLI logger
(`createConsoleLogger` + `formatMarkupError`):

| Error type | Normal output | With `--verbose` / `-v` |
|------------|---------------|---------------------------|
| `MarkupGeneratorError` | `[CODE] message`, plus ` (cause: <cause.message>)` when the cause is an `Error` | the same line, followed by the stack trace |
| other `Error` (for example `ENOENT` from reading `--file`) | `message` | `message`, followed by the stack trace |

Example:

```bash
npx markup-generator write --file ./missing.html
# ENOENT: no such file or directory, open './missing.html'      (exit 1)

npx markup-generator write --file ./missing.html --verbose
# ENOENT: no such file or directory, open './missing.html'
# Error: ENOENT: no such file or directory, open './missing.html'
#     at readFileSync (…)                                       (exit 1)
```

`formatCliError(error, verbose)` is the formatter used by the `src/cli.ts`
wrapper for rejected promises. It prints `[CODE] message` for
`MarkupGeneratorError`, and in verbose mode adds the stack and a
`Caused by: …` line.

## 5. `generateTemplate` command-line flags

`generateTemplate(options)` is a library helper for "load data → validate →
render → write" scripts. It reads `options.argv` (default `process.argv`)
with the same `parseArgv`, and resolves relative paths against
`options.cwd` (default `process.cwd()`).

| Flag | Default | Notes |
|------|---------|-------|
| `--template` | `options.defaultTemplateId`, else `hn` | Passed to your `render(templateId, …)`. A bare or blank value throws `Error('--template must be a non-empty string')`. |
| `--data` | `options.defaultDataPath`, else `content/content2.js` | `.json` is read with `readJson`; any other extension is loaded as a module (`EIMPORT` on failure). |
| `--content` | none | Optional content file. When omitted (or empty) the fallback HTML from `buildFallbackContent(data)` is used. |
| `--out` | `generated/{templateId}.html` | If it contains `/`, the last segment is the file name and the rest is the directory; otherwise the file goes to `generated/`. |

Errors:

- Invalid data → plain `Error` with
  `template data validation failed: error: …; warning: …` (all results,
  including warnings, are listed).
- Missing / invalid JSON data → `JSON_READ` / `JSON_PARSE`.
- Missing content file → `EREAD`.

Warnings alone (for example a non-string `preview`) do **not** stop
generation.

## 6. Validation rules

[`packages/template/src/validate.ts`](../packages/template/src/validate.ts)
exports `validateTemplateData(data)` and `hasErrors(results)`.
`validateTemplateData` is pure: it never prints and never throws. It returns
an array of `ValidationResult` objects:

```ts
type ValidationLevel = 'error' | 'warning';
interface ValidationResult {
  level: ValidationLevel;
  message: string;
  field?: string;
}
```

Rules, applied in this order:

| # | Condition | Level | `field` | Message |
|---|-----------|-------|-----------|---------|
| 1 | `data` is `null`, `undefined`, or not an object (string, number, boolean, bigint, symbol) | error | — | `template data must be a non-null object` |
| 2 | `title` is missing, not a string, empty, or whitespace-only | error | `title` | `title is required and must be a non-empty string` |
| 3 | `preview` is present (not `null`/`undefined`) and not a string | warning | `preview` | `preview should be a string when present` |
| 4 | `bodyContent` is present (not `null`/`undefined`) and not a string | error | `bodyContent` | `bodyContent must be a string when present` |

Details:

- Rule 1 returns immediately, so a non-object never produces field results.
- Arrays are objects in JavaScript, so `[]` reaches rule 2 and fails with the
  `title` error instead of the "non-null object" error.
- `null` and `undefined` values for `preview` / `bodyContent` count as
  "absent".
- Extra fields are ignored.
- `title` is checked as stored; it is not trimmed in the data, only for the
  emptiness check.
- `title` is read with a normal property lookup, so a `title` inherited
  from the prototype chain satisfies rule 2.

`hasErrors(results)` returns `true` only when at least one result has
`level === 'error'`. An empty array or warnings only return `false`.

```ts
import { validateTemplateData, hasErrors } from '@llazyemail/template';
// (`markup-generator` re-exports these once the root export change lands)

const results = validateTemplateData({ title: 'Issue 12', preview: 42 });
// [{ level: 'warning', field: 'preview', message: 'preview should be a string when present' }]
hasErrors(results); // false
```

## 7. `MarkupGeneratorError` codes

[`packages/fs/src/errors.ts`](../packages/fs/src/errors.ts) defines the single
error class shared by all packages (`@llazyemail/write` re-exports it).

```ts
new MarkupGeneratorError(code, message = DEFAULT_MESSAGES[code], options = {})
```

- `name` is `'MarkupGeneratorError'`; `code` is readonly.
- `options.cause` is stored as a non-enumerable `cause` property, only when
  the `cause` key is present in `options`.
- It extends `Error`, so `instanceof Error` is `true`. There are no
  subclasses; branch on `error.code` after `instanceof MarkupGeneratorError`.
- `message` and `stack` are non-enumerable, so `JSON.stringify(error)`
  returns only `{"code":"…","name":"MarkupGeneratorError"}`. Serialise
  `{ code, message }` yourself if you need the message.

| Code | Default message (`DEFAULT_MESSAGES`) | Thrown by |
|------|----------------------------------------|-----------|
| `EMPTY_CONTENT` | `content variable is empty` | `writeGeneratedFile`, `writeHTML` (falsy content) |
| `NOT_A_STRING` | `content variable is not a string` | `writeGeneratedFile`, `writeHTML` |
| `FILE_EXISTS` | `file already exists` (the writer passes `file already exists: <path>`) | `writeGeneratedFile` with `overwrite: 'error'` |
| `WRITE_FAILED` | `file not written` | `writeGeneratedFile`, `writeHTML` when the fs write fails |
| `JSON_READ` | `failed to read JSON file` | `readJson` (also `loadData` for `.json`) |
| `JSON_PARSE` | `failed to parse JSON file` | `readJson` (also `loadData` for `.json`) |
| `JSON_WRITE` | `failed to write JSON file` | `writeJson` |
| `EIMPORT` | `failed to import module` | `loadData` for non-JSON modules |
| `EREAD` | `failed to read path` | `readSourceFile`, `loadContent`, `listTemplateFiles` |

The readers and writers usually pass a more specific message that includes the
path, for example `Failed to read JSON file "data.json": ENOENT: …`, with the
original error as `cause`.

Not every failure is a `MarkupGeneratorError`:

- `readFrontMatter` lets the raw fs error (`ENOENT`, `EISDIR`) or
  gray-matter's `YAMLException` through.
- The CLI's `readFileSync` for `--file` throws the raw fs error.
- `generateTemplate` throws plain `Error`s for bad flags and failed
  validation.

```ts
import { MarkupGeneratorError } from 'markup-generator';

try {
  // …
} catch (error) {
  if (error instanceof MarkupGeneratorError && error.code === 'JSON_PARSE') {
    // handle invalid JSON
  }
  throw error;
}
```

## 8. Front matter and Markdown reading

`readFrontMatter(filename)`
([`packages/read/src/readFrontMatter.ts`](../packages/read/src/readFrontMatter.ts))
reads the file as UTF-8 and parses it with
[gray-matter](https://github.com/jonschlinkert/gray-matter). It returns
`{ frontMatter, markdown }`, where `frontMatter` is the parsed YAML object
and `markdown` is the body **after** the closing delimiter.

| Input | `frontMatter` | `markdown` |
|-------|-----------------|--------------|
| `---\ntitle: Hello\n---\n\n# Body\n` | `{ title: 'Hello' }` | `'\n# Body\n'` (leading blank line kept) |
| No front matter | `{}` | the whole file |
| Empty front matter (`---\n---\n`) | `{}` | the body |
| Empty file | `{}` | `''` |
| UTF-8 BOM before `---` | parsed normally | body without the BOM |
| CRLF line endings | parsed normally | body keeps `\r\n` |
| `---json` … `---` | parsed as JSON | the body |
| TOML `+++` … `+++` | `{}` (TOML is not enabled by default) | the whole file, including `+++` |
| `---` block not at the start of the file | `{}` | the whole file |
| YAML dates (`date: 2026-01-02`) | JavaScript `Date` objects | — |
| YAML numbers / booleans / lists / nested maps | native JS values | — |
| Unicode (for example Ukrainian text, emoji) | preserved | preserved |
| Invalid YAML | throws gray-matter `YAMLException` | — |
| Opening `---` without a closing `---` | throws `YAMLException` | — |
| Missing file | throws raw `ENOENT` error | — |
| Path is a directory | throws raw `EISDIR` error | — |

Unlike `readSourceFile`, `readFrontMatter` does not wrap errors in
`MarkupGeneratorError`, so check `error.code === 'ENOENT'` on the raw error
if you need to detect a missing file.

```ts
import { readFrontMatter } from 'markup-generator';

const { frontMatter, markdown } = readFrontMatter('posts/hello.md');
```

## 9. Other readers: `readSourceFile`, `readJson`, `loadData`, `loadContent`

| Function | Returns | Failure |
|----------|---------|---------|
| `readSourceFile(path)` | full UTF-8 file text (front matter included) | `EREAD` with message `Failed to read file "<path>": …` |
| `readJson(path)` | parsed JSON (any JSON value) | `JSON_READ` (cannot read) or `JSON_PARSE` (invalid JSON) |
| `loadData(path)` | `.json` (case-insensitive extension) → `readJson`; otherwise the module's `default` export, or the module namespace if there is no `default` | `JSON_READ` / `JSON_PARSE` for `.json`; `EIMPORT` for modules (missing file, syntax error, throwing module, unsupported extension) |
| `loadContent(path?, cwd?)` | `null` when `path` is missing/empty; otherwise the UTF-8 text, resolved against `cwd` | `EREAD` with message `Failed to read content file "<abs path>": …` |

`loadData` does not validate the shape of the data: a JSON array or `null`
is returned as-is and only rejected later by `validateTemplateData`.

## 10. Browser entry (`markup-generator/browser`)

[`src/browser.ts`](../src/browser.ts) exports only `generateFileName`, which
uses `globalThis.crypto.randomUUID()` and has no Node dependencies.

```ts
import { generateFileName } from 'markup-generator/browser';

generateFileName('newsletter');        // newsletter-<uuid>.html
generateFileName('newsletter', '.txt'); // newsletter-<uuid>.txt
generateFileName('newsletter', '...');  // newsletter-<uuid>.html
```

- Signature: `generateFileName(suffix: string, ext = 'html'): string`.
- All leading dots are removed from `ext`; an empty result falls back to
  `html`.
- The suffix is used as-is (an empty suffix gives `-<uuid>.html`).

## 11. Known quirks

These are current behaviours, documented rather than changed:

- `--help` is not a real flag; it works only because unknown commands print
  usage.
- `--verbose` / `-v` must come after the command.
- A bare `--data` in `generateTemplate` becomes `true`, which is turned
  into the path `true` and fails with `EIMPORT`.
- Unknown CLI flags are ignored without a warning.
