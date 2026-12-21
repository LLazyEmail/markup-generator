# Examples

Small scripts that show how to use the public API.

- `write-newsletter.ts` — basic writeGeneratedFile usage.
- `read-frontmatter.ts` — load front-matter.
- `validate-and-write.ts` — validateTemplateData then write.

Run with: `pnpm exec tsx examples/<file>.ts`

## All examples

| Script | Shows | Expected result |
| --- | --- | --- |
| `write-newsletter.ts` | `writeGeneratedFile` with a `prefix`, so the filename gets a unique UUID suffix | prints `wrote <abs path>` and creates `generated/newsletter-<uuid>.html` |
| `read-frontmatter.ts` | `readFrontMatter` on `tests/source.md` | prints `front matter keys: title` and the markdown body length |
| `validate-and-write.ts` | `validateTemplateData` + `hasErrors`, then `writeGeneratedFile` with a stable `fileName` | prints the absolute path of `generated/example.html` |
| `error-handling.ts` | catching `MarkupGeneratorError` and branching on `error.code` (`EMPTY_CONTENT`, `FILE_EXISTS` with `overwrite: 'error'`) | prints one `caught [<code>]` line per case and exits 0 |
| `write-generated-email.ts` | `writeGeneratedEmail` with a stable filename and an injected `logger`, including the handled-failure path | logs a success line, logs `❌ Failed to write empty-email.html [EMPTY_CONTENT]` to stderr, exits 0 |

Notes:

- Run the commands from the repository root after `pnpm install` and `pnpm run build`.
  `read-frontmatter.ts` imports the published entry (`markup-generator`), which resolves to `dist/`.
- Output goes to `generated/`, which is git-ignored. `error-handling.ts` and
  `write-generated-email.ts` clean up their own subdirectories.
- `tests/examples.test.ts` runs every script in this folder with `tsx` and checks its
  exit code and output, so a broken example fails `pnpm test`.
- `validateTemplateData` and `hasErrors` are re-exported from `markup-generator`
  (the root entry). Before that re-export, `validate-and-write.ts` failed because
  `../src/index` did not export them.
