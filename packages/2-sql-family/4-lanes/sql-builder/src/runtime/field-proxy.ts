import { ColumnRef, IdentifierRef } from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/family-wiring';
import { blindCast } from '@internal/utils/casts';
import type { FieldProxy } from '../expression';
import type { Scope, ScopeTable } from '../scope';
import { fieldReadError, tableFieldReadError } from './column-scope-error';

const lookedUpByInspection = new Set([
  'then',
  'toJSON',
  'asymmetricMatch',
  '$$typeof',
  'nodeType',
  '@@__IMMUTABLE_ITERABLE__@@',
  '@@__IMMUTABLE_RECORD__@@',
  '_isMockFunction',
]);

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
        throw fieldReadError(scope, String(prop));
      },
    },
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
        throw tableFieldReadError(namespaceName, String(prop));
      },
    },
  );
}
