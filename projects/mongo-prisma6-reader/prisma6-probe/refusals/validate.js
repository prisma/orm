const { execFile } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const { promisify } = require('node:util');
const run = promisify(execFile);
const ID = 'id String @id @default(auto()) @map("_id") @db.ObjectId';
const model = (...lines) => `model A {\n  ${lines.join('\n  ')}\n}`;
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
  'id: none': model('a String'),
  'id: none, unique': model('a String @unique'),
  '_id on another field': model('id String @id @map("_id")', 'b String @map("_id")'),
  'updatedAt: Int': withField('v Int @updatedAt'),
  'updatedAt: DateTime list': withField('v DateTime[] @updatedAt'),
  'updatedAt: optional with now()': withField('v DateTime? @default(now()) @updatedAt'),
  'default: now() on Int': withField('v Int @default(now())'),
  'default: now() on a list': withField('v DateTime[] @default(now())'),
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
  'relation: @unique': `${withField('bId String @db.ObjectId', 'b B @relation(fields: [bId], references: [id]) @unique')}\nmodel B {\n  ${ID}\n  a A[]\n}`,
  'enum: two members with one stored value': `${withField('v E')}\nenum E {\n  X @map("a")\n  Y @map("a")\n}`,
  'view with @id': `${withField('v String')}\nview V {\n  id String @id @map("_id") @db.ObjectId\n}`,
};
async function validate(body, index) {
  const file = `case-${index}.prisma`;
  writeFileSync(
    file,
    `generator client {\n  provider = "prisma-client-js"\n  previewFeatures = ["fullTextIndex", "views"]\n}\ndatasource db {\n  provider = "mongodb"\n  url = env("DATABASE_URL")\n}\n${body}\n`,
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
