import { describe, expect, test } from 'vitest';

/** `undefined` obtained indirectly, so the literal is not passed as a call argument. */
const UNDEF: undefined = void 0;
import {
  interpolate,
  wrapHtmlDocument,
  buildFallbackContent,
  validateTemplateData,
  hasErrors,
} from '@llazyemail/template';

/**
 * Edge cases for the `{{placeholder}}` interpolation used by
 * TemplateGenerator, plus a few malformed-input checks for the fallback
 * content builder and template-data validation.
 */
describe('interpolate: HTML escaping', () => {
  test('escapes &, <, >, " and \' in {{key}} placeholders', () => {
    expect(interpolate('<p>{{v}}</p>', { v: `<b class="x">Tom & 'Jerry'</b>` })).toBe(
      '<p>&lt;b class=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/b&gt;</p>'
    );
  });

  test('{{{key}}} inserts the value raw', () => {
    expect(interpolate('<div>{{{html}}}</div>', { html: '<em>hi</em>' })).toBe(
      '<div><em>hi</em></div>'
    );
  });

  test('escapes object and array values after JSON stringifying them', () => {
    expect(interpolate('{{o}}', { o: { k: '<x>&' } })).toBe(
      '{&quot;k&quot;:&quot;&lt;x&gt;&amp;&quot;}'
    );
    expect(interpolate('{{a}}', { a: [1, '<'] })).toBe('[1,&quot;&lt;&quot;]');
  });

  test('tolerates whitespace inside the braces', () => {
    expect(interpolate('{{  title  }}|{{{  raw  }}}', { title: 'T', raw: '<r>' })).toBe(
      'T|<r>'
    );
  });

  test('leaves malformed / unclosed placeholders untouched', () => {
    expect(interpolate('{{ title', { title: 'T' })).toBe('{{ title');
    expect(interpolate('{title}', { title: 'T' })).toBe('{title}');
  });
});

describe('interpolate: values', () => {
  test('renders falsy but defined values (0, false, empty string)', () => {
    expect(interpolate('{{n}}|{{b}}|{{s}}', { n: 0, b: false, s: '' })).toBe('0|false|');
  });

  test('renders null, undefined and missing keys as an empty string', () => {
    expect(interpolate('[{{a}}][{{b}}][{{c}}]', { a: null, b: undefined })).toBe('[][][]');
  });

  test('resolves nested dotted keys and array indexes', () => {
    expect(interpolate('{{user.name}} {{items.1}}', { user: { name: 'Ann' }, items: ['a', 'b'] })).toBe(
      'Ann b'
    );
  });

  test('stops safely when an intermediate path segment is a primitive, null or missing', () => {
    expect(interpolate('{{a.b.c}}|{{n.x}}|{{missing.deep.key}}', { a: { b: 1 }, n: null })).toBe(
      '||'
    );
  });

  test('handles non-object data roots', () => {
    expect(interpolate('{{a}}', null)).toBe('');
    expect(interpolate('{{a}}', UNDEF)).toBe('');
    expect(interpolate('{{a}}', 'text')).toBe('');
  });
});

describe('interpolate: inherited properties are not data (regression)', () => {
  test('prototype properties on the root render as an empty string', () => {
    expect(
      interpolate('{{constructor}}|{{toString}}|{{hasOwnProperty}}|{{valueOf}}|{{__proto__}}', {})
    ).toBe('||||');
  });

  test('prototype properties on nested objects render as an empty string', () => {
    expect(interpolate('{{a.toString}}|{{a.constructor.name}}', { a: {} })).toBe('|');
  });

  test('raw {{{key}}} placeholders do not leak inherited properties either', () => {
    expect(interpolate('{{{toString}}}', {})).toBe('');
  });

  test('own properties that shadow prototype names still render', () => {
    expect(interpolate('{{toString}}', { toString: 'mine' })).toBe('mine');
  });

  test('own "__proto__" keys from JSON data are readable', () => {
    const data = JSON.parse('{"__proto__": {"x": "<v>"}}');
    expect(interpolate('{{__proto__.x}}', data)).toBe('&lt;v&gt;');
  });
});

describe('interpolate: unserializable object values', () => {
  test('throws for circular objects instead of silently dropping them', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => interpolate('{{c}}', { c: circular })).toThrow(TypeError);
  });

  test('throws for BigInt values inside objects', () => {
    expect(() => interpolate('{{c}}', { c: { n: 1n } })).toThrow(TypeError);
  });
});

describe('wrapHtmlDocument', () => {
  test('escapes the title and keeps the body as-is', () => {
    const html = wrapHtmlDocument('<p>body</p>', '<script>"x"</script>');
    expect(html).toContain('<title>&lt;script&gt;&quot;x&quot;&lt;/script&gt;</title>');
    expect(html).toContain('<body>\n<p>body</p>\n</body>');
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
  });

  test('defaults to an empty title', () => {
    expect(wrapHtmlDocument('x')).toContain('<title></title>');
  });
});

describe('buildFallbackContent with missing or unusual fields', () => {
  test('uses the placeholder title when data is missing', () => {
    expect(buildFallbackContent(UNDEF as never)).toContain('[Generated Template]');
    expect(buildFallbackContent({} as never)).toContain('[Generated Template]');
  });

  test('leaves the preview paragraph empty when preview is absent', () => {
    expect(buildFallbackContent({ title: 'T' } as never)).toContain('<p style="margin: 0;"></p>');
  });
});

describe('validateTemplateData malformed input', () => {
  test('rejects primitives and arrays-without-title consistently', () => {
    expect(hasErrors(validateTemplateData('text'))).toBe(true);
    expect(hasErrors(validateTemplateData(42))).toBe(true);
    expect(hasErrors(validateTemplateData(UNDEF))).toBe(true);
    expect(hasErrors(validateTemplateData([]))).toBe(true);
  });

  test('treats a whitespace-only title as missing', () => {
    const results = validateTemplateData({ title: '   ' });
    expect(results).toEqual([
      { level: 'error', field: 'title', message: 'title is required and must be a non-empty string' },
    ]);
  });

  test('null preview / bodyContent are treated as absent', () => {
    expect(validateTemplateData({ title: 'T', preview: null, bodyContent: null })).toEqual([]);
  });

  test('reports warning and error together', () => {
    const results = validateTemplateData({ title: 'T', preview: 1, bodyContent: {} });
    expect(results.map((r) => [r.level, r.field])).toEqual([
      ['warning', 'preview'],
      ['error', 'bodyContent'],
    ]);
    expect(hasErrors(results)).toBe(true);
    expect(hasErrors([{ level: 'warning', message: 'w' }])).toBe(false);
    expect(hasErrors([])).toBe(false);
  });
});
