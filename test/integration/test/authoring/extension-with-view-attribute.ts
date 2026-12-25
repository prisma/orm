import type { SqlControlExtensionDescriptor } from '@internal/family-sql/control';
import { fieldRef, list, modelAttribute } from '@internal/psl-parser';

/** An extension with a model attribute `@@view([fields])` that adds an index. */
export const acme: SqlControlExtensionDescriptor<'postgres'> = {
  kind: 'extension',
  id: 'acme',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  authoring: {
    modelAttributes: {
      acmeView: {
        kind: 'modelAttribute',
        attribute: 'view',
        spec: () =>
          modelAttribute('view', {
            documentation: 'Indexes the fields a report reads.',
            positional: [
              {
                key: 'fields',
                type: list(fieldRef(), { allowEmpty: false }),
                documentation: 'The fields.',
              },
            ],
          }),
        lower: (parsed: { readonly fields: readonly string[] }) => ({
          index: {
            columns: parsed.fields,
            where: undefined,
            unique: undefined,
            name: undefined,
            map: 'acme_view',
            type: undefined,
            options: undefined,
          },
        }),
      },
    },
  },
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};
