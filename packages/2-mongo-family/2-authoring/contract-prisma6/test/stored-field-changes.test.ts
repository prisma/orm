import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixturesDir, loadPrisma6Schema } from './support';

describe('the storage hash of a Prisma 6 schema', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(fixturesDir, '.stored-field-changes-'));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function hashOf(name: string, { model = 'Post', title = 'title String' } = {}) {
    const path = join(dir, `${name}.prisma`);
    writeFileSync(
      path,
      `datasource db {
  provider = "mongodb"
  url      = env("DATABASE_URL")
}

model ${model} {
  id String @id @default(auto()) @map("_id") @db.ObjectId
  ${title}

  @@map("posts")
}
`,
    );
    const loaded = await loadPrisma6Schema(path);
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.failure.diagnostics));
    return loaded.value.storage.storageHash;
  }

  it.each([
    ['stored name', 'title String @map("t")'],
    ['name', 'headline String'],
    ['type', 'title Int'],
    ['native type', 'title String @db.ObjectId'],
    ['nullability', 'title String?'],
    ['list setting', 'title String[]'],
  ])('changes with the %s of a field', async (label, title) => {
    expect(await hashOf(label.replace(' ', '-'), { title })).not.toBe(await hashOf('before'));
  });

  it('stays the same when a model that keeps its collection is renamed', async () => {
    expect(await hashOf('renamed', { model: 'Entry' })).toBe(await hashOf('before'));
  });
});
