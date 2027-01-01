# Next-cycle execution plan

Status: proposed for Arthur's approval. Snapshot taken on 2026-12-29 (Europe/Kyiv) against `main` at `2d18917`.

## 1. Current state snapshot

- **Version and branch:** the default branch is `main`. The root package `markup-generator` is **4.3.1**, matching the latest npm version and `CHANGELOG.md`. It is a pnpm + Turborepo monorepo (`pnpm@12.23.0`, Node `>=20`). Only the root package is published; workspace packages are private and bundled into it. No changeset is pending on `main`.
- **Recent commits:** the last two merges were dependency updates on 2026-12-28: `2d18917` (#372, GitHub Actions) and `4c5eaa5` (#371, `@types/node` 26.6.12). Before that, #370 released 4.3.1 on 2026-12-21. CI, the render workflow, and Version packages all succeeded on `2d18917`.

### Workflows

| Workflow | What it does |
| --- | --- |
| `.github/workflows/ci.yml` | On pushes to `main` and PRs targeting `main`, runs `pnpm run lint`, `pnpm run typecheck`, and `pnpm exec turbo run build test` on Node 22, 24, and 26. Node 22 also runs `pnpm run test:coverage`. |
| `.github/workflows/render-with-action.yml` | On the same events and manual dispatch, generates sample files through the pinned `LLazyEmail/email-template-workflows` action. |
| `.github/workflows/changesets.yml` | On pushes to `main`, opens or updates a Version packages PR. When that PR merges, tags the release and dispatches `npm-publish.yml`. |
| `.github/workflows/npm-publish.yml` | Publishes to npm through trusted publishing (OIDC). Manual dispatch defaults to a dry run. The 4.3.1 publish succeeded. |

The root `package.json` has no format or format-check script; the repo does not configure Prettier.

### Auto-rebase

This repository has **no auto-rebase workflow**. GitHub lists only the four workflows above, all active. LLazyEmail repositories now standardize on `LLazyEmail/pr-rebase/.github/workflows/reusable-auto-rebase.yml`, a short alias for `reusable-auto-rebase-prs.yml`. For example, `LLazyEmail/template-runtime-display/.github/workflows/auto-rebase-prs.yml` calls it pinned to `d21107a8e832694916967900df1aedb041fa0e50` (# v1.0.0). That caller uses merge updates by default, reports conflicts, and allows a real rebase with force-push only through an owner-approved manual dispatch.

### Open PR #373

[#373](https://github.com/LLazyEmail/markup-generator/pull/373), "feat: add trimmed real-world fixtures under tests/fixtures" (`feat/test-fixtures`, head `fb354fd`), is the only open PR. It is not a draft, is `MERGEABLE` / `CLEAN`, and is up to date with `main`. Node 22, 24, and 26, the render check, DeepSource, and Snyk all passed. No review has been submitted; `.github/CODEOWNERS` lists `@atherdon` and `@LLazyEmail`.

It changes 5 files (+58 / −4): `docs/future-ideas.md`, `tests/fixtures.smoke.test.ts`, and `tests/fixtures/` (`README.md`, `newsletter.md`, `recipes.md`). The tests read the two Markdown fixtures with `readFrontMatter`. Its second commit fixed an earlier failure by passing file paths instead of file contents. No product code changes, and it has no changeset. Locally, lint, typecheck, build, and all 16 turbo tasks pass; root tests: 270 passed.

### Open issues

- [#352](https://github.com/LLazyEmail/markup-generator/issues/352): reports that Phase 4 of `docs/v4-monorepo.md` still describes publishing scoped `@llazyemail/*` packages. Merged [#350](https://github.com/LLazyEmail/markup-generator/pull/350) already changed Phase 4 to the self-contained model and kept the old text under "Superseded Phase 4 plan (scoped packages)". The current file on `main` reflects that change, so #352 can be closed with a pointer to #350.
- [#4](https://github.com/LLazyEmail/markup-generator/issues/4): Renovate Dependency Dashboard. Awaiting schedule: non-major dev dependency updates, pnpm 12.31.0, and lock file maintenance. The TypeScript 7 update is blocked by closed PR #281. `renovate.json` keeps major updates manual.

## 2. Audit of Dec 28 branches without PRs

None of these three branches has an open or closed PR. Each is a single commit directly on top of `2d18917` (0 commits behind `main`) and includes a `minor` changeset for `markup-generator`. `git merge-tree` reports no conflicts between any pair, or between any of them and #373.

Local checks ran on Node 24.24.0 with pnpm 12.23.0 after `pnpm install --frozen-lockfile`.

| Branch | Commit | Diff against `main` | Lint, typecheck, build | Root `pnpm test` | `pnpm exec turbo run build test` |
| --- | --- | --- | --- | --- | --- |
| `main` (baseline) | `2d18917` | — | Pass | 268 passed | 16/16 tasks |
| `feat/html-sanity-check` | `7955ab6` | 4 files, +84 | Pass | 268 passed | 16/16 tasks |
| `feat/template-option-guards` | `a237dce` | 4 files, +43 / −6 | Pass | 268 passed | 16/16 tasks |
| `feat/runtime-deprecation-warnings` | `ac2f31c` | 3 files, +34 / −2 | Pass | **1 failed, 267 passed** | **15/16 tasks** |

### `feat/html-sanity-check` — `7955ab6`

- Adds `packages/template/src/htmlSanity.ts` (51 lines), four tests in `packages/template/tests/htmlSanity.test.ts`, an export in `packages/template/src/index.ts`, and `.changeset/html-sanity-check.md`.
- `checkHtmlSanity(html)` returns structured results without printing: errors for empty or non-string input and for input without a tag; warnings when there is no `<table>` or the input is shorter than 40 characters. The `@llazyemail/template` suite passes 33 tests (29 on `main`).
- **To become a clean PR:** export `checkHtmlSanity` from the root `src/index.ts`, which re-exports template symbols through an explicit list. The built root package on this branch does not export it, and `@llazyemail/template` is private, so consumers cannot import it today. Add a root export test and document the function in `docs/packages/template.md`. Optionally add a test for non-string input, which the four existing tests do not cover.

### `feat/template-option-guards` — `a237dce`

- Changes `packages/template/src/validate.ts`, `packages/template/src/index.ts`, `packages/template/tests/validate.test.ts`, and adds `.changeset/template-option-guards.md`.
- `validateTemplateData` now returns a warning when `previewText` is present, not null, and not a string. Existing message text moves into a new `TEMPLATE_MESSAGES` constant. The `@llazyemail/template` suite passes 30 tests.
- **To become a clean PR:** export `TEMPLATE_MESSAGES` from `src/index.ts` if it should be public; it is currently absent from the built root package. Correct `.changeset/template-option-guards.md`, which says the CLI and tests share the messages: only the validator and its package tests use the constant, not `packages/cli`. Add the `previewText` rule to the validation table in `docs/cli-and-validation.md`. This branch and `feat/html-sanity-check` both edit the end of `packages/template/src/index.ts`; the current diffs merge cleanly, but land them one after the other.

### `feat/runtime-deprecation-warnings` — `ac2f31c`

- Changes `packages/fs/src/ensureDir.ts` and `packages/write/src/write.ts`, and adds `.changeset/runtime-deprecation-warnings.md`.
- `writeHTML` and `isFolderExists` each emit one `DeprecationWarning` per module instance and then perform their existing behavior. The warnings point to `writeGeneratedFile` and `ensureDir`. This implements step 1 of section 4 in `docs/v5-deprecation-plan.md`.
- **Failing test:** `tests/index.test.ts` → `v4 legacy API surface` → `deprecated aliases are still exported`, line 78: `expect(api.isFolderExists).toBe(api.ensureDir)`. On `main`, `isFolderExists` is the same function as `ensureDir`; the branch replaces it with a wrapper, so the identity check fails.
- **To become a clean PR:** keep the wrapper and replace that assertion with a behavioral check: `isFolderExists` is a function, and calling it creates the requested directory. The branch adds no tests for the warnings. Add tests asserting that each deprecated function warns once across repeated calls, with the expected code (`markup-generator:writeHTML` or `markup-generator:isFolderExists`), and that `ensureDir` and `writeGeneratedFile` emit no deprecation warning. Annotate `docs/v5-deprecation-plan.md`, which still says `isFolderExists === ensureDir`, and the deprecation note in `README.md`.

## 3. Ordered next-cycle milestones

Open new PRs as drafts. Each PR merges only after CI is green and required reviews are in. Where two steps must touch the same file, the later PR carries a "Merge after" note at the top and is updated from `main` before merging. Documentation for each feature ships in that feature's PR, using separate documentation files as listed below.

### Milestone A — ship pending work

1. **Merge #373.** It is green and ready for review.
2. **Add auto-rebase.** New `.github/workflows/auto-rebase-prs.yml` calling `LLazyEmail/pr-rebase/.github/workflows/reusable-auto-rebase.yml` pinned to a commit SHA, modeled on `template-runtime-display`: push to `main`, scheduled and manual runs, merge updates by default, conflict reporting, and no force-push unless explicitly requested. Document it in a new `docs/auto-rebase.md`. Do this early so the remaining PRs stay current.
3. **Ship `feat/template-option-guards`.** Complete the items in section 2, documenting validation in `docs/cli-and-validation.md`.
4. **Ship `feat/html-sanity-check` (after step 3).** Complete the items in section 2, documenting it in `docs/packages/template.md`. Steps 3 and 4 share `packages/template/src/index.ts` and `src/index.ts`.
5. **Ship `feat/runtime-deprecation-warnings`.** Fix the failing test and add warning tests first. In the same PR, annotate `README.md` and `docs/v5-deprecation-plan.md`. The latter's section 1 still describes 4.1.0 as the latest release and says `pnpm run release` runs `changeset publish` with `NPM_TOKEN`; add a dated note pointing to the current flow: `scripts/release-tag.sh` tags the version, and `npm-publish.yml` publishes with OIDC. Keep the existing release flow, which already publishes automatically when the Version packages PR merges, similar to `LLazyEmail/generate-template`. Do not add publishing to `changesets.yml`, because npm trusted publishing is bound to `npm-publish.yml`.

### Milestone B — CI and release hygiene

6. **Correct CI documentation.** Rename the step "ESLint (soft), typecheck, turbo build + test" in `.github/workflows/ci.yml` and annotate `AGENTS.md`, which also calls lint soft. The workflow runs `pnpm run lint` without `continue-on-error`, so a lint failure stops the step. `vitest.config.ts` defines coverage thresholds (lines 50, functions 50, branches 40, statements 50); mention those in the same annotation. Keep the thresholds unchanged.
7. **Make the render smoke test fail on CLI errors.** In `.github/workflows/render-with-action.yml`, the CLI write command ends in `|| true`, and a fallback library write always runs afterward. Remove the `|| true` and the fallback so the job fails when the CLI fails. The same CLI command, run locally on `main` with an output directory under `/tmp`, exited 0 and wrote a file.

### Milestone C — downstream contract tests

8. **`generate-template` contract.** Add `tests/contract-generate-template.test.ts`. At `LLazyEmail/generate-template` commit `7d2e40f`, version 1.9.2 depends on `markup-generator@^4.1.0` (locked at 4.2.0). Its `src/index.ts` re-exports `writeGeneratedFile`, `writeGeneratedEmail`, `generateFileName`, `MarkupGeneratorError`, `pathExists`, `listTemplateFiles`, and `loadData`. Assert those exports exist, then use temporary directories to check the calls made by `src/persist/writer.ts` (stable `fileName` writes and generated names) and `src/adapters/payload-files.ts` (`loadData` and `pathExists`), including `MarkupGeneratorError` codes for empty content.
9. **`nomoretogo_email_template` contract.** Add `tests/contract-nomoretogo.test.ts`. At `LLazyEmail/nomoretogo_email_template` commit `5e67718`, `template/package.json` depends on `markup-generator@^4.1.0` (locked at 4.1.0 in `template/package-lock.json`). Both `template/packages/write/src/writeFileParticle.js` and `template/apps/full-template/src/main.ts` call `writeGeneratedFile({ content, prefix })`. Test that call shape in a temporary directory, asserting the generated filename starts with the prefix, ends in `.html`, and contains the original content.
Both contract tests are picked up by the existing root Vitest configuration (`tests/**/*.{test,spec}.ts`) and therefore by `ci.yml`, without changing workflow files. Record the upstream commit in a comment in each test, and assert that these non-deprecated calls emit no deprecation warning.

### Milestone D — release

11. **Merge the generated Version packages PR** after steps 3–5 and both contract tests are on `main`. The three `minor` changesets would produce 4.4.0. Run a manual dry run of `npm-publish.yml` on `main` first, then verify the publish run for the new tag. Defer v5 removals; `docs/v5-deprecation-plan.md` says to re-run the consumer search before cutting v5.
12. **Update downstream lockfiles** in one separate PR per consumer: `LLazyEmail/generate-template` and `LLazyEmail/nomoretogo_email_template`. Both declare `^4.1.0`, which already accepts 4.4.0.

## 4. Open decisions for Arthur

1. Approve the milestone order above and merge #373 first?
2. Export both `checkHtmlSanity` and `TEMPLATE_MESSAGES` from the public `markup-generator` entry point?
3. Keep the deprecation-warning wrapper and change the `tests/index.test.ts` identity assertion to a behavioral test?
4. Add the pinned `LLazyEmail/pr-rebase` auto-rebase workflow with merge updates by default?
5. Publish all three features together as 4.4.0 after both downstream contract tests pass, and defer v5?
