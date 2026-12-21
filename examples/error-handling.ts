/**
 * Example: handle typed MarkupGeneratorError failures by `code`.
 *
 * Run: pnpm exec tsx examples/error-handling.ts
 *
 * Writes into `generated/examples-errors/` (git-ignored) and removes it again.
 * Exits with code 0 when every expected error code was observed.
 */
import { rmSync } from 'node:fs';
import { MarkupGeneratorError, writeGeneratedFile } from '../src/index';

const dir = 'generated/examples-errors';

async function expectCode(
  label: string,
  expected: string,
  action: () => Promise<unknown>
): Promise<boolean> {
  try {
    await action();
    process.stderr.write(`${label}: expected ${expected}, but nothing was thrown\n`);
    return false;
  } catch (error) {
    if (error instanceof MarkupGeneratorError && error.code === expected) {
      process.stdout.write(`${label}: caught [${error.code}] ${error.message}\n`);
      return true;
    }
    throw error;
  }
}

async function main(): Promise<void> {
  rmSync(dir, { recursive: true, force: true });
  const checks: boolean[] = [];

  checks.push(
    await expectCode('empty content', 'EMPTY_CONTENT', () =>
      writeGeneratedFile({ content: '', fileName: 'empty.html', dir })
    )
  );

  // First write succeeds; the second one refuses to replace it.
  await writeGeneratedFile({ content: '<p>first</p>', fileName: 'once.html', dir });
  checks.push(
    await expectCode('existing file', 'FILE_EXISTS', () =>
      writeGeneratedFile({
        content: '<p>second</p>',
        fileName: 'once.html',
        dir,
        overwrite: 'error',
      })
    )
  );

  rmSync(dir, { recursive: true, force: true });

  if (!checks.every(Boolean)) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
