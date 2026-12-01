import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import ts from 'typescript';
import { expect, it } from 'vitest';

const testDir = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(testDir, 'execution-defaults-wide-contract.virtual.ts');

function fixtureSource(): string {
  const entries = Array.from(
    { length: 1024 },
    (_, index) => `
    { readonly ref: { readonly namespace: 'public'; readonly entry: 'Table${index}'; readonly field: 'id' }; readonly onCreate: { readonly kind: 'generator'; readonly id: 'uuidv4' } },
    { readonly ref: { readonly namespace: 'public'; readonly entry: 'Table${index}'; readonly field: 'time_${index % 128}' }; readonly onCreate: { readonly kind: 'generator'; readonly id: 'timestampNow'; readonly params: { readonly precision: 3 } } },
  `,
  ).join('\n');
  return `
import type { HasExecutionCreateDefault, IsOptionalCreateColumn } from '../src/column-type-resolution';
import { expectTypeOf } from 'vitest';
type Contract = { readonly execution: { readonly mutations: { readonly defaults: readonly [
  ${entries}
  { readonly ref: { readonly namespace: 'private'; readonly entry: 'Table511'; readonly field: 'tenant_id' }; readonly onCreate: { readonly kind: 'generator'; readonly id: 'uuidv4' } },
  { readonly ref: { readonly namespace: 'public'; readonly entry: 'Table511'; readonly field: 'updated_at' }; readonly onUpdate: { readonly kind: 'generator'; readonly id: 'timestampNow' } },
] } } };
type Field = 'id' | 'time_127' | 'tenant_id' | 'updated_at';
type Required = {
  [K in Field]: IsOptionalCreateColumn<Contract, { readonly nullable: false }, 'public', 'Table511', K> extends true ? never : K;
}[Field];
expectTypeOf<Required>().toEqualTypeOf<'tenant_id' | 'updated_at'>();
expectTypeOf<HasExecutionCreateDefault<Contract, 'public', 'Table511', 'id'>>().toEqualTypeOf<true>();
expectTypeOf<HasExecutionCreateDefault<Contract, 'public', 'Table511', 'tenant_id'>>().toEqualTypeOf<false>();
expectTypeOf<HasExecutionCreateDefault<Contract, never, 'Table511', 'tenant_id'>>().toEqualTypeOf<true>();
expectTypeOf<HasExecutionCreateDefault<Contract, 'public', 'Table511', 'updated_at'>>().toEqualTypeOf<false>();
expectTypeOf<HasExecutionCreateDefault<Contract, 'public', string, 'id'>>().toEqualTypeOf<true>();
expectTypeOf<HasExecutionCreateDefault<Contract, 'public', \`Table\${number}\`, 'id'>>().toEqualTypeOf<true>();
expectTypeOf<HasExecutionCreateDefault<Contract, 'public', 'Missing' | 'Table511', 'id'>>().toEqualTypeOf<true>();
expectTypeOf<HasExecutionCreateDefault<Contract, 'public', never, 'id'>>().toEqualTypeOf<false>();
expectTypeOf<HasExecutionCreateDefault<{}, 'public', 'Table511', 'id'>>().toEqualTypeOf<false>();
type OpenContract = { readonly execution: { readonly mutations: { readonly defaults: readonly {
  readonly ref: { readonly namespace: string; readonly entry: string; readonly field: string };
  readonly onCreate: unknown;
}[] } } };
expectTypeOf<HasExecutionCreateDefault<OpenContract, 'public', 'Table511', 'id'>>().toEqualTypeOf<false>();
expectTypeOf<HasExecutionCreateDefault<OpenContract, string, string, string>>().toEqualTypeOf<true>();
type UnionEntryContract = { readonly execution: { readonly mutations: { readonly defaults: readonly [{
  readonly ref: { readonly namespace: 'public'; readonly entry: 'TableA' | 'TableB'; readonly field: 'id' };
  readonly onCreate: unknown;
}] } } };
expectTypeOf<HasExecutionCreateDefault<UnionEntryContract, 'public', 'TableA', 'id'>>().toEqualTypeOf<false>();
expectTypeOf<HasExecutionCreateDefault<UnionEntryContract, 'public', 'TableA' | 'TableB', 'id'>>().toEqualTypeOf<true>();
type OptionalDefaultContract = { readonly execution: { readonly mutations: { readonly defaults: readonly [{
  readonly ref: { readonly namespace: 'public'; readonly entry: 'TableA'; readonly field: 'id' };
  readonly onCreate?: unknown;
}] } } };
expectTypeOf<HasExecutionCreateDefault<OptionalDefaultContract, 'public', 'TableA', 'id'>>().toEqualTypeOf<false>();
expectTypeOf<IsOptionalCreateColumn<Contract, { readonly nullable: false }, 'public', 'Missing', 'id'>>().toEqualTypeOf<false>();
expectTypeOf<IsOptionalCreateColumn<Contract, { readonly nullable: true }, 'public', 'Missing', 'id'>>().toEqualTypeOf<true>();
expectTypeOf<IsOptionalCreateColumn<Contract, { readonly nullable: false; readonly default: null }, 'public', 'Missing', 'id'>>().toEqualTypeOf<true>();
`;
}

