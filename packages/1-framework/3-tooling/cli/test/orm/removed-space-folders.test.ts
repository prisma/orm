import { describe, expect, it } from 'vitest';
import { removedSpaceFolderBlocks } from '../../src/orm/removed-space-folders';

const folder = (spaceId: string) => ({ spaceId, path: `/app/migrations/${spaceId}` });
const texts = (blocks: readonly unknown[]) =>
  blocks.map((block) => Reflect.get(Object(block), 'text'));

describe('removedSpaceFolderBlocks', () => {
  it('says the package of a still configured extension no longer keeps its own migrations', () => {
    expect(
      texts(
        removedSpaceFolderBlocks(
          [folder('citext'), folder('pgvector'), folder('audit')],
          '/app',
          new Set(['citext', 'pgvector']),
        ),
      ),
    ).toEqual([
      'Removed migrations/citext, migrations/pgvector, which `{bin} contract emit` wrote for extensions "citext", "pgvector". Their packages no longer keep their own migrations, so the folders are not needed. Commit the deletion. Keep migrations/snapshots/: databases still record them until their next migration.',
      'Removed migrations/audit, which `{bin} contract emit` wrote for extension "audit". That extension is no longer in `extensions`. Commit the deletion. Keep migrations/snapshots/: databases still record the extension until their next migration.',
    ]);
  });
});
