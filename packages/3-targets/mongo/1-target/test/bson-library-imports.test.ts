import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'pathe';
import { describe, expect, it } from 'vitest';

const src = join(import.meta.dirname, '../src');
const IMPORT = /^(?:import|export)\s(?!type\b)([^;]*?)from '([^']+)'/gm;

/** The source file an import of `specifier` in `file` loads, or `undefined` for a package that is not ours. */
function sourceOf(specifier: string, file: string): string | undefined {
  if (specifier.startsWith('.')) return join(dirname(file), `${specifier}.ts`);
  if (!specifier.startsWith('@internal/')) return undefined;
  const [scope, name, ...entry] = specifier.split('/');
  const manifest = createRequire(file).resolve(`${scope}/${name}/package.json`);
  const source = join(dirname(manifest), 'src');
  const path = `${entry.join('/') || 'index'}.ts`;
  const exported = join(source, 'exports', path);
  return existsSync(exported) ? exported : join(source, path);
}

/** Whether every name an import takes is a type, as in `import { type A, type B } from`. */
function takesOnlyTypes(clause: string): boolean {
  const names = /^\{([^}]*)\}\s*$/.exec(clause)?.[1];
  return (
    names
      ?.split(',')
      .map((name) => name.trim())
      .filter((name) => name !== '')
      .every((name) => name.startsWith('type ')) === true
  );
}

/** The files that lead from `file` to an import of `bson` or `mongodb`, or `undefined` when none does. */
function routeToBson(file: string, seen = new Set<string>()): readonly string[] | undefined {
  if (seen.has(file)) return undefined;
  seen.add(file);
  if (!existsSync(file)) throw new Error(`Cannot follow the imports of ${file}`);
  for (const [, clause = '', specifier = ''] of readFileSync(file, 'utf8').matchAll(IMPORT)) {
    if (takesOnlyTypes(clause)) continue;
    if (specifier === 'bson' || specifier === 'mongodb') return [file, specifier];
    const source = sourceOf(specifier, file);
    const route = source === undefined ? undefined : routeToBson(source, seen);
    if (route !== undefined) return [file, ...route];
  }
  return undefined;
}

describe('the BSON library', () => {
  it.each([
    ['the operation factories', join(src, 'core/migrations/migration-factories.ts')],
    ['the Migration class and encodeBsonValues', '@internal/family-mongo/migration'],
    [
      'the previews',
      join(src, '../../../../2-mongo-family/9-family/src/core/operation-preview.ts'),
    ],
    ['the reader and writer of a contract', join(src, 'core/mongo-target-contract-serializer.ts')],
    [
      'defineContract',
      join(src, '../../../../2-mongo-family/2-authoring/contract-ts/src/contract-builder.ts'),
    ],
    [
      'the reader of a Prisma schema',
      join(src, '../../../../2-mongo-family/2-authoring/contract-psl/src/interpreter.ts'),
    ],
  ])('is not loaded by %s', (_name, entry) => {
    const file = sourceOf(entry, join(src, 'x.ts')) ?? entry;
    expect(routeToBson(file)).toBeUndefined();
  });

  it('is loaded by the deserializer, so the imports are followed', () => {
    expect(routeToBson(join(src, 'core/migrations/mongo-ops-serializer.ts'))).toContain('bson');
  });
});
