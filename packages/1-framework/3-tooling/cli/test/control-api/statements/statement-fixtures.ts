import type {
  ContractField,
  ContractModelBase,
  ContractRelation,
  ContractValueObject,
  ContractWithDomain,
} from '@internal/contract/types';
import { crossRef } from '@internal/contract/types';
import type { CliStructuredError } from '@internal/errors/control';
import type { Result } from '@internal/utils/result';
import { expect } from 'vitest';

interface ModelSpec {
  readonly fields?: readonly string[];
  /** Where the model is stored, as its family writes it; nothing by default. */
  readonly storage?: Readonly<Record<string, unknown>>;
  readonly relations?: readonly string[];
  readonly base?: string;
  /** The model whose data embeds this one's. */
  readonly owner?: string;
  /** The discriminator field of a base model, and each variant by its discriminator value. */
  readonly discriminator?: string;
  readonly variants?: Readonly<Record<string, string>>;
  /** The field's codec or the value object of its namespace it holds, the enum of its namespace it uses, and whether it is optional or a list, for a field `fields` lists; text and required otherwise. */
  readonly fieldTypes?: Readonly<
    Record<
      string,
      {
        readonly codecId?: string;
        readonly valueObject?: string;
        readonly nullable?: boolean;
        readonly enum?: string;
        readonly list?: boolean;
      }
    >
  >;
}

interface NamespaceSpec {
  readonly models?: Record<string, ModelSpec>;
  /** Each value object's field names; a name ending in `?` is an optional field. */
  readonly valueObjects?: Record<string, readonly string[]>;
  /** Each enum's member names; a member stores its name in lower case. */
  readonly enums?: Record<string, readonly string[]>;
}

const textField: ContractField = {
  nullable: false,
  type: { kind: 'scalar', codecId: 'test/text@1' },
};

function fieldsOf(
  namespaceId: string,
  names: readonly string[],
  types: ModelSpec['fieldTypes'] = {},
): Record<string, ContractField> {
  return Object.fromEntries(
    names.map((name) => {
      const type = types[name];
      return [
        name,
        type === undefined
          ? textField
          : {
              nullable: type.nullable ?? false,
              type:
                type.valueObject === undefined
                  ? { kind: 'scalar', codecId: type.codecId ?? 'test/text@1' }
                  : {
                      kind: 'valueObject',
                      plane: 'storage',
                      namespaceId,
                      entityKind: 'valueObject',
                      entityName: type.valueObject,
                    },
              ...(type.enum === undefined
                ? {}
                : {
                    valueSet: {
                      plane: 'domain',
                      namespaceId,
                      entityKind: 'enum',
                      entityName: type.enum,
                    },
                  }),
              ...(type.list === true ? { many: { elementNullable: false } } : {}),
            },
      ];
    }),
  );
}

function modelOf(namespaceId: string, spec: ModelSpec): ContractModelBase {
  const relation: ContractRelation = {
    to: crossRef('Other'),
    cardinality: '1:N',
    on: { localFields: ['id'], targetFields: ['ownerId'] },
  };
  return {
    fields: fieldsOf(namespaceId, spec.fields ?? [], spec.fieldTypes),
    relations: Object.fromEntries((spec.relations ?? []).map((name) => [name, relation])),
    storage: spec.storage ?? {},
    ...(spec.base !== undefined ? { base: crossRef(spec.base, namespaceId) } : {}),
    ...(spec.owner !== undefined ? { owner: spec.owner } : {}),
    ...(spec.discriminator !== undefined ? { discriminator: { field: spec.discriminator } } : {}),
    ...(spec.variants !== undefined
      ? {
          variants: Object.fromEntries(
            Object.entries(spec.variants).map(([value, model]) => [
              value,
              crossRef(model, namespaceId),
            ]),
          ),
        }
      : {}),
  };
}

function valueObjectOf(fields: readonly string[]): ContractValueObject {
  return {
    fields: Object.fromEntries(
      fields.map((name) => [
        name.replace(/\?$/, ''),
        { nullable: name.endsWith('?'), type: { kind: 'scalar', codecId: 'test/text@1' } },
      ]),
    ),
  };
}

export function contractOf(namespaces: Record<string, NamespaceSpec>): ContractWithDomain {
  const entries = Object.entries(namespaces);
  return {
    domain: {
      namespaces: Object.fromEntries(
        entries.map(([id, ns]) => [
          id,
          {
            models: Object.fromEntries(
              Object.entries(ns.models ?? {}).map(([name, spec]) => [name, modelOf(id, spec)]),
            ),
            ...(ns.enums === undefined
              ? {}
              : {
                  enum: Object.fromEntries(
                    Object.entries(ns.enums).map(([name, members]) => [
                      name,
                      {
                        codecId: 'test/text@1',
                        members: members.map((member) => ({
                          name: member,
                          value: member.toLowerCase(),
                        })),
                      },
                    ]),
                  ),
                }),
          },
        ]),
      ),
    },
    storage: {
      namespaces: Object.fromEntries(
        entries.map(([id, ns]) => [
          id,
          {
            id,
            entries: {
              valueObject: Object.fromEntries(
                Object.entries(ns.valueObjects ?? {}).map(([name, fields]) => [
                  name,
                  valueObjectOf(fields),
                ]),
              ),
            },
          },
        ]),
      ),
    },
  };
}

export function expectFailure<T>(
  result: Result<T, CliStructuredError>,
  code: string,
  ...fragments: readonly string[]
): CliStructuredError {
  if (result.ok) {
    throw new Error(`Expected ${code}, got success: ${JSON.stringify(result.value)}`);
  }
  expect(result.failure.code).toBe(code);
  const text = `${result.failure.message}\n${result.failure.why ?? ''}\n${result.failure.fix ?? ''}`;
  for (const fragment of fragments) {
    expect(text).toContain(fragment);
  }
  if (code === 'MIGRATION.STATEMENT_INVALID' || code === 'MIGRATION.STATEMENT_UNRESOLVED') {
    expect(result.failure.nextActions?.map((action) => action.label)).toEqual([result.failure.fix]);
  }
  return result.failure;
}

export function expectValue<T>(result: Result<T, CliStructuredError>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.failure.code}: ${result.failure.why}`);
  }
  return result.value;
}
