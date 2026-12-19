/**
 * Example: read YAML front matter and the markdown body of a file.
 *
 * Run: pnpm exec tsx examples/read-frontmatter.ts
 * The path is resolved from the repository root (the current working directory).
 */
import { readFrontMatter } from 'markup-generator';

const result = readFrontMatter('tests/source.md');

process.stdout.write(
  'front matter keys: ' + Object.keys(result.frontMatter).join(', ') + '\n'
);
process.stdout.write('markdown length: ' + result.markdown.length + '\n');
