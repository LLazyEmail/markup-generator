import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { MarkupGeneratorError } from '@llazyemail/write';

/** Read + parse a JSON file. */
export function readJson<T = unknown>(filePath: string): T {
  let text: string;
  try {
    text = readFileSync(filePath, 'utf-8');
  } catch (err) {
    throw new MarkupGeneratorError(
      'JSON_READ',
      `Failed to read JSON file "${filePath}": ${(err as Error).message}`,
      { cause: err }
    );
  }

  try {
    return JSON.parse(text) as T;
  } catch (err) {
    throw new MarkupGeneratorError(
      'JSON_PARSE',
      `Failed to parse JSON file "${filePath}": ${(err as Error).message}`,
      { cause: err }
    );
  }
}

/** Serialize a value and write it as JSON, creating parent dirs as needed. */
export function writeJson(filePath: string, value: unknown, pretty = true): void {
  try {
    const serialized = pretty
      ? JSON.stringify(value, null, 2)
      : JSON.stringify(value);
    if (serialized === undefined) {
      // `undefined`, functions and symbols have no JSON representation.
      // Before, pretty mode silently wrote the invalid text "undefined".
      throw new MarkupGeneratorError(
        'JSON_WRITE',
        `Failed to write JSON file "${filePath}": value of type ${typeof value} is not JSON-serializable`
      );
    }
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, pretty ? `${serialized}\n` : serialized, 'utf-8');
  } catch (err) {
    if (err instanceof MarkupGeneratorError) throw err;
    throw new MarkupGeneratorError(
      'JSON_WRITE',
      `Failed to write JSON file "${filePath}": ${(err as Error).message}`,
      { cause: err }
    );
  }
}
