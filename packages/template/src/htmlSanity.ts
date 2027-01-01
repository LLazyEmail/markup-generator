import type { ValidationResult } from './validate';

/**
 * Pure HTML sanity checks for generated email markup.
 * Does not print. Callers decide how to present the results.
 *
 * Checks:
 * - non-empty string
 * - looks like HTML (contains a tag)
 * - contains at least one <table> (email-client safe layout)
 * - not just a tiny fragment (optional length warning)
 *
 * @param html Generated email HTML to inspect.
 * @returns Structured errors and warnings; empty when all checks pass.
 */
export function checkHtmlSanity(html: string): ValidationResult[] {
  /** Validation errors and warnings collected for this input. */
  const results: ValidationResult[] = [];

  if (typeof html !== 'string' || html.trim() === '') {
    results.push({
      level: 'error',
      field: 'html',
      message: 'html is empty',
    });
    return results;
  }

  if (!/<[a-z][\s\S]*>/i.test(html)) {
    results.push({
      level: 'error',
      field: 'html',
      message: 'html does not contain a tag',
    });
    return results;
  }

  if (!/<table\b/i.test(html)) {
    results.push({
      level: 'warning',
      field: 'html',
      message: 'html has no <table>; most email clients expect table layout',
    });
  }

  if (html.length < 40) {
    results.push({
      level: 'warning',
      field: 'html',
      message: 'html is very short; likely a stub',
    });
  }

  return results;
}
