import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';

const SCRIPT_PATHS = {
  app: 'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/scripts/removed-renamed-type-names/rename-removed-type-names.ts',
  extension:
    'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/scripts/removed-renamed-type-names/rename-removed-type-names.ts',
} as const;

const KEPT = [
  'alias-base-app/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'alias-real-app/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'build-alias-app/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'callback-write-app/contract.ts: line 6: the call of SmallInt stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'callback-write-app/contract.ts: line 6: the call of Real stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'callback-write-app/contract.ts: line 11: the call of VarChar stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'callback-write-app/contract.ts: line 16: the call of VarBit stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'callback-write-app/contract.ts: line 24: the call of SmallInt stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'callback-write-app/contract.ts: line 30: the call of SmallInt stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'declares-real/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'helpers-write-app/contract.ts: line 5: the call of SmallInt stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'helpers-write-app/contract.ts: line 10: the call of Real stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'helpers-write-app/contract.ts: line 16: the call of VarChar stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'one-line-strings-app/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'one-line-types-app/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'psl-capture-app/schema.prisma: line 10: Real stays, because Float4 names another declaration of this schema there; rewrite it by hand.',
  'selection-app/fixtures/other.prisma: no config reads this file as a Prisma 8 schema, so its target is unknown and the script leaves SmallInt; rewrite each by hand by the table if it is a Prisma 8 type name.',
  'self-alias-app/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
];

const EXPECTED_STDOUT = [
  'alias-base-app/schema.prisma: rewrote 1 type name.',
  'alias-base-app/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'alias-real-app/schema.prisma: rewrote 1 type name.',
  'alias-real-app/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'build-alias-app/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'callback-write-app/contract.ts: rewrote 1 type helper call.',
  'callback-write-app/contract.ts: line 6: the call of SmallInt stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'callback-write-app/contract.ts: line 6: the call of Real stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'callback-write-app/contract.ts: line 11: the call of VarChar stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'callback-write-app/contract.ts: line 16: the call of VarBit stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'callback-write-app/contract.ts: line 24: the call of SmallInt stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'callback-write-app/contract.ts: line 30: the call of SmallInt stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'comment-name-app/schema.prisma: rewrote 1 type name.',
  'declares-real/schema.prisma: rewrote 1 type name.',
  'declares-real/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'helpers-write-app/contract.ts: line 5: the call of SmallInt stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'helpers-write-app/contract.ts: line 10: the call of Real stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'helpers-write-app/contract.ts: line 16: the call of VarChar stays, because the contract it is in writes to its type helpers; rewrite it by hand.',
  'js-contract-app/contract.js: rewrote 1 type helper call.',
  'mongo-app/schema.prisma: rewrote 1 type name.',
  'mts-contract-app/contract.mts: rewrote 1 type helper call.',
  'mysql-app/schema.psl: rewrote 2 type names.',
  'one-line-strings-app/last-types.prisma: rewrote 1 type name.',
  'one-line-strings-app/schema.prisma: rewrote 3 type names.',
  'one-line-strings-app/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'one-line-types-app/schema.prisma: rewrote 3 type names.',
  'one-line-types-app/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'optin-app/schema.prisma: rewrote 1 type name.',
  'outside-app/literal/schema.prisma: rewrote 1 type name.',
  'outside-app/schema/a.prisma: rewrote 1 type name.',
  'parser-cases-app/schema.prisma: rewrote 1 type name.',
  'parser-cases-app/src/contract.ts: rewrote 8 type helper calls.',
  'postgres-app/migrations/app/20260101T0000_initial/contract.prisma: rewrote 10 type names.',
  'postgres-app/prisma/schema.prisma: rewrote 10 type names.',
  'postgres-app/src/contract.ts: rewrote 8 type helper calls.',
  'postgres-app/src/not-a-builder.ts: rewrote 1 type helper call.',
  'psl-capture-app/schema.prisma: rewrote 1 type name.',
  'psl-capture-app/schema.prisma: line 10: Real stays, because Float4 names another declaration of this schema there; rewrite it by hand.',
  'psl-object-app/schema.psl: rewrote 1 type name.',
  'reassign-app/contract.ts: rewrote 1 type helper call.',
  'selection-app/fixtures/other.prisma: no config reads this file as a Prisma 8 schema, so its target is unknown and the script leaves SmallInt; rewrite each by hand by the table if it is a Prisma 8 type name.',
  'selection-app/schema.prisma: rewrote 1 type name.',
  'selection-app/src/contract.ts: rewrote 5 type helper calls.',
  'self-alias-app/schema.prisma: rewrote 2 type names.',
  'self-alias-app/schema.prisma: Real names the Real this schema declares, so the script leaves it.',
  'sqlite-app/prisma/schema.prisma: rewrote 2 type names.',
  'sqlite-app/src/contract.ts: rewrote 2 type helper calls.',
  'Changed 29 files.',
  '',
].join('\n');

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../../../..');
const fixturesDir = join(here, 'fixtures');
const workDirs: string[] = [];

