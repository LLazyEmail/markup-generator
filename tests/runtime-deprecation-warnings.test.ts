import { afterEach, describe, expect, test, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Temporary directory used by the current test. */
let tempDir: string | undefined;

/** Compatibility API signatures; these exports are intentionally exercised here. */
interface LegacyApi {
  /** Legacy directory creation wrapper. */
  isFolderExists(dir: string): void;
  /** Legacy HTML writer. */
  writeHTML(fileName: string, data: string, dir?: string): Promise<void>;
}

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
  /** Warnings captured during the current test. */
  const warnings: unknown[][] = [];
  /** Spy that records warnings without printing them. */
  const spy = vi.spyOn(process, 'emitWarning').mockImplementation((...args: unknown[]) => {
    warnings.push(args);
  });
  /** Current public API loaded from a fresh module instance. */
  const api = await import('../src/index');
  /** Legacy exports, looked up by name to verify backward compatibility. */
  const legacy: LegacyApi = {
    isFolderExists: Reflect.get(api, 'isFolderExists'),
    writeHTML: Reflect.get(api, 'writeHTML'),
  };
  return { api, legacy, spy, warnings, dir: tempDir };
}

describe('runtime deprecation warnings', () => {
  test('preferred replacements do not emit warnings', async () => {
    /** Fresh API and warning capture for this test. */
    const { api, spy, warnings, dir } = await setup();
    api.ensureDir(join(dir, 'preferred'));
    /** Path of the file written by the preferred API. */
    const file = await api.writeGeneratedFile({
      fileName: 'preferred.html',
      content: '<p>preferred</p>',
      dir,
    });
    expect(readFileSync(file, 'utf-8')).toBe('<p>preferred</p>');
    expect(spy).not.toHaveBeenCalled();
    expect(warnings).toEqual([]);
  });

  test('writeHTML warns once and keeps writing files', async () => {
    /** Fresh API and warning capture for this test. */
    const { legacy, spy, dir } = await setup();
    await legacy.writeHTML('first.html', 'first', dir);
    await legacy.writeHTML('second.html', 'second', dir);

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
    /** Fresh API and warning capture for this test. */
    const { api, legacy, spy, dir } = await setup();
    await expect(legacy.writeHTML('empty.html', '', dir)).rejects.toThrow(
      api.DEFAULT_MESSAGES.EMPTY_CONTENT
    );
    await legacy.writeHTML('ok.html', 'ok', dir);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test('isFolderExists warns once and keeps creating directories', async () => {
    /** Fresh API and warning capture for this test. */
    const { legacy, spy, dir } = await setup();
    /** First nested directory to create. */
    const first = join(dir, 'first', 'nested');
    /** Second directory to create. */
    const second = join(dir, 'second');
    legacy.isFolderExists(first);
    legacy.isFolderExists(second);
    legacy.isFolderExists(first);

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
    /** Fresh API and warning capture for this test. */
    const { legacy, spy, warnings, dir } = await setup();
    expect(typeof legacy.isFolderExists).toBe('function');
    expect(typeof legacy.writeHTML).toBe('function');
    legacy.isFolderExists(dir);
    await legacy.writeHTML('one.html', 'one', dir);
    legacy.isFolderExists(dir);
    await legacy.writeHTML('two.html', 'two', dir);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(warnings).toHaveLength(2);
  });
});
