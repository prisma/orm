import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import { guideChange, patternsOf } from '../guide-detections';
import {
  apiLines,
  memberNames,
  publishedPackageNames,
  signatureRenames,
} from '../published-surface';
import {
  importedNamesPattern,
  jsonReadersSearch,
  leftoverNamesSearch,
  membersPattern,
} from './guide-searches';

const SCRIPT_PATHS = {
  app: 'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/contract-signature-names/contract-signature-names.ts',
  extension:
    'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/contract-signature-names/contract-signature-names.ts',
} as const;

const GUIDE_PATHS = {
  app: 'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md',
  extension:
    'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md',
} as const;

type Audience = keyof typeof SCRIPT_PATHS;
const AUDIENCES: readonly Audience[] = ['app', 'extension'];

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../../../..');
const before = join(here, 'fixtures/before');
const after = join(here, 'fixtures/after');

/**
 * A fixture's `package.json` is kept as `package.fixture.json`, so the workspace does not take the
 * fixture for one of its packages; a copy of the fixture names it `package.json`.
 */
const FIXTURE_MANIFEST = 'package.fixture.json';
const asProjectPath = (path: string) => (path === FIXTURE_MANIFEST ? 'package.json' : path);

const workDirs: string[] = [];

afterAll(() => {
  for (const dir of workDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function filesUnder(root: string, dir = root): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(root, path) : [relative(root, path)];
  });
}

function tree(root: string): Record<string, string> {
  return Object.fromEntries(
    filesUnder(root)
      .sort()
      .map((path) => [asProjectPath(path), readFileSync(join(root, path), 'utf8')]),
  );
}

function copyOfBefore(): string {
  const root = mkdtempSync(join(tmpdir(), 'contract-signature-names-'));
  workDirs.push(root);
  cpSync(before, root, { recursive: true });
  renameSync(join(root, FIXTURE_MANIFEST), join(root, 'package.json'));
  return root;
}

function run(audience: Audience, root: string): string {
  return runScript(SCRIPT_PATHS[audience], root);
}

function runScript(script: string, root: string): string {
  const result = spawnSync(process.execPath, [join(repoRoot, script), root], {
    encoding: 'utf8',
  });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return result.stdout;
}

const changed = [
  '.github/workflows/deploy.yml',
  'package.json',
  'scripts/check.sh',
  'src/db.ts',
  'src/deploy.ts',
  'src/extension.ts',
  'src/handle-error.ts',
  'src/overlay.ts',
];

const MARKDOWN_LIST =
  'Not changed: these lines of Markdown name an old flag, error code or JSON field. Markdown can quote what an earlier release printed, so change by hand only the ones that describe this release, with the words around them, such as "marker":\n';
const DEPLOY_MD_LINE = '  docs/deploy.md:3: --marker-only -> --signature-only\n';

describe.each(AUDIENCES)('the %s script', (audience) => {
  it('renames the flag, the codes, the JSON fields and the published names, and a second run changes nothing', () => {
    const root = copyOfBefore();

    const [written = '', listed] = run(audience, root).split(MARKDOWN_LIST);
    expect(written.split('\n').filter(Boolean).sort()).toEqual(changed);
    expect(listed).toBe(DEPLOY_MD_LINE);
    expect(tree(root)).toEqual(tree(after));

    expect(run(audience, root)).toBe(`${MARKDOWN_LIST}${DEPLOY_MD_LINE}`);
    expect(tree(root)).toEqual(tree(after));
  });

  it('lists each line of Markdown that names an old flag, code or field, and changes no Markdown file', () => {
    const root = mkdtempSync(join(tmpdir(), 'contract-signature-names-'));
    workDirs.push(root);
    const log = [
      '# Upgrade log',
      '',
      '2026-05-02: `db verify --marker-only` failed with `CONTRACT.MARKER_MISSING` ("Database marker is missing").',
      'Nothing to rename here.',
      '```sh',
      'prisma db verify --json | jq -r .markerHash',
      '```',
      '',
    ].join('\n');
    writeFileSync(join(root, 'log.md'), log);
    writeFileSync(join(root, 'page.mdx'), 'See `MIGRATION.MARKER_MISMATCH`.\n');

    expect(run(audience, root)).toBe(
      [
        MARKDOWN_LIST.trimEnd(),
        '  log.md:3: --marker-only -> --signature-only, CONTRACT.MARKER_MISSING -> CONTRACT.SIGNATURE_MISSING',
        '  log.md:6: .markerHash -> .signatureHash',
        '  page.mdx:1: MIGRATION.MARKER_MISMATCH -> MIGRATION.SIGNATURE_NOT_IN_GRAPH',
        '',
      ].join('\n'),
    );
    expect(readFileSync(join(root, 'log.md'), 'utf8')).toBe(log);
    expect(readFileSync(join(root, 'page.mdx'), 'utf8')).toBe('See `MIGRATION.MARKER_MISMATCH`.\n');
  });

  it('leaves a project’s own marker, a removed code and an unrelated flag as they were', () => {
    const root = copyOfBefore();
    run(audience, root);

    for (const path of ['src/map.ts', 'src/pins.ts'])
      expect(readFileSync(join(root, path), 'utf8'), path).toBe(
        readFileSync(join(before, path), 'utf8'),
      );
    expect(readFileSync(join(root, 'docs/map.md'), 'utf8')).toBe(
      readFileSync(join(before, 'docs/map.md'), 'utf8'),
    );
    expect(readFileSync(join(root, 'src/handle-error.ts'), 'utf8')).toContain(
      "'CONTRACT.MARKER_REQUIRED'",
    );
  });
});

