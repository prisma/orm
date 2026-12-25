import { contractError } from './contract-errors';
import type { RuntimeModelSpec } from './runtime-model-spec';
import { refusedOnView } from './view-allowed';

type AuthoredViewModel = Pick<
  RuntimeModelSpec,
  'modelName' | 'fieldBuilders' | 'relations' | 'attributesSpec' | 'sqlSpec'
>;

/** The view the `.sql()` stage names, or `undefined` for a model stored in a table. */
export function authoredViewName(
  modelName: string,
  sqlSpec: RuntimeModelSpec['sqlSpec'],
): string | undefined {
  const view: unknown = sqlSpec?.view;
  if (view === undefined) return undefined;
  if (typeof view === 'string' && view.length > 0) return view;
  throw contractError(
    'CONTRACT.ARGUMENT_INVALID',
    `Model "${modelName}" needs the name of the view it is read from, as in .sql({ view: 'customer_totals' }).`,
    { meta: { modelName, reason: 'view-name-invalid' } },
  );
}

const sqlRefusals: Readonly<Record<string, string>> = {
  table:
    'states both `table` and `view` in .sql(). A model is stored in a table or read from a view; keep one of them.',
  indexes:
    'states `indexes` in .sql(). Remove them: Prisma creates nothing for a view. To say that rows are unique, write .unique() on a field, or `uniques` in .attributes().',
  checks: 'states `checks` in .sql(). Remove them: Prisma creates nothing for a view.',
  foreignKeys:
    'states `foreignKeys` in .sql(). Remove them; a relation with rel.belongsTo() needs none.',
};

const noPrimaryKey = 'A view has no primary key.';
const noConstraintName = 'A view has no constraint that could have a name.';

/** The first thing a model read from a view states and may not, as the end of a sentence that starts with the model, with the property it names. */
function refusalOf({
  fieldBuilders,
  relations,
  attributesSpec,
  sqlSpec,
}: AuthoredViewModel): { readonly property: string; readonly text: string } | undefined {
  const inSql = refusedOnView('sql', sqlSpec);
  if (inSql !== undefined) {
    const text = Object.hasOwn(sqlRefusals, inSql) ? sqlRefusals[inSql] : undefined;
    return {
      property: inSql,
      text: text ?? `states \`${inSql}\` in .sql(), which is not allowed for a view. Remove it.`,
    };
  }
  for (const [fieldName, builder] of Object.entries(fieldBuilders)) {
    const state = builder.build();
    if (state.id !== undefined) {
      return {
        property: 'id',
        text: `has .id() on the field "${fieldName}". ${noPrimaryKey} If the field identifies a row, write .unique() instead.`,
      };
    }
    if (state.default !== undefined) {
      return {
        property: 'default',
        text: `has .default() on the field "${fieldName}". A view is never written, so its fields take no default. Remove it.`,
      };
    }
    if (state.generatorCalls !== undefined) {
      return {
        property: 'executionDefaults',
        text: `has a value that Prisma generates on the field "${fieldName}", from .onCreate(), .onUpdate() or a type such as type.temporal.UpdatedAt(). A view is never written. Give the field its type alone, such as type.DateTime().`,
      };
    }
    const inField = refusedOnView('field', state);
    if (inField !== undefined) {
      return {
        property: inField,
        text: `states \`${inField}\` on the field "${fieldName}", which is not allowed for a view. Remove it.`,
      };
    }
    if (state.unique?.name !== undefined) {
      return {
        property: 'uniques',
        text: `names the unique key on the field "${fieldName}" "${state.unique.name}". ${noConstraintName} Write .unique() without one.`,
      };
    }
  }
  const inAttributes = refusedOnView('attributes', attributesSpec);
  if (inAttributes === 'id') {
    return {
      property: 'id',
      text: `has an \`id\` in .attributes(). ${noPrimaryKey} If the fields identify a row, write them in \`uniques\` instead.`,
    };
  }
  if (inAttributes !== undefined) {
    return {
      property: inAttributes,
      text: `states \`${inAttributes}\` in .attributes(), which is not allowed for a view. Remove it.`,
    };
  }
  for (const unique of attributesSpec?.uniques ?? []) {
    const inKey = refusedOnView('uniqueKey', unique);
    if (inKey === undefined) continue;
    return {
      property: 'uniques',
      text:
        inKey === 'name'
          ? `names a unique key "${unique.name}" in .attributes(). ${noConstraintName} Write constraints.unique([...]) without one.`
          : `states \`${inKey}\` for a unique key in .attributes(). On a view such a key is only the fields that identify a row. Remove it.`,
    };
  }
  for (const [relationName, builder] of Object.entries(relations)) {
    const relation = builder.build();
    const inRelation =
      relation.kind === 'belongsTo' ? refusedOnView('relationSql', relation.sql) : undefined;
    if (inRelation === undefined) continue;
    return {
      property: inRelation === 'fk' ? 'foreignKeys' : inRelation,
      text:
        inRelation === 'fk'
          ? `gives the relation "${relationName}" a foreign key with .sql({ fk }). Remove it and keep the relation.`
          : `states \`${inRelation}\` in .sql() of the relation "${relationName}", which is not allowed for a view. Remove it and keep the relation.`,
    };
  }
  return undefined;
}

/** Refuses what a model read from a view may not state, in the words of the TypeScript builder. The types refuse the same where they know the values. */
export function assertStatesOnlyWhatAViewMay(model: AuthoredViewModel, viewName: string): void {
  const refusal = refusalOf(model);
  if (refusal === undefined) return;
  throw contractError(
    'CONTRACT.ARGUMENT_INVALID',
    `Model "${model.modelName}" is read from the view "${viewName}" and ${refusal.text}`,
    {
      meta: {
        modelName: model.modelName,
        view: viewName,
        property: refusal.property,
        reason: 'not-allowed-on-view',
      },
    },
  );
}
