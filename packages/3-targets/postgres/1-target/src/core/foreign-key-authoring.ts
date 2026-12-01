import type {
  AuthoringEntityTypeFactoryOutput,
  ParsedPslExtensionBlock,
} from '@internal/framework-components/authoring';
import {
  blockAttribute,
  entityRef,
  type InferBlock,
  identifier,
  list,
  oneOf,
  optional,
  type PslBlockSpecDescriptor,
  str,
  structBlock,
} from '@internal/psl-parser';
import type {
  LoweredPackEntity,
  PackEntityHandle,
  ResolvedEntityHandleRef,
  ResolvedPslModelRefs,
  SqlPslEntityPlacementOutput,
} from '@internal/sql-contract/entity-handle-lowering-hook';
import type { ReferentialAction } from '@internal/sql-contract/types';
import { assertDefined, invariant } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { postgresError } from './errors';
import { PostgresForeignKey } from './postgres-foreign-key';
import { PostgresForeignKeySchema } from './postgres-validators';

const actions = {
  NoAction: 'noAction',
  Restrict: 'restrict',
  Cascade: 'cascade',
  SetNull: 'setNull',
  SetDefault: 'setDefault',
} as const satisfies Readonly<Record<string, ReferentialAction>>;

function actionSpec() {
  return oneOf(
    identifier('NoAction', {
      documentation: 'Reject a reference violation when the constraint is checked.',
    }),
    identifier('Restrict', { documentation: 'Reject a change while referencing rows exist.' }),
    identifier('Cascade', { documentation: 'Apply the referenced change to referencing rows.' }),
    identifier('SetNull', { documentation: 'Set the affected referencing columns to NULL.' }),
    identifier('SetDefault', {
      documentation: 'Set the affected referencing columns to their defaults.',
    }),
  );
}

function foreignKeySpec() {
  return structBlock({
    parameters: {
      source: {
        type: entityRef({ kind: 'model' }),
        documentation: 'The model storing the foreign key.',
      },
      target: { type: entityRef({ kind: 'model' }), documentation: 'The referenced model.' },
      columns: {
        type: list(str(), { allowEmpty: false, unique: true }),
        documentation: 'Physical source column names, in key order.',
      },
      references: {
        type: list(str(), { allowEmpty: false, unique: true }),
        documentation: 'Corresponding physical target column names.',
      },
      onDelete: {
        type: optional(actionSpec()),
        documentation: 'Action applied when the referenced row is deleted; defaults to NoAction.',
      },
      onDeleteColumns: {
        type: optional(list(str(), { allowEmpty: false, unique: true })),
        documentation:
          'The nonempty subset affected by SetNull or SetDefault; omission affects every source column.',
      },
      onUpdate: {
        type: optional(actionSpec()),
        documentation:
          'Action applied to every foreign-key column when the referenced key changes.',
      },
    },
  });
}

type ForeignKeyBlock = ParsedPslExtensionBlock<InferBlock<ReturnType<typeof foreignKeySpec>>> & {
  readonly resolvedModelRefs?: ResolvedPslModelRefs;
};

const output = {
  factory: (block: ForeignKeyBlock): PostgresForeignKey => {
    const source = block.resolvedModelRefs?.['source'];
    const target = block.resolvedModelRefs?.['target'];
    assertDefined(source, 'foreign_key source is resolved before lowering');
    assertDefined(target, 'foreign_key target is resolved before lowering');
    const name = block.attributes['map']?.args['name'] ?? block.name;
    invariant(typeof name === 'string', 'foreign_key @@map is a string');
    return new PostgresForeignKey({
      name,
      namespaceId: source.namespaceId,
      tableName: source.tableName,
      columns: block.values.columns,
      references: { ...target, columns: block.values.references },
      ...ifDefined(
        'onDelete',
        block.values.onDelete === undefined ? undefined : actions[block.values.onDelete],
      ),
      ...ifDefined('onDeleteColumns', block.values.onDeleteColumns),
      ...ifDefined(
        'onUpdate',
        block.values.onUpdate === undefined ? undefined : actions[block.values.onUpdate],
      ),
    });
  },
  pslPlacement: (entity: PostgresForeignKey) => ({ namespaceId: entity.namespaceId }),
} satisfies AuthoringEntityTypeFactoryOutput<ForeignKeyBlock, PostgresForeignKey> &
  SqlPslEntityPlacementOutput;

export const postgresForeignKeyEntityType = {
  kind: 'entity',
  discriminator: 'foreign_key',
  validatorSchema: PostgresForeignKeySchema,
  output,
} as const;

export const postgresForeignKeyBlockDescriptor = {
  kind: 'pslBlock',
  keyword: 'foreign_key',
  discriminator: 'foreign_key',
  documentation:
    'Declares a physical PostgreSQL foreign key independently of client relations, with optional delete-action columns.',
  name: { required: true },
  spec: foreignKeySpec,
  attributes: {
    map: () =>
      blockAttribute('map', {
        documentation: 'The exact PostgreSQL constraint name.',
        positional: [{ key: 'name', type: str(), documentation: 'Physical constraint name.' }],
      }),
  },
} satisfies PslBlockSpecDescriptor;

interface ForeignKeyHandleShape extends PackEntityHandle {
  readonly name: string;
  readonly columns: readonly string[];
  readonly references: readonly string[];
  readonly onDelete?: ReferentialAction;
  readonly onDeleteColumns?: readonly string[];
  readonly onUpdate?: ReferentialAction;
}

export function lowerForeignKeyHandle(
  handle: PackEntityHandle,
  refs: Readonly<Record<string, ResolvedEntityHandleRef>>,
): LoweredPackEntity {
  const input = blindCast<
    ForeignKeyHandleShape,
    'the postgres foreignKey helper constructs foreign_key handles'
  >(handle);
  const source = refs['source'];
  const target = refs['target'];
  if (source?.kind !== 'resolved' || target?.kind !== 'resolved') {
    throw postgresError(
      'CONTRACT.MODEL_UNKNOWN',
      'foreignKey source and target must be models of this contract',
    );
  }
  const entity = new PostgresForeignKey({
    name: input.name,
    namespaceId: source.namespaceId,
    tableName: source.tableName,
    columns: input.columns,
    references: {
      namespaceId: target.namespaceId,
      tableName: target.tableName,
      columns: input.references,
    },
    ...ifDefined('onDelete', input.onDelete),
    ...ifDefined('onDeleteColumns', input.onDeleteColumns),
    ...ifDefined('onUpdate', input.onUpdate),
  });
  return {
    namespaceId: source.namespaceId,
    entityKind: 'foreign_key',
    key: `${source.tableName}.${input.name}`,
    entity,
  };
}
