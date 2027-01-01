import { existsSync, mkdirSync } from 'node:fs';

/** Creates the directory if it does not exist. */
export function ensureDir(dir: string): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

/** Whether the isFolderExists deprecation warning has been emitted in this process. */
let isFolderExistsWarned = false;

/**
 * @deprecated since 4.0.0 — use `ensureDir`. The name suggests a boolean check,
 * but it creates the directory. Kept as an alias; will be removed in v5.
 */
export function isFolderExists(dir: string): void {
  if (!isFolderExistsWarned) {
    isFolderExistsWarned = true;
    process.emitWarning(
      'isFolderExists is deprecated since 4.0.0 and will be removed in v5. Use ensureDir instead.',
      'DeprecationWarning',
      'markup-generator:isFolderExists'
    );
  }
  ensureDir(dir);
}