function fixtureDiagnostics(fixture = fixtureSource()) {
  const config = ts.getParsedCommandLineOfConfigFile(
    resolve(testDir, '../tsconfig.json'),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(diagnostic) {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      },
    },
  );
  if (!config) throw new Error('tsconfig.json could not be read');
  const options = { ...config.options, noEmit: true };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.readFile = (file) => (file === fixturePath ? fixture : readFile(file));
  host.fileExists = (file) => file === fixturePath || fileExists(file);
  const program = ts.createProgram([fixturePath], options, host);
  const source = program.getSourceFile(fixturePath);
  if (!source) throw new Error('fixture not in program');
  const diagnostics = [
    ...program.getSyntacticDiagnostics(source),
    ...program.getSemanticDiagnostics(source),
  ].map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
  const checker = program.getTypeChecker();
  if (!('getRelationCacheSizes' in checker) || typeof checker.getRelationCacheSizes !== 'function')
    throw new Error('The pinned TypeScript checker must expose its read-only relation census');
  const sizes: unknown = checker.getRelationCacheSizes();
  if (
    sizes === null ||
    typeof sizes !== 'object' ||
    !('assignable' in sizes) ||
    typeof sizes.assignable !== 'number'
  )
    throw new Error('The pinned TypeScript relation census has changed');
  return { diagnostics, assignableRelations: sizes.assignable };
}

it(
  'resolves create defaults across thousands of entries without weakening required fields',
  () => {
    expect(fixtureDiagnostics().diagnostics).toEqual([]);
  },
  timeouts.largeContractTypeScriptCompilation,
);

function multiModelFixtureSource(tableCount: number): string {
  const entries = Array.from(
    { length: tableCount },
    (_, index) => `
    { readonly ref: { readonly namespace: 'public'; readonly entry: 'Table${index}'; readonly field: 'id' }; readonly onCreate: unknown },
    { readonly ref: { readonly namespace: 'public'; readonly entry: 'Table${index}'; readonly field: 'created_at' }; readonly onCreate: unknown },
    { readonly ref: { readonly namespace: 'private'; readonly entry: 'Table${index}'; readonly field: 'tenant_id' }; readonly onCreate: unknown },
    { readonly ref: { readonly namespace: 'public'; readonly entry: 'Table${index}'; readonly field: 'updated_at' }; readonly onUpdate: unknown },
  `,
  ).join('\n');
  const assertions = Array.from(
    { length: tableCount },
    (_, index) =>
      `export type Probe${index} = Expect<Equal<RequiredFields<'Table${index}'>, Required>>;`,
  ).join('\n');
  return `
import type { IsOptionalCreateColumn } from '../src/column-type-resolution';
type Contract = { readonly execution: { readonly mutations: { readonly defaults: readonly [${entries}] } } };
type Required = 'tenant_id' | 'updated_at' | 'title' | 'description' | 'rank' | 'slug' | 'owner_id' | 'amount' | 'status' | 'enabled';
type Field = Required | 'id' | 'created_at';
type RequiredFields<Table extends string> = {
  [K in Field]: IsOptionalCreateColumn<Contract, { readonly nullable: false }, 'public', Table, K> extends true ? never : K;
}[Field];
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Expect<Value extends true> = Value;
${assertions}
`;
}

it(
  'keeps create-field relation work subquadratic as the number of models grows',
  () => {
    const small = fixtureDiagnostics(multiModelFixtureSource(64));
    const large = fixtureDiagnostics(multiModelFixtureSource(256));
    expect(small.diagnostics).toEqual([]);
    expect(large.diagnostics).toEqual([]);
    // Four times as many models must not rescan every model for each required field.
    // Count compiler relations rather than wall time, which depends on shared worker load.
    expect(large.assignableRelations).toBeLessThan(small.assignableRelations * 7);
  },
  timeouts.largeContractTypeScriptCompilation,
);
