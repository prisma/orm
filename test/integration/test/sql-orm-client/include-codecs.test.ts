import {
  byteaColumn,
  int4Column,
  timestampTemporalColumn,
  timestamptzTemporalColumn,
} from '@internal/adapter-postgres/column-types';
import postgresAdapter from '@internal/adapter-postgres/runtime';
import {
  type CodecCallContext,
  CodecDescriptorImpl,
  CodecImpl,
  type CodecInstanceContext,
  type ColumnTypeDescriptor,
  type DataTypeValue,
} from '@internal/framework-components/codec';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
} from '@internal/postgres/contract-builder';
import { Collection } from '@internal/sql-orm-client';
import {
  createExecutionContext,
  createSqlExecutionStack,
  type SqlRuntimeExtensionDescriptor,
} from '@internal/sql-runtime';
import { postgresCodec } from '@internal/target-postgres/codec-descriptor';
import { createPostgresCodecRegistryWithBuiltins } from '@internal/target-postgres/codec-registry';
import { pgText } from '@internal/target-postgres/data-types';
import postgresTarget from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import { type IncludeStrategy, includeStrategies, withIncludeStrategy } from './helpers';
import {
  expectPerRelationStatements,
  timeouts,
  withCollectionRuntime,
} from './integration-helpers';
import type { PgIntegrationRuntime } from './runtime-helpers';

const TEST_INCLUDED_TEXT_CODEC_ID = 'test/included-text@1' as const;
const SENSITIVE_DATABASE_VALUE = 'credential=do-not-expose';

class IncludedTextCodec extends CodecImpl<
  typeof TEST_INCLUDED_TEXT_CODEC_ID,
  readonly ['textual'],
  string,
  string
> {
  async toWire(value: string, _ctx: CodecCallContext): Promise<string> {
    return value;
  }

  async fromWire(wire: string, _ctx: CodecCallContext): Promise<string> {
    if (wire === SENSITIVE_DATABASE_VALUE) {
      throw new Error('intentional included text decode failure');
    }
    return `decoded-wire:${wire}`;
  }

  toDataTypeValue(value: string): DataTypeValue {
    return this.dataTypeValueOf(value);
  }

  fromDataTypeValue(value: DataTypeValue<string>): string {
    return value.value;
  }
}

class IncludedTextDescriptor extends CodecDescriptorImpl<void> {
  override readonly dataType = pgText.id;
  override readonly codecId = TEST_INCLUDED_TEXT_CODEC_ID;
  override readonly traits = ['textual'] as const;
  override readonly paramsSchema = undefined;

  override factory(): (ctx: CodecInstanceContext) => IncludedTextCodec {
    return () => new IncludedTextCodec(this, pgText);
  }
}

/**
 * A PostgreSQL extension contributing a column codec has to say how that
 * column reaches JSON, since the renderer asks the descriptor rather than
 * assuming. This one stores and projects text unchanged.
 */
const includedTextDescriptor = postgresCodec(
  Object.assign(new IncludedTextDescriptor(), { jsonType: 'any' as const }),
  {
    dataType: pgText,
    jsonProjection: (expression) => expression,
    factory: (descriptor, dataType) => () => new IncludedTextCodec(descriptor, dataType),
  },
);
const includedTextColumn = {
  codecId: TEST_INCLUDED_TEXT_CODEC_ID,
} as const satisfies ColumnTypeDescriptor;

const includedTextExtension: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension',
  id: 'test-included-text',
  version: '0.0.1',
  familyId: 'sql',
  targetId: 'postgres',
  // The renderer resolves a column's JSON projection out of the assembled
  // descriptor registry, which reads `types.codecTypes.codecDescriptors`.
  types: { codecTypes: { codecDescriptors: [includedTextDescriptor] } },
  codecs: () => [includedTextDescriptor],
  create() {
    return { familyId: 'sql', targetId: 'postgres' };
  },
};

const Project = model('Project', {
  fields: {
    id: field.column(int4Column).id(),
    wrappedDek: field.column(byteaColumn).column('wrapped_dek').optional(),
    deletedAt: field.column(timestampTemporalColumn).column('deleted_at').optional(),
    deletedAtTz: field.column(timestamptzTemporalColumn).column('deleted_at_tz').optional(),
    customText: field.column(includedTextColumn).column('custom_text').optional(),
  },
}).sql({ table: 'codec_projects' });

const Branch = model('Branch', {
  fields: {
    id: field.column(int4Column).id(),
    projectId: field.column(int4Column).column('project_id'),
  },
  relations: {
    project: rel.belongsTo(Project, { from: 'projectId', to: 'id' }),
  },
}).sql({ table: 'codec_branches' });

