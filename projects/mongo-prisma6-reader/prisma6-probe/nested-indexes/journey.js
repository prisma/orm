// Runs Prisma 6 `db push` with journey.prisma, a copy of prisma6-nested-indexes.prisma from the CLI journey tests, and prints the indexes MongoDB then has.
const { execSync } = require('node:child_process');
const { readFileSync, writeFileSync } = require('node:fs');
const { MongoClient } = require('mongodb');

const DATABASE_URL = 'mongodb://127.0.0.1:27017/journey?directConnection=true';

(async () => {
  const schema = readFileSync('journey.prisma', 'utf8');
  writeFileSync(
    'j.prisma',
    `generator client {
  provider        = "prisma-client-js"
  previewFeatures = ["fullTextIndex"]
}
${schema}`,
  );
  execSync('./node_modules/.bin/prisma db push --skip-generate --schema j.prisma', {
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL },
  });
  const client = await MongoClient.connect(DATABASE_URL);
  for (const index of await client.db().collection('Shop').indexes()) {
    console.log(JSON.stringify(index));
  }
  await client.close();
})();
