import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DEFAULT_MESSAGES,
  MarkupGeneratorError,
  formatCliError,
  formatMarkupError,
  isVerboseArgv,
  loadContent,
  loadData,
  parseArgv,
  readFrontMatter,
  readJson,
  readSourceFile,
  writeGeneratedFile,
} from '../src/index';
import type { MarkupGeneratorErrorCode } from '../src/index';
import {
  generateTemplate,
  hasErrors,
  validateTemplateData,
} from '@llazyemail/template';
import { generateFileName as browserGenerateFileName } from '../src/browser';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = join(repoRoot, 'dist', 'cli.cjs');
const browserEsmPath = join(repoRoot, 'dist', 'browser.js');

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const USAGE = [
  'usage:',
  '  markup-generator name --prefix newsletter --ext html',
  '  markup-generator write --file ./in.html --prefix newsletter --dir generated',
  '',
].join('\n');
const WRITE_USAGE =
  'usage: markup-generator write --file ./in.html [--prefix newsletter] [--dir generated]';

interface CliRun {
  status: number | null;
  stdout: string;
  stderr: string;
}

let workDir: string;

function runCliProcess(args: string[], cwd: string = workDir): CliRun {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

function writeFixture(name: string, content: string): string {
  const target = join(workDir, name);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
  return target;
}

function listFiles(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

beforeAll(() => {
  if (!existsSync(cliPath)) {
    throw new Error(`${cliPath} is missing; run "pnpm build" before the tests`);
  }
});

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), 'markup-generator-cli-'));
});

