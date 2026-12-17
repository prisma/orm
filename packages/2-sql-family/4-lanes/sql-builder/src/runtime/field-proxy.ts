import { ColumnRef, IdentifierRef } from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/family-wiring';
import { blindCast } from '@internal/utils/casts';
import { structuredError } from '@internal/utils/structured-error';
import type { FieldProxy } from '../expression';
import type { Scope, ScopeTable } from '../scope';

const lookedUpByInspection = new Set(['then', 'toJSON', 'asymmetricMatch', '$$typeof', 'nodeType']);

function isInspectionLookup(prop: string | symbol): boolean {
  return typeof prop === 'symbol' || lookedUpByInspection.has(prop) || prop in Object.prototype;
}

export function createFieldProxy<S extends Scope>(scope: S): FieldProxy<S> {
  return new Proxy(
    blindCast<FieldProxy<S>, 'proxy populates field expressions dynamically from scope'>({}),
    {
      get(_target, prop: string | symbol) {
        if (typeof prop === 'string' && Object.hasOwn(scope.topLevel, prop)) {
          const topField = scope.topLevel[prop];
          if (topField) {
            const owningNamespace = Object.entries(scope.namespaces).find(
              ([, fields]) => fields[prop] === topField,
            )?.[0];
            const ref =
              owningNamespace !== undefined
                ? ColumnRef.of(owningNamespace, prop)
                : IdentifierRef.of(prop);
            return new ExpressionImpl(ref, topField);
          }
        }

        if (typeof prop === 'string' && Object.hasOwn(scope.namespaces, prop)) {
          const nsFields = scope.namespaces[prop];
          if (nsFields) return createNamespaceProxy(prop, nsFields);
        }

        if (isInspectionLookup(prop)) return undefined;
        throw unknownScopeColumn(scope, String(prop));
      },
    },
  );
}

function unknownScopeColumn(scope: Scope, column: string) {
  const tables = Object.keys(scope.namespaces);
  const candidates = tables.filter((table) => Object.hasOwn(scope.namespaces[table] ?? {}, column));
  if (candidates.length > 1) {
    return structuredError(
      'ORM.COLUMN_AMBIGUOUS',
      `Column "${column}" is in more than one joined table (${candidates.join(', ')})`,
      {
        fix: `Name the table the column comes from: ${candidates.map((table) => `f.${table}.${column}`).join(' or ')}`,
        meta: { column, candidates },
      },
    );
  }
  return structuredError(
    'ORM.COLUMN_UNKNOWN',
    `Column "${column}" not found in scope (tables: ${tables.join(', ')})`,
    { meta: { column, tables } },
  );
}

function createNamespaceProxy(
  namespaceName: string,
  fields: ScopeTable,
): Record<string, ExpressionImpl> {
  return new Proxy<Record<string, ExpressionImpl>>(
    {},
    {
      get(_target, prop: string | symbol) {
        if (typeof prop === 'string' && Object.hasOwn(fields, prop)) {
          const field = fields[prop];
          if (field) return new ExpressionImpl(ColumnRef.of(namespaceName, prop), field);
        }
        if (isInspectionLookup(prop)) return undefined;
        throw structuredError(
          'ORM.COLUMN_UNKNOWN',
          `Column "${String(prop)}" not found in table "${namespaceName}"`,
          { meta: { column: String(prop), table: namespaceName } },
        );
      },
    },
  );
}
