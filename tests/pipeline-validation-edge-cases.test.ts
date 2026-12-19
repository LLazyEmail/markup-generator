import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import * as api from '../src/index';
import * as browser from '../src/browser';
import {
  hasErrors,
  validateTemplateData,
  wrapHtmlDocument,
} from '@llazyemail/template';

/**
 * Edge cases for the generateTemplate pipeline, structured validation,
 * TemplateGenerator rendering, JSON I/O, writers and the error/CLI helpers.
 * Complements the interpolate-focused tests; imports validation/render helpers
 * from '@llazyemail/template' because the root barrel does not re-export them
 * on main.
 */

let dir: string;
const prevExitCode = process.exitCode;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mg-pipeline-edge-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  process.exitCode = prevExitCode;
});

const write = (rel: string, text: string): string => {
  const p = join(dir, rel);
  mkdirSync(resolve(p, '..'), { recursive: true });
  writeFileSync(p, text, 'utf8');
  return p;
};

const json = (rel: string, value: unknown): string =>
  write(rel, JSON.stringify(value));

type Call = { id: string; string: string; data: unknown };

function recorder(): { calls: Call[]; render: api.RenderTemplate } {
  const calls: Call[] = [];
  const render: api.RenderTemplate = (id, input) => {
    calls.push({ id, string: input.string, data: input.data });
    return '<html>' + input.string + '</html>';
  };
  return { calls, render };
}

const gt = (
  argv: string[],
  render: api.RenderTemplate,
  extra: Partial<api.GenerateTemplateOptions> = {}
) =>
  api.generateTemplate({
    render,
    cwd: dir,
    argv: ['node', 'generate-template', ...argv],
    defaultDataPath: 'data.json',
    ...extra,
  });

async function caught(p: Promise<unknown> | (() => unknown)): Promise<unknown> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (e) {
    return e;
  }
  throw new Error('expected rejection');
}

