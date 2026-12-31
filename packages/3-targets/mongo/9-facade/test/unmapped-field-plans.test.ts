import { contractToMongoSchemaIR, mongoFamilyDescriptor } from '@internal/family-mongo/control';
import { assembleDataTypeSupport } from '@internal/framework-components/authoring';
import { extractCodecLookup, planOriginOf } from '@internal/framework-components/control';
import {
  buildMongoContractFromDefinition,
  type ContractDefinition,
  nameIndexes,
} from '@internal/mongo-contract-ts/contract-builder';
import { MongoMigrationPlanner, mongoTargetDescriptor } from '@internal/target-mongo/control';
import { describe, expect, it } from 'vitest';
import mongoTarget from '../src/exports/target';

type ModelNode = ContractDefinition['models'][number];
type FieldNode = ModelNode['fields'][number];

const packs = [mongoFamilyDescriptor, mongoTargetDescriptor];
const codecLookup = extractCodecLookup(packs);
const { support } = assembleDataTypeSupport(
  packs,
  (codecId) => codecLookup.descriptorFor(codecId)?.dataType,
);

const text = {
  type: { kind: 'scalar', codecId: 'mongo/string@1' },
  nullable: false,
  many: false,
} as const;
const id: FieldNode = {
  ...text,
  fieldName: 'id',
  storedName: '_id',
  type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
};
const field = (fieldName: string, storedName = fieldName): FieldNode => ({
  ...text,
  fieldName,
  storedName,
});

function contractOf(...models: readonly ModelNode[]) {
  const built = buildMongoContractFromDefinition(
    nameIndexes({
      target: mongoTarget,
      models,
      writesCollectionValidators: false,
      warnings: undefined,
    }),
    codecLookup,
    support,
  );
  if (!built.ok) throw new Error(JSON.stringify(built.failure.refusals));
  return built.value.contract;
}

async function plan(from: ReturnType<typeof contractOf>, contract: ReturnType<typeof contractOf>) {
  const result = new MongoMigrationPlanner().plan({
    spaceId: 'app',
    contract,
    schema: contractToMongoSchemaIR(from),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
    fromContract: from,
    origin: planOriginOf(from),
    statements: [],
    frameworkComponents: [mongoTargetDescriptor],
    snapshotsImportPath: '../../snapshots',
  });
  return result.kind === 'success'
    ? (await Promise.all(result.plan.operations)).map(({ label }) => label)
    : result.conflicts.map(({ summary }) => summary);
}

describe('a variant that becomes a root model, and no longer maps a field its documents hold', () => {
  const asVariant = contractOf(
    {
      modelName: 'Task',
      collection: 'tasks',
      fields: [id, field('type')],
      discriminator: { field: 'type', listedVariants: ['Bug'] },
    },
    {
      modelName: 'Bug',
      fields: [field('legacy')],
      base: { model: 'Task', value: { kind: 'string', text: 'bug' } },
    },
  );
  const bug = { modelName: 'Bug', collection: 'tasks', fields: [id, field('type')] };
  const unmappedFields = [{ ...text, storedName: 'legacy' }];

  it('keeps the values when the new contract lists the field as unmapped', async () => {
    expect(await plan(asVariant, contractOf({ ...bug, unmappedFields }))).toEqual([]);
  });

  it('keeps them in a collection that is renamed, too', async () => {
    const renamed = contractOf({ ...bug, collection: 'bugs', unmappedFields });
    expect(await plan(asVariant, renamed)).toEqual(['Rename collection tasks to bugs']);
  });

  it('does not rename them away', async () => {
    const renaming = { ...bug, fields: [...bug.fields, field('legacy', 'other')], unmappedFields };
    expect(await plan(asVariant, contractOf(renaming))).toEqual([
      expect.stringContaining('the new contract also stores "legacy"'),
    ]);
  });

  it('removes them when the new contract does not list the field', async () => {
    expect(await plan(asVariant, contractOf(bug))).toEqual([
      'Remove field legacy from collection tasks in documents whose type is "bug"',
    ]);
  });
});
