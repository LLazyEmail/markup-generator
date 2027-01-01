import { describe, expect, test } from 'vitest';
import { checkHtmlSanity } from '../src/htmlSanity';
import { hasErrors } from '../src/validate';

describe('checkHtmlSanity', () => {
  test('errors on empty string', () => {
    /** Validation results for whitespace-only input. */
    const results = checkHtmlSanity('  ');
    expect(hasErrors(results)).toBe(true);
  });

  test('errors when there is no tag', () => {
    /** Validation results for plain text input. */
    const results = checkHtmlSanity('just text');
    expect(hasErrors(results)).toBe(true);
  });

  test('warns when there is no table', () => {
    /** Validation results for a paragraph without a table layout. */
    const results = checkHtmlSanity('<p>hello</p>');
    expect(hasErrors(results)).toBe(false);
    expect(results.some((issue) => issue.message.includes('<table>'))).toBe(true);
  });

  test('accepts a table layout', () => {
    /** Email HTML containing a sufficiently long table layout. */
    const html =
      '<table width="100%"><tr><td>ok</td></tr></table>';
    expect(checkHtmlSanity(html)).toEqual([]);
  });
});