afterAll(() => {
  for (const dir of workDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function writeManifest(dir: string, version: string, exports: Record<string, string>): void {
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: '@prisma/orm-framework', version, type: 'module', exports }),
  );
}

function copyBefore(framework: 'recorded' | 'without-parser' | 'none' = 'recorded'): string {
  const dir = mkdtempSync(join(tmpdir(), 'removed-renamed-type-names-'));
  workDirs.push(dir);
  cpSync(join(fixturesDir, 'before'), dir, { recursive: true });
  const installed = join(dir, 'node_modules/@prisma/orm-framework');
  mkdirSync(dirname(installed), { recursive: true });
  if (framework === 'none') return dir;
  if (framework === 'recorded') {
    cpSync(join(fixturesDir, 'recorded-psl-parser'), installed, { recursive: true });
    writeManifest(installed, '8.0.0-rc.30', {
      './psl-parser': './psl-parser.mjs',
      './psl-parser/syntax': './psl-parser.mjs',
    });
  } else {
    mkdirSync(installed);
    writeManifest(installed, '8.0.0-rc.1', { './psl-parser/syntax': './syntax.js' });
    writeFileSync(join(installed, 'syntax.js'), 'export const parse = () => undefined;\n');
  }
  return dir;
}

function filesOf(dir: string, under = dir): Record<string, string> {
  return Object.fromEntries(
    readdirSync(under).flatMap((name) => {
      if (name === 'node_modules') return [];
      const path = join(under, name);
      return statSync(path).isDirectory()
        ? Object.entries(filesOf(dir, path))
        : [[relative(dir, path), readFileSync(path, 'utf8')]];
    }),
  );
}

function run(script: string, dir: string, args: readonly string[] = []) {
  const result = spawnSync(process.execPath, [join(repoRoot, script), ...args], {
    cwd: dir,
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe.each(Object.entries(SCRIPT_PATHS))(
  'the %s rename-removed-type-names script',
  (_, script) => {
    it("rewrites each removed name on its own target, in schemas read from a path or a contract entry and in contracts of any extension, including unindented fields and one-line types blocks, and leaves alone Prisma 7 schema files and folders, names a schema declares or aliases in types {}, while an alias of the same name gets the new base, other targets' names, schema comments and strings, and anything in a contract but a call on the builder's type helpers", () => {
      const dir = copyBefore();
      const result = run(script, dir);
      expect({ status: result.status, stderr: result.stderr, stdout: result.stdout }).toEqual({
        status: 0,
        stderr: '',
        stdout: EXPECTED_STDOUT,
      });
      expect(filesOf(dir)).toEqual(filesOf(join(fixturesDir, 'after')));
    });

    it('stops before changing any file when the installed PSL parser lacks the functions it calls, naming its version', () => {
      const dir = copyBefore('without-parser');
      const result = run(script, dir);
      expect({
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
        files: filesOf(dir),
      }).toEqual({
        status: 1,
        stdout: '',
        stderr: expect.stringContaining(
          'The PSL parser of the installed "@prisma/orm-framework" 8.0.0-rc.1 does not have the functions this script reads schemas with.',
        ),
        files: filesOf(join(fixturesDir, 'before')),
      });
    });

    it('rewrites contracts it is given without loading the PSL parser, which a project need not have for them', () => {
      const dir = copyBefore('none');
      const result = run(script, dir, ['sqlite-app/src']);
      expect({ status: result.status, stdout: result.stdout }).toEqual({
        status: 0,
        stdout: 'sqlite-app/src/contract.ts: rewrote 2 type helper calls.\nChanged 1 file.\n',
      });
    });

    it('rewrites only the files it is given', () => {
      const dir = copyBefore();
      const result = run(script, dir, ['sqlite-app']);
      expect({
        stdout: result.stdout,
        postgres: readFileSync(join(dir, 'postgres-app/prisma/schema.prisma'), 'utf8'),
      }).toEqual({
        stdout: [
          'sqlite-app/prisma/schema.prisma: rewrote 2 type names.',
          'sqlite-app/src/contract.ts: rewrote 2 type helper calls.',
          'Changed 2 files.',
          '',
        ].join('\n'),
        postgres: readFileSync(
          join(fixturesDir, 'before/postgres-app/prisma/schema.prisma'),
          'utf8',
        ),
      });
    });

    it('leaves the files it rewrote unchanged on a second run', () => {
      const dir = copyBefore();
      run(script, dir);
      expect({ stdout: run(script, dir).stdout, files: filesOf(dir) }).toEqual({
        stdout: `${KEPT.join('\n')}\nChanged 0 files.\n`,
        files: filesOf(join(fixturesDir, 'after')),
      });
    });
  },
);
