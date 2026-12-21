import {
  defineContract,
  mariadb10_11,
  mariadbDriver,
  sort,
} from '../../src/exports/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...mariadb10_11, ...mariadbDriver] },
  ({ field, model, type }) => ({
    models: {
      Post: model('Post', {
        fields: {
          id: field.column(type.Int()).id(),
          userId: field.column(type.Int()),
          createdAt: field.column(type.DateTime()),
          title: field.column(type.String()).optional(),
        },
      }).sql(({ cols, constraints }) => ({
        indexes: [
          constraints.index([cols.userId, sort(cols.createdAt, { direction: 'desc' })]),
          constraints.index([sort(cols.title, { direction: 'asc', nulls: 'last' })], {
            unique: true,
          }),
        ],
      })),
    },
  }),
);
