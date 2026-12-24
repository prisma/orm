const { execFileSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const ID = 'id String @id @default(auto()) @map("_id") @db.ObjectId';
const cases = {
  'a relation to an ignored field without @unique': '@ignore',
  'a relation to an ignored field with @unique': '@unique @ignore',
};
for (const [name, attributes] of Object.entries(cases)) {
  writeFileSync(
    'case.prisma',
    `datasource db {\n  provider = "mongodb"\n  url = env("DATABASE_URL")\n}\nmodel Post {\n  ${ID}\n  key String ${attributes}\n  legacies Legacy[] @ignore\n}\nmodel Legacy {\n  ${ID}\n  postKey String\n  post Post @relation(fields: [postKey], references: [key]) @ignore\n}\n`,
  );
  try {
    execFileSync('node_modules/.bin/prisma', ['validate', '--schema', 'case.prisma'], {
      env: { ...process.env, NO_COLOR: '1' },
      encoding: 'utf8',
      stdio: 'pipe',
    });
    console.log(`${name}: valid`);
  } catch (e) {
    const errors = `${e.stdout}${e.stderr}`.split('\n').filter((line) => /^error: /i.test(line));
    console.log(`${name}: ${errors.join(' ')}`);
  }
}
