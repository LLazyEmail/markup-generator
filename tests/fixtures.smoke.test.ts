import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { readFrontMatter } from '../packages/read/src/index';

const dir = resolve(process.cwd(), 'tests/fixtures');

describe('fixtures', () => {
  test('newsletter has title and preview', () => {
    const raw = readFileSync(resolve(dir, 'newsletter.md'), 'utf-8');
    const { frontMatter } = readFrontMatter(raw);
    expect(frontMatter.title).toBe('Weekly');
    expect(frontMatter.preview).toBe('This week in short');
  });

  test('recipes front-matter is a list of cards', () => {
    const raw = readFileSync(resolve(dir, 'recipes.md'), 'utf-8');
    const { frontMatter } = readFrontMatter(raw);
    const recipes = frontMatter.recipes as Array<{ title: string }>;
    expect(recipes).toHaveLength(2);
    expect(recipes[0].title).toBe('Soup');
  });
});