describe('generateTemplate pipeline', () => {
  test('defaults: template "hn", data from defaultDataPath, output generated/hn.html', async () => {
    json('data.json', { title: 'Hello', preview: 'World' });
    const { calls, render } = recorder();
    const out = await gt([], render);
    expect(out).toBe(join(dir, 'generated', 'hn.html'));
    expect(calls[0].id).toBe('hn');
    expect(calls[0].data).toEqual({ title: 'Hello', preview: 'World' });
    expect(calls[0].string).toContain('<h1 style="margin: 0 0 8px 0;">Hello</h1>');
    expect(readFileSync(out, 'utf8')).toBe('<html>' + calls[0].string + '</html>');
  });

  test('defaultTemplateId is used when --template is absent, and --template wins over it', async () => {
    json('data.json', { title: 'T' });
    const a = recorder();
    await gt([], a.render, { defaultTemplateId: 'custom' });
    expect(a.calls[0].id).toBe('custom');
    expect(existsSync(join(dir, 'generated', 'custom.html'))).toBe(true);

    const b = recorder();
    await gt(['--template=flag'], b.render, { defaultTemplateId: 'custom' });
    expect(b.calls[0].id).toBe('flag');
  });

  test('--template value is trimmed before it is used', async () => {
    json('data.json', { title: 'T' });
    const { calls, render } = recorder();
    const out = await gt(['--template', '  abc  '], render);
    expect(calls[0].id).toBe('abc');
    expect(out).toBe(join(dir, 'generated', 'abc.html'));
  });

  test('bare --template or bare --out throws a plain Error naming the flag', async () => {
    json('data.json', { title: 'T' });
    const { render } = recorder();
    const e1 = (await caught(gt(['--template'], render))) as Error;
    expect(e1).toBeInstanceOf(Error);
    expect(e1).not.toBeInstanceOf(api.MarkupGeneratorError);
    expect(e1.message).toBe('--template must be a non-empty string');

    const e2 = (await caught(gt(['--out'], render))) as Error;
    expect(e2.message).toBe('--out must be a non-empty string');
  });

  test('bare --data is coerced to the path "true" and fails with EIMPORT', async () => {
    const { render } = recorder();
    const err = (await caught(gt(['--data'], render))) as api.MarkupGeneratorError;
    expect(err).toBeInstanceOf(api.MarkupGeneratorError);
    expect(err.code).toBe('EIMPORT');
    expect(err.message).toContain(join(dir, 'true'));
  });

  test('validation errors abort before render and before any file is written', async () => {
    json('bad.json', { preview: 'no title' });
    const { calls, render } = recorder();
    const err = (await caught(gt(['--data', 'bad.json'], render))) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(api.MarkupGeneratorError);
    expect(err.message).toBe(
      'template data validation failed: error: title is required and must be a non-empty string'
    );
    expect(calls).toHaveLength(0);
    expect(existsSync(join(dir, 'generated'))).toBe(false);
  });

  test('validation summary joins every result, warnings included', async () => {
    json('bad.json', { preview: 42 });
    const { render } = recorder();
    const err = (await caught(gt(['--data', 'bad.json'], render))) as Error;
    expect(err.message).toBe(
      'template data validation failed: error: title is required and must be a non-empty string; warning: preview should be a string when present'
    );
  });

  test('warnings alone do not stop generation', async () => {
    json('warn.json', { title: 'Ok', preview: 42 });
    const { calls, render } = recorder();
    const out = await gt(['--data', 'warn.json'], render);
    expect(existsSync(out)).toBe(true);
    expect(calls[0].data).toEqual({ title: 'Ok', preview: 42 });
    // Non-string preview is truthy, so the fallback keeps it as-is.
    expect(calls[0].string).toContain('<p style="margin: 0;">42</p>');
  });

  test('non-string bodyContent is an error', async () => {
    json('body.json', { title: 'Ok', bodyContent: ['x'] });
    const { render } = recorder();
    const err = (await caught(gt(['--data', 'body.json'], render))) as Error;
    expect(err.message).toBe(
      'template data validation failed: error: bodyContent must be a string when present'
    );
  });

  test('array data fails validation with the title error (arrays are objects)', async () => {
    json('arr.json', [1, 2]);
    const { render } = recorder();
    const err = (await caught(gt(['--data', 'arr.json'], render))) as Error;
    expect(err.message).toContain('title is required');
  });

  test('--content file is passed to render verbatim', async () => {
    json('data.json', { title: 'T' });
    write('body.html', '<p>CONTENT</p>\n');
    const { calls, render } = recorder();
    await gt(['--content', 'body.html'], render);
    expect(calls[0].string).toBe('<p>CONTENT</p>\n');
  });

  test('an empty --content file falls back to buildFallbackContent', async () => {
    json('data.json', { title: 'Fallback title' });
    write('empty.html', '');
    const { calls, render } = recorder();
    await gt(['--content', 'empty.html'], render);
    expect(calls[0].string).toContain('Fallback title');
  });

  test('missing --content file throws EREAD with cause', async () => {
    json('data.json', { title: 'T' });
    const { render } = recorder();
    const err = (await caught(gt(['--content', 'missing.html'], render))) as api.MarkupGeneratorError;
    expect(err.code).toBe('EREAD');
    expect((err.cause as NodeJS.ErrnoException).code).toBe('ENOENT');
  });

  test('missing data file surfaces the loader error (JSON_READ)', async () => {
    const { render } = recorder();
    const err = (await caught(gt(['--data', 'nope.json'], render))) as api.MarkupGeneratorError;
    expect(err.code).toBe('JSON_READ');
  });

  test('data module without default export uses its named exports', async () => {
    write('named.mjs', 'export const title = "Named";\n');
    const { calls, render } = recorder();
    await gt(['--data', 'named.mjs'], render);
    expect((calls[0].data as { title: string }).title).toBe('Named');
  });

  test('--out without "/" is treated as a file name inside cwd/generated', async () => {
    json('data.json', { title: 'T' });
    const { render } = recorder();
    const out = await gt(['--out', 'plain'], render);
    expect(out).toBe(join(dir, 'generated', 'plain'));
  });

  test('--out with nested directories creates them', async () => {
    json('data.json', { title: 'T' });
    const { render } = recorder();
    const out = await gt(['--out', 'a/b/c/d.html'], render);
    expect(out).toBe(join(dir, 'a', 'b', 'c', 'd.html'));
    expect(existsSync(out)).toBe(true);
  });

  test('--out ending in "/" has an empty basename, so a generated name is written to the parent', async () => {
    json('data.json', { title: 'T' });
    const { render } = recorder();
    const out = await gt(['--out', 'dist/'], render);
    expect(resolve(out, '..')).toBe(dir);
    expect(out).toMatch(/\/file-[0-9a-f-]{36}\.html$/);
  });

  test('--out with backslashes only is not split (stays under generated/)', async () => {
    json('data.json', { title: 'T' });
    const { render } = recorder();
    const out = await gt(['--out', 'sub\\x.html'], render);
    expect(out).toBe(join(dir, 'generated', 'sub\\x.html'));
  });

  test('existing output is overwritten by default', async () => {
    json('data.json', { title: 'T' });
    write('generated/hn.html', 'OLD');
    const { render } = recorder();
    const out = await gt([], render);
    expect(readFileSync(out, 'utf8')).not.toBe('OLD');
  });

  test('errors thrown by render propagate unchanged', async () => {
    json('data.json', { title: 'T' });
    const boom = new Error('render boom');
    const err = await caught(
      gt([], () => {
        throw boom;
      })
    );
    expect(err).toBe(boom);
    expect(existsSync(join(dir, 'generated'))).toBe(false);
  });

  test('non-string render output fails with NOT_A_STRING', async () => {
    json('data.json', { title: 'T' });
    const err = (await caught(
      gt([], (() => 42) as unknown as api.RenderTemplate)
    )) as api.MarkupGeneratorError;
    expect(err.code).toBe('NOT_A_STRING');
  });

  test('missing render option rejects with TypeError', async () => {
    json('data.json', { title: 'T' });
    const err = await caught(
      api.generateTemplate({
        cwd: dir,
        argv: ['node', 'x'],
        defaultDataPath: 'data.json',
      } as unknown as api.GenerateTemplateOptions)
    );
    expect(err).toBeInstanceOf(TypeError);
  });
});

