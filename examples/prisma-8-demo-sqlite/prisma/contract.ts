import {
  datetimeColumn,
  integerBigIntColumn,
  textColumn,
} from '@prisma/orm-sqlite/adapter/column-types';
import {
  defineContract,
  now,
  rel,
  sqlite3_38,
  sqliteDriver,
} from '@prisma/orm-sqlite/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...sqlite3_38, ...sqliteDriver] },
  ({ field, model, type, gen }) => {
    // `BigInt({ as: 'number' })` is INTEGER storage read as a JS `number`,
    // throwing rather than rounding outside ±(2^53 − 1). SQLite contributes no
    // `BigInt(storage: numeric)`: that type needs lossless unbounded integer storage, which
    // SQLite has not got, so the type simply is not on offer here. The PostgreSQL
    // sibling demo (`examples/prisma-8-demo`) has all three representations.
    const BigIntAsNumber = field.column(type.BigInt({ as: 'number' }));

    const User = model('User', {
      fields: {
        id: field.column(type.sql.Char(36)).id().onCreate(gen.uuid()),
        email: field.column(textColumn),
        displayName: field.column(textColumn),
        createdAt: field.column(datetimeColumn).default(now()),
      },
    });

    const Post = model('Post', {
      fields: {
        id: field.column(type.sql.Char(36)).id().onCreate(gen.uuid()),
        title: field.column(textColumn),
        userId: field.column(type.sql.Char(36)),
        createdAt: field.column(datetimeColumn).default(now()),
        // Two engagement counters, both INTEGER in the database and each read
        // back as a different JavaScript type. They are optional because the
        // analytics pipeline backfills them.
        viewCount: BigIntAsNumber.optional(),
        impressionCount: field.column(integerBigIntColumn).optional(),
      },
    });

    const Tag = model('Tag', {
      fields: {
        id: field.column(type.sql.Char(36)).id().onCreate(gen.uuid()),
        label: field.column(textColumn),
      },
    });

    // The convenience date and time types: `DateTime` reads a JavaScript `Date`,
    // `Date` and `Time` read the ISO 8601 text SQLite stores. None needs a global
    // `Temporal`; `type.Date({ as: 'temporal' })` would read `Temporal.PlainDate`.
    const Event = model('Event', {
      fields: {
        id: field.column(type.sql.Char(36)).id().onCreate(gen.uuid()),
        title: field.column(textColumn),
        startsAt: field.column(type.DateTime()),
        day: field.column(type.Date()),
        opensAt: field.column(type.Time()),
        bookedOn: field.column(type.Date()).default(now()),
      },
    });

    const PostTag = model('PostTag', {
      fields: {
        postId: field.column(type.sql.Char(36)),
        tagId: field.column(type.sql.Char(36)),
      },
    }).attributes(({ fields, constraints }) => ({
      id: constraints.id([fields.postId, fields.tagId], { name: 'post_tag_pkey' }),
    }));

    return {
      models: {
        User: User.relations({
          posts: rel.hasMany(Post, { by: 'userId' }),
        }).sql({
          table: 'user',
        }),
        Post: Post.relations({
          user: rel.belongsTo(User, { from: 'userId', to: 'id' }),
          tags: rel.manyToMany(() => Tag, {
            through: () => PostTag,
            from: 'postId',
            to: 'tagId',
          }),
        }).sql(({ cols, constraints }) => ({
          table: 'post',
          foreignKeys: [
            constraints.foreignKey(cols.userId, User.refs.id, {
              name: 'post_userId_fkey',
            }),
          ],
        })),
        Tag: Tag.relations({
          posts: rel.manyToMany(() => Post, {
            through: () => PostTag,
            from: 'tagId',
            to: 'postId',
          }),
        }).sql({
          table: 'tag',
        }),
        Event: Event.sql({
          table: 'event',
        }),
        PostTag: PostTag.sql(({ cols, constraints }) => ({
          table: 'post_tag',
          foreignKeys: [
            constraints.foreignKey(cols.postId, Post.refs.id, { name: 'post_tag_postId_fkey' }),
            constraints.foreignKey(cols.tagId, Tag.refs.id, { name: 'post_tag_tagId_fkey' }),
          ],
        })),
      },
    };
  },
);
