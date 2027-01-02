import {
  assembleGeneratorFunctions,
  singleGeneratorBinding,
} from '@internal/framework-components/components';
import { mongoCodecLookup } from '@internal/mongo-contract/test';
import { describe, expect, it } from 'vitest';
import { interpretMongoContract } from './interpreter-test-helpers';
import { mongoDataTypeSupport } from './mongo-type-lookups';

const generatorFunctions = assembleGeneratorFunctions([
  {
    id: 'mongo',
    generatorFunctions: [
      {
        name: 'now',
        signature: { documentation: 'Writes the current time.' },
        bindings: [
          singleGeneratorBinding({ codecIds: ['mongo/date@1'], generatorId: 'timestampNow' }),
        ],
      },
    ],
    controlMutationDefaults: { generatorDescriptors: [{ id: 'timestampNow' }] },
  },
]);

function interpret(schema: string) {
  return interpretMongoContract(schema, {
    scalarTypes: new Map([
      ['ObjectId', 'mongo/objectId@1'],
      ['String', 'mongo/string@1'],
      ['DateTime', 'mongo/date@1'],
    ]),
    defaultFunctionRegistry: new Map(),
    generatorFunctions,
    codecLookup: mongoCodecLookup,
    dataTypes: mongoDataTypeSupport,
  });
}

function diagnostics(schema: string) {
  const result = interpret(schema);
  if (result.ok) throw new Error('expected the schema to be refused');
  return result.failure.diagnostics.map(({ code, message }) => ({ code, message }));
}

const timestampNow = { kind: 'generator', id: 'timestampNow' } as const;

describe('Mongo PSL @onCreate and @onUpdate', () => {
  it('lower now() on DateTime to timestampNow for both phases', () => {
    const result = interpret(`model Post {
  id        ObjectId @id @map("_id")
  updatedAt DateTime @onCreate(now()) @onUpdate(now())
}`);
    expect(result.ok && result.value.execution?.mutations.defaults).toEqual([
      {
        ref: { namespace: 'unbound', entry: 'Post', field: 'updatedAt' },
        onCreate: timestampNow,
        onUpdate: timestampNow,
      },
    ]);
  });

  it('build a document id, recorded by its stored name', () => {
    const result = interpret(`model Reading {
  id    DateTime @id @map("_id") @onCreate(now())
  value String
}`);
    if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));

    expect(result.value.execution?.mutations.defaults).toEqual([
      { ref: { namespace: 'unbound', entry: 'Reading', field: '_id' }, onCreate: timestampNow },
    ]);
  });

  it('refuse a document id generated on update', () => {
    expect(
      diagnostics(`model Reading {
  id    DateTime @id @map("_id") @onCreate(now()) @onUpdate(now())
  value String
}`),
    ).toEqual([
      {
        code: 'PSL_MONGO_ID_INVALID',
        message:
          'Field "Reading.id" is stored as _id and generates a value on every update, but MongoDB refuses to change an _id. Remove @onUpdate(now()).',
      },
    ]);
  });

  it('build an optional field', () => {
    const result = interpret(`model Post {
  id     ObjectId  @id @map("_id")
  seenAt DateTime? @onUpdate(now())
}`);
    if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));

    expect({
      field: result.value.domain.namespaces['unbound']?.models['Post']?.fields['seenAt'],
      defaults: result.value.execution?.mutations.defaults,
    }).toEqual({
      field: { type: { kind: 'scalar', codecId: 'mongo/date@1' }, nullable: true, many: false },
      defaults: [
        {
          ref: { namespace: 'unbound', entry: 'Post', field: 'seenAt' },
          onUpdate: { kind: 'generator', id: 'timestampNow' },
        },
      ],
    });
  });

  it('refuse the same generator attribute twice on one field', () => {
    expect(
      diagnostics(`model Post {
  id     ObjectId @id @map("_id")
  seenAt DateTime @onUpdate(now()) @onUpdate(now())
}`),
    ).toEqual([
      {
        code: 'PSL_DUPLICATE_ATTRIBUTE',
        message: '`@onUpdate` declared more than once on field "Post.seenAt".',
      },
    ]);
  });

  it('refuse a variant field', () => {
    expect(
      diagnostics(`model Event {
  id   ObjectId @id @map("_id")
  kind String
  @@discriminator(kind)
}

model Click {
  seenAt DateTime @onCreate(now())
  @@base(Event, "click")
}`),
    ).toEqual([
      {
        code: 'PSL_GENERATOR_ON_VARIANT_FIELD',
        message:
          'Generated value on variant "Click" field "seenAt": execution defaults apply to every document in collection "Event", so declare them on the base model.',
      },
    ]);
  });

  it('refuse a function the codec does not bind', () => {
    expect(
      diagnostics(`model Post {
  id   ObjectId @id @map("_id")
  name String   @onCreate(now())
}`),
    ).toEqual([
      {
        code: 'PSL_GENERATOR_NOT_APPLICABLE',
        message:
          'Field "Post.name": now() does not apply to codec "mongo/string@1". No generator function applies to this codec.',
      },
    ]);
  });

  it('name @onCreate(now()) when @default(now()) is written', () => {
    expect(
      diagnostics(`model Post {
  id        ObjectId @id @map("_id")
  createdAt DateTime @default(now())
}`),
    ).toEqual([
      {
        code: 'PSL_UNSUPPORTED_FIELD_ATTRIBUTE',
        message:
          'Field "Post.createdAt" uses unsupported attribute "@default". Use @onCreate(now()) instead; MongoDB has no database defaults.',
      },
    ]);
  });
});

