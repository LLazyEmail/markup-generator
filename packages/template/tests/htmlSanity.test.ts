import { describe, expect, test } from 'vitest';
import { checkHtmlSanity } from '../src/htmlSanity';
import { hasErrors } from '../src/validate';

describe('checkHtmlSanity', () => {
  test('errors on empty string', () => {
    const r = checkHtmlSanity('  ');
    expect(hasErrors(r)).toBe(true);
  });

  test('errors when there is no tag', () => {
    const r = checkHtmlSanity('just text');
    expect(hasErrors(r)).toBe(true);
  });

  test('warns when there is no table', () => {
    const r = checkHtmlSanity('<p>hello</p>');
    expect(hasErrors(r)).toBe(false);
    expect(r.some((x) => x.message.includes('<table>'))).toBe(true);
  });

  test('accepts a table layout', () => {
    const html =
      '<table width="100%"><tr><td>ok</td></tr></table>';
    expect(checkHtmlSanity(html)).toEqual([]);
  });
});