it('leaves every name a file imports from another file of the project exported by that file', () => {
  const sources = Object.entries(tree(after)).filter(([path]) => /\.ts$/.test(path));
  const files = new Map(sources);
  const imports = /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*'\.\/([\w-]+)'/g;
  let checked = 0;
  for (const [path, source] of sources)
    for (const match of source.matchAll(imports)) {
      const target = files.get(join(dirname(path), `${match[2]}.ts`));
      if (target === undefined) continue;
      for (const name of (match[1] ?? '')
        .split(',')
        .map((entry) => entry.replace(/^\s*type\s+/, '').trim())) {
        expect(target, `${path} imports ${name}`).toMatch(
          new RegExp(`export (?:async )?(?:function|const|let|class|interface|type) ${name}\\b`),
        );
        checked++;
      }
    }
  expect(checked).toBeGreaterThan(0);
});

it('leaves, and lists, each import of a name whose new name Prisma 8.0 no longer publishes', async () => {
  const { EXPORTS, UNPUBLISHED } = await import(join(repoRoot, SCRIPT_PATHS.app));
  const current = readdirSync(join(repoRoot, 'packages/9-public/@prisma'))
    .map((name) => join(repoRoot, 'packages/9-public/@prisma', name, 'api.txt'))
    .filter((file) => statSync(file, { throwIfNoEntry: false }) !== undefined)
    .flatMap((file) => readFileSync(file, 'utf8').split('\n'));
  expect(
    [...(UNPUBLISHED as ReadonlySet<string>)].filter((old) =>
      current.some((line) =>
        new RegExp(
          `^\\./[^:]*: (?:export (?:type )?|(?:declare )?(?:abstract )?(?:class|interface|type|const|function|enum) )${EXPORTS[old]}\\b`,
        ).test(line),
      ),
    ),
  ).toEqual([]);

  const root = mkdtempSync(join(tmpdir(), 'contract-signature-unpublished-'));
  workDirs.push(root);
  mkdirSync(join(root, 'src'));
  const aggregatePath = ['@prisma', 'orm-toolchain', 'migration-tools', 'aggregate'].join('/');
  const source = [
    `import { contractHashAtMarker, ContractMarkerRecord } from '${aggregatePath}';`,
    '',
    'export const hash = (record: ContractMarkerRecord) => contractHashAtMarker(record);',
    '',
  ].join('\n');
  writeFileSync(join(root, 'src/hash.ts'), source);

  const output = runScript(SCRIPT_PATHS.extension, root);

  expect(readFileSync(join(root, 'src/hash.ts'), 'utf8')).toBe(
    source.replaceAll('ContractMarkerRecord', 'ContractSignatureRecord'),
  );
  expect(output).toContain('  src/hash.ts:1: contractHashAtMarker -> contractHashAtSignature\n');
});

describe('beside platform-paths-an-extension-uses', () => {
  const PLATFORM_PATHS =
    'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts';

  function project(): string {
    const root = mkdtempSync(join(tmpdir(), 'contract-signature-order-'));
    workDirs.push(root);
    cpSync(join(here, 'fixtures/order/before'), root, { recursive: true });
    return root;
  }

  it('gives the same result whichever runs first', () => {
    const signatureFirst = project();
    runScript(SCRIPT_PATHS.extension, signatureFirst);
    runScript(PLATFORM_PATHS, signatureFirst);
    const pathsFirst = project();
    runScript(PLATFORM_PATHS, pathsFirst);
    runScript(SCRIPT_PATHS.extension, pathsFirst);

    expect(tree(signatureFirst)).toEqual(tree(pathsFirst));
    expect(tree(pathsFirst)).toEqual(tree(join(here, 'fixtures/order/after')));
  });
});