describe('buildFallbackContent escaping', () => {
  test('does not HTML-escape title or preview', () => {
    const html = api.buildFallbackContent({ title: '<b>&', preview: '"q"' });
    expect(html).toContain('<h1 style="margin: 0 0 8px 0;"><b>&</h1>');
    expect(html).toContain('<p style="margin: 0;">"q"</p>');
  });

  test('null/undefined data uses the placeholder title', () => {
    for (const d of [null, undefined]) {
      const html = api.buildFallbackContent(d as unknown as api.TemplateData);
      expect(html).toContain('[Generated Template]');
    }
  });
});

describe('validateTemplateData / hasErrors edge cases', () => {
  test('undefined and primitives are rejected as non-objects without a field', () => {
    for (const v of [undefined, 'str', 1, true]) {
      expect(validateTemplateData(v)).toEqual([
        { level: 'error', message: 'template data must be a non-null object' },
      ]);
    }
  });

  test('Date and other objects without title fail the title check', () => {
    expect(validateTemplateData(new Date())).toEqual([
      {
        level: 'error',
        field: 'title',
        message: 'title is required and must be a non-empty string',
      },
    ]);
  });

  test('non-string title is an error', () => {
    expect(validateTemplateData({ title: 5 })[0].field).toBe('title');
  });

  test('null preview and null bodyContent are treated as absent', () => {
    expect(
      validateTemplateData({ title: 'a', preview: null, bodyContent: null })
    ).toEqual([]);
  });

  test('empty-string preview is allowed, empty-string bodyContent is allowed', () => {
    expect(validateTemplateData({ title: 'a', preview: '', bodyContent: '' })).toEqual([]);
  });

  test('hasErrors is false for empty results and warnings only', () => {
    expect(hasErrors([])).toBe(false);
    expect(hasErrors([{ level: 'warning', message: 'w' }])).toBe(false);
    expect(hasErrors([{ level: 'warning', message: 'w' }, { level: 'error', message: 'e' }])).toBe(true);
  });

  test('does not mutate the input object', () => {
    const input = Object.freeze({ title: 'a', preview: 1 });
    expect(() => validateTemplateData(input)).not.toThrow();
    expect(input).toEqual({ title: 'a', preview: 1 });
  });
});