afterEach(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe('CLI subprocess: usage and help', () => {
  test.each([[[]], [['--help']], [['-h']], [['help']], [['unknown-command']], [['WRITE']]])(
    'prints usage to stdout and exits 0 for %j',
    (args: string[]) => {
      const run = runCliProcess(args);
      expect(run.status).toBe(0);
      expect(run.stdout).toBe(USAGE);
      expect(run.stderr).toBe('');
    }
  );

  test('--verbose before the command is treated as the command and prints usage', () => {
    const run = runCliProcess(['--verbose', 'name']);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe(USAGE);
  });
});

describe('CLI subprocess: name', () => {
  test('uses the default prefix and extension', () => {
    const run = runCliProcess(['name']);
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toMatch(new RegExp(`^file-${UUID}\\.html$`));
    expect(readdirSync(workDir)).toEqual([]);
  });

  test('supports --flag value and --flag=value', () => {
    const spaced = runCliProcess(['name', '--prefix', 'newsletter', '--ext', 'txt']);
    const equals = runCliProcess(['name', '--prefix=news', '--ext=.md']);
    expect(spaced.stdout.trim()).toMatch(new RegExp(`^newsletter-${UUID}\\.txt$`));
    expect(equals.stdout.trim()).toMatch(new RegExp(`^news-${UUID}\\.md$`));
  });

  test('bare and empty flags fall back to defaults', () => {
    const bare = runCliProcess(['name', '--prefix', '--ext', 'md']);
    const empty = runCliProcess(['name', '--prefix=', '--ext=']);
    expect(bare.stdout.trim()).toMatch(new RegExp(`^file-${UUID}\\.md$`));
    expect(empty.stdout.trim()).toMatch(new RegExp(`^file-${UUID}\\.html$`));
  });

  test('an extension made only of dots falls back to html', () => {
    const run = runCliProcess(['name', '--ext', '...']);
    expect(run.stdout.trim()).toMatch(new RegExp(`^file-${UUID}\\.html$`));
  });

  test('each call produces a different name', () => {
    const first = runCliProcess(['name']).stdout.trim();
    const second = runCliProcess(['name']).stdout.trim();
    expect(first).not.toBe(second);
  });
});

describe('CLI subprocess: write', () => {
  test('copies the input file to a generated name and prints the absolute path', () => {
    writeFixture('in.html', '<p>hello</p>');
    const run = runCliProcess([
      'write',
      '--file',
      'in.html',
      '--prefix',
      'newsletter',
      '--dir',
      'out',
    ]);
    const outputPath = run.stdout.trim();
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('');
    expect(isAbsolute(outputPath)).toBe(true);
    expect(outputPath).toMatch(
      new RegExp(`${join(workDir, 'out')}/newsletter-${UUID}\\.html$`)
    );
    expect(readFileSync(outputPath, 'utf8')).toBe('<p>hello</p>');
  });

  test('defaults to ./generated and supports --file=value', () => {
    writeFixture('in.html', '<p>default</p>');
    const run = runCliProcess(['write', '--file=in.html']);
    expect(run.status).toBe(0);
    const files = listFiles(join(workDir, 'generated'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(new RegExp(`^file-${UUID}\\.html$`));
  });

  test('creates nested output directories and honours --ext', () => {
    writeFixture('in.md', '# Title');
    const run = runCliProcess(['write', '--file', 'in.md', '--dir', 'a/b/c', '--ext', '..md']);
    expect(run.status).toBe(0);
    const files = listFiles(join(workDir, 'a/b/c'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(new RegExp(`^file-${UUID}\\.md$`));
  });

  test('preserves UTF-8 content and accepts whitespace-only input', () => {
    writeFixture('unicode.html', '<p>Привіт, світе 🇺🇦</p>');
    writeFixture('ws.html', '  \n');
    const unicode = runCliProcess(['write', '--file', 'unicode.html', '--dir', 'u']);
    const whitespace = runCliProcess(['write', '--file', 'ws.html', '--dir', 'w']);
    expect(unicode.status).toBe(0);
    expect(readFileSync(unicode.stdout.trim(), 'utf8')).toBe('<p>Привіт, світе 🇺🇦</p>');
    expect(whitespace.status).toBe(0);
    expect(readFileSync(whitespace.stdout.trim(), 'utf8')).toBe('  \n');
  });

  test('ignores unknown flags', () => {
    writeFixture('in.html', '<p>x</p>');
    const run = runCliProcess(['write', '--file', 'in.html', '--unknown', 'value']);
    expect(run.status).toBe(0);
  });

  test.each([[['write']], [['write', '--file']], [['write', '--file=']]])(
    'fails with the write usage on stderr and exit 1 for %j',
    (args: string[]) => {
      const run = runCliProcess(args);
      expect(run.status).toBe(1);
      expect(run.stdout).toBe('');
      expect(run.stderr.trim()).toBe(WRITE_USAGE);
    }
  );

  test('missing input file exits 1 with the ENOENT message', () => {
    const run = runCliProcess(['write', '--file', './missing.html']);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr.trim()).toBe("ENOENT: no such file or directory, open './missing.html'");
    expect(listFiles(join(workDir, 'generated'))).toEqual([]);
  });

  test('--verbose on a missing input file adds the stack trace', () => {
    const run = runCliProcess(['write', '--file', './missing.html', '--verbose']);
    const lines = run.stderr.trim().split('\n');
    expect(run.status).toBe(1);
    expect(lines[0]).toBe("ENOENT: no such file or directory, open './missing.html'");
    expect(lines[1]).toMatch(/^Error: ENOENT/);
    expect(run.stderr).toMatch(/\n\s+at /);
  });

  test('-v behaves like --verbose', () => {
    const short = runCliProcess(['write', '--file', './missing.html', '-v']);
    const long = runCliProcess(['write', '--file', './missing.html', '--verbose']);
    expect(short.status).toBe(1);
    expect(short.stderr).toBe(long.stderr);
  });

  test('a directory as --file exits 1 with EISDIR', () => {
    mkdirSync(join(workDir, 'adir'));
    const run = runCliProcess(['write', '--file', 'adir']);
    expect(run.status).toBe(1);
    expect(run.stderr.trim()).toBe('EISDIR: illegal operation on a directory, read');
  });

  test('an empty input file exits 1 with EMPTY_CONTENT', () => {
    writeFixture('empty.html', '');
    const run = runCliProcess(['write', '--file', 'empty.html']);
    expect(run.status).toBe(1);
    expect(run.stderr.trim()).toBe('[EMPTY_CONTENT] content variable is empty');
    expect(listFiles(join(workDir, 'generated'))).toEqual([]);
  });

  test('--verbose on EMPTY_CONTENT prints the code line and the MarkupGeneratorError stack', () => {
    writeFixture('empty.html', '');
    const run = runCliProcess(['write', '--file', 'empty.html', '--verbose']);
    const lines = run.stderr.trim().split('\n');
    expect(run.status).toBe(1);
    expect(lines[0]).toBe('[EMPTY_CONTENT] content variable is empty');
    expect(lines[1]).toBe('MarkupGeneratorError: content variable is empty');
  });

  test('an output --dir that is an existing file exits 1 with WRITE_FAILED', () => {
    writeFixture('in.html', '<p>x</p>');
    writeFixture('afile', 'not a directory');
    const run = runCliProcess(['write', '--file', 'in.html', '--dir', 'afile']);
    expect(run.status).toBe(1);
    expect(run.stderr.trim()).toMatch(/^\[WRITE_FAILED\] file not written \(cause: ENOTDIR/);
  });
});

describe('parseArgv and verbose detection edge cases', () => {
  test('single-dash tokens can be values, and "--" becomes an empty key', () => {
    expect(parseArgv(['node', 'cli', '--a', '-b', '--'])).toEqual({ a: '-b', '': true });
  });

  test('only the first "=" splits the value', () => {
    expect(parseArgv(['node', 'cli', '--q=a=b', '--empty='])).toEqual({ q: 'a=b', empty: '' });
  });

  test('repeated flags keep the last value and positionals are ignored', () => {
    expect(parseArgv(['node', 'cli', 'write', '--dir', 'one', 'stray', '--dir=two'])).toEqual({
      dir: 'two',
    });
  });

  test('isVerboseArgv detects --verbose and -v only', () => {
    expect(isVerboseArgv(['node', 'cli', 'write', '--verbose'])).toBe(true);
    expect(isVerboseArgv(['node', 'cli', 'write', '-v'])).toBe(true);
    expect(isVerboseArgv(['node', 'cli', 'write', '--verbose=true'])).toBe(false);
    expect(isVerboseArgv(['node', 'cli', 'write'])).toBe(false);
  });
});

describe('MarkupGeneratorError', () => {
  const codes = Object.keys(DEFAULT_MESSAGES) as MarkupGeneratorErrorCode[];

  test('there are exactly nine documented codes', () => {
    expect(codes.sort()).toEqual(
      [
        'EIMPORT',
        'EMPTY_CONTENT',
        'EREAD',
        'FILE_EXISTS',
        'JSON_PARSE',
        'JSON_READ',
        'JSON_WRITE',
        'NOT_A_STRING',
        'WRITE_FAILED',
      ].sort()
    );
  });

  test.each(codes)('%s uses its default message and is an Error', (code) => {
    const error = new MarkupGeneratorError(code);
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(MarkupGeneratorError);
    expect(error.name).toBe('MarkupGeneratorError');
    expect(error.code).toBe(code);
    expect(error.message).toBe(DEFAULT_MESSAGES[code]);
    expect('cause' in error).toBe(false);
  });

  test('a custom message replaces the default', () => {
    const error = new MarkupGeneratorError('EREAD', 'custom read failure');
    expect(error.message).toBe('custom read failure');
  });

  test('cause is stored as a non-enumerable property', () => {
    const cause = new Error('disk full');
    const error = new MarkupGeneratorError('WRITE_FAILED', 'custom', { cause });
    expect(error.cause).toBe(cause);
    expect(Object.keys(error).sort()).toEqual(['code', 'name']);
    expect(Object.getOwnPropertyDescriptor(error, 'cause')?.enumerable).toBe(false);
  });

  test('a cause that is present but undefined is still recorded', () => {
    const error = new MarkupGeneratorError('EREAD', 'msg', { cause: undefined });
    expect('cause' in error).toBe(true);
    expect(error.cause).toBeUndefined();
  });

  test('JSON.stringify exposes only name and code', () => {
    const error = new MarkupGeneratorError('JSON_PARSE', 'bad json', {
      cause: new SyntaxError('Unexpected token'),
    });
    expect(JSON.parse(JSON.stringify(error))).toEqual({
      code: 'JSON_PARSE',
      name: 'MarkupGeneratorError',
    });
  });

  test('user subclasses keep instanceof MarkupGeneratorError and the code', () => {
    class TemplateLoadError extends MarkupGeneratorError {}
    const error = new TemplateLoadError('EIMPORT');
    expect(error).toBeInstanceOf(MarkupGeneratorError);
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('EIMPORT');
  });

  test('errors thrown by the library are MarkupGeneratorError instances', async () => {
    await expect(
      writeGeneratedFile({ content: '', fileName: 'x.html', dir: workDir })
    ).rejects.toMatchObject({ code: 'EMPTY_CONTENT', name: 'MarkupGeneratorError' });
    expect(() => readSourceFile(join(workDir, 'missing.txt'))).toThrow(MarkupGeneratorError);
  });
});

describe('error formatting helpers', () => {
  test('formatMarkupError adds the cause message only for Error causes', () => {
    const withErrorCause = new MarkupGeneratorError('WRITE_FAILED', 'custom', {
      cause: new Error('disk full'),
    });
    const withStringCause = new MarkupGeneratorError('WRITE_FAILED', 'custom', {
      cause: 'disk full',
    });
    expect(formatMarkupError(withErrorCause)).toBe('[WRITE_FAILED] custom (cause: disk full)');
    expect(formatMarkupError(withStringCause)).toBe('[WRITE_FAILED] custom');
    expect(formatMarkupError(new Error('plain'))).toBe('plain');
    expect(formatMarkupError(42)).toBe('42');
    expect(formatMarkupError(null)).toBe('null');
  });

  test('formatCliError shows code and message, and stack plus cause when verbose', () => {
    const error = new MarkupGeneratorError('EREAD', 'cannot read', {
      cause: new Error('ENOENT'),
    });
    expect(formatCliError(error, false)).toBe('[EREAD] cannot read');
    const verbose = formatCliError(error, true).split('\n');
    expect(verbose[0]).toBe('[EREAD] cannot read');
    expect(verbose[1]).toBe('MarkupGeneratorError: cannot read');
    expect(verbose).toContain('Caused by: Error: ENOENT');
  });

  test('formatCliError handles plain errors and non-error values', () => {
    const plain = new Error('plain failure');
    expect(formatCliError(plain, false)).toBe('plain failure');
    expect(formatCliError(plain, true)).toBe(plain.stack);
    expect(formatCliError('text failure', false)).toBe('text failure');
    expect(formatCliError(7, true)).toBe('7');
  });
});

describe('validateTemplateData and hasErrors', () => {
  test.each([[undefined], [null], [42], ['text'], [true], [1n]])(
    'rejects non-object input %s',
    (input) => {
      expect(validateTemplateData(input)).toEqual([
        { level: 'error', message: 'template data must be a non-null object' },
      ]);
    }
  );

  test('arrays are objects, so they fail the title rule', () => {
    expect(validateTemplateData([])).toEqual([
      { level: 'error', field: 'title', message: 'title is required and must be a non-empty string' },
    ]);
  });

  test.each([[{}], [{ title: '' }], [{ title: '   ' }], [{ title: 5 }], [{ title: null }]])(
    'requires a non-empty string title for %j',
    (input) => {
      const results = validateTemplateData(input);
      expect(results).toEqual([
        {
          level: 'error',
          field: 'title',
          message: 'title is required and must be a non-empty string',
        },
      ]);
      expect(hasErrors(results)).toBe(true);
    }
  );

  test('accepts a minimal valid payload and ignores unknown fields', () => {
    expect(validateTemplateData({ title: 'Issue 1', extra: { nested: true } })).toEqual([]);
  });

  test('a non-string preview is only a warning', () => {
    const results = validateTemplateData({ title: 'ok', preview: 1 });
    expect(results).toEqual([
      { level: 'warning', field: 'preview', message: 'preview should be a string when present' },
    ]);
    expect(hasErrors(results)).toBe(false);
  });

  test('null or undefined preview and bodyContent count as absent', () => {
    expect(
      validateTemplateData({ title: 'ok', preview: null, bodyContent: undefined })
    ).toEqual([]);
  });

  test('a non-string bodyContent is an error', () => {
    expect(validateTemplateData({ title: 'ok', bodyContent: ['x'] })).toEqual([
      {
        level: 'error',
        field: 'bodyContent',
        message: 'bodyContent must be a string when present',
      },
    ]);
  });

  test('collects results in rule order', () => {
    const results = validateTemplateData({ preview: 1, bodyContent: {} });
    expect(results.map((result) => [result.field, result.level])).toEqual([
      ['title', 'error'],
      ['preview', 'warning'],
      ['bodyContent', 'error'],
    ]);
  });

  test('an inherited title satisfies the title rule', () => {
    const inherited = Object.create({ title: 'from prototype' }) as unknown;
    expect(validateTemplateData(inherited)).toEqual([]);
  });

  test('hasErrors is false for empty results and warnings only', () => {
    expect(hasErrors([])).toBe(false);
    expect(hasErrors([{ level: 'warning', message: 'w' }])).toBe(false);
    expect(hasErrors([{ level: 'warning', message: 'w' }, { level: 'error', message: 'e' }])).toBe(
      true
    );
  });
});

describe('generateTemplate validation and flag errors', () => {
  const render = (templateId: string, input: { string: string }) =>
    `<i>${templateId}</i>${input.string}`;

  test('fails with a plain Error listing every validation result', async () => {
    writeFixture('invalid.json', JSON.stringify({ title: '', preview: 3 }));
    await expect(
      generateTemplate({ render, cwd: workDir, argv: ['node', 'gen', '--data', 'invalid.json'] })
    ).rejects.toThrow(
      'template data validation failed: error: title is required and must be a non-empty string; warning: preview should be a string when present'
    );
  });

  test('warnings alone do not stop generation', async () => {
    writeFixture('warn.json', JSON.stringify({ title: 'T', preview: 3 }));
    const outPath = await generateTemplate({
      render,
      cwd: workDir,
      argv: ['node', 'gen', '--data', 'warn.json'],
    });
    expect(outPath).toBe(join(workDir, 'generated', 'hn.html'));
    expect(readFileSync(outPath, 'utf8')).toContain('<i>hn</i>');
  });

  test('uses --content, --template and a nested --out path', async () => {
    writeFixture('ok.json', JSON.stringify({ title: 'T' }));
    writeFixture('content.md', '# From content');
    const outPath = await generateTemplate({
      render,
      cwd: workDir,
      argv: [
        'node',
        'gen',
        '--data',
        'ok.json',
        '--content',
        'content.md',
        '--template',
        'news',
        '--out',
        'sub/dir/x.html',
      ],
    });
    expect(outPath).toBe(join(workDir, 'sub/dir', 'x.html'));
    expect(readFileSync(outPath, 'utf8')).toBe('<i>news</i># From content');
  });

  test('a bare --template throws a plain Error', async () => {
    writeFixture('ok.json', JSON.stringify({ title: 'T' }));
    await expect(
      generateTemplate({
        render,
        cwd: workDir,
        argv: ['node', 'gen', '--data', 'ok.json', '--template'],
      })
    ).rejects.toThrow('--template must be a non-empty string');
  });

  test('invalid JSON data rejects with JSON_PARSE', async () => {
    writeFixture('bad.json', '{oops');
    await expect(
      generateTemplate({ render, cwd: workDir, argv: ['node', 'gen', '--data', 'bad.json'] })
    ).rejects.toMatchObject({ code: 'JSON_PARSE' });
  });

  test('a missing content file rejects with EREAD', async () => {
    writeFixture('ok.json', JSON.stringify({ title: 'T' }));
    await expect(
      generateTemplate({
        render,
        cwd: workDir,
        argv: ['node', 'gen', '--data', 'ok.json', '--content', 'nope.md'],
      })
    ).rejects.toMatchObject({ code: 'EREAD' });
  });
});

describe('readFrontMatter edge cases', () => {
  test('parses YAML front matter, lists and the body after the delimiter', () => {
    const file = writeFixture('basic.md', '---\ntitle: Hello\ntags:\n  - a\n  - b\n---\n\n# Body\n');
    expect(readFrontMatter(file)).toEqual({
      frontMatter: { title: 'Hello', tags: ['a', 'b'] },
      markdown: '\n# Body\n',
    });
  });

  test.each([
    ['no front matter', '# No front matter\n', {}, '# No front matter\n'],
    ['empty front matter', '---\n---\nBody\n', {}, 'Body\n'],
    ['empty file', '', {}, ''],
    ['BOM', '\uFEFF---\ntitle: BOM\n---\nBody\n', { title: 'BOM' }, 'Body\n'],
    ['CRLF body', '---\r\ntitle: CRLF\r\n---\r\nLine1\r\nLine2\r\n', { title: 'CRLF' }, 'Line1\r\nLine2\r\n'],
    ['JSON front matter', '---json\n{"title": "jsonfm"}\n---\nJson body\n', { title: 'jsonfm' }, 'Json body\n'],
    ['TOML front matter is not enabled', '+++\ntitle = "toml"\n+++\nToml body\n', {}, '+++\ntitle = "toml"\n+++\nToml body\n'],
    ['delimiter not at start', 'Intro\n---\ntitle: not fm\n---\n', {}, 'Intro\n---\ntitle: not fm\n---\n'],
    ['unicode', '---\ntitle: Привіт 🇺🇦\n---\nТекст\n', { title: 'Привіт 🇺🇦' }, 'Текст\n'],
  ])('handles %s', (_label, content, frontMatter, markdown) => {
    const file = writeFixture('case.md', content);
    expect(readFrontMatter(file)).toEqual({ frontMatter, markdown });
  });

  test('YAML scalars keep their native types, and dates become Date objects', () => {
    const file = writeFixture(
      'types.md',
      '---\ndate: 2026-01-02\nnum: 3\nflag: true\nnested:\n  key: value\n---\nB\n'
    );
    const { frontMatter } = readFrontMatter(file);
    expect(frontMatter.date).toBeInstanceOf(Date);
    expect((frontMatter.date as Date).toISOString()).toBe('2026-01-02T00:00:00.000Z');
    expect(frontMatter.num).toBe(3);
    expect(frontMatter.flag).toBe(true);
    expect(frontMatter.nested).toEqual({ key: 'value' });
  });

  test('invalid YAML throws a YAMLException that is not a MarkupGeneratorError', () => {
    const file = writeFixture('bad.md', '---\ntitle: [unclosed\n---\nBody\n');
    let caught: unknown;
    try {
      readFrontMatter(file);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(MarkupGeneratorError);
    expect((caught as Error).name).toBe('YAMLException');
  });

  test('an unclosed front matter block throws', () => {
    const file = writeFixture('unclosed.md', '---\ntitle: x\nBody without closing\n');
    expect(() => readFrontMatter(file)).toThrow();
  });

  test('a missing file throws the raw ENOENT error', () => {
    let caught: unknown;
    try {
      readFrontMatter(join(workDir, 'missing.md'));
    } catch (error) {
      caught = error;
    }
    expect(caught).not.toBeInstanceOf(MarkupGeneratorError);
    expect((caught as NodeJS.ErrnoException).code).toBe('ENOENT');
  });

  test('a directory throws the raw EISDIR error', () => {
    let caught: unknown;
    try {
      readFrontMatter(workDir);
    } catch (error) {
      caught = error;
    }
    expect((caught as NodeJS.ErrnoException).code).toBe('EISDIR');
  });
});

describe('other readers: error codes and edge cases', () => {
  test('readSourceFile returns the raw text including front matter', () => {
    const file = writeFixture('raw.md', '---\ntitle: t\n---\nBody\n');
    expect(readSourceFile(file)).toBe('---\ntitle: t\n---\nBody\n');
  });

  test('readSourceFile wraps failures in EREAD with the fs error as cause', () => {
    let caught: unknown;
    try {
      readSourceFile(workDir);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MarkupGeneratorError);
    expect(caught).toMatchObject({ code: 'EREAD' });
    expect((caught as Error).message).toContain(`Failed to read file "${workDir}": EISDIR`);
    expect(((caught as MarkupGeneratorError).cause as NodeJS.ErrnoException).code).toBe('EISDIR');
  });

  test('readJson distinguishes JSON_READ from JSON_PARSE', () => {
    const bad = writeFixture('bad.json', '{bad');
    expect(() => readJson(bad)).toThrow(MarkupGeneratorError);
    try {
      readJson(bad);
    } catch (error) {
      expect(error).toMatchObject({ code: 'JSON_PARSE' });
      expect((error as MarkupGeneratorError).cause).toBeInstanceOf(SyntaxError);
    }
    try {
      readJson(join(workDir, 'missing.json'));
    } catch (error) {
      expect(error).toMatchObject({ code: 'JSON_READ' });
    }
  });

  test('loadData reads .json case-insensitively and returns arrays or null as-is', async () => {
    const upper = writeFixture('ok.JSON', '{"title":"up"}');
    const array = writeFixture('arr.json', '[1,2]');
    const nullFile = writeFixture('null.json', 'null');
    await expect(loadData(upper)).resolves.toEqual({ title: 'up' });
    await expect(loadData(array)).resolves.toEqual([1, 2]);
    await expect(loadData(nullFile)).resolves.toBeNull();
  });

  test('loadData prefers a default export and falls back to named exports', async () => {
    const withDefault = writeFixture('data.mjs', 'export default { title: "m" };');
    const named = writeFixture('named.mjs', 'export const title = "named";');
    await expect(loadData(withDefault)).resolves.toEqual({ title: 'm' });
    await expect(loadData(named)).resolves.toMatchObject({ title: 'named' });
  });

  test.each([['throw.mjs', 'throw new Error("boom");'], ['missing.mjs', null]])(
    'loadData wraps module failures for %s in EIMPORT',
    async (name, content) => {
      const target = content === null ? join(workDir, name) : writeFixture(name, content);
      await expect(loadData(target)).rejects.toMatchObject({
        code: 'EIMPORT',
        name: 'MarkupGeneratorError',
      });
    }
  );

  test('loadContent returns null without a path and resolves relative paths against cwd', () => {
    writeFixture('content.md', '# Content');
    expect(loadContent()).toBeNull();
    expect(loadContent('', workDir)).toBeNull();
    expect(loadContent('content.md', workDir)).toBe('# Content');
  });

  test('loadContent wraps a missing file in EREAD', () => {
    expect(() => loadContent('missing.md', workDir)).toThrow(MarkupGeneratorError);
    try {
      loadContent('missing.md', workDir);
    } catch (error) {
      expect(error).toMatchObject({ code: 'EREAD' });
      expect((error as Error).message).toContain('Failed to read content file');
    }
  });
});

describe('browser entry', () => {
  test('generateFileName builds {suffix}-{uuid}.{ext}', () => {
    expect(browserGenerateFileName('newsletter')).toMatch(
      new RegExp(`^newsletter-${UUID}\\.html$`)
    );
  });

  test.each([
    ['.txt', 'txt'],
    ['..md', 'md'],
    ['...', 'html'],
    ['.', 'html'],
    ['', 'html'],
    ['tar.gz', 'tar.gz'],
  ])('normalises extension %j to %j', (ext, expected) => {
    expect(browserGenerateFileName('x', ext)).toMatch(
      new RegExp(`^x-${UUID}\\.${expected.replace('.', '\\.')}$`)
    );
  });

  test('an empty suffix leaves a leading dash', () => {
    expect(browserGenerateFileName('')).toMatch(new RegExp(`^-${UUID}\\.html$`));
  });

  test('the built ESM browser bundle exports only generateFileName and no Node built-ins', async () => {
    expect(existsSync(browserEsmPath)).toBe(true);
    const bundle: Record<string, unknown> = await import(pathToFileURL(browserEsmPath).href);
    expect(Object.keys(bundle)).toEqual(['generateFileName']);
    const source = readFileSync(browserEsmPath, 'utf8');
    expect(source).not.toMatch(/require\(|from\s+["']node:|from\s+["']fs["']/);
  });

  test('the built CJS browser bundle exports only generateFileName', async () => {
    const { createRequire } = await import('node:module');
    const requireFromTest = createRequire(import.meta.url);
    const bundle = requireFromTest(join(repoRoot, 'dist', 'browser.cjs')) as Record<string, unknown>;
    expect(Object.keys(bundle)).toEqual(['generateFileName']);
  });
});