it('ships the same script to applications and extension authors', () => {
  expect(readFileSync(join(repoRoot, SCRIPT_PATHS.app), 'utf8')).toBe(
    readFileSync(join(repoRoot, SCRIPT_PATHS.extension), 'utf8'),
  );
});

describe('the renamed names', () => {
  it('are every rename of the contract signature the break records name, and no other', async () => {
    const expected: Record<string, string> = { ...signatureRenames };
    const { EXPORTS, MEMBERS, VALUES } = await import(join(repoRoot, SCRIPT_PATHS.app));
    for (const value of [...Object.keys(VALUES), 'marker']) delete expected[value];
    const sorted = (record: Record<string, string>) =>
      Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

    expect(Object.keys(expected)).toEqual(
      expect.arrayContaining(['errorHashMismatch', 'VERIFY_CODE_HASH_MISMATCH', 'SpaceSignature']),
    );
    expect(sorted({ ...EXPORTS, ...MEMBERS })).toEqual(sorted(expected));
    expect(Object.keys(EXPORTS).filter((name) => Object.hasOwn(MEMBERS, name))).toEqual([]);
  });

  it('are exports where a package declares them, and members where an interface or options object holds them', async () => {
    const lines = publishedPackageNames.flatMap(apiLines);
    const declared = new Set(
      lines.flatMap(
        (line) =>
          /^[^ ]+: (?:function|interface|type|const|class|enum) ([\w$]+)/.exec(line)?.slice(1) ??
          [],
      ),
    );
    const { EXPORTS, MEMBERS } = await import(join(repoRoot, SCRIPT_PATHS.app));
    const exported = Object.entries(EXPORTS as Record<string, string>).filter(
      ([old]) => old !== 'SpaceSignature',
    );

    expect(exported.filter(([, now]) => !declared.has(now))).toEqual([]);
    expect(
      Object.values(MEMBERS as Record<string, string>).filter(
        (now) => declared.has(now) || !memberNames.has(now),
      ),
    ).toEqual([]);
  });
});

describe('the guides’ searches', () => {
  it.each(AUDIENCES)('in the %s guide are built from the script’s names', async (audience) => {
    const guide = readFileSync(join(repoRoot, GUIDE_PATHS[audience]), 'utf8');
    const matches = guideChange(GUIDE_PATHS[audience], 'contract-signature-published-names')
      .detection?.matches;

    expect(matches).toEqual([
      importedNamesPattern(),
      membersPattern(),
      '@prisma/orm-target-mysql/target/marker-lock',
    ]);
    expect(guide).toContain(leftoverNamesSearch());
    expect(guide).toContain(jsonReadersSearch());
    const { EXPORTS, MEMBERS } = await import(join(repoRoot, SCRIPT_PATHS.app));
    for (const [old, now] of Object.entries({ ...EXPORTS, ...MEMBERS }))
      expect(guide, old).toContain(`| \`${old}\` | \`${now}\` |`);
  });
});

describe('the guides’ detection', () => {
  it.each(AUDIENCES)(
    'finds every file the %s script changes, and not the project’s own marker',
    (audience) => {
      const ids = [
        'contract-signature-flag',
        'contract-signature-error-codes',
        'contract-signature-json-fields',
        'contract-signature-published-names',
      ];
      const patterns = ids.flatMap((id) => patternsOf(guideChange(GUIDE_PATHS[audience], id)));
      const matches = (path: string) =>
        patterns.some((pattern) =>
          pattern.test(
            readFileSync(join(before, path === 'package.json' ? FIXTURE_MANIFEST : path), 'utf8'),
          ),
        );

      for (const path of changed) expect(matches(path), path).toBe(true);
      expect(matches('src/map.ts')).toBe(false);
      expect(matches('docs/map.md')).toBe(false);
    },
  );
});

