/**
 * Example: writeGeneratedEmail with a stable filename and an injected logger.
 *
 * Run: pnpm exec tsx examples/write-generated-email.ts
 *
 * writeGeneratedEmail is silent by default; pass `logger` to see output.
 * On a MarkupGeneratorError it does not throw: it resolves `undefined` and
 * sets `process.exitCode = 1`.
 */
import { rmSync } from 'node:fs';
import { writeGeneratedEmail } from '../src/index';

const dir = 'generated/examples-email';

async function main(): Promise<void> {
  rmSync(dir, { recursive: true, force: true });

  const logger = {
    info: (message: string) => process.stdout.write(`${message}\n`),
    error: (message: string) => process.stderr.write(`${message}\n`),
  };

  const written = await writeGeneratedEmail({
    content: '<html><body><h1>Hackernoon digest</h1></body></html>',
    fileName: 'hackernoon-email.html',
    label: 'Hackernoon',
    dir,
    logger,
  });

  // Failure path: empty content is a MarkupGeneratorError, so it is reported
  // through the logger instead of being thrown.
  const failed = await writeGeneratedEmail({
    content: '',
    fileName: 'empty-email.html',
    label: 'Empty',
    dir,
    logger,
  });

  rmSync(dir, { recursive: true, force: true });

  // The failure above set process.exitCode = 1 on purpose. It was expected
  // here, so reset it; a real script would leave it set for its caller.
  process.exitCode = 0;

  if (!written || failed !== undefined) {
    process.stderr.write('unexpected writeGeneratedEmail result\n');
    process.exitCode = 1;
  }
}

main().catch((error) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
