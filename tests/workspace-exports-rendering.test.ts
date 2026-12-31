import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { GeneratorConfig, TemplateGenerator } from '../packages/template/src/index';

/** Metadata shared by the root package and its internal workspaces. */
type Manifest = {
  name: string;
  version: string;
  type: string;
  private?: boolean;
  license: string;
  main: string;
  module: string;
  types: string;
  engines: { node: string };
  repository: { type: string; url: string; directory?: string };
  exports: Record<string, unknown>;
  files: string[];
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

/** A workspace directory and its manifest. */
type Workspace = { folder: string; dir: string; manifest: Manifest };
/** Runtime exports of a built module. */
type ModuleExports = Record<string, unknown>;
/** Supported module formats. */
type Format = 'esm' | 'cjs';

/** Built template package API used by the rendering tests. */
type TemplateApi = {
  createGenerator(config?: GeneratorConfig): TemplateGenerator;
};

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Read a JSON package manifest. */
function readManifest(dir: string): Manifest {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest;
}

const rootManifest = readManifest(root);
const workspaces: Workspace[] = readdirSync(join(root, 'packages'))
  .sort()
  .filter((folder) => existsSync(join(root, 'packages', folder, 'package.json')))
  .map((folder) => {
    const dir = join(root, 'packages', folder);
    return { folder, dir, manifest: readManifest(dir) };
  });
const byName = new Map(workspaces.map((workspace) => [workspace.manifest.name, workspace]));

/** Return the names of runtime exports, ignoring the CommonJS interop marker. */
function exportNames(mod: object): string[] {
  return Object.keys(mod).filter((name) => name !== '__esModule').sort();
}

/** Check that a resolved path stays inside its parent directory. */
function isInside(parent: string, target: string): boolean {
  const path = relative(parent, target);
  return path !== '..' && !path.startsWith('../') && !isAbsolute(path);
}

/** Collect every file target from a nested package export declaration. */
function exportTargets(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(exportTargets);
  throw new Error(`Unexpected package export declaration: ${JSON.stringify(value)}`);
}

/** Find a dependency's package root. */
function dependencyRoot(from: string, name: string): string {
  let dir = dirname(createRequire(join(from, 'package.json')).resolve(name));
  while (true) {
    if (existsSync(join(dir, 'package.json')) && readManifest(dir).name === name) {
      return realpathSync(dir);
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`Cannot locate dependency ${name}`);
    dir = parent;
  }
}

/** Return a value, failing the test if it is missing. */
function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("Expected a defined value");
  return value;
}

/** Native resolution results for one package name. */
type NativeResult = {
  esmPath: string;
  cjsPath: string;
  esm: string[];
  cjs: string[];
};

/** Native Node resolution results grouped by workspace package. */
let native: Record<string, NativeResult>;
/** Built modules exposed by the root package. */
let builtRoot: Record<Format, ModuleExports>;
const workspaceModules = new Map<string, Record<Format, ModuleExports>>();

