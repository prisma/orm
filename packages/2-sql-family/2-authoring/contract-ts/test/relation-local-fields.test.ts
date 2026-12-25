import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { field, type ModelLike, model, rel } from '../src/contract-builder';
import { columnDescriptor } from './helpers/column-descriptor';
import { defineTestContract } from './helpers/define-test-contract';

const int = columnDescriptor('pg/int4@1');
const text = columnDescriptor('pg/text@1');

const build = (models: Record<string, unknown>): Contract<SqlStorage> =>
  defineTestContract({ models: models as Record<string, ModelLike> });
const relationOf = (contract: Contract<SqlStorage>, modelName: string, relation: string) =>
  contract.domain.namespaces['public']?.models[modelName]?.relations[relation];
const refused = (code: string, ...messages: readonly string[]) =>
  expect.objectContaining({
    code,
    message: expect.stringMatching(
      new RegExp(messages.map((text) => text.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&')).join('.*')),
    ),
  });

const userFields = {
  id: field.column(int).id(),
  email: field.column(text).unique(),
  name: field.column(text).column('full_name'),
};
const orderFields = {
  id: field.column(int).id(),
  region: field.column(text),
  number: field.column(int),
};

const totals = (relations = {}) =>
  model('Totals', {
    fields: { userEmail: field.column(text).unique(), region: field.column(text) },
    relations,
  }).sql({ view: 'totals' });
/** A view that `region` and `number` identify together. */
const byTwo = (relations = {}) =>
  model('ByTwo', {
    fields: { region: field.column(text), number: field.column(int) },
    relations,
  })
    .attributes(({ fields, constraints }) => ({
      uniques: [constraints.unique([fields.region, fields.number])],
    }))
    .sql({ view: 'by_two' });
const user = (relations: Record<string, unknown>) =>
  model('User', { fields: userFields, relations: relations as Record<never, never> });

describe('localFields', () => {
  it('joins a table to a view on a field that is not the primary key', () => {
    const contract = build({
      User: user({ totals: rel.hasOne('Totals', { localFields: 'email', by: 'userEmail' }) }),
      Totals: totals({ user: rel.belongsTo('User', { from: 'userEmail', to: 'email' }) }),
    });
    expect(relationOf(contract, 'User', 'totals')).toEqual({
      to: { namespace: 'public', model: 'Totals' },
      cardinality: '1:1',
      nullable: true,
      on: { localFields: ['email'], targetFields: ['userEmail'] },
    });
  });

  it('works between two tables, also on a field that is not unique, as belongsTo does', () => {
    const Post = model('Post', {
      fields: { id: field.column(int).id(), author: field.column(text) },
      relations: { user: rel.belongsTo('User', { from: 'author', to: 'name' }) },
    });
    const contract = build({
      User: user({ posts: rel.hasMany(Post, { localFields: ['name'], by: ['author'] }) }),
      Post,
    });
    expect(relationOf(contract, 'User', 'posts')).toMatchObject({
      on: {
        localFields: ['name'],
        targetFields: ['author'],
      },
    });
  });

  it('is the only unique key of a view when it is left out', () => {
    const contract = build({
      User: user({}),
      Totals: totals({ users: rel.hasMany('User', { by: 'email' }) }),
    });
    expect(relationOf(contract, 'Totals', 'users')).toMatchObject({
      on: {
        localFields: ['userEmail'],
        targetFields: ['email'],
      },
    });
  });

  it.each([
    ['agrees', ['id', 'email'], undefined],
    ['agrees in another order', ['email', 'id'], undefined],
    ['contradicts', ['id', 'name'], "Write `localFields: ['id', 'email']` in \"User.orders\""],
  ])(
    'that %s with a relation which refers to two fields by the same one',
    (_, localFields, fix) => {
      const Order = model('Order', {
        fields: orderFields,
        relations: {
          user: rel.belongsTo('User', { from: ['number', 'number'], to: ['id', 'email'] }),
        },
      });
      const orders = rel.hasMany('Order', { by: ['number', 'number'], localFields });
      const built = () => build({ User: user({ orders }), Order });
      if (fix === undefined) {
        expect(relationOf(built(), 'User', 'orders')).toMatchObject({ on: { localFields } });
      } else {
        expect(built).toThrow(refused('CONTRACT.RELATION_INVALID', fix));
      }
    },
  );

  it('is needed for a view with a key on two fields, in the order of `by`', () => {
    const Order = model('Order', { fields: orderFields });
    const contract = build({
      Order,
      ByTwo: byTwo({
        orders: rel.hasMany(Order, {
          localFields: ['number', 'region'],
          by: ['number', 'region'],
        }),
      }),
    });
    expect(relationOf(contract, 'ByTwo', 'orders')).toMatchObject({
      on: {
        localFields: ['number', 'region'],
        targetFields: ['number', 'region'],
      },
    });
    expect(() =>
      build({
        Order,
        ByTwo: byTwo({ orders: rel.hasMany(Order, { by: ['number', 'region'] }) }),
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        'Relation "ByTwo.orders" does not say which fields of model "ByTwo" it joins on',
        'read from the view "by_two"',
        'Name a field of model "ByTwo" in `localFields` for each field in `by`',
      ),
    );
  });

  it('takes a model that the other side joins on its own fields, and names them', () => {
    const Order = model('Order', {
      fields: orderFields,
      relations: {
        totals: rel.belongsTo('ByTwo', { from: ['region', 'number'], to: ['region', 'number'] }),
      },
    });
    expect(() =>
      build({
        Order,
        ByTwo: byTwo({ orders: rel.hasMany('Order', { by: ['number', 'region'] }) }),
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        "`localFields: ['number', 'region']`",
        'as "Order.totals", the other side of the relation, does',
      ),
    );
  });

  it('refuses a field the model does not have, and another number of fields than `by`', () => {
    expect(() =>
      build({
        User: user({ totals: rel.hasOne('Totals', { localFields: 'mail', by: 'userEmail' }) }),
        Totals: totals(),
      }),
    ).toThrow(
      refused(
        'CONTRACT.FIELD_UNKNOWN',
        'Relation "User.totals" names the field "mail" in `localFields`, which model "User" does not have. Its fields are "id", "email" and "name".',
      ),
    );
    expect(() =>
      build({
        User: user({
          totals: rel.hasMany('Totals', { localFields: ['email', 'name'], by: 'userEmail' }),
        }),
        Totals: totals(),
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        'Relation "User.totals" maps 2 `localFields` field(s) to 1 `by` field(s)',
      ),
    );
  });
});

describe('a table whose primary key does not do', () => {
  const Customer = (relations: Record<string, unknown>) =>
    model('Customer', {
      fields: { email: field.column(text).unique(), region: field.column(text) },
      relations: relations as Record<never, never>,
    });

  it('hears of `localFields`, with the fields the other side names', () => {
    expect(() =>
      build({
        Customer: Customer({ totals: rel.hasOne('Totals', { by: 'userEmail' }) }),
        Totals: totals({ customer: rel.belongsTo('Customer', { from: 'userEmail', to: 'email' }) }),
      }),
    ).toThrow(
      refused(
        'CONTRACT.IDENTITY_INVALID',
        'Model "Customer" needs an explicit id or an "id" field to anchor non-owning relations that do not name the fields they join on, such as "Customer.totals".',
        'Write `localFields: \'email\'`, as "Totals.customer", the other side of the relation, does.',
      ),
    );
    const Order = model('Order', {
      fields: orderFields,
      relations: { rows: rel.hasMany('ByTwo', { by: ['number', 'region'] }) },
    });
    expect(() =>
      build({
        Order,
        ByTwo: byTwo({
          order: rel.belongsTo('Order', { from: ['region', 'number'], to: ['region', 'number'] }),
        }),
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        'Relation "Order.rows" joins on the primary key of model "Order", which has 1 field(s), while `by` names 2.',
        "Write `localFields: ['number', 'region']`",
      ),
    );
  });
});

describe('an empty list and a key stated twice', () => {
  it('refuses the list, and counts the key once', () => {
    expect(() =>
      build({
        User: user({ totals: rel.hasMany('Totals', { by: [], localFields: [] }) }),
        Totals: totals(),
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        'Relation "User.totals" names no field in `localFields`.',
      ),
    );
    const Twice = model('Twice', {
      fields: { code: field.column(text).unique() },
      relations: { users: rel.hasMany('User', { by: 'email' }) },
    })
      .attributes(({ fields, constraints }) => ({ uniques: [constraints.unique([fields.code])] }))
      .sql({ view: 'twice' });
    // The build refuses the second key itself, with a message about the key.
    expect(() => build({ User: user({}), Twice })).toThrow(/unique/);
    expect(() => build({ User: user({}), Twice })).not.toThrow('several unique keys');
  });
});

describe('the two sides of a relation with a view', () => {
  const toEmail = rel.belongsTo('User', { from: 'userEmail', to: 'email' });

  it('are refused when they join on other fields', () => {
    expect(() =>
      build({
        User: user({ totals: rel.hasOne('Totals', { by: 'userEmail' }) }),
        Totals: totals({ user: toEmail }),
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        'Relation "User.totals" joins on "id" of model "User", but "Totals.user", the other side of the relation, joins on "email".',
        'Write `localFields: \'email\'` in "User.totals", or correct `to` in "Totals.user".',
      ),
    );
  });

  it('may differ when they are not the two sides of one relation', () => {
    const contract = build({
      User: user({ totals: rel.hasMany('Totals', { by: 'region', localFields: 'name' }) }),
      Totals: totals({ user: toEmail }),
    });
    expect(relationOf(contract, 'User', 'totals')).toMatchObject({ on: { localFields: ['name'] } });
  });

  it('are refused when the view has the relation back', () => {
    const Order = model('Order', {
      fields: { id: field.column(int).id(), region: field.column(text) },
      relations: { totals: rel.belongsTo('Totals', { from: 'region', to: 'region' }) },
    });
    expect(() =>
      build({ Order, Totals: totals({ orders: rel.hasMany('Order', { by: 'region' }) }) }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        'Relation "Totals.orders" joins on "userEmail" of model "Totals", but "Order.totals", the other side of the relation, joins on "region".',
      ),
    );
  });

  const postBy = (to: string) =>
    model('Post', {
      fields: { id: field.column(int).id(), author: field.column(text) },
      relations: { user: rel.belongsTo('User', { from: 'author', to }) },
    });

  it.each(['hasMany', 'hasOne'] as const)(
    'are refused between two tables when %s names its fields',
    (kind) => {
      const Post = model('Post', {
        fields: { author: field.column(text).id() },
        relations: { user: rel.belongsTo('User', { from: 'author', to: 'email' }) },
      });
      expect(() =>
        build({
          User: user({
            post:
              kind === 'hasMany'
                ? rel.hasMany('Post', { by: 'author', localFields: 'name' })
                : rel.hasOne('Post', { by: 'author', localFields: 'name' }),
          }),
          Post,
        }),
      ).toThrow(
        refused(
          'CONTRACT.RELATION_INVALID',
          'Relation "User.post" joins on "name" of model "User", but "Post.user", the other side of the relation, joins on "email".',
        ),
      );
    },
  );

  it('are refused between two tables when a foreign key in .sql() says otherwise', () => {
    const Post = model('Post', {
      fields: { id: field.column(int).id(), author: field.column(text) },
    }).sql(({ cols, constraints }) => ({
      foreignKeys: [constraints.foreignKey(cols.author, constraints.ref('User', 'email'))],
    }));
    expect(() =>
      build({
        User: user({ posts: rel.hasMany('Post', { by: 'author', localFields: 'name' }) }),
        Post,
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        'but the foreign key of model "Post" on "author" joins on "email". Write `localFields: \'email\'` in "User.posts", or correct the foreign key of model "Post" on "author".',
      ),
    );
  });

  it('report a mistake of the other side as what it is', () => {
    expect(() =>
      build({
        User: user({ posts: rel.hasMany('Post', { by: 'author', localFields: 'email' }) }),
        Post: postBy('mail'),
      }),
    ).toThrow(
      refused(
        'CONTRACT.FIELD_UNKNOWN',
        'Relation "Post.user" names the field "mail" in `to`, which model "User" does not have. Its fields are "id", "email" and "name".',
      ),
    );
    expect(() =>
      build({
        User: user({ totals: rel.hasMany('Totals', { by: ['userEmail', 'region'] }) }),
        Totals: totals({
          user: rel.belongsTo('User', { from: ['userEmail', 'region'], to: ['email'] }),
        }),
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        'Relation "Totals.user" maps 1 `to` field(s) to 2 `from` field(s).',
      ),
    );
  });

  it('are accepted as 8.0.1 accepts them between two tables', () => {
    const contract = build({
      User: user({ posts: rel.hasMany('Post', { by: 'authorEmail' }) }),
      Post: model('Post', {
        fields: { id: field.column(int).id(), authorEmail: field.column(text) },
        relations: { user: rel.belongsTo('User', { from: 'authorEmail', to: 'email' }) },
      }),
    });
    expect(relationOf(contract, 'User', 'posts')).toMatchObject({ on: { localFields: ['id'] } });
  });
});

describe('a many-to-many relation', () => {
  const link = (relations = {}) =>
    model('Link', {
      fields: {
        userName: field.column(text),
        region: field.column(text),
        number: field.column(int),
      },
      relations,
    }).attributes(({ fields, constraints }) => ({
      id: constraints.id([fields.userName, fields.region, fields.number]),
    }));
  const toByTwo = (options: {
    readonly localFields: string;
    readonly targetFields?: readonly string[];
  }) =>
    rel.manyToMany('ByTwo', {
      through: 'Link',
      from: 'userName',
      to: ['number', 'region'],
      ...options,
    });

  it('states the fields of both models', () => {
    const contract = build({
      User: user({
        groups: toByTwo({ localFields: 'name', targetFields: ['number', 'region'] }),
      }),
      ByTwo: byTwo(),
      Link: link(),
    });
    expect(relationOf(contract, 'User', 'groups')).toMatchObject({
      on: { localFields: ['name'], targetFields: ['userName'] },
      through: {
        parentColumns: ['userName'],
        childColumns: ['number', 'region'],
        targetColumns: ['number', 'region'],
      },
    });
  });

  it('is refused without `targetFields` when the view has no key on one field', () => {
    expect(() =>
      build({
        User: user({ groups: toByTwo({ localFields: 'name' }) }),
        ByTwo: byTwo(),
        Link: link(),
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        'Relation "User.groups" does not say which fields of model "ByTwo" it joins on',
        'Name a field of model "ByTwo" in `targetFields` for each field in `to`',
      ),
    );
  });

  it('is refused when the junction joins the view on other fields', () => {
    const Tagged = model('Tagged', {
      fields: { userId: field.column(int), email: field.column(text) },
      relations: {
        totals: rel.belongsTo('Totals', { from: 'email', to: 'region' }),
      },
    }).attributes(({ fields, constraints }) => ({
      id: constraints.id([fields.userId, fields.email]),
    }));
    const Totals = totals();
    expect(() =>
      build({
        User: user({
          totals: rel.manyToMany(Totals, { through: Tagged, from: 'userId', to: 'email' }),
        }),
        Totals,
        Tagged,
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        'Relation "User.totals" joins on "userEmail" of model "Totals", but "Tagged.totals", the relation of the junction, joins on "region".',
        "Write `targetFields: 'region'`",
      ),
    );
  });

  it('is refused when the view relates back on other fields, also if the junction agrees', () => {
    const Tag = (relations = {}) =>
      model('Tag', {
        fields: { code: field.column(text).unique(), other: field.column(text) },
        relations,
      }).sql({ view: 'tag' });
    const Tagged = model('Tagged', {
      fields: { userId: field.column(int), tagCode: field.column(text) },
      relations: { tag: rel.belongsTo('Tag', { from: 'tagCode', to: 'code' }) },
    }).attributes(({ fields, constraints }) => ({
      id: constraints.id([fields.userId, fields.tagCode]),
    }));
    expect(() =>
      build({
        User: user({
          tags: rel.manyToMany('Tag', {
            through: 'Tagged',
            from: 'userId',
            to: 'tagCode',
            targetFields: 'code',
          }),
        }),
        Tag: Tag({
          users: rel.manyToMany('User', {
            through: 'Tagged',
            from: 'tagCode',
            to: 'userId',
            localFields: 'other',
          }),
        }),
        Tagged,
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        '"Tag.users", the other side of the relation, joins on "other"',
      ),
    );
  });

  const Tag = (relations = {}, stage: { view: string } | { table: string } = { table: 'tag' }) =>
    model('Tag', {
      fields: { id: field.column(int).unique(), slug: field.column(text) },
      relations,
    }).sql(stage);
  const Tagged = model('Tagged', {
    fields: { userId: field.column(int), tag: field.column(text) },
  }).attributes(({ fields, constraints }) => ({
    id: constraints.id([fields.userId, fields.tag]),
  }));
  const through = { through: 'Tagged', from: 'userId', to: 'tag' } as const;
  const back = { through: 'Tagged', from: 'tag', to: 'userId' } as const;

  it('between two tables is refused from both sides when one names its fields and the other does not', () => {
    const models = (stating: 'User' | 'Tag') => ({
      User: user({
        tags:
          stating === 'User'
            ? rel.manyToMany('Tag', { ...through, targetFields: 'slug' })
            : rel.manyToMany('Tag', through),
      }),
      Tag: Tag({
        users:
          stating === 'Tag'
            ? rel.manyToMany('User', { ...back, localFields: 'slug' })
            : rel.manyToMany('User', back),
      }),
      Tagged,
    });
    expect(() => build(models('User'))).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        '"Tag.users", the other side of the relation, joins on "id"',
      ),
    );
    expect(() => build(models('Tag'))).toThrow(
      refused('CONTRACT.RELATION_INVALID', 'or correct `localFields` in "Tag.users"'),
    );
  });

  it.each([
    ['the table', 'User'],
    ['the view', 'Tag'],
  ])('is refused when %s has it and the foreign key of the junction says otherwise', (_, from) => {
    const Junction = Tagged.sql(({ cols, constraints }) => ({
      foreignKeys: [constraints.foreignKey(cols.userId, constraints.ref('User', 'name'))],
    }));
    const toTag = rel.manyToMany('Tag', { ...through, targetFields: 'slug' });
    const toUser = rel.manyToMany('User', { ...back, localFields: 'slug' });
    expect(() =>
      build({
        User: user(from === 'User' ? { tags: toTag } : {}),
        Tag: Tag(from === 'Tag' ? { users: toUser } : {}, { view: 'tag' }),
        Tagged: Junction,
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        'joins on "id" of model "User", but the foreign key of model "Tagged" on "userId" joins on "name".',
      ),
    );
  });

  it('from a view is refused when the junction joins the table on other fields', () => {
    const Junction = Tagged.relations({
      user: rel.belongsTo('User', { from: 'userId', to: 'name' }),
    });
    expect(() =>
      build({
        User: user({}),
        Tag: Tag(
          { users: rel.manyToMany('User', { ...back, localFields: 'slug' }) },
          { view: 'tag' },
        ),
        Tagged: Junction,
      }),
    ).toThrow(
      refused(
        'CONTRACT.RELATION_INVALID',
        'but "Tagged.user", the relation of the junction, joins on "name". Write `targetFields: \'name\'` in "Tag.users"',
      ),
    );
  });

  it('names a field the target does not have', () => {
    expect(() =>
      build({
        User: user({ groups: toByTwo({ localFields: 'name', targetFields: ['nr', 'region'] }) }),
        ByTwo: byTwo(),
        Link: link(),
      }),
    ).toThrow(
      refused(
        'CONTRACT.FIELD_UNKNOWN',
        'names the field "nr" in `targetFields`, which model "ByTwo" does not have. Its fields are "region" and "number".',
      ),
    );
  });
});
