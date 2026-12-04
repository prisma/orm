import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import mongoAdapter from '@internal/adapter-mongo/control';
import mongoDriver from '@internal/driver-mongo/control';
import { mongoFamilyDescriptor } from '@internal/family-mongo/control';
import { createControlStack } from '@internal/framework-components/control';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { join } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import { defineConfig } from '../../src/config/define-config';

const stack = createControlStack({
  family: mongoFamilyDescriptor,
  target: mongoTargetDescriptor,
  adapter: mongoAdapter,
  driver: mongoDriver,
});

const dir = mkdtempSync(join(tmpdir(), 'mongo-define-config-psl-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function load(schema: string) {
  const path = join(dir, 'schema.prisma');
  writeFileSync(path, schema);
  const source = defineConfig({ contract: path }).contract?.source;
  if (source === undefined) throw new Error('expected a contract source');
  return source.load({
    composedExtensions: [],
    defaultNamespaceId: stack.target.defaultNamespaceId,
    composedExtensionContracts: stack.extensionContracts,
    authoringContributions: stack.authoringContributions,
    pslDiagnostics: stack.family.pslDiagnostics,
    codecLookup: stack.codecLookup,
    controlMutationDefaults: stack.controlMutationDefaults,
    generatorFunctions: stack.generatorFunctions,
    dataTypes: stack.dataTypes,
    resolvedInputs: [path],
    capabilities: stack.capabilities,
  });
}

describe('a Prisma 8 Mongo schema read through defineConfig', () => {
  it.each([
    ['BigInt', 'mongo/int64@1'],
    ['Decimal', 'mongo/decimal128-bigdecimal@1'],
    ['Decimal(as: string)', 'mongo/decimal128@1'],
    ['Bytes', 'mongo/binary@1'],
  ])('reads the convenience type %s as codec %s', async (name, codecId) => {
    const result = await load(
      `// use prisma-8\nmodel Post {\n  id ObjectId @id @map("_id")\n  value ${name}\n}\n`,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.value.domain.namespaces['__unbound__']?.models['Post']?.fields['value']?.type,
    ).toEqual({ kind: 'scalar', codecId });
  });

  it('lists the type choices, then the explicit types no type choice reaches, for a name that was never a type', async () => {
    const result = await load(
      '// use prisma-8\nmodel Post {\n  id ObjectId @id @map("_id")\n  value Int23\n}\n',
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL_UNRESOLVED_REFERENCE',
        message:
          'Field "Post.value" has type "Int23", which is not a scalar type, an enum, a composite type or a model. The Mongo scalar types are Int, BigInt, Float, Decimal, Boolean, Bytes, String, Json, DateTime, Date, Time, Duration, ObjectId, Bson and Vector.',
      }),
    ]);
  });
});