describe('Mongo PSL @default with a function that generates a value', () => {
  it.each([
    ['uuid()', '@onCreate(uuid())'],
    ['uuid(7)', '@onCreate(uuid(7))'],
    ['cuid(2)', '@onCreate(cuid(2))'],
    ['cuid()', '@onCreate(cuid(2))'],
    ['ulid()', '@onCreate(ulid())'],
    ['nanoid(8)', '@onCreate(nanoid(8))'],
    ['ksuid()', '@onCreate(ksuid())'],
  ])('%s names %s', (written, replacement) => {
    expect(
      diagnostics(`model Post {
  id String @id @map("_id") @default(${written})
}`),
    ).toEqual([
      {
        code: 'PSL_UNSUPPORTED_FIELD_ATTRIBUTE',
        message: `Field "Post.id" uses unsupported attribute "@default". Use ${replacement} instead; MongoDB has no database defaults.`,
      },
    ]);
  });

  it.each([
    ['ObjectId', 'uuid()'],
    ['ObjectId', 'cuid()'],
    ['Uuid', 'ulid()'],
    ['Int', 'nanoid()'],
    ['String[]', 'uuid()'],
    ['Int', 'now()'],
    ['String', 'now()'],
    ['String', 'cuid(1)'],
    ['String', 'uuid(5)'],
    ['String', 'nanoid(1)'],
    ['String', 'nanoid(2.5)'],
    ['String', 'ulid(1)'],
    ['String', 'uuid(4, 7)'],
    ['String @onCreate(ulid())', 'uuid()'],
  ])('on a %s field, %s names no replacement', (type, written) => {
    expect(
      diagnostics(`model Post {
  id    ObjectId @id @map("_id")
  token ${type} @default(${written})
}`),
    ).toContainEqual({
      code: 'PSL_UNSUPPORTED_FIELD_ATTRIBUTE',
      message:
        'Field "Post.token" uses unsupported attribute "@default". MongoDB has no database defaults.',
    });
  });

  it('on a field of a variant, which takes no generator, names no replacement', () => {
    expect(
      diagnostics(`model Event {
  id   ObjectId @id @map("_id")
  kind String
  @@discriminator(kind)
}

model Click {
  token String @default(uuid())
  @@base(Event, "click")
}`),
    ).toContainEqual({
      code: 'PSL_UNSUPPORTED_FIELD_ATTRIBUTE',
      message:
        'Field "Click.token" uses unsupported attribute "@default". MongoDB has no database defaults.',
    });
  });

  it.each([
    ['String', 'Use @onCreate(cuid(2)) instead; MongoDB has no database defaults.'],
    ['ObjectId', 'MongoDB has no database defaults.'],
  ])('on a type alias of %s, cuid() says "%s"', (base, hint) => {
    expect(
      diagnostics(`types {
  Token = ${base} @default(cuid())
}

model Post {
  id    ObjectId @id @map("_id")
  token Token
}`),
    ).toContainEqual({
      code: 'PSL_UNSUPPORTED_NAMED_TYPE_ATTRIBUTE',
      message: `Type alias "Token" uses unsupported attribute "@default". ${hint}`,
    });
  });

  it.each(['autoincrement()', '"text"'])('%s names no replacement', (written) => {
    expect(
      diagnostics(`model Post {
  id String @id @map("_id") @default(${written})
}`),
    ).toEqual([
      {
        code: 'PSL_UNSUPPORTED_FIELD_ATTRIBUTE',
        message: 'Field "Post.id" uses unsupported attribute "@default"',
      },
    ]);
  });
});

describe('Mongo PSL generated values keyed by collection', () => {
  it('emit one ref for a generator on the base model, shared by its variants', () => {
    const result = interpret(`model Event {
  id        ObjectId @id @map("_id")
  kind      String
  createdAt DateTime @onCreate(now())
  @@discriminator(kind)
  @@map("events")
}

model Click {
  url String
  @@base(Event, "click")
}

model View {
  path String
  @@base(Event, "view")
}`);
    expect(result.ok && result.value.execution?.mutations.defaults).toEqual([
      {
        ref: { namespace: 'unbound', entry: 'events', field: 'createdAt' },
        onCreate: timestampNow,
      },
    ]);
  });

  it('merge identical generators two models declare for the same collection field', () => {
    const result = interpret(`model Post {
  id        ObjectId @id @map("_id")
  createdAt DateTime @onCreate(now())
  @@map("entries")
}

model Page {
  id        ObjectId @id @map("_id")
  createdAt DateTime @onCreate(now())
  @@map("entries")
}`);
    expect(result.ok && result.value.execution?.mutations.defaults).toEqual([
      {
        ref: { namespace: 'unbound', entry: 'entries', field: 'createdAt' },
        onCreate: timestampNow,
      },
    ]);
  });

  it('refuse different generators two models declare for the same collection field', () => {
    expect(
      diagnostics(`model Post {
  id    ObjectId @id @map("_id")
  stamp DateTime @onCreate(now())
  @@map("entries")
}

model Page {
  id    ObjectId @id @map("_id")
  stamp DateTime @onCreate(now()) @onUpdate(now())
  @@map("entries")
}`),
    ).toEqual([
      {
        code: 'PSL_GENERATOR_CONFLICT',
        message:
          'Generated value on "Page.stamp" sets different execution defaults than "Post.stamp" for field "stamp" of collection "entries". Generate the same values on both models.',
      },
    ]);
  });
});