describe.each(AUDIENCES)('the %s script on a name an import renames', (audience) => {
  function rewritten(source: string): string {
    const root = mkdtempSync(join(tmpdir(), 'contract-signature-names-'));
    workDirs.push(root);
    writeFileSync(join(root, 'module.ts'), source);
    run(audience, root);
    return readFileSync(join(root, 'module.ts'), 'utf8');
  }

  const nameForm = (name: string) => readFileSync(join(here, 'fixtures/name-forms', name), 'utf8');

  it('renames it inside a template interpolation, and leaves the template text alone', () => {
    expect(rewritten(nameForm('template.input.ts.txt'))).toBe(nameForm('template.output.ts.txt'));
  });

  it('keeps the name a local export gives other files, and the name it exports another local under', () => {
    expect(rewritten(nameForm('local-export.input.ts.txt'))).toBe(
      nameForm('local-export.output.ts.txt'),
    );
  });

  it('leaves a local binding of the same name, and its uses, alone', () => {
    expect(rewritten(nameForm('shadow.input.ts.txt'))).toBe(nameForm('shadow.output.ts.txt'));
  });

  it('leaves a local binding that shadows a namespace import, and the members read through it, alone', () => {
    expect(rewritten(nameForm('namespace-shadow.input.ts.txt'))).toBe(
      nameForm('namespace-shadow.output.ts.txt'),
    );
  });
});

describe.each(AUDIENCES)(
  'the %s script, when it cannot read a file with TypeScript',
  (audience) => {
    const projectFiles = {
      'package.json': '{"scripts":{"verify":"prisma db verify --marker-only"}}\n',
      'scripts/a.ts': "if (e.code === 'CONTRACT.MARKER_MISSING') {}\n",
      'src/db.ts': readFileSync(join(here, 'fixtures/stops/db.ts.txt'), 'utf8'),
      'src/zz.ts': "if (e.code === 'CONTRACT.MARKER_MISSING') {}\n",
    };

    function project(): string {
      const root = mkdtempSync(join(tmpdir(), 'contract-signature-names-'));
      workDirs.push(root);
      for (const [path, content] of Object.entries(projectFiles)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), content);
      }
      return root;
    }

    function runFailing(script: string, root: string): string {
      const result = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
      expect(result.stdout).toBe('');
      expect(result.status).toBe(1);
      return result.stderr;
    }

    it('changes no file when it finds no `typescript` package', () => {
      const scriptDir = mkdtempSync(join(tmpdir(), 'contract-signature-names-script-'));
      workDirs.push(scriptDir);
      const script = join(scriptDir, 'contract-signature-names.ts');
      cpSync(join(repoRoot, SCRIPT_PATHS[audience]), script);
      const root = project();

      const stderr = runFailing(script, root);

      expect(stderr).toContain('found no `typescript` package');
      expect(stderr).toContain('The script changed no file.');
      expect(tree(root)).toEqual(projectFiles);
    });

    function writeTypeScript(dir: string, main: string): void {
      mkdirSync(join(dir, 'node_modules/typescript'), { recursive: true });
      writeFileSync(
        join(dir, 'node_modules/typescript/package.json'),
        '{"name":"typescript","main":"index.cjs"}',
      );
      writeFileSync(join(dir, 'node_modules/typescript/index.cjs'), main);
    }

    const TYPESCRIPT_7 = "module.exports = { version: '7.0.2' };\n";
    const realTypeScript = createRequire(import.meta.url).resolve('typescript');
    const withoutModules = (root: string) =>
      Object.fromEntries(Object.entries(tree(root)).filter(([path]) => !path.startsWith('node_')));

    function scriptCopy(): string {
      const scriptDir = mkdtempSync(join(tmpdir(), 'contract-signature-names-script-'));
      workDirs.push(scriptDir);
      const script = join(scriptDir, 'contract-signature-names.ts');
      cpSync(join(repoRoot, SCRIPT_PATHS[audience]), script);
      return script;
    }

    it('changes no file, and says it needs TypeScript 5 or 6, when the `typescript` it finds has no compiler, as in TypeScript 7', () => {
      const script = scriptCopy();
      const root = project();
      writeTypeScript(root, TYPESCRIPT_7);

      const stderr = runFailing(script, root);

      expect(stderr).toContain(
        'This script reads code with the TypeScript compiler, and the `typescript` package it found, version 7.0.2, has no compiler: the `typescript` package of TypeScript 7 exports only its version. The script needs TypeScript 5 or 6. There are two ways to give it one. The first changes nothing in the project: make an empty folder outside the project, write a `package.json` in it that holds `{"type": "module"}`, run `pnpm add typescript@5` in that folder, copy this script into it, and run the copy with the project folder as its argument: `node <folder>/contract-signature-names.ts <project folder>`. Without that `package.json`, Node prints a `MODULE_TYPELESS_PACKAGE_JSON` warning, which is harmless. The second installs TypeScript 5 in the project for the run: `pnpm add -D typescript@5`, with `-w` added at the root of a pnpm workspace. It changes `package.json` and the lockfile, so after the run put back the `typescript` version you had, with `pnpm add -D typescript@<your version>` (with `-w` again where you used it), or `pnpm remove typescript` if the project had none; do not use `git checkout` on those files, which would also undo the other uncommitted changes the upgrade made to them.',
      );
      expect(stderr).toContain('The script changed no file.');
      expect(withoutModules(root)).toEqual(projectFiles);
    });

    it('uses the TypeScript beside the script when the project’s has no compiler', () => {
      const script = scriptCopy();
      writeTypeScript(
        dirname(script),
        `module.exports = require(${JSON.stringify(realTypeScript)});\n`,
      );
      const root = project();
      writeTypeScript(root, TYPESCRIPT_7);

      const result = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });

      expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
      expect(withoutModules(root)).not.toEqual(projectFiles);
    });

    it('reports an unexpected error as a fault in the script, and changes no file', () => {
      const root = project();
      writeTypeScript(
        root,
        `module.exports = { ...require(${JSON.stringify(realTypeScript)}), createProgram: () => { throw new TypeError('boom'); } };\n`,
      );

      const stderr = runFailing(join(repoRoot, SCRIPT_PATHS[audience]), root);

      expect(stderr).toMatch(
        /^The script failed on an unexpected error, before it changed any file\. This is a fault in the script; report it to Prisma with this output:\nTypeError: boom\n/,
      );
      expect(withoutModules(root)).toEqual(projectFiles);
    });

    it('changes no file when TypeScript does not take in a file', () => {
      const root = project();
      const realTypeScript = createRequire(import.meta.url).resolve('typescript');
      mkdirSync(join(root, 'node_modules/typescript'), { recursive: true });
      writeFileSync(
        join(root, 'node_modules/typescript/package.json'),
        '{"name":"typescript","main":"index.cjs"}',
      );
      writeFileSync(
        join(root, 'node_modules/typescript/index.cjs'),
        `module.exports = { ...require(${JSON.stringify(realTypeScript)}), createProgram: () => ({ getSourceFile: () => undefined }) };\n`,
      );

      const stderr = runFailing(join(repoRoot, SCRIPT_PATHS[audience]), root);

      expect(stderr).toContain('TypeScript did not take in');
      expect(stderr).toContain('The script changed no file.');
      expect(
        Object.fromEntries(
          Object.entries(tree(root)).filter(([path]) => !path.startsWith('node_')),
        ),
      ).toEqual(projectFiles);
    });
  },
);

