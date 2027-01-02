const { execFile } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const { promisify } = require('node:util');
const run = promisify(execFile);
const ID = 'id String @id @default(auto()) @map("_id") @db.ObjectId';
const model = (...lines) => `model A {\n  ${lines.join('\n  ')}\n}`;
const modelNamed = (name, ...lines) => `model ${name} {\n  ${lines.join('\n  ')}\n}`;
const DATASOURCE = 'datasource db {\n  provider = "mongodb"\n  url = env("DATABASE_URL")\n}\n';
const withField = (...lines) => model(ID, ...lines);
const composite = (...lines) => `${withField('c C')}\ntype C {\n  ${lines.join('\n  ')}\n}`;
const enumE = 'enum E {\n  X\n  Y\n}';
const cases = {
  'id: String without @map': model('id String @id'),
  'id: list': model('id String[] @id @map("_id")'),
  'id: optional': model('id Int? @id @map("_id")'),
  'id: Json': model('id Json @id @map("_id")'),
  'id: Unsupported': model('id Unsupported("x") @id @map("_id")'),
  'id: composite type': `${model('id C @id @map("_id")')}\ntype C {\n  a String\n}`,
  'id: Decimal': model('id Decimal @id @map("_id")'),
  'id: auto() on plain String': model('id String @id @default(auto()) @map("_id")'),
  'id: auto() on Int': model('id Int @id @default(auto()) @map("_id")'),
  'id: auto() on Bytes @db.ObjectId': model(
    'id Bytes @id @default(auto()) @map("_id") @db.ObjectId',
  ),
  'id: DateTime @updatedAt': model('id DateTime @id @updatedAt @map("_id")'),
  'id: DateTime @default(now()) @updatedAt': model(
    'id DateTime @id @default(now()) @updatedAt @map("_id")',
  ),
  'id: DateTime @db.Date @default(now())': model(
    'id DateTime @id @default(now()) @map("_id") @db.Date',
  ),
  'id: Int @default(now())': model('id Int @id @default(now()) @map("_id")'),
  'id: Int @db.Int': model('id Int @id @map("_id") @db.Int'),
  'id: autoincrement()': model('id Int @id @default(autoincrement()) @map("_id")'),
  'id: enum': `${model('id E @id @map("_id")')}\n${enumE}`,
  'id: ObjectId, ignored, with a unique field': model(`${ID} @ignore`, 'a String @unique'),
  'id: Int, ignored, with a unique field': model(
    'id Int @id @map("_id") @ignore',
    'a String @unique',
  ),
  'id: Int, ignored, alone': model('id Int @id @map("_id") @ignore', 'a String'),
  'id: @@id of two': model('a String', 'b String', '@@id([a, b])'),
  'id: @@id of one': model('a String @map("_id")', '@@id([a])'),
  'id: @@id of one with sort': model('a String @map("_id")', '@@id([a(sort: Desc)])'),
  'id: @@id of one, ObjectId with auto()': model(
    'id String @default(auto()) @map("_id") @db.ObjectId',
    '@@id([id])',
  ),
  'id: @@id of one, not mapped': model('id String', '@@id([id])'),
  'id: @@id of one, optional': model('id String? @map("_id")', '@@id([id])'),
  'id: @@id of one, ignored': model(
    'id String @default(auto()) @map("_id") @db.ObjectId @ignore',
    'a String @unique',
    '@@id([id])',
  ),
  'id: @@id of one with name': model('id String @map("_id")', '@@id([id], name: "key")'),
  'id: @@id of one with map': model('id String @map("_id")', '@@id([id], map: "key")'),
  'id: @@id of a path': `${model('id C @map("_id")', '@@id([id.a])')}\ntype C {\n  a String\n}`,
  'id: @@id of a composite type': `${model('id C @map("_id")', '@@id([id])')}\ntype C {\n  a String\n}`,
  'id: @id and @@id on one field': model('id String @id @map("_id")', '@@id([id])'),
  'id: Json, ignored': model('id Json @id @map("_id") @ignore', 'a String @unique'),
  'id: DateTime @updatedAt, ignored': model(
    'id DateTime @id @updatedAt @map("_id") @ignore',
    'a String @unique',
  ),
  'id: composite type, ignored': `${model('id C @id @map("_id") @ignore', 'a String @unique')}\ntype C {\n  a String\n}`,
  'id: Json with a default': model('id Json @id @default("{}") @map("_id")'),
  'id: ObjectId @updatedAt': model(
    'id String @id @default(auto()) @updatedAt @map("_id") @db.ObjectId',
  ),
  'id: DateTime @db.Timestamp': model('id DateTime @id @map("_id") @db.Timestamp'),
  'id: @@id without brackets': model('id String @map("_id")', '@@id(id)'),
  'id: @@id without brackets, named': model('id String @map("_id")', '@@id(fields: id)'),
  'id: none': model('a String'),
  'id: none, unique': model('a String @unique'),
  '_id on another field': model('id String @id @map("_id")', 'b String @map("_id")'),
  'updatedAt: Int': withField('v Int @updatedAt'),
  'updatedAt: DateTime list': withField('v DateTime[] @updatedAt'),
  'updatedAt: optional with now()': withField('v DateTime? @default(now()) @updatedAt'),
  'default: now() on Int': withField('v Int @default(now())'),
  'default: now() on a list': withField('v DateTime[] @default(now())'),
  'default: auto() off the id': withField('v String @default(auto()) @db.ObjectId'),
  'default: auto() in a composite type': composite('v String @default(auto()) @db.ObjectId'),
  'default: null': withField('v String? @default(null)'),
  'default: autoincrement()': withField('v Int @default(autoincrement())'),
  'default: sequence()': withField('v Int @default(sequence())'),
  'default: uuid() on Int': withField('v Int @default(uuid())'),
  'default: uuid() on a list': withField('v String[] @default(uuid())'),
  'default: cuid() on Int': withField('v Int @default(cuid())'),
  'default: ulid()': withField('v String @default(ulid())'),
  'default: ulid() on Int': withField('v Int @default(ulid())'),
  'default: nanoid(5)': withField('v String @default(nanoid(5))'),
  'default: nanoid() on Int': withField('v Int @default(nanoid())'),
  'default: uuid() on Bytes': withField('v Bytes @default(uuid())'),
  'default: literal list': withField('v String[] @default(["a"])'),
  'default: named value argument': withField('v String @default(value: "a")'),
  'default: on a composite-type field of a composite type': `${withField('c C')}\ntype C {\n  d D @default("{}")\n}\ntype D {\n  a String\n}`,
  'default: on a composite-type field': `${withField('c C @default("{}")')}\ntype C {\n  a String\n}`,
  'default: dbgenerated() on Unsupported': withField(
    'v Unsupported("x")? @default(dbgenerated("x"))',
  ),
  'default: dbgenerated': withField('v String @default(dbgenerated("x"))'),
  'default: on composite now()': composite('v DateTime @default(now())'),
  'Unsupported: list': withField('v Unsupported("x")[]'),
  'Unsupported: required': withField('v Unsupported("x")'),
  'Unsupported: composite list': composite('v Unsupported("x")[]'),
  'Unsupported: @map': withField('v Unsupported("x")? @map("w")'),
  'Unsupported: @unique': withField('v Unsupported("x") @unique'),
  'Unsupported: @@index': withField('v Unsupported("x")?', '@@index([v])'),
  'Unsupported: native type': withField('v Unsupported("x")? @db.String'),
  'Unsupported: @default(now())': withField('v Unsupported("x")? @default(now())'),
  'Unsupported: @updatedAt': withField('v Unsupported("x")? @updatedAt'),
  'Unsupported: no argument': withField('v Unsupported()?'),
  'Unsupported: two arguments': withField('v Unsupported("a", "b")?'),
  'type with arguments': withField('v Vector("x")?'),
  'unknown type': withField('v Polygon'),
  'native: @db.Timestamp': withField('v DateTime @db.Timestamp'),
  'native: @db.ObjectId on Int': withField('v Int @db.ObjectId'),
  'native: on enum': `${withField('v E @db.String')}\n${enumE}`,
  'native: on composite': `${withField('c C @db.Json')}\ntype C {\n  a String\n}`,
  'composite: @map to a leading underscore': composite('v String @map("_v")'),
  'composite: field named _v': composite('_v String'),
  'composite: field named v-w': composite('v-w String'),
  'composite: field named with digits first': composite('1v String'),
  'composite: @unique': composite('v String @unique'),
  'composite: @id': composite('v String @id'),
  'composite: @ignore': composite('v String @ignore'),
  'composite: @updatedAt': composite('v DateTime @updatedAt'),
  'composite: @relation': composite('v String @relation("x")'),
  'composite: @@map': composite('v String', '@@map("w")'),
  'composite: @@ignore': composite('v String', '@@ignore'),
  'composite: @@index': composite('v String', '@@index([v])'),
  'attribute: @shardKey': withField('v String @shardKey'),
  'attribute: @@shardKey': withField('v String', '@@shardKey([v])'),
  'attribute: unknown': withField('v String @nope'),
  'attribute: @relation on a scalar': withField('v String @relation("x")'),
  'attribute: @map on a relation': `${withField('bId String @db.ObjectId', 'b B @relation(fields: [bId], references: [id]) @map("x")')}\nmodel B {\n  ${ID}\n  a A[]\n}`,
  'attribute: @default on a relation': `${withField('bId String @db.ObjectId', 'b B @relation(fields: [bId], references: [id]) @default("x")')}\nmodel B {\n  ${ID}\n  a A[]\n}`,
  'attribute: @@ignore on an enum': `${withField('v E')}\nenum E {\n  X\n  @@ignore\n}`,
  'attribute: @@map on an enum': `${withField('v E')}\nenum E {\n  X\n  @@map("e")\n}`,
  'attribute: @ignore on an enum member': `${withField('v E')}\nenum E {\n  X @ignore\n  Y\n}`,
  'attribute: @@schema': withField('@@schema("x")'),
  'index: @unique(length: 10)': withField('v String @unique(length: 10)'),
  'index: @@index with length': withField('v String', '@@index([v(length: 10)])'),
  'index: @@index with ops': withField('v String', '@@index([v(ops: raw("x"))])'),
  'index: @@index with ops, not raw': withField('v String', '@@index([v(ops: JsonbOps)])'),
  'index: @@index with ops on the attribute': withField('v String', '@@index([v], ops: raw("x"))'),
  'index: @@unique with ops': withField('v String', '@@unique([v(ops: raw("x"))])'),
  'index: @unique with ops': withField('v String @unique(ops: raw("x"))'),
  'index: @@fulltext with ops': withField('v String', '@@fulltext([v(ops: raw("x"))])'),
  'index: @@unique with type BTree': withField('v String', '@@unique([v], type: BTree)'),
  'index: @unique with type BTree': withField('v String @unique(type: BTree)'),
  'index: type BTree beside the same index': withField(
    'v String',
    '@@index([v])',
    '@@index([v], type: BTree, map: "n")',
  ),
  'index: ops beside the same index': withField(
    'v String',
    '@@index([v])',
    '@@index([v(ops: raw("x"))], map: "n")',
  ),
  'index: type BTree inside the list': withField('v String', '@@index([v(type: BTree)])'),
  'index: type Hash inside the list': withField('v String', '@@index([v(type: Hash)])'),
  'index: unknown argument inside the list': withField('v String', '@@index([v(nope: true)])'),
  'index: unknown argument inside the list of @@unique': withField(
    'v String',
    '@@unique([v(nope: true)])',
  ),
  'index: unknown argument inside the list of @@fulltext': withField(
    'v String',
    '@@fulltext([v(nope: true)])',
  ),
  'index: positional argument inside the list': withField('v String', '@@index([v(1)])'),
  'index: sort inside the list of @@fulltext': withField('v String', '@@fulltext([v(sort: Desc)])'),
  'index: @@index without brackets': withField('v String', '@@index(v)'),
  'index: @@index without brackets, sorted': withField('v String', '@@index(v(sort: Desc))'),
  'index: @@index without brackets, named': withField('v String', '@@index(fields: v)'),
  'index: @@index without brackets, a path': `${withField('c C', '@@index(c.a)')}\ntype C {\n  a String\n}`,
  'index: @@unique without brackets': withField('v String', '@@unique(v)'),
  'index: @@fulltext without brackets': withField('v String', '@@fulltext(v)'),
  'index: type Hash': withField('v String', '@@index([v], type: Hash)'),
  'index: type BTree': withField('v String', '@@index([v], type: BTree)'),
  'index: clustered': withField('v String', '@@index([v], clustered: true)'),
  'index: unknown argument': withField('v String', '@@index([v], nope: true)'),
  'index: @@unique with name': withField('v String', 'w String', '@@unique([v, w], name: "n")'),
  'index: @@fulltext with map': withField('v String', '@@fulltext([v], map: "n")'),
  'index: two @@fulltext': withField('v String', 'w String', '@@fulltext([v])', '@@fulltext([w])'),
  'stored name with a dot': withField('v String @map("a.b")'),
  'stored name with a dollar': withField('v String @map("$a")'),
  'stored name twice': withField('v String @map("w")', 'w String'),
  'two models in one collection': `${withField('@@map("t")')}\nmodel B {\n  ${ID}\n  @@map("t")\n}`,
  'two models in one collection, second by its name': `${withField('@@map("B")')}\nmodel B {\n  ${ID}\n}`,
  'view without an id': `${withField('v String')}\nview V {\n  id String @map("_id") @db.ObjectId\n}`,
  'view with @unique': `${withField('v String')}\nview V {\n  id String @unique @map("_id") @db.ObjectId\n}`,
  'relation: @db.String': `${withField('bId String @db.ObjectId', 'b B @relation(fields: [bId], references: [id]) @db.String')}\nmodel B {\n  ${ID}\n  a A[]\n}`,
  'relation: without brackets': `${withField('bId String @db.ObjectId', 'b B @relation(fields: bId, references: id)')}\nmodel B {\n  ${ID}\n  a A[]\n}`,
  'relation: relationMode': `${withField('bId String @db.ObjectId', 'b B @relation(fields: [bId], references: [id], relationMode: "prisma")')}\nmodel B {\n  ${ID}\n  a A[]\n}`,
  'relation: unknown argument': `${withField('bId String @db.ObjectId', 'b B @relation(fields: [bId], references: [id], nope: "x")')}\nmodel B {\n  ${ID}\n  a A[]\n}`,
  'block: policy': `${withField('v String')}\npolicy P {\n  a = "b"\n}`,
  'block: namespace': `${withField('v String')}\nnamespace n {\n}`,
  'block: types': `${withField('v String')}\ntypes {\n  T = String\n}`,
  'relation: @unique': `${withField('bId String @db.ObjectId', 'b B @relation(fields: [bId], references: [id]) @unique')}\nmodel B {\n  ${ID}\n  a A[]\n}`,
  'enum: two members with one stored value': `${withField('v E')}\nenum E {\n  X @map("a")\n  Y @map("a")\n}`,
  'view with @id': `${withField('v String')}\nview V {\n  id String @id @map("_id") @db.ObjectId\n}`,
  'relation: unnamed beside a named one': `${modelNamed('U', ID, 'ps P[]', 'pinned P[] @relation("pin")')}\n${modelNamed('P', ID, 'uId String @db.ObjectId', 'u U @relation(fields: [uId], references: [id])', 'pId String? @db.ObjectId', 'p U? @relation("pin", fields: [pId], references: [id])')}`,
  'relation: the name only on the list side': `${modelNamed('U', ID, 'ps P[] @relation("a")')}\n${modelNamed('P', ID, 'uId String @db.ObjectId', 'u U @relation(fields: [uId], references: [id])')}`,
  'relation: no opposite field': `${modelNamed('U', ID, 'ps P[]')}\n${modelNamed('P', ID, 'v String')}`,
  'relation: a key on neither side': `${modelNamed('U', ID, 'p P?')}\n${modelNamed('P', ID, 'u U?')}`,
  'relation: empty lists on the list side': `${modelNamed('U', ID, 'ps P[] @relation(fields: [], references: [])')}\n${modelNamed('P', ID, 'uId String @db.ObjectId', 'u U @relation(fields: [uId], references: [id])')}`,
  'relation: optional over a required key': `${modelNamed('U', ID, 'ps P[]')}\n${modelNamed('P', ID, 'uId String @db.ObjectId', 'u U? @relation(fields: [uId], references: [id])')}`,
  'relation: optional over an optional key': `${modelNamed('U', ID, 'ps P[]')}\n${modelNamed('P', ID, 'uId String? @db.ObjectId', 'u U? @relation(fields: [uId], references: [id])')}`,
  'relation: required over an optional key': `${modelNamed('U', ID, 'ps P[]')}\n${modelNamed('P', ID, 'uId String? @db.ObjectId', 'u U @relation(fields: [uId], references: [id])')}`,
  'relation: optional over the @id': `${modelNamed('U', ID, 'p P?')}\n${modelNamed('P', 'id String @id @map("_id") @db.ObjectId', 'u U? @relation(fields: [id], references: [id])')}`,
  'relation: optional over the @id, made optional': `${modelNamed('U', ID, 'p P?')}\n${modelNamed('P', 'id String? @id @map("_id") @db.ObjectId', 'u U? @relation(fields: [id], references: [id])')}`,
  'relation: optional over a list': `${modelNamed('U', ID, 'ps P[]')}\n${modelNamed('P', ID, 'uIds String[] @db.ObjectId', 'u U? @relation(fields: [uIds], references: [id])')}`,
  'relation: over a key with @ignore': `${modelNamed('U', ID, 'ps P[]')}\n${modelNamed('P', ID, 'uId String @db.ObjectId @ignore', 'u U @relation(fields: [uId], references: [id])')}`,
  'relation: over a key with @ignore, key side removed': `${modelNamed('U', ID, 'ps P[]')}\n${modelNamed('P', ID, 'uId String @db.ObjectId @ignore')}`,
  'relation: over a key with @ignore, both sides removed': `${modelNamed('U', ID, 'v String')}\n${modelNamed('P', ID, 'uId String @db.ObjectId @ignore')}`,
  'relation: one-to-one key with @unique @ignore': `${modelNamed('U', ID, 'p P?')}\n${modelNamed('P', ID, 'uId String @db.ObjectId @unique @ignore', 'u U @relation(fields: [uId], references: [id])')}`,
  'relation: one-to-one key with @ignore, @unique removed': `${modelNamed('U', ID, 'p P?')}\n${modelNamed('P', ID, 'uId String @db.ObjectId @ignore', 'u U @relation(fields: [uId], references: [id])')}`,
  'relation: to a field with @unique @ignore': `${modelNamed('U', ID, 'k String @unique @ignore', 'ps P[]')}\n${modelNamed('P', ID, 'uk String', 'u U @relation(fields: [uk], references: [k])')}`,
  'relation: to a field with @ignore, @unique removed': `${modelNamed('U', ID, 'k String @ignore', 'ps P[]')}\n${modelNamed('P', ID, 'uk String', 'u U @relation(fields: [uk], references: [k])')}`,
  'relation: to a view': `${modelNamed('U', ID, 'info V?')}\nview V {\n  id String @unique @map("_id") @db.ObjectId\n  u U @relation(fields: [id], references: [id])\n}`,
  'relation: to a view, view removed': modelNamed('U', ID, 'info V?'),
  'relation: self, @ignore on the key side': withField(
    'bId String? @db.ObjectId',
    'b A? @relation("m", fields: [bId], references: [id], onDelete: NoAction, onUpdate: NoAction) @ignore',
    'as A[] @relation("m")',
  ),
  'enum: two members with one stored value, on an index': `${withField('v E', '@@index([v])')}\nenum E {\n  X @map("a")\n  Y @map("a")\n}`,
  'enum: no members': `${withField('v E?')}\nenum E {\n}`,
  'names: a model named like the generator': modelNamed('client', ID),
  'names: a model named like the datasource': modelNamed('db', ID),
  'names: an enum named like the datasource': `${withField('v db')}\nenum db {\n  X\n}`,
  'names: a generator named like the datasource': {
    raw: `generator db {\n  provider = "prisma-client-js"\n}\n${DATASOURCE}${withField('v String')}\n`,
  },
  'composite: field named straße': composite('straße String'),
  'composite: @map to straße': composite('v String @map("straße")'),
  'composite: field named with a non-ASCII digit': composite('v٣ String'),
  'generator: a dotted value for a setting of its own': {
    raw: `generator client {\n  provider = "prisma-client-js"\n  engine = library.default\n}\n${DATASOURCE}${withField('v String')}\n`,
  },
  'datasource: none': { raw: `${withField('v String')}\n` },
  'datasource: no url': {
    raw: `datasource db {\n  provider = "mongodb"\n}\n${withField('v String')}\n`,
  },
  'datasource: another provider': {
    raw: `datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\nmodel A {\n  id Int @id\n}\n`,
  },
  'names: a model named unbound': modelNamed('unbound', ID),
  'names: a model named unbound, renamed': modelNamed('Unbound', ID, '@@map("unbound")'),
  'names: a model named mixin': modelNamed('mixin', ID),
  'names: a model named mixin, renamed': modelNamed('Mixin', ID, '@@map("mixin")'),
  'names: a model named NaN': modelNamed('NaN', ID),
  'names: an enum named mixin': `${withField('v mixin')}\nenum mixin {\n  X\n}`,
  'names: a type named Infinity': `${withField('v Infinity')}\ntype Infinity {\n  a String\n}`,
  'names: a field named NaN': withField('NaN String', '@@index([NaN])'),
  'names: a field named NaN, renamed': withField('nan String @map("NaN")', '@@index([nan])'),
  'names: an enum member named Infinity': `${withField('v E')}\nenum E {\n  Infinity\n}`,
  'names: an enum member named Infinity, renamed': `${withField('v E')}\nenum E {\n  Unlimited @map("Infinity")\n}`,
  'names: a field named true in an index': withField('true Boolean', '@@index([true])'),
  'composite: field that starts with a digit': composite('1v String'),
  'composite: field that starts with a digit, renamed': composite('v1 String'),
  'composite: field that starts with a digit, with @map': composite('2nd String @map("second")'),
  'composite: that field renamed to its stored name': composite('second String'),
  'names: a generator named NaN, after a tab': {
    raw: `generator\tNaN {\n  provider = "prisma-client-js"\n  Infinity = "x"\n}\n${DATASOURCE}${withField('v String')}\n`,
  },
  'enum: a default of a member named true': `${withField('v E @default(true)')}\nenum E {\n  true @map("yes")\n  no\n}`,
  'composite: field named NaN': composite('NaN String'),
  'spaces: a no-break space between the words': withField('v\u00a0String\u00a0@unique'),
  'spaces: an ideographic space': withField('v\u3000String'),
  'stored: a field stored as __proto__': withField('v String @map("__proto__")'),
  'stored: a collection named __proto__': withField('@@map("__proto__")'),
  'relation: self, without NoAction': withField(
    'bId String? @db.ObjectId',
    'b A? @relation("m", fields: [bId], references: [id])',
    'as A[] @relation("m")',
  ),
  'relation: two lists without keys': `${modelNamed('U', ID, 'ps P[]')}\n${modelNamed('P', ID, 'us U[]')}`,
};
async function validate(body, index) {
  const file = `case-${index}.prisma`;
  writeFileSync(
    file,
    typeof body === 'object'
      ? body.raw
      : `generator client {\n  provider = "prisma-client-js"\n  previewFeatures = ["fullTextIndex", "views"]\n}\n${DATASOURCE}${body}\n`,
  );
  try {
    await run('node_modules/.bin/prisma', ['validate', '--schema', file], {
      env: { ...process.env, NO_COLOR: '1' },
    });
    return ['valid'];
  } catch (error) {
    return `${error.stdout}${error.stderr}`
      .split('\n')
      .filter((line) => /^error: /i.test(line) && !/Prisma schema validation/.test(line));
  }
}

(async () => {
  const entries = Object.entries(cases);
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < entries.length) {
      const index = next++;
      results[index] = await validate(entries[index][1], index);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  for (const [index, [name]] of entries.entries()) {
    console.log(`${name}\n  ${results[index].join('\n  ')}`);
  }
})();
