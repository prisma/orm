import { int4Column } from '@internal/adapter-postgres/column-types';
import postgresAdapter from '@internal/adapter-postgres/runtime';
import {
  type CodecCallContext,
  CodecDescriptorImpl,
  type CodecInstanceContext,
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
import { SqlTextCodec } from '@internal/sql-relational-core/ast';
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
import { includeStrategies, withIncludeStrategy } from './helpers';
import { timeouts, withCollectionRuntime } from './integration-helpers';

class OwnFromWire extends SqlTextCodec {
  override async fromWire(wire: string, ctx: CodecCallContext): Promise<string> {
    return `read(${await super.fromWire(wire, ctx)})`;
  }
}

class OwnToWire extends SqlTextCodec {
  override async toWire(value: string, ctx: CodecCallContext): Promise<string> {
    return `written(${await super.toWire(value, ctx)})`;
  }
}

function textCodec(codecId: string, Codec: typeof SqlTextCodec) {
  class Descriptor extends CodecDescriptorImpl<void> {
    readonly jsonType = 'string' as const;
    override readonly dataType = pgText.id;
    override readonly codecId = codecId;
    override readonly traits = ['equality', 'order', 'textual'] as const;
    override readonly paramsSchema = undefined;
    override factory(): (ctx: CodecInstanceContext) => SqlTextCodec {
      return () => new Codec(this, pgText);
    }
  }
  return postgresCodec(new Descriptor(), {
    dataType: pgText,
    jsonProjection: (expression) => expression,
    factory: (descriptor, dataType) => () => new Codec(descriptor, dataType),
  });
}

const codecs = [
  textCodec('test/own-from-wire@1', OwnFromWire),
  textCodec('test/own-to-wire@1', OwnToWire),
];

const extension: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension',
  id: 'test-overridden-codec-methods',
  version: '0.0.1',
  familyId: 'sql',
  targetId: 'postgres',
  types: { codecTypes: { codecDescriptors: codecs } },
  codecs: () => codecs,
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};

const Author = model('Author', {
  fields: {
    id: field.column(int4Column).id(),
    read: field.column({ codecId: 'test/own-from-wire@1' }),
    written: field.column({ codecId: 'test/own-to-wire@1' }),
  },
}).sql({ table: 'override_authors' });

const Post = model('Post', {
  fields: {
    id: field.column(int4Column).id(),
    authorId: field.column(int4Column).column('author_id'),
  },
  relations: { author: rel.belongsTo(Author, { from: 'authorId', to: 'id' }) },
}).sql({ table: 'override_posts' });

const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  codecLookup: createPostgresCodecRegistryWithBuiltins(codecs),
  models: { Author, Post },
});

describe.each(includeStrategies)(
  'a codec that extends a shipped one and overrides one asynchronous method (%s)',
  (strategy) => {
    it(
      'has its override called for a parameter, in a plain row and inside an include',
      async () => {
        await withCollectionRuntime(
          async (runtime) => {
            await runtime.query('drop table if exists override_posts, override_authors');
            await runtime.query(
              'create table override_authors (id integer primary key, read text not null, written text not null)',
            );
            await runtime.query(
              'create table override_posts (id integer primary key, author_id integer not null)',
            );
            await runtime.query('insert into override_posts values (1, 10)');

            const context = createExecutionContext({
              contract: withIncludeStrategy(contract, strategy),
              stack: createSqlExecutionStack({
                target: postgresTarget,
                adapter: postgresAdapter,
                extensions: [extension],
              }),
            });
            const options = { namespaceId: 'public' };
            const authors = new Collection({ runtime, context }, 'Author', options);
            const posts = new Collection({ runtime, context }, 'Post', options);

            const created = await authors.create({ id: 10, read: 'a', written: 'b' });
            const stored = await runtime.query('select * from override_authors');
            const plain = await authors.where({ written: 'b' }).all();
            const included = await posts.include('author').all();

            const author = { id: 10, read: 'read(a)', written: 'written(b)' };
            expect({ created, stored, plain, included }).toEqual({
              created: author,
              stored: [{ id: 10, read: 'a', written: 'written(b)' }],
              plain: [author],
              included: [{ id: 1, authorId: 10, author }],
            });
          },
          contract,
          [extension],
        );
      },
      timeouts.spinUpPpgDev,
    );
  },
);