beforeAll(async () => {
  const targets = [root, ...workspaces.map((workspace) => workspace.dir)];
  if (
    targets.some((dir) => {
      const manifest = readManifest(dir);
      return [manifest.main, manifest.module, manifest.types].some(
        (file) => !existsSync(resolve(dir, file))
      );
    })
  ) {
    execFileSync('pnpm', ['exec', 'turbo', 'run', 'build'], { cwd: root, stdio: 'pipe' });
  }

  for (const workspace of workspaces) {
    workspaceModules.set(workspace.folder, await loadBuilt(workspace.dir, workspace.manifest));
  }
  builtRoot = await loadBuilt(root, rootManifest);

  const sandbox = mkdtempSync(join(tmpdir(), 'markup-workspace-resolve-'));
  try {
    const scriptPath = join(sandbox, 'resolve.mjs');
    writeFileSync(scriptPath, '');
    // Resolve from a consumer whose node_modules links mirror the root workspace.
    mkdirSync(join(sandbox, 'node_modules', '@llazyemail'), { recursive: true });
    for (const workspace of workspaces) {
      const source =
        workspace.folder === 'core'
          ? workspace.dir
          : join(root, 'node_modules', workspace.manifest.name);
      symlinkSync(source, join(sandbox, 'node_modules', workspace.manifest.name), 'junction');
    }
    native = loadNativeWithFile(
      scriptPath,
      workspaces.map((workspace) => workspace.manifest.name)
    );
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}, 120000);

/** Load both built formats directly by file path. */
async function loadBuilt(dir: string, manifest: Manifest): Promise<Record<Format, ModuleExports>> {
  const esmUrl = pathToFileURL(resolve(dir, manifest.module)).href;
  const esm = (await import(/* @vite-ignore */ esmUrl)) as ModuleExports;
  const cjs = createRequire(join(dir, 'package.json'))(resolve(dir, manifest.main)) as ModuleExports;
  return { esm, cjs };
}

/** Run native package-name resolution from a specific consumer module. */
function loadNativeWithFile(scriptPath: string, names: string[]): Record<string, NativeResult> {
  const script = [
    "import { createRequire } from 'node:module';",
    "import { realpathSync } from 'node:fs';",
    "import { fileURLToPath } from 'node:url';",
    "const require = createRequire(import.meta.url);",
    "const output = {};",
    "const describe = (m) => Object.keys(m).filter((k) => k !== '__esModule').sort().map((k) => k + ':' + typeof m[k]);",
    "for (const name of JSON.parse(process.argv[2])) {",
    "  const esm = await import(name);",
    "  const cjs = require(name);",
    "  output[name] = {",
    "    esmPath: realpathSync(fileURLToPath(import.meta.resolve(name))),",
    "    cjsPath: realpathSync(require.resolve(name)),",
    "    esm: describe(esm), cjs: describe(cjs)",
    "  };",
    "}",
    "console.log(JSON.stringify(output));",
  ].join('\n');
  writeFileSync(scriptPath, script);
  return JSON.parse(
    execFileSync(process.execPath, [scriptPath, JSON.stringify(names)], {
      cwd: dirname(scriptPath),
      encoding: 'utf8',
    })
  ) as Record<string, NativeResult>;
}

describe('workspace package metadata and built exports', () => {
  test('discovers workspaces with unique names and consistent repository metadata', () => {
    expect(workspaces.length).toBeGreaterThan(0);
    expect(byName.size).toBe(workspaces.length);
    for (const { folder, manifest } of workspaces) {
      expect(manifest.name).toBe(`@llazyemail/${folder}`);
      expect(manifest.type, folder).toBe('module');
      expect(manifest.private, folder).toBe(true);
      expect(manifest.license, folder).toBe(rootManifest.license);
      expect(manifest.engines.node, folder).toBe(rootManifest.engines.node);
      expect(manifest.repository, folder).toEqual({
        ...rootManifest.repository,
        directory: `packages/${folder}`,
      });
    }
  });

  test('links every root workspace development dependency to its local package', () => {
    const internal = Object.entries(rootManifest.devDependencies ?? {}).filter(([name]) =>
      name.startsWith('@llazyemail/')
    );
    expect(internal.length).toBeGreaterThan(0);
    for (const [name, range] of internal) {
      const workspace = byName.get(name);
      expect(workspace, name).toBeDefined();
      expect(range, name).toBe('workspace:^');
      expect(realpathSync(join(root, 'node_modules', name)), name).toBe(realpathSync(required(workspace).dir));
    }
    for (const name of Object.keys(rootManifest.dependencies ?? {})) {
      expect(name.startsWith('@llazyemail/'), name).toBe(false);
    }
  });

  test('keeps internal dependencies declared, linked, and free of cycles', () => {
    const visiting = new Set<string>();
    const visited = new Set<string>();
    /** Walk internal runtime dependencies and fail on a cycle. */
    function visit(name: string): void {
      expect(visiting.has(name), `Dependency cycle at ${name}`).toBe(false);
      if (visited.has(name)) return;
      visiting.add(name);
      const workspace = required(byName.get(name));
      for (const [dependency, range] of Object.entries(workspace.manifest.dependencies ?? {})) {
        if (!dependency.startsWith('@llazyemail/')) continue;
        const target = byName.get(dependency);
        expect(target, `${name} -> ${dependency}`).toBeDefined();
        expect(range, `${name} -> ${dependency}`).toBe('workspace:^');
        expect(realpathSync(join(workspace.dir, 'node_modules', dependency))).toBe(
          realpathSync(required(target).dir)
        );
        visit(dependency);
      }
      visiting.delete(name);
      visited.add(name);
    }
    for (const name of byName.keys()) visit(name);
  });

  test.each(workspaces.map((workspace) => [workspace.folder, workspace] as const))(
    '%s declares consistent entry points and resolves its built modules',
    (folder, workspace) => {
      const { dir, manifest } = workspace;
      const entries = manifest.exports as Record<string, Record<string, string>>;
      const main = entries['.'];
      expect(main).toBeDefined();
      expect(Object.keys(main)[0]).toBe('types');
      expect(manifest.main).toBe(main.require);
      expect(manifest.module).toBe(main.import);
      expect(manifest.types).toBe(main.types);

      for (const target of new Set([
        manifest.main,
        manifest.module,
        manifest.types,
        ...exportTargets(manifest.exports),
      ])) {
        expect(target.startsWith('./'), target).toBe(true);
        const absolute = resolve(dir, target);
        expect(isInside(dir, absolute), target).toBe(true);
        expect(statSync(absolute).isFile(), target).toBe(true);
        expect(statSync(absolute).size, target).toBeGreaterThan(0);
      }
      expect(manifest.main).toMatch(/\.cjs$/);
      expect(manifest.module).toMatch(/\.js$/);
      expect(manifest.types).toMatch(/\.d\.ts$/);

      const result = native[manifest.name];
      expect(result.esmPath).toBe(realpathSync(resolve(dir, manifest.module)));
      expect(result.cjsPath).toBe(realpathSync(resolve(dir, manifest.main)));
      expect(result.esm.length).toBeGreaterThan(0);
      expect(result.esm).toEqual(result.cjs);

      const modules = required(workspaceModules.get(folder));
      expect(exportNames(modules.esm)).toEqual(result.esm.map((entry) => entry.split(':')[0]));
      expect(exportNames(modules.cjs)).toEqual(result.cjs.map((entry) => entry.split(':')[0]));
    }
  );

  test('forwards every public workspace runtime export through both root formats', () => {
    const templateOnly = new Set(['DEFAULT_TEMPLATE_EXTENSIONS', 'interpolate', 'wrapHtmlDocument']);
    for (const format of ['esm', 'cjs'] as const) {
      const published = builtRoot[format];
      const expected = new Set<string>();
      for (const workspace of workspaces) {
        if (workspace.folder === 'core') continue;
        const modules = required(workspaceModules.get(workspace.folder))[format];
        for (const name of exportNames(modules)) {
          if (workspace.folder === 'template' && templateOnly.has(name)) continue;
          expected.add(name);
          expect(typeof published[name], `${format}: ${workspace.folder}.${name}`).toBe(
            typeof modules[name]
          );
        }
      }
      expect(exportNames(published)).toEqual([...expected].sort());
    }
  });

  test('declares all external imports used by workspace bundles and type declarations', () => {
    const builtins = new Set(builtinModules);
    /** Get the package name of a bare import, including scoped packages. */
    function packageName(specifier: string): string {
      const parts = specifier.split('/');
      return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    }
    for (const { dir, folder, manifest } of workspaces) {
      const files = readdirSync(join(dir, 'dist')).filter((file) =>
        /\.(?:js|cjs|d\.ts|d\.cts)$/.test(file)
      );
      expect(files, folder).toContain('index.d.cts');
      for (const file of files) {
        const path = join(dir, 'dist', file);
        const imports = ts.preProcessFile(readFileSync(path, 'utf8'), true, true).importedFiles;
        for (const { fileName } of imports) {
          const label = `${folder}/dist/${file} -> ${fileName}`;
          if (fileName.startsWith('.')) {
            expect(isInside(dir, resolve(dirname(path), fileName)), label).toBe(true);
            continue;
          }
          if (fileName.startsWith('node:') || builtins.has(fileName)) continue;
          expect(Object.keys(manifest.dependencies ?? {}), label).toContain(packageName(fileName));
        }
      }
    }
  });

  test('matches embedded root source maps to the repository sources', () => {
    const browser = rootManifest.exports['./browser'] as Record<string, { default: string }>;
    const entries = [
      rootManifest.main,
      rootManifest.module,
      browser.import.default,
      browser.require.default,
    ];
    for (const entry of entries) {
      const path = resolve(root, entry);
      const reference = readFileSync(path, 'utf8').trimEnd().match(/\/\/# sourceMappingURL=(\S+)$/);
      expect(reference, entry).not.toBeNull();
      const mapPath = resolve(dirname(path), required(reference)[1]);
      expect(isInside(join(root, 'dist'), mapPath), entry).toBe(true);
      const map = JSON.parse(readFileSync(mapPath, 'utf8')) as {
        version: number;
        sources: string[];
        sourcesContent: string[];
        mappings: string;
      };
      expect(map.version, entry).toBe(3);
      expect(map.mappings.length, entry).toBeGreaterThan(0);
      expect(map.sources.length, entry).toBeGreaterThan(0);
      expect(map.sourcesContent, entry).toHaveLength(map.sources.length);
      map.sources.forEach((source, index) => {
        expect(isAbsolute(source), source).toBe(false);
        const sourcePath = resolve(dirname(mapPath), source);
        expect(isInside(root, sourcePath), source).toBe(true);
        expect(map.sourcesContent[index], source).toBe(readFileSync(sourcePath, 'utf8'));
      });
    }
  });
});

describe('packed workspace archives', () => {
  /** Temporary directory containing packed archives and the consumer. */
  let sandbox: string;

  beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), 'markup-workspace-pack-'));
  });
  afterAll(() => {
    if (sandbox) rmSync(sandbox, { recursive: true, force: true });
  });

  test('packs a working template package and rewrites workspace dependency versions', () => {
    const consumer = join(sandbox, 'consumer');
    const modules = join(consumer, 'node_modules');
    mkdirSync(modules, { recursive: true });
    writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'consumer', type: 'module' }));

    const workspace = required(byName.get('@llazyemail/template'));
    const archive = join(sandbox, 'template.tgz');
    const output = execFileSync(
      'pnpm',
      ['--dir', workspace.dir, 'pack', '--out', archive, '--json'],
      { cwd: sandbox, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const report = JSON.parse(output) as { name: string; version: string; files: { path: string }[] };
    expect(report.name).toBe(workspace.manifest.name);
    expect(report.version).toBe(workspace.manifest.version);

    const installed = join(modules, workspace.manifest.name);
    mkdirSync(installed, { recursive: true });
    const archiveFiles = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .filter((file) => !file.endsWith('/'));
    expect(archiveFiles.every((file) => file.startsWith('package/'))).toBe(true);
    execFileSync('tar', ['-xzf', archive, '--strip-components=1', '-C', installed]);

    const files = archiveFiles.map((file) => file.slice('package/'.length)).sort();
    expect(files).toEqual(report.files.map((file) => file.path).sort());
    expect(files).toContain('package.json');
    for (const target of exportTargets(workspace.manifest.exports)) {
      expect(files).toContain(target.slice(2));
    }
    for (const file of files) {
      expect(
        ['package.json', 'LICENSE', 'README.md'].includes(file) || file.startsWith('dist/'),
        file
      ).toBe(true);
    }

    const packed = readManifest(installed);
    expect(packed.name).toBe(workspace.manifest.name);
    expect(packed.exports).toEqual(workspace.manifest.exports);
    expect(Object.keys(packed.dependencies ?? {}).sort()).toEqual(
      Object.keys(workspace.manifest.dependencies ?? {}).sort()
    );
    for (const [name, range] of Object.entries(packed.dependencies ?? {})) {
      const dependency = byName.get(name);
      expect(dependency, name).toBeDefined();
      expect(range).toBe(`^${required(dependency).manifest.version}`);
    }

    for (const other of workspaces) {
      if (other === workspace) continue;
      const target = join(modules, other.manifest.name);
      mkdirSync(target, { recursive: true });
      cpSync(join(other.dir, 'package.json'), join(target, 'package.json'));
      cpSync(join(other.dir, 'dist'), join(target, 'dist'), { recursive: true });
    }
    symlinkSync(dependencyRoot(root, 'gray-matter'), join(modules, 'gray-matter'), 'junction');

    const script = [
      "import { createRequire } from 'node:module';",
      "import { realpathSync } from 'node:fs';",
      "import { fileURLToPath } from 'node:url';",
      "const require = createRequire(import.meta.url);",
      "const esm = await import('@llazyemail/template');",
      "const cjs = require('@llazyemail/template');",
      "const render = (api) => api.createGenerator().render('packed', { payload: { title: 'A & B' } });",
      "console.log(JSON.stringify({",
      "  esmPath: realpathSync(fileURLToPath(import.meta.resolve('@llazyemail/template'))),",
      "  cjsPath: realpathSync(require.resolve('@llazyemail/template')),",
      "  esm: await render(esm), cjs: await render(cjs)",
      "}));",
    ].join('\n');
    const scriptPath = join(consumer, 'check.mjs');
    writeFileSync(scriptPath, script);
    const result = JSON.parse(
      execFileSync(process.execPath, [scriptPath], { cwd: consumer, encoding: 'utf8' })
    ) as { esmPath: string; cjsPath: string; esm: string; cjs: string };
    expect(result.esmPath).toBe(realpathSync(resolve(installed, packed.module)));
    expect(result.cjsPath).toBe(realpathSync(resolve(installed, packed.main)));
    expect(result.esm).toContain('<title>A &amp; B</title>');
    expect(result.cjs).toBe(result.esm);
  }, 60000);
});