describe('TemplateGenerator edge cases', () => {
  test('dataDir lookup prefers .json over .js when both exist', async () => {
    json('src/data/multi.json', { title: 'from json' });
    write('src/data/multi.js', 'export default { title: "from js" };\n');
    const gen = api.createGenerator({ root: dir });
    expect(await gen.loadPayload('multi')).toEqual({ title: 'from json' });
  });

  test('a samplePayloads key holding undefined does not fall through to dataDir', async () => {
    json('src/data/u.json', { title: 'file' });
    const gen = api.createGenerator({ root: dir, samplePayloads: { u: undefined } });
    expect(await gen.loadPayload('u')).toBeUndefined();
  });

  test('explicit payload: null skips loading and renders the placeholder document', async () => {
    json('src/data/p.json', { title: 'loaded' });
    const gen = api.createGenerator({ root: dir });
    const html = await gen.render('p', { payload: null });
    expect(html).toContain('<title>p</title>');
    expect(html).toContain('[Generated Template]');
    expect(html).not.toContain('loaded');
  });

  test('array or string payloads are treated as empty data', async () => {
    const gen = api.createGenerator({ root: dir });
    for (const payload of [[1, 2], 'text', 7]) {
      const html = await gen.render('arr', { payload });
      expect(html).toContain('<title>arr</title>');
      expect(html).toContain('[Generated Template]');
    }
  });

  test('non-string title/preview are ignored by the fallback fragment; title falls back to templateId', async () => {
    const gen = api.createGenerator({
      root: dir,
      samplePayloads: { s: { title: 12, preview: 7 } },
    });
    const html = await gen.render('s');
    expect(html).toContain('<title>s</title>');
    expect(html).toContain('[Generated Template]');
    expect(html).toContain('<p style="margin: 0;"></p>');
  });

  test('fallback document escapes title and preview', async () => {
    const gen = api.createGenerator({ root: dir });
    const html = await gen.render('e', { payload: { title: 'A & <b>', preview: '"p"' } });
    expect(html).toContain('<title>A &amp; &lt;b&gt;</title>');
    expect(html).toContain('A &amp; &lt;b&gt;</h1>');
    expect(html).toContain('&quot;p&quot;</p>');
  });

  test('missing explicit dataPath rejects with the loader error', async () => {
    const gen = api.createGenerator({ root: dir });
    const err = (await caught(gen.render('x', { dataPath: 'nope.json' }))) as api.MarkupGeneratorError;
    expect(err).toBeInstanceOf(api.MarkupGeneratorError);
    expect(err.code).toBe('JSON_READ');
  });

  test('custom renderTemplate receives the escaped fragment and raw data; its result is returned as-is', async () => {
    const gen = api.createGenerator({
      root: dir,
      renderTemplate: (_id, input) => JSON.stringify({ s: input.string, d: input.data }),
    });
    const out = JSON.parse(await gen.render('q', { payload: { title: '<x>' } }));
    expect(out.s).toContain('&lt;x&gt;');
    expect(out.d).toEqual({ title: '<x>' });
  });

  test('empty out falls back to <outDir>/<templateId>.html', async () => {
    const gen = api.createGenerator({ root: dir, samplePayloads: { s: { title: 'S' } } });
    const out = await gen.write('s', { out: '' });
    expect(out).toBe(join(dir, 'generated', 's.html'));
  });

  test('catalog entry whose ids is not an array throws TypeError', () => {
    const gen = api.createGenerator({
      catalog: [{ ids: undefined as unknown as string[] }],
    });
    expect(() => gen.findCatalogEntry('a')).toThrow(TypeError);
  });

  test('wrapHtmlDocument escapes the title but leaves the body untouched', () => {
    const doc = wrapHtmlDocument('<i>raw</i>', '<t>');
    expect(doc).toContain('<title>&lt;t&gt;</title>');
    expect(doc).toContain('<body>\n<i>raw</i>\n</body>');
    expect(doc.startsWith('<!DOCTYPE html>\n')).toBe(true);
    expect(doc.endsWith('</html>\n')).toBe(true);
  });
});

