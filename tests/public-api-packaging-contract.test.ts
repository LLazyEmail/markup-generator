import { builtinModules, createRequire } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import ts from 'typescript';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { generateFileName } from '../src/browser';
import type {
  DEFAULT_MESSAGES,
  DEFAULT_OUT_DIR,
  MarkupGeneratorError,
  TemplateGenerator,
  createGenerator,
  generateFileName as MainGenerateFileName,
  generateTemplate,
  hasErrors,
  validateTemplateData,
  writeGeneratedFile,
  writeJson,
} from '../src/index';

/** Public functions and constants exercised through the main entry point. */
type PublicApi = {
  DEFAULT_MESSAGES: typeof DEFAULT_MESSAGES,
  DEFAULT_OUT_DIR: typeof DEFAULT_OUT_DIR,
  MarkupGeneratorError: typeof MarkupGeneratorError,
  TemplateGenerator: typeof TemplateGenerator,
  createGenerator: typeof createGenerator,
  generateFileName: typeof MainGenerateFileName,
  generateTemplate: typeof generateTemplate,
  hasErrors: typeof hasErrors,
  validateTemplateData: typeof validateTemplateData,
  writeGeneratedFile: typeof writeGeneratedFile,
  writeJson: typeof writeJson,
};

/** Public functions exercised through the browser entry point. */
type BrowserApi = { generateFileName: typeof generateFileName };

// Verify the built package as a consumer sees it, independently of the source aliases.
/** One module-resolution condition declared by package.json. */
type Entry = { types: string; default: string };
/** Package metadata relevant to consumers. */
type Manifest = {
  name: string;
  version: string;
  private?: boolean;
  license: string;
  main: string;
  module: string;
  types: string;
  bin: Record<string, string>;
  exports: Record<string, { import: Entry; require: Entry }>;
  dependencies: Record<string, string>;
};

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Manifest;

const publicFunctions = [
  'MarkupGeneratorError',
  'TemplateGenerator',
  'buildFallbackContent',
  'checkHtmlSanity',
  'createConsoleLogger',
  'createGenerator',
  'ensureDir',
  'formatCliError',
  'formatMarkupError',
  'generateFileName',
  'generateTemplate',
  'hasErrors',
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
  'validateTemplateData',
  'writeGeneratedEmail',
  'writeGeneratedFile',
  'writeHTML',
  'writeJson',
] as const;

let sandbox: string;
let consumer: string;
let installed: string;
let packedFiles: string[];
let dir: string;
let esm: PublicApi;
let cjs: PublicApi;
let esmBrowser: BrowserApi;
let cjsBrowser: BrowserApi;

/** Locate an installed runtime dependency from its resolved entry point. */
function findPackageRoot(requireFrom: NodeJS.Require, name: string): string {
  let current = dirname(requireFrom.resolve(name));
  while (true) {
    const file = join(current, 'package.json');
    if (existsSync(file)) {
      const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: string };
      if (pkg.name === name) return current;
    }
    const parent = dirname(current);
    if (parent === current) throw new Error(`Cannot locate package ${name}`);
    current = parent;
  }
}

