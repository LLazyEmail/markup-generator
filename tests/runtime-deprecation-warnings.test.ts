import { afterEach, describe, expect, test, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let tempDir: string | undefined;

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

/** Loads fresh modules and captures warnings emitted by the deprecated APIs. */
async function setup() {
  vi.resetModules();
  tempDir = mkdtempSync(join(tmpdir(), 'markup-deprecation-'));
  const spy = vi.spyOn(process, 'emitWarning').mockImplementation(() => {});
  const api = await import('../src/index');
  return { api, spy, dir: tempDir };
}

describe('runtime deprecation warnings', () => {
  test('preferred replacements do not emit warnings', async () => {
    const { api, spy, dir } = await setup();
    api.ensureDir(join(dir, 'preferred'));
    const file = await api.writeGeneratedFile({
      fileName: 'preferred.html',
      content: '<p>preferred</p>',
      dir,
    });
    expect(readFileSync(file, 'utf-8')).toBe('<p>preferred</p>');
    expect(spy).not.toHaveBeenCalled();
  });

  test('writeHTML warns once and keeps writing files', async () => {
    const { api, spy, dir } = await setup();
    await api.writeHTML('first.html', 'first', dir);
    await api.writeHTML('second.html', 'second', dir);

    expect(readFileSync(join(dir, 'first.html'), 'utf-8')).toBe('first');
    expect(readFileSync(join(dir, 'second.html'), 'utf-8')).toBe('second');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      expect.stringContaining('writeGeneratedFile'),
      'DeprecationWarning',
      'markup-generator:writeHTML'
    );
  });

  test('writeHTML warns when the first call fails validation', async () => {
    const { api, spy, dir } = await setup();
    await expect(api.writeHTML('empty.html', '', dir)).rejects.toThrow(
      api.DEFAULT_MESSAGES.EMPTY_CONTENT
    );
    await api.writeHTML('ok.html', 'ok', dir);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test('isFolderExists warns once and keeps creating directories', async () => {
    const { api, spy, dir } = await setup();
    const first = join(dir, 'first', 'nested');
    const second = join(dir, 'second');
    api.isFolderExists(first);
    api.isFolderExists(second);
    api.isFolderExists(first);

    expect(existsSync(first)).toBe(true);
    expect(existsSync(second)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      expect.stringContaining('Use ensureDir instead.'),
      'DeprecationWarning',
      'markup-generator:isFolderExists'
    );
  });

  test('each deprecated API emits its own warning', async () => {
    const { api, spy, dir } = await setup();
    api.isFolderExists(dir);
    await api.writeHTML('one.html', 'one', dir);
    api.isFolderExists(dir);
    await api.writeHTML('two.html', 'two', dir);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
