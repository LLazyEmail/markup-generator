/**
 * markup-generator v4 — published entry (self-contained).
 *
 * Re-exports the internal `@llazyemail/*` workspace modules so
 * `import { … } from 'markup-generator'` is the supported public API.
 * Those modules are bundled into `dist/` (not published separately).
 * Browser-safe helper: `import { generateFileName } from 'markup-generator/browser'`.
 *
 * Legacy APIs:
 * - `writeHTML`      — deprecated (use `writeGeneratedFile`), removed in v5
 * - `isFolderExists` — deprecated (use `ensureDir`), removed in v5
 * - `writingFile`    — removed in v4 (use `writeGeneratedFile({ content, prefix })`)
 */
export * from '@llazyemail/fs';
export * from '@llazyemail/write';
export * from '@llazyemail/read';
export * from '@llazyemail/email';
export * from '@llazyemail/cli';
// `@llazyemail/template` re-exports loadData / loadContent / TemplateData from
// `@llazyemail/read`; list its own symbols explicitly to avoid duplicate exports.
export {
  buildFallbackContent,
  checkHtmlSanity,
  generateTemplate,
  TemplateGenerator,
  createGenerator,
  DEFAULT_OUT_DIR,
  // Structured template-data validation (already documented in
  // docs/using-as-core-of-larger-project.md and used by examples/).
  validateTemplateData,
  hasErrors,
  TEMPLATE_MESSAGES,
} from '@llazyemail/template';
export type {
  ValidationResult,
  ValidationLevel,
  RenderTemplate,
  GenerateTemplateOptions,
  TemplateCatalogEntry,
  GeneratorConfig,
  RenderOptions,
  WriteOptions,
} from '@llazyemail/template';