describe.each(['esm', 'cjs'] as const)('%s built workspace rendering', (format) => {
  /** Temporary directory for the current rendering test. */
  let dir: string;
  /** Built template API for the module format under test. */
  let api: TemplateApi;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'markup-workspace-render-'));
    api = required(workspaceModules.get('template'))[format] as unknown as TemplateApi;
    mkdirSync(join(dir, 'src', 'templates'), { recursive: true });
    mkdirSync(join(dir, 'src', 'data'), { recursive: true });
  });
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  test('does not reprocess escaped placeholders and preserves replacement patterns', async () => {
    writeFileSync(
      join(dir, 'src', 'templates', 'single.html'),
      '{{escaped}}|{{{raw}}}|{{dollar}}|{{$token}}|{{user-id}}'
    );
    const html = await api.createGenerator({ root: dir }).render('single', {
      payload: {
        escaped: '{{secret}} &lt;b&gt;',
        raw: '<em>$& trusted</em>',
        secret: 'should not be inserted',
        dollar: "$& $' $1",
        $token: '"quoted"',
        'user-id': '42',
      },
    });
        expect(html).toBe(
      "{{secret}} &amp;lt;b&amp;gt;|<em>$& trusted</em>|$&amp; $&#39; $1|&quot;quoted&quot;|42"
    );
  });

  test('lets an explicit payload override the implicit template identifier', async () => {
    writeFileSync(
      join(dir, 'src', 'templates', 'weekly.html'),
      '<article>{{templateId}}|{{items.0}}|{{items.length}}</article>'
    );
    const generator = api.createGenerator({ root: dir });
    expect(await generator.render('weekly', { payload: { items: ['<one>'] } })).toBe(
      '<article>weekly|&lt;one&gt;|1</article>'
    );
    expect(
      await generator.render('weekly', { payload: { templateId: '<custom>', items: [] } })
    ).toBe('<article>&lt;custom&gt;||0</article>');
    expect(await generator.render('weekly', { payload: ['first', 'second'] })).toBe(
      '<article>weekly||</article>'
    );
  });

  test('returns an empty template file unchanged and does not write it', async () => {
    writeFileSync(join(dir, 'src', 'templates', 'empty.html'), '');
    const generator = api.createGenerator({ root: dir, outDir: 'output' });
    expect(await generator.render('empty')).toBe('');
    await expect(generator.write('empty')).rejects.toMatchObject({ code: 'EMPTY_CONTENT' });
    expect(existsSync(join(dir, 'output'))).toBe(false);
  });

  test('prefers custom renderers over template files and returns their output verbatim', async () => {
    writeFileSync(join(dir, 'src', 'templates', 'custom.html'), 'file template');
    const rendered = '  <custom>custom {{untouched}}</custom>\n';
    const renderTemplate = vi.fn(() => rendered);
    const payload = { title: '</title><script>', preview: '<img>' };
    const generator = api.createGenerator({ root: dir, renderTemplate });
    expect(await generator.render('custom', { payload })).toBe(rendered);
    expect(renderTemplate).toHaveBeenCalledTimes(1);
    const call = renderTemplate.mock.calls[0] as unknown as [
      string,
      { string: string; data: unknown },
    ];
    expect(call[0]).toBe('custom');
    expect(call[1].data).toBe(payload);
    expect(call[1].string).toContain('&lt;/title&gt;&lt;script&gt;');
    expect(call[1].string).toContain('&lt;img&gt;');
    expect(call[1].string).not.toContain('<script>');
  });

  test('preserves an existing output when a custom renderer or template data fails', async () => {
    const out = join(dir, 'generated', 'weekly.html');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, '<p>previous</p>');
    const failure = new Error('renderer stopped');
    const generator = api.createGenerator({
      root: dir,
      renderTemplate: () => {
        throw failure;
      },
    });
    await expect(generator.write('weekly', { payload: { title: 'New' } })).rejects.toBe(failure);
    writeFileSync(join(dir, 'src', 'data', 'weekly.json'), '{broken');
    await expect(api.createGenerator({ root: dir }).write('weekly')).rejects.toMatchObject({
      code: 'JSON_PARSE',
    });
    expect(readFileSync(out, 'utf8')).toBe('<p>previous</p>');
  });

  test('loads module payloads in extension order without hiding a broken preferred file', async () => {
    const data = join(dir, 'src', 'data');
    writeFileSync(join(data, 'weekly.cjs'), "module.exports = { title: 'CommonJS' };\n");
    writeFileSync(join(dir, 'src', 'templates', 'weekly.html'), '<h1>{{title}}</h1>');
    const generator = api.createGenerator({ root: dir });
    expect(await generator.render('weekly')).toBe('<h1>CommonJS</h1>');

    writeFileSync(join(data, 'weekly.mjs'), "export default { title: 'ESM <module>' };\n");
    expect(await generator.render('weekly')).toBe('<h1>ESM &lt;module&gt;</h1>');

    writeFileSync(join(data, 'weekly.json'), JSON.stringify({ title: 'JSON' }));
    expect(await generator.render('weekly')).toBe('<h1>JSON</h1>');

    writeFileSync(join(data, 'weekly.json'), '{');
    await expect(generator.render('weekly')).rejects.toMatchObject({ code: 'JSON_PARSE' });
  });

  test('keeps an explicitly present null sample instead of falling back to disk', async () => {
    writeFileSync(join(dir, 'src', 'data', 'weekly.json'), JSON.stringify({ title: 'Disk' }));
    writeFileSync(join(dir, 'alternate.json'), JSON.stringify({ title: 'Alternate' }));
    const generator = api.createGenerator({ root: dir, samplePayloads: { weekly: null } });
    expect(await generator.loadPayload('weekly')).toBeNull();
    expect(await generator.render('weekly')).toContain('<title>weekly</title>');
    expect(await generator.render('weekly', { payload: undefined })).toContain(
      '<title>weekly</title>'
    );
    expect(await generator.render('weekly', { dataPath: 'alternate.json' })).toContain(
      '<title>Alternate</title>'
    );
  });
});
