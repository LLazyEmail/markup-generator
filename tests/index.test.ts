import { afterEach, describe, expect, test } from 'vitest';
import { existsSync, readFileSync, rmSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import {
  generateFileName,
  readSourceFile,
  writeHTML,
  DEFAULT_MESSAGES,
} from '../src/index';
import * as api from '../src/index';

const UUID_RE = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

const root = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.cwd(), 'generated-index');

afterEach(() => {
  if (existsSync(outDir)) {
    rmSync(outDir, { recursive: true, force: true });
  }
});

describe('readSourceFile', () => {
  test('reads the markdown fixture as a non-empty string', () => {
    const markdown = readSourceFile(resolve(root, 'source.md'));
    expect(typeof markdown).toBe('string');
    expect(markdown.length).toBeGreaterThan(0);
  });
});

describe('generateFileName', () => {
  test('creates a unique html filename by default', () => {
    const name = generateFileName('newsletter');
    expect(name).toMatch(new RegExp(`^newsletter-${UUID_RE}\\.html$`));
  });

  test('uses a custom extension', () => {
    const name = generateFileName('newsletter', 'md');
    expect(name).toMatch(new RegExp(`^newsletter-${UUID_RE}\\.md$`));
  });

  test('does not collide when called twice', () => {
    const first = generateFileName('newsletter');
    const second = generateFileName('newsletter');
    expect(first).not.toBe(second);
  });
});

describe('writeHTML', () => {
  test('writes content to disk', async () => {
    const fileName = 'test-output.html';
    await writeHTML(fileName, '<html>ok</html>', outDir);
    const written = readFileSync(resolve(outDir, fileName), 'utf-8');
    expect(written).toBe('<html>ok</html>');
  });

  test('throws when content is empty', async () => {
    await expect(writeHTML('empty.html', '', outDir)).rejects.toThrow(
      DEFAULT_MESSAGES.EMPTY_CONTENT
    );
  });

  test('throws when content is not a string', async () => {
    await expect(
      writeHTML('bad.html', 123 as unknown as string, outDir)
    ).rejects.toThrow(DEFAULT_MESSAGES.NOT_A_STRING);
  });
});

describe('v4 legacy API surface', () => {
  test('writingFile was removed in v4', () => {
    expect('writingFile' in api).toBe(false);
  });

  test('deprecated aliases are still exported', () => {
    expect(typeof api.writeHTML).toBe('function');
    // The legacy export keeps the behavior of ensureDir, so look it up by name.
    /** Legacy directory wrapper exported for backward compatibility. */
    const legacyCreateDir = Reflect.get(api, 'isFolderExists') as (dir: string) => void;
    expect(typeof legacyCreateDir).toBe('function');
    /** Nested directory created through the legacy export. */
    const dir = resolve(outDir, 'nested', 'legacy');
    expect(legacyCreateDir(dir)).toBeUndefined();
    expect(existsSync(dir)).toBe(true);
    expect(api.ensureDir(dir)).toBeUndefined();
  });

  test('re-exports every scoped package', () => {
    for (const name of [
      'ensureDir', 'writeGeneratedFile', 'readFrontMatter',
      'writeGeneratedEmail', 'parseArgv', 'runCli', 'generateTemplate',
      'TemplateGenerator', 'loadData',
    ]) {
      expect(name in api).toBe(true);
    }
  });
});