const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  codecLookup: createPostgresCodecRegistryWithBuiltins([includedTextDescriptor]),
  models: { Project, Branch },
});
function contextOf(strategy: IncludeStrategy) {
  return createExecutionContext({
    contract: withIncludeStrategy(contract, strategy),
    stack: createSqlExecutionStack({
      target: postgresTarget,
      adapter: postgresAdapter,
      extensions: [includedTextExtension],
    }),
  });
}

async function setupCodecTables(runtime: PgIntegrationRuntime): Promise<void> {
  await runtime.query('drop table if exists codec_branches');
  await runtime.query('drop table if exists codec_projects');
  await runtime.query(`
    create table codec_projects (
      id integer primary key,
      wrapped_dek bytea,
      deleted_at timestamp,
      deleted_at_tz timestamptz,
      custom_text text
    )
  `);
  await runtime.query(`
    create table codec_branches (
      id integer primary key,
      project_id integer not null
    )
  `);
}

describe.each(includeStrategies)('integration/include codecs (%s)', (strategy) => {
  const context = contextOf(strategy);
  it(
    'reads JSON values with codec.fromWire',
    async () => {
      await withCollectionRuntime(
        async (runtime) => {
          await setupCodecTables(runtime);
          await runtime.query(`
          insert into codec_projects (id, wrapped_dek, deleted_at, deleted_at_tz, custom_text)
          values (
            10,
            decode('01020304', 'hex'),
            timestamp '2026-07-09 15:23:33.037',
            timestamptz '2026-07-09 15:23:33.037+00',
            'extension value'
          )
        `);
          await runtime.query('insert into codec_branches (id, project_id) values (1, 10)');

          const [databaseJson] = await runtime.query<{
            value: {
              wrappedDek: string;
              deletedAt: string;
              deletedAtTz: string;
              customText: string;
            };
          }>(`
            select json_build_object(
              'wrappedDek', wrapped_dek,
              'deletedAt', deleted_at,
              'deletedAtTz', deleted_at_tz,
              'customText', custom_text
            ) as value
            from codec_projects
            where id = 10
          `);
          expect(databaseJson?.value).toEqual({
            wrappedDek: '\\x01020304',
            deletedAt: '2026-07-09T15:23:33.037',
            deletedAtTz: '2026-07-09T15:23:33.037+00:00',
            customText: 'extension value',
          });

          const branches = new Collection({ runtime, context }, 'Branch', {
            namespaceId: 'public',
          });
          runtime.resetExecutions();
          const rows = await branches
            .select('id')
            .include('project', (project) =>
              project.select('wrappedDek', 'deletedAt', 'deletedAtTz', 'customText'),
            )
            .all();
          expectPerRelationStatements(runtime, strategy, 2);

          expect(rows).toEqual([
            {
              id: 1,
              project: {
                wrappedDek: new Uint8Array([1, 2, 3, 4]),
                deletedAt: Temporal.PlainDateTime.from('2026-07-09T15:23:33.037'),
                deletedAtTz: Temporal.Instant.from('2026-07-09T15:23:33.037Z'),
                customText: 'decoded-wire:extension value',
              },
            },
          ]);
        },
        contract,
        [includedTextExtension],
      );
    },
    timeouts.spinUpPpgDev,
  );
});

describe.each(includeStrategies)('integration/include codecs, decode errors (%s)', (strategy) => {
  const context = contextOf(strategy);
  const previewsRawValue = { join: false, query: true }[strategy];
  it(
    'names the column of an included row that fails to decode, previewing the raw value only where the row is read as an ordinary row',
    async () => {
      await withCollectionRuntime(
        async (runtime) => {
          await setupCodecTables(runtime);
          await runtime.query(`
            insert into codec_projects (id, custom_text)
            values (10, '${SENSITIVE_DATABASE_VALUE}')
          `);
          await runtime.query('insert into codec_branches (id, project_id) values (1, 10)');

          const branches = new Collection({ runtime, context }, 'Branch', {
            namespaceId: 'public',
          });
          let decodeError: unknown;
          try {
            await branches
              .select('id')
              .include('project', (project) => project.select('customText'))
              .all();
          } catch (error) {
            decodeError = error;
          }

          expect(decodeError).toMatchObject({
            code: 'RUNTIME.DECODE_FAILED',
            details: {
              table: 'codec_projects',
              column: 'custom_text',
              codec: TEST_INCLUDED_TEXT_CODEC_ID,
            },
          });
          expect({
            wirePreview: (decodeError as { details: Record<string, unknown> }).details[
              'wirePreview'
            ],
            rawValueInError: JSON.stringify(decodeError).includes(SENSITIVE_DATABASE_VALUE),
          }).toEqual({
            wirePreview: previewsRawValue ? SENSITIVE_DATABASE_VALUE : undefined,
            rawValueInError: previewsRawValue,
          });
        },
        contract,
        [includedTextExtension],
      );
    },
    timeouts.spinUpPpgDev,
  );
});