describe.each(AUDIENCES)('the %s script, when a write fails', (audience) => {
  it.skipIf(process.getuid?.() === 0)(
    'names the files it changed and the files it did not, and exits 1',
    () => {
      const files: Record<string, string> = {
        'a/x.ts': "if (e.code === 'CONTRACT.MARKER_MISSING') {}\n",
        'b/y.ts': "if (e.code === 'CONTRACT.MARKER_MISSING') {}\n",
        'c.ts': "if (e.code === 'CONTRACT.MARKER_MISSING') {}\n",
      };
      const root = mkdtempSync(join(tmpdir(), 'contract-signature-names-'));
      workDirs.push(root);
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), content);
      }
      const readOnly = join(root, 'b/y.ts');
      chmodSync(readOnly, 0o444);
      try {
        const result = spawnSync(process.execPath, [join(repoRoot, SCRIPT_PATHS[audience]), root], {
          encoding: 'utf8',
        });
        const [, list = ''] = result.stderr.split(
          'The script changed the files listed above, and none of these:\n',
        );
        const notWritten = list
          .split('\n')
          .filter((line) => line.startsWith('  '))
          .map((line) => line.trim());
        const written = result.stdout.split('\n').filter(Boolean);
        const failed = /The write to (.+) failed, so that file may be partly written\./.exec(
          result.stderr,
        )?.[1];

        expect(result.status).toBe(1);
        expect(result.stderr).toContain(
          'Fix the cause and run the script again, or restore the changed files from version control.',
        );
        expect(failed).toBe('b/y.ts');
        expect([...written, failed, ...notWritten].sort()).toEqual(Object.keys(files).sort());
        for (const path of [...written, ...notWritten])
          expect(readFileSync(join(root, path), 'utf8') === files[path], path).toBe(
            notWritten.includes(path),
          );
      } finally {
        chmodSync(readOnly, 0o644);
      }
    },
  );
});