describe('writeJson serialization edge cases (regression)', () => {
  test('pretty mode rejects undefined instead of writing the text "undefined"', () => {
    const target = join(dir, 'nested', 'u.json');
    let err: unknown;
    try {
      api.writeJson(target, undefined);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(api.MarkupGeneratorError);
    expect((err as api.MarkupGeneratorError).code).toBe('JSON_WRITE');
    expect((err as api.MarkupGeneratorError).message).toContain('not JSON-serializable');
    expect(existsSync(target)).toBe(false);
    expect(existsSync(join(dir, 'nested'))).toBe(false);
  });

  test('functions are rejected in pretty and compact mode', () => {
    for (const pretty of [true, false]) {
      const target = join(dir, 'fn-' + pretty + '.json');
      expect(() => api.writeJson(target, () => 1, pretty)).toThrow(api.MarkupGeneratorError);
      expect(existsSync(target)).toBe(false);
    }
  });

  test('symbols are rejected with JSON_WRITE', () => {
    const target = join(dir, 'sym.json');
    try {
      api.writeJson(target, Symbol('s'));
      throw new Error('expected throw');
    } catch (e) {
      expect((e as api.MarkupGeneratorError).code).toBe('JSON_WRITE');
    }
    expect(existsSync(target)).toBe(false);
  });

  test('compact mode rejects undefined with JSON_WRITE', () => {
    try {
      api.writeJson(join(dir, 'uc.json'), undefined, false);
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(api.MarkupGeneratorError);
      expect((e as api.MarkupGeneratorError).code).toBe('JSON_WRITE');
    }
  });

  test('null, strings and numbers still round-trip', () => {
    api.writeJson(join(dir, 'n.json'), null);
    expect(readFileSync(join(dir, 'n.json'), 'utf8')).toBe('null\n');
    api.writeJson(join(dir, 's.json'), 'a', false);
    expect(readFileSync(join(dir, 's.json'), 'utf8')).toBe('"a"');
    api.writeJson(join(dir, 'z.json'), 0);
    expect(api.readJson(join(dir, 'z.json'))).toBe(0);
  });
});

describe('read helpers edge cases', () => {
  test('loadData returns arrays and null from JSON unchanged (no shape check)', async () => {
    json('arr.json', [1, 2]);
    write('nul.json', 'null');
    expect(await api.loadData(join(dir, 'arr.json'))).toEqual([1, 2]);
    expect(await api.loadData(join(dir, 'nul.json'))).toBeNull();
  });

  test('a UTF-8 BOM makes JSON parsing fail with JSON_PARSE', async () => {
    write('bom.json', '\uFEFF{"title":"x"}');
    const err = (await caught(api.loadData(join(dir, 'bom.json')))) as api.MarkupGeneratorError;
    expect(err.code).toBe('JSON_PARSE');
  });

  test('readFrontMatter returns {} for files without front matter', () => {
    write('plain.md', '# hi\n');
    expect(api.readFrontMatter(join(dir, 'plain.md'))).toEqual({
      frontMatter: {},
      markdown: '# hi\n',
    });
  });

  test('readFrontMatter throws the raw fs error for a missing file (not MarkupGeneratorError)', () => {
    let err: unknown;
    try {
      api.readFrontMatter(join(dir, 'missing.md'));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(api.MarkupGeneratorError);
    expect((err as NodeJS.ErrnoException).code).toBe('ENOENT');
  });

  test('loadContent resolves relative paths against the given cwd', () => {
    write('sub/c.txt', 'hello');
    expect(api.loadContent('sub/c.txt', dir)).toBe('hello');
    expect(api.loadContent(undefined, dir)).toBeNull();
    expect(api.loadContent('', dir)).toBeNull();
  });
});

describe('write helpers edge cases', () => {
  test('WRITE_FAILED keeps the underlying fs error as cause', async () => {
    write('afile', 'x');
    const err = (await caught(
      api.writeGeneratedFile({ content: 'x', dir: join(dir, 'afile'), fileName: 'y.html' })
    )) as api.MarkupGeneratorError;
    expect(err.code).toBe('WRITE_FAILED');
    expect((err.cause as NodeJS.ErrnoException).code).toBe('ENOTDIR');
  });

  test('fileName with a missing sub-directory fails with WRITE_FAILED', async () => {
    const err = (await caught(
      api.writeGeneratedFile({ content: 'x', dir, fileName: 'sub/z.html' })
    )) as api.MarkupGeneratorError;
    expect(err.code).toBe('WRITE_FAILED');
  });

  test('whitespace-only content is accepted', async () => {
    const out = await api.writeGeneratedFile({ content: '   ', dir, fileName: 'ws.html' });
    expect(readFileSync(out, 'utf8')).toBe('   ');
  });

  test('empty fileName generates prefix-<uuid>.<ext> with leading dots on ext stripped', async () => {
    const out = await api.writeGeneratedFile({
      content: 'x',
      dir,
      fileName: '',
      prefix: 'pre',
      ext: '.txt',
    });
    expect(out).toMatch(/\/pre-[0-9a-f-]{36}\.txt$/);
  });

  test('overwrite: "error" writes normally when the target does not exist', async () => {
    const out = await api.writeGeneratedFile({
      content: 'x',
      dir,
      fileName: 'fresh.html',
      overwrite: 'error',
    });
    expect(readFileSync(out, 'utf8')).toBe('x');
  });

  test('overwrite: "error" is checked before content validation', async () => {
    write('exists.html', 'old');
    const err = (await caught(
      api.writeGeneratedFile({ content: '', dir, fileName: 'exists.html', overwrite: 'error' })
    )) as api.MarkupGeneratorError;
    expect(err.code).toBe('FILE_EXISTS');
  });

  test('deprecated writeHTML with empty dir writes into generated/ under cwd', async () => {
    const cwd = process.cwd();
    const tmpCwd = mkdtempSync(join(tmpdir(), 'mg-cwd-'));
    process.chdir(tmpCwd);
    try {
      await api.writeHTML('h.html', 'x', '');
      expect(readFileSync(join(tmpCwd, 'generated', 'h.html'), 'utf8')).toBe('x');
    } finally {
      process.chdir(cwd);
      rmSync(tmpCwd, { recursive: true, force: true });
    }
  });
});

describe('writeGeneratedEmail edge cases', () => {
  test('handled failure returns undefined, logs the code and sets exitCode 1', async () => {
    const errors: string[] = [];
    const result = await api.writeGeneratedEmail({
      content: '',
      fileName: 'e.html',
      label: 'L',
      dir,
      logger: { error: (m) => errors.push(m) },
    });
    expect(result).toBeUndefined();
    expect(process.exitCode).toBe(1);
    expect(errors).toEqual(['❌ Failed to write e.html [EMPTY_CONTENT]: content variable is empty']);
  });

  test('empty dir falls back to generated/', async () => {
    const cwd = process.cwd();
    process.chdir(dir);
    try {
      const out = await api.writeGeneratedEmail({ content: 'x', fileName: 'e2.html', label: 'L', dir: '' });
      expect(out).toBe(join(dir, 'generated', 'e2.html'));
    } finally {
      process.chdir(cwd);
    }
  });

  test('success calls logger.info with label and path', async () => {
    const infos: string[] = [];
    const out = await api.writeGeneratedEmail({
      content: 'x',
      fileName: 'ok.html',
      label: 'News',
      dir,
      logger: { info: (m) => infos.push(m) },
    });
    expect(infos).toEqual(['✅  News → ' + out]);
  });
});

describe('fs helpers edge cases', () => {
  test('passing skipFiles replaces the default skip list', () => {
    for (const f of ['index.js', 'a.js', 'LATER.b.js', 'c.html']) write('tpl/' + f, '');
    expect(api.listTemplateFiles(join(dir, 'tpl'))).toEqual(['a.js']);
    expect(api.listTemplateFiles(join(dir, 'tpl'), { skipFiles: ['a.js'] })).toEqual(['index.js']);
    expect(
      api.listTemplateFiles(join(dir, 'tpl'), { extensions: /\.html$/ })
    ).toEqual(['c.html']);
  });

  test('listTemplateFiles on a file path throws EREAD (ENOTDIR)', () => {
    write('afile', 'x');
    let err: unknown;
    try {
      api.listTemplateFiles(join(dir, 'afile'));
    } catch (e) {
      err = e;
    }
    expect((err as api.MarkupGeneratorError).code).toBe('EREAD');
    expect(((err as api.MarkupGeneratorError).cause as NodeJS.ErrnoException).code).toBe('ENOTDIR');
  });
});

describe('argv parsing edge cases', () => {
  test('repeated flags: the last value wins', () => {
    expect(api.parseArgv(['n', 's', '--a', '1', '--a', '2'])).toEqual({ a: '2' });
  });

  test('single-dash tokens and positionals are ignored', () => {
    expect(api.parseArgv(['n', 's', '-x', 'y', 'positional'])).toEqual({});
  });

  test('a bare "--" becomes an empty key', () => {
    expect(api.parseArgv(['n', 's', '--', '--a'])).toEqual({ '': true, a: true });
  });

  test('isVerboseArgv ignores --verbose=true form', () => {
    expect(api.isVerboseArgv(['n', 's', '--verbose=true'])).toBe(false);
    expect(api.isVerboseArgv(['n', 's', '-v'])).toBe(true);
  });
});

describe('error type and formatting contracts', () => {
  test('cause is non-enumerable, name/code are enumerable, instanceof Error holds', () => {
    const cause = new Error('root');
    const err = new api.MarkupGeneratorError('EREAD', 'm', { cause });
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('MarkupGeneratorError');
    expect(err.cause).toBe(cause);
    expect(Object.keys(err).sort()).toEqual(['code', 'name']);
    expect(JSON.parse(JSON.stringify(err))).toEqual({ name: 'MarkupGeneratorError', code: 'EREAD' });
  });

  test('unknown code falls back to undefined default message', () => {
    const err = new api.MarkupGeneratorError('NOPE' as api.MarkupGeneratorErrorCode);
    expect(err.message).toBe('');
  });

  test('formatMarkupError covers codes, causes, plain errors and non-errors', () => {
    const err = new api.MarkupGeneratorError('EREAD', 'm', { cause: new Error('root') });
    expect(api.formatMarkupError(err)).toBe('[EREAD] m (cause: root)');
    expect(
      api.formatMarkupError(new api.MarkupGeneratorError('EREAD', 'm', { cause: 'str cause' }))
    ).toBe('[EREAD] m');
    expect(api.formatMarkupError(new Error('plain'))).toBe('plain');
    expect(api.formatMarkupError('text')).toBe('text');
    expect(api.formatMarkupError(undefined)).toBe('undefined');
  });

  test('formatCliError handles MarkupGeneratorError, Error and non-errors', () => {
    const err = new api.MarkupGeneratorError('EREAD', 'm', { cause: new Error('root') });
    expect(api.formatCliError(err, false)).toBe('[EREAD] m');
    const verbose = api.formatCliError(err, true);
    expect(verbose.startsWith('[EREAD] m\n')).toBe(true);
    expect(verbose).toContain('Caused by: ');
    expect(api.formatCliError(new Error('plain'), false)).toBe('plain');
    expect(api.formatCliError('text', false)).toBe('text');
    expect(api.formatCliError(null, true)).toBe('null');
  });
});

describe('public API contract', () => {
  test('root entry exports the documented runtime symbols', () => {
    // Subset check: additive re-exports (e.g. validation helpers) stay compatible.
    for (const name of [
      'DEFAULT_MESSAGES',
      'DEFAULT_OUT_DIR',
      'MarkupGeneratorError',
      'TemplateGenerator',
      'buildFallbackContent',
      'createConsoleLogger',
      'createGenerator',
      'ensureDir',
      'formatCliError',
      'formatMarkupError',
      'generateFileName',
      'generateTemplate',
      'importEsm',
      'isFolderExists',
      'isVerboseArgv',
      'listTemplateFiles',
      'loadContent',
      'loadData',
      'parseArgv',
      'pathExists',
      'readFrontMatter',
      'readJson',
      'readSourceFile',
      'resolveFromCwd',
      'runCli',
      'writeGeneratedEmail',
      'writeGeneratedFile',
      'writeHTML',
      'writeJson',
    ]) {
      expect(typeof (api as Record<string, unknown>)[name], name).not.toBe('undefined');
    }
    expect('writingFile' in api).toBe(false);
  });

  test('browser entry exports only generateFileName', () => {
    expect(Object.keys(browser)).toEqual(['generateFileName']);
    expect(browser.generateFileName).toBe(api.generateFileName);
  });
});