beforeAll(async () => {
  // CI builds first; support a fresh checkout that runs the test command directly.
  if (!existsSync(join(root, manifest.main)) || !existsSync(join(root, manifest.module))) {
    execFileSync('pnpm', ['run', 'build'], { cwd: root, stdio: 'pipe' });
  }

  sandbox = mkdtempSync(join(tmpdir(), 'markup-generator-contract-'));
  consumer = join(sandbox, 'consumer');
  installed = join(consumer, 'node_modules', manifest.name);
  mkdirSync(installed, { recursive: true });
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'consumer', type: 'module' }));

  // Lifecycle scripts are skipped: prepublishOnly itself runs this test suite.
  const output = execFileSync(
    'npm',
    ['pack', '--dry-run', '--json', '--ignore-scripts', '--offline'],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, npm_config_cache: join(sandbox, 'npm-cache') },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  /** Entry returned by npm pack --json. */
  type Packed = { name: string; version: string; files: { path: string }[] };
  const parsed = JSON.parse(output) as Packed[] | Record<string, Packed>;
  const reports = Array.isArray(parsed) ? parsed : Object.values(parsed);
  expect(reports).toHaveLength(1);
  const report = reports[0];
  expect(report.name).toBe(manifest.name);
  expect(report.version).toBe(manifest.version);
  packedFiles = report.files.map((file) => file.path);

  // Assemble a consumer from only the files that npm would publish.
  for (const file of packedFiles) {
    const target = join(installed, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(root, file), target);
  }
  const rootRequire = createRequire(join(root, 'package.json'));
  for (const dependency of Object.keys(manifest.dependencies)) {
    const link = join(consumer, 'node_modules', dependency);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(findPackageRoot(rootRequire, dependency), link, 'junction');
  }

  const consumerRequire = createRequire(join(consumer, 'index.cjs'));
  cjs = consumerRequire(manifest.name) as PublicApi;
  cjsBrowser = consumerRequire(`${manifest.name}/browser`) as BrowserApi;
  esm = (await import(/* @vite-ignore */ pathToFileURL(join(installed, manifest.exports['.'].import.default)).href)) as PublicApi;
  esmBrowser = (await import(/* @vite-ignore */ pathToFileURL(join(installed, manifest.exports['./browser'].import.default)).href)) as BrowserApi;
}, 60000);

afterAll(() => {
  if (sandbox) rmSync(sandbox, { recursive: true, force: true });
});

beforeEach(() => {
  dir = mkdtempSync(join(sandbox, 'case-'));
});

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** List public module exports without the CommonJS interoperability marker. */
function runtimeExports(mod: object): string[] {
  return Object.keys(mod).filter((key) => key !== '__esModule').sort();
}

