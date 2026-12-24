const { execSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const { MongoClient } = require('mongodb');

const DATABASE_URL = 'mongodb://127.0.0.1:27017/r6?directConnection=true';

const head = (features) => `generator client {
  provider        = "prisma-client-js"
  previewFeatures = [${features}]
}
datasource db {
  provider = "mongodb"
  url      = env("DATABASE_URL")
}
type Geo {
  lat Float
  lng Float @map("longitude")
}
type Address {
  city   String
  street String? @map("street_name")
  geo    Geo
}
type Item {
  sku  String
  note String?
}
`;
const model = (attribute, id = '@id') => `model Shop {
  id      String   @default(auto()) @map("_id") @db.ObjectId ${id}
  name    String
  address Address  @map("addr")
  second  Address?
  items   Item[]
  ${attribute}
}
`;
const cases = [
  '@@index([address.city])',
  '@@index([address.city(sort: Desc), name])',
  '@@index([address.street])',
  '@@index([address.geo.lng])',
  '@@index([address.geo])',
  '@@index([address])',
  '@@index([second.city])',
  '@@index([items.sku])',
  '@@index([items.sku, items.note])',
  '@@index([address.city], map: "mine")',
  '@@index([address.city], name: "mine")',
  '@@unique([address.city])',
  '@@unique([address.city], map: "mine")',
  '@@unique([address.city], name: "byCity", map: "mine")',
  '@@unique([address.city, name])',
  '@@unique([second.city])',
  '@@unique([items.sku])',
  '@@fulltext([address.city])',
  '@@fulltext([items.note, name])',
  '@@index([address.missing])',
  '@@index([name.city])',
  '@@index([address.city, address.city])',
  '@@index([address.city])\n  @@index([address.city])',
  '@@index([id])',
  '@@index([id(sort: Desc)])',
  '@@unique([id])',
  '@@index([id, name])',
];
const run = (command) => {
  try {
    return {
      ok: true,
      text: execSync(command, {
        encoding: 'utf8',
        stdio: 'pipe',
        env: { ...process.env, NO_COLOR: '1', DATABASE_URL },
      }),
    };
  } catch (e) {
    return { ok: false, text: `${e.stdout}${e.stderr}` };
  }
};
const firstError = (text) =>
  text
    .split('\n')
    .filter((l) => /^(error|Error)/.test(l) && !/schema validation|Error code/.test(l))
    .slice(0, 2)
    .join(' | ')
    .slice(0, 260);

(async () => {
  const client = await MongoClient.connect(DATABASE_URL);
  for (const attribute of [...cases, '@unique on the id']) {
    const onId = attribute === '@unique on the id';
    writeFileSync(
      's.prisma',
      head(attribute.includes('fulltext') ? '"fullTextIndex"' : '') +
        model(onId ? '' : attribute, onId ? '@id @unique' : '@id'),
    );
    await client.db().dropDatabase();
    const label = attribute.replace(/\n\s*/g, ' ');
    const validated = run('./node_modules/.bin/prisma validate --schema s.prisma');
    if (!validated.ok) {
      console.log(`${label}\n    validate: ${firstError(validated.text)}`);
      continue;
    }
    const pushed = run('./node_modules/.bin/prisma db push --skip-generate --schema s.prisma');
    const indexes = (await client.db().collection('Shop').indexes()).filter(
      (i) => i.name !== '_id_',
    );
    console.log(
      `${label}\n    ${pushed.ok ? '' : `push: ${firstError(pushed.text)} `}${JSON.stringify(indexes)}`,
    );
  }
  await client.close();
})();
