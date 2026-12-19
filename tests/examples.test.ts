import { afterEach, describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Runs every script in examples/ the same way the docs tell users to run it
 * (`pnpm exec tsx examples/<file>.ts`) and checks that it exits cleanly and
 * produces the documented output. Keeps the examples from silently rotting.
 */
const root = resolve(process.cwd());
const examplesDir = resolve(root, 'examples');
const generatedDir = resolve(root, 'generated');
const tsx = resolve(root, 'node_modules/.bin/tsx');

function runExample(file: string) {
  const result = spawnSync(tsx, [resolve(examplesDir, file)], {
    cwd: root,
    encoding: 'utf-8',
    timeout: 60_000,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

const examples = readdirSync(examplesDir)
  .filter((file) => file.endsWith('.ts'))
  .sort();

afterEach(() => {
  rmSync(generatedDir, { recursive: true, force: true });
});

describe('examples/', () => {
  test('ships the documented example scripts', () => {
    expect(examples).toEqual([
      'error-handling.ts',
      'read-frontmatter.ts',
      'validate-and-write.ts',
      'write-generated-email.ts',
      'write-newsletter.ts',
    ]);
  });

  test.each(examples)('%s runs and exits with code 0', (file) => {
    const { status, stderr } = runExample(file);
    if (file === 'write-generated-email.ts') {
      // This example demonstrates the handled-failure path, which logs to stderr.
      expect(stderr).toContain('[EMPTY_CONTENT]');
    } else {
      expect(stderr).toBe('');
    }
    expect(status).toBe(0);
  });

  test('write-newsletter.ts writes a uniquely named newsletter file', () => {
    const { stdout } = runExample('write-newsletter.ts');
    expect(stdout).toMatch(/wrote .*newsletter-[0-9a-f-]+\.html/);
    const files = readdirSync(generatedDir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^newsletter-[0-9a-f-]+\.html$/);
  });

  test('read-frontmatter.ts prints the front matter keys of tests/source.md', () => {
    const { stdout } = runExample('read-frontmatter.ts');
    expect(stdout).toContain('front matter keys: title');
    expect(stdout).toMatch(/markdown length: \d+/);
  });

  test('validate-and-write.ts validates the data and writes example.html', () => {
    const { stdout } = runExample('validate-and-write.ts');
    const out = resolve(generatedDir, 'example.html');
    expect(stdout.trim()).toBe(out);
    expect(readFileSync(out, 'utf-8')).toBe('<h1>Hello</h1><p>World</p>');
  });

  test('error-handling.ts observes EMPTY_CONTENT and FILE_EXISTS', () => {
    const { stdout } = runExample('error-handling.ts');
    expect(stdout).toContain('empty content: caught [EMPTY_CONTENT]');
    expect(stdout).toContain('existing file: caught [FILE_EXISTS]');
    expect(existsSync(resolve(generatedDir, 'examples-errors'))).toBe(false);
  });

  test('write-generated-email.ts logs success and the handled failure', () => {
    const result = spawnSync(tsx, [resolve(examplesDir, 'write-generated-email.ts')], {
      cwd: root,
      encoding: 'utf-8',
      timeout: 60_000,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('✅  Hackernoon →');
    // The handled failure is reported on stderr by the injected logger.
    expect(result.stderr).toContain('❌ Failed to write empty-email.html [EMPTY_CONTENT]');
  });
});

describe('public validation exports', () => {
  test('validateTemplateData and hasErrors are exported from the root entry', async () => {
    const api = await import('../src/index');
    expect(typeof api.validateTemplateData).toBe('function');
    expect(typeof api.hasErrors).toBe('function');
    const ok = api.validateTemplateData({ title: 'Hello' });
    expect(api.hasErrors(ok)).toBe(false);
    const bad = api.validateTemplateData({ title: '' });
    expect(api.hasErrors(bad)).toBe(true);
  });
});