describe('published package', () => {
  test('includes only the library, metadata, and public documentation', () => {
    for (const required of ['package.json', 'README.md', 'LICENSE', 'MIGRATION.md', 'dist/cli.cjs']) {
      expect(packedFiles).toContain(required);
    }
    const unexpected = packedFiles.filter(
      (file) =>
        !['package.json', 'README.md', 'LICENSE', 'MIGRATION.md'].includes(file) &&
        !file.startsWith('dist/')
    );
    expect(unexpected).toEqual([]);
    expect(new Set(packedFiles).size).toBe(packedFiles.length);
  });

  test('ships every declared entry point and type declaration', () => {
    expect(Object.keys(manifest.exports).sort()).toEqual(['.', './browser']);
    const targets = [
      manifest.main,
      manifest.module,
      manifest.types,
      ...Object.values(manifest.bin),
      ...Object.values(manifest.exports).flatMap((entry) => [
        entry.import.types,
        entry.import.default,
        entry.require.types,
        entry.require.default,
      ]),
    ];
    for (const target of targets) {
      expect(target.startsWith('./dist/'), target).toBe(true);
      expect(packedFiles, target).toContain(relative(root, resolve(root, target)).split(/[\\]/).join('/'));
      expect(readFileSync(resolve(installed, target), 'utf8').length, target).toBeGreaterThan(0);
    }
    expect(manifest.main).toBe(manifest.exports['.'].require.default);
    expect(manifest.module).toBe(manifest.exports['.'].import.default);
    expect(manifest.types).toBe(manifest.exports['.'].import.types);
  });

  test('resolves public subpaths through Node ESM and CommonJS and blocks private paths', () => {
    const script = [
      "import { createRequire } from 'node:module';",
      "import { fileURLToPath } from 'node:url';",
      "const require = createRequire(import.meta.url);",
      "const result = {};",
      "for (const name of ['markup-generator', 'markup-generator/browser']) {",
      "  const esm = await import(name);",
      "  const cjs = require(name);",
      "  result[name] = {",
      "    esm: fileURLToPath(import.meta.resolve(name)),",
      "    cjs: require.resolve(name),",
      "    esmKeys: Object.keys(esm).sort(),",
      "    cjsKeys: Object.keys(cjs).filter((key) => key !== '__esModule').sort(),",
      "  };",
      "}",
      "const blocked = {};",
      "for (const name of ['markup-generator/dist/index.js', 'markup-generator/src/index.ts', 'markup-generator/package.json']) {",
      "  let esmCode = null;",
      "  let cjsCode = null;",
      "  try { await import(name); } catch (error) { esmCode = error.code; }",
      "  try { require.resolve(name); } catch (error) { cjsCode = error.code; }",
      "  blocked[name] = { esmCode, cjsCode };",
      "}",
      "console.log(JSON.stringify({ result, blocked }));",
    ].join('\n');
    const scriptPath = join(consumer, 'resolve.mjs');
    writeFileSync(scriptPath, script);
    const output = execFileSync(process.execPath, [scriptPath], { cwd: consumer, encoding: 'utf8' });
    const data = JSON.parse(output) as {
      result: Record<string, { esm: string; cjs: string; esmKeys: string[]; cjsKeys: string[] }>;
      blocked: Record<string, { esmCode: string; cjsCode: string }>;
    };
    for (const [subpath, entry] of Object.entries(manifest.exports)) {
      const name = subpath === '.' ? manifest.name : `${manifest.name}${subpath.slice(1)}`;
      const actual = data.result[name];
      expect(actual.esm.endsWith(`/node_modules/${manifest.name}/${entry.import.default.slice(2)}`)).toBe(true);
      expect(actual.cjs.endsWith(`/node_modules/${manifest.name}/${entry.require.default.slice(2)}`)).toBe(true);
      expect(actual.esmKeys).toEqual(actual.cjsKeys);
    }
    for (const codes of Object.values(data.blocked)) {
      expect(codes).toEqual({
        esmCode: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
        cjsCode: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
      });
    }
  });

  test('bundles workspace modules and depends only on declared runtime dependencies', () => {
    expect(manifest.private).toBe(false);
    expect(manifest.license).toBe('MIT');
    const builtins = new Set(builtinModules);
    for (const file of packedFiles.filter((name) => /\.(?:js|cjs|ts)$/.test(name))) {
      const text = readFileSync(join(installed, file), 'utf8');
      const info = ts.preProcessFile(text, true, true);
      for (const { fileName } of info.importedFiles) {
        if (fileName.startsWith('.')) {
          const target = resolve(installed, dirname(file), fileName);
          expect(relative(installed, target).startsWith('..'), `${file} -> ${fileName}`).toBe(false);
          expect(existsSync(target), `${file} -> ${fileName}`).toBe(true);
        } else {
          const builtin = fileName.startsWith('node:') || builtins.has(fileName);
          expect(builtin || Object.prototype.hasOwnProperty.call(manifest.dependencies, fileName), `${file} -> ${fileName}`).toBe(true);
        }
      }
    }
    const workspace = readdirSync(join(root, 'packages'));
    expect(workspace.length).toBeGreaterThan(0);
    for (const name of workspace) {
      const pkg = JSON.parse(readFileSync(join(root, 'packages', name, 'package.json'), 'utf8')) as Manifest;
      expect(pkg.private, name).toBe(true);
    }
  });

  test('ships a browser entry that runs without Node modules or globals', () => {
    for (const condition of ['import', 'require'] as const) {
      const file = join(installed, manifest.exports['./browser'][condition].default);
      const text = readFileSync(file, 'utf8');
      expect(ts.preProcessFile(text, true, true).importedFiles).toEqual([]);
      const module = { exports: {} as Record<string, unknown> };
      const compiled = ts.transpileModule(text, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      }).outputText;
      runInContext(compiled, createContext({
        module,
        exports: module.exports,
        crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000000' },
      }));
      const generate = module.exports.generateFileName as typeof generateFileName;
      expect(typeof generate).toBe('function');
      expect(generate('preview')).toBe('preview-00000000-0000-4000-8000-000000000000.html');
    }
    expect(runtimeExports(esmBrowser)).toEqual(['generateFileName']);
    expect(runtimeExports(cjsBrowser)).toEqual(['generateFileName']);
  });

  test('ships an executable CLI with a Node shebang', () => {
    const bin = resolve(installed, manifest.bin['markup-generator']);
    expect(readFileSync(bin, 'utf8').startsWith('#!/usr/bin/env node')).toBe(true);
    const success = spawnSync(process.execPath, [bin, 'name', '--prefix', 'digest', '--ext', 'txt'], {
      cwd: dir,
      encoding: 'utf8',
    });
    expect(success.status).toBe(0);
    expect(success.stdout.trim()).toMatch(/^digest-[0-9a-f-]{36}\.txt$/);

    const failure = spawnSync(process.execPath, [bin, 'write', '--file', join(dir, 'missing.html'), '--dir', dir], {
      cwd: dir,
      encoding: 'utf8',
    });
    expect(failure.status).toBe(1);
    expect(failure.stderr).not.toBe('');
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe.each(['ESM', 'CommonJS'] as const)('%s public API contract', (format) => {
  let api: PublicApi;
  let browser: BrowserApi;

  beforeEach(() => {
    api = format === 'ESM' ? esm : cjs;
    browser = format === 'ESM' ? esmBrowser : cjsBrowser;
  });

  test('exposes the supported v4 functions and constants', () => {
    for (const name of publicFunctions) {
      expect(typeof (api as unknown as Record<string, unknown>)[name], name).toBe('function');
    }
    expect(typeof api.DEFAULT_MESSAGES).toBe('object');
    expect(api.DEFAULT_OUT_DIR).toBe('generated');
    expect(api).not.toHaveProperty('writingFile');
    expect(api.createGenerator({ root: dir })).toBeInstanceOf(api.TemplateGenerator);
  });

  test('keeps browser and main filename helpers consistent', () => {
    for (const helper of [api.generateFileName, browser.generateFileName]) {
      expect(helper('', '')).toMatch(/^-[0-9a-f-]{36}\.html$/);
      expect(helper('mail', '...txt')).toMatch(/^mail-[0-9a-f-]{36}\.txt$/);
      expect(helper('mail', 'txt')).toMatch(/^mail-[0-9a-f-]{36}\.txt$/);
    }
  });

  test('renders an escaped, complete email document without mutating the payload', async () => {
    const payload = Object.freeze({ title: `<News & "Offers"> 'today'`, preview: '<b>Preview</b>' });
    const generator = api.createGenerator({ root: dir });
    const html = await generator.render('weekly', { payload });

    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(html).toContain('<title>&lt;News &amp; &quot;Offers&quot;&gt; &#39;today&#39;</title>');
    expect(html).toContain('>&lt;News &amp; &quot;Offers&quot;&gt; &#39;today&#39;</h1>');
    expect(html).toContain('>&lt;b&gt;Preview&lt;/b&gt;</p>');
    expect(html.trimEnd().endsWith('</html>')).toBe(true);
    expect(await generator.render('weekly', { payload })).toBe(html);
    expect(readdirSync(dir)).toEqual([]);
  });

  test.each([null, '', 0, false])('renders a default document for empty or primitive payload %j', async (payload) => {
    const html = await api.createGenerator({ root: dir }).render('weekly', { payload });
    expect(html).toContain('<title>weekly</title>');
    expect(html).toContain('>[Generated Template]</h1>');
    expect(html).toContain('<p style="margin: 0;"></p>');
  });

  test('renders HTML template files with escaped and explicit raw values', async () => {
    mkdirSync(join(dir, 'src', 'templates'), { recursive: true });
    writeFileSync(
      join(dir, 'src', 'templates', 'weekly.html'),
      '<p data-id="{{templateId}}">{{ user.name }}</p>{{{raw}}}{{count}}|{{visible}}|{{missing}}|{{constructor}}'
    );
    const html = await api.createGenerator({ root: dir }).render('weekly', {
      payload: {
        user: { name: 'Привіт <script>' },
        raw: '<strong>Trusted</strong>',
        count: 0,
        visible: false,
      },
    });
    expect(html).toBe(
      '<p data-id="weekly">Привіт &lt;script&gt;</p><strong>Trusted</strong>0|false||'
    );
  });

  test('resolves payload precedence and writes the same HTML that it renders', async () => {
    mkdirSync(join(dir, 'src', 'data'), { recursive: true });
    api.writeJson(join(dir, 'src', 'data', 'weekly.json'), { title: 'Disk' });
    api.writeJson(join(dir, 'override.json'), { title: 'Override' });

    expect(await api.createGenerator({ root: dir }).loadPayload('weekly')).toEqual({ title: 'Disk' });
    expect(await api.createGenerator({ root: dir }).loadPayload('unknown')).toBeUndefined();

    const generator = api.createGenerator({
      root: dir,
      samplePayloads: { weekly: { title: 'Sample' } },
    });
    expect(await generator.render('weekly')).toContain('<title>Sample</title>');
    expect(await generator.render('weekly', { dataPath: 'override.json' })).toContain('<title>Override</title>');

    const options = { payload: { title: 'Explicit' }, dataPath: 'override.json' };
    const html = await generator.render('weekly', options);
    expect(html).toContain('<title>Explicit</title>');
    const output = await generator.write('weekly', { ...options, out: 'nested/mail/final.html' });
    expect(output).toBe(join(dir, 'nested', 'mail', 'final.html'));
    expect(isAbsolute(output)).toBe(true);
    expect(readFileSync(output, 'utf8')).toBe(html);
  });

  test('passes custom content to the template pipeline and preserves renderer output', async () => {
    api.writeJson(join(dir, 'data.json'), { title: 'Лист' });
    writeFileSync(join(dir, 'body.html'), '<p>Привіт, світе ✉️</p>');
    const render = vi.fn((id: string, input: { string: string }) => `<article id="${id}">${input.string}</article>`);

    const output = await api.generateTemplate({
      cwd: dir,
      argv: ['node', 'generate-template', '--template=weekly', '--data=data.json', '--content=body.html'],
      render,
    });

    expect(render).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledWith('weekly', {
      string: '<p>Привіт, світе ✉️</p>',
      data: { title: 'Лист' },
    });
    expect(output).toBe(join(dir, 'generated', 'weekly.html'));
    expect(readFileSync(output, 'utf8')).toBe('<article id="weekly"><p>Привіт, світе ✉️</p></article>');
  });

  test.each([null, [], 'text', {}, { title: '   ' }, { title: 42 }, { title: 'Valid', bodyContent: 7 }])(
    'rejects invalid template data before rendering or writing: %#',
    async (data) => {
      api.writeJson(join(dir, 'data.json'), data);
      const render = vi.fn(() => '<p>unexpected</p>');
      const validation = api.validateTemplateData(data);
      expect(api.hasErrors(validation)).toBe(true);

      await expect(
        api.generateTemplate({
          cwd: dir,
          argv: ['node', 'generate-template'],
          defaultDataPath: 'data.json',
          render,
        })
      ).rejects.toThrow('template data validation failed');
      expect(render).not.toHaveBeenCalled();
      expect(readdirSync(dir)).toEqual(['data.json']);
    }
  );

  test('allows warnings while still rendering valid data', async () => {
    const data = { title: 'Valid', preview: null };
    expect(api.validateTemplateData(data)).toEqual([]);
    const warningData = { title: 'Valid', preview: 12 };
    const warnings = api.validateTemplateData(warningData);
    expect(warnings).toEqual([
      { level: 'warning', field: 'preview', message: 'preview should be a string when present' },
    ]);
    expect(api.hasErrors(warnings)).toBe(false);
    expect(api.hasErrors([])).toBe(false);

    api.writeJson(join(dir, 'data.json'), warningData);
    const output = await api.generateTemplate({
      cwd: dir,
      argv: ['node', 'generate-template'],
      defaultDataPath: 'data.json',
      render: (_id, input) => input.string,
    });
    expect(readFileSync(output, 'utf8')).toContain('>Valid</h1>');
  });

  test.each([
    ['missing', 'JSON_READ'],
    ['malformed', 'JSON_PARSE'],
  ])('reports %s JSON input with a typed error and leaves existing output intact', async (kind, code) => {
    const output = join(dir, 'generated', 'weekly.html');
    await api.writeGeneratedFile({ dir: join(dir, 'generated'), fileName: 'weekly.html', content: '<p>original</p>' });
    if (kind === 'malformed') writeFileSync(join(dir, 'data.json'), '{broken');
    const render = vi.fn(() => '<p>new</p>');

    const error: unknown = await api.generateTemplate({
      cwd: dir,
      argv: ['node', 'generate-template'],
      defaultDataPath: 'data.json',
      render,
    }).then(() => undefined, (reason: unknown) => reason);

    expect(error).toBeInstanceOf(api.MarkupGeneratorError);
    expect(error).toMatchObject({ name: 'MarkupGeneratorError', code });
    expect((error as Error & { cause?: unknown }).cause).toBeInstanceOf(Error);
    expect(render).not.toHaveBeenCalled();
    expect(readFileSync(output, 'utf8')).toBe('<p>original</p>');
  });

  test('does not save an empty rendered result', async () => {
    const generator = api.createGenerator({ root: dir, renderTemplate: () => '' });
    await expect(generator.write('empty', { payload: { title: 'Title' } })).rejects.toMatchObject({
      code: 'EMPTY_CONTENT',
    });
    expect(readdirSync(dir)).toEqual([]);
  });

  test('protects existing files when overwrite is disabled', async () => {
    const options = { dir: join(dir, 'nested'), fileName: 'mail.html', content: '<p>first</p>' };
    const first = await api.writeGeneratedFile(options);
    await expect(
      api.writeGeneratedFile({ ...options, content: '<p>blocked</p>', overwrite: 'error' })
    ).rejects.toMatchObject({ code: 'FILE_EXISTS' });
    expect(readFileSync(first, 'utf8')).toBe('<p>first</p>');

    await api.writeGeneratedFile({ ...options, content: '<p>second</p>' });
    expect(readFileSync(first, 'utf8')).toBe('<p>second</p>');
    expect(basename(first)).toBe('mail.html');

    const generated = await api.writeGeneratedFile({ dir, prefix: 'newsletter', content: '<p>downstream</p>' });
    expect(basename(generated)).toMatch(/^newsletter-[0-9a-f-]{36}\.html$/);
    expect(readFileSync(generated, 'utf8')).toBe('<p>downstream</p>');
  });
});

describe('public writer input validation', () => {
  test.each([
    ['empty string', '', 'EMPTY_CONTENT'],
    ['null', null, 'EMPTY_CONTENT'],
    ['undefined', undefined, 'EMPTY_CONTENT'],
    ['number', 42, 'NOT_A_STRING'],
  ] as const)('rejects %s content in both module formats', async (_label, content, code) => {
    for (const api of [esm, cjs]) {
      const target = join(dir, 'not-created');
      await expect(
        api.writeGeneratedFile({ dir: target, fileName: 'bad.html', content: content as unknown as string })
      ).rejects.toMatchObject({ code });
      expect(existsSync(target)).toBe(false);
    }
  });
});
