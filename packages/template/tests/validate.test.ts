import { describe, expect, test } from 'vitest';
import {
  hasErrors,
  validateTemplateData,
  TEMPLATE_MESSAGES,
} from '../src/validate';

describe('validateTemplateData', () => {
  test('rejects non-objects', () => {
    const r = validateTemplateData(null);
    expect(r).toHaveLength(1);
    expect(r[0].level).toBe('error');
    expect(r[0].message).toBe(TEMPLATE_MESSAGES.NOT_OBJECT);
    expect(hasErrors(r)).toBe(true);
  });

  test('requires a non-empty title', () => {
    const r = validateTemplateData({ title: '  ' });
    expect(r.some((x) => x.field === 'title' && x.level === 'error')).toBe(true);
    expect(r[0].message).toBe(TEMPLATE_MESSAGES.TITLE_REQUIRED);
  });

  test('accepts a minimal valid payload', () => {
    const r = validateTemplateData({ title: 'Hello', preview: 'World' });
    expect(hasErrors(r)).toBe(false);
    expect(r).toHaveLength(0);
  });

  test('warns on non-string preview', () => {
    const r = validateTemplateData({ title: 'Ok', preview: 123 });
    expect(r.some((x) => x.field === 'preview' && x.level === 'warning')).toBe(true);
    expect(hasErrors(r)).toBe(false);
  });

  test('warns on non-string previewText', () => {
    const previewResults = validateTemplateData({ title: 'Ok', previewText: 1 });
    expect(
      previewResults.some((issue) => issue.field === 'previewText' && issue.level === 'warning')
    ).toBe(true);
    expect(previewResults[0].message).toBe(TEMPLATE_MESSAGES.PREVIEW_TEXT_TYPE);
  });

  test('errors on non-string bodyContent', () => {
    const r = validateTemplateData({ title: 'Ok', bodyContent: 42 });
    expect(r.some((x) => x.field === 'bodyContent' && x.level === 'error')).toBe(true);
    expect(r.some((x) => x.message === TEMPLATE_MESSAGES.BODY_TYPE)).toBe(true);
  });
});
