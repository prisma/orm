import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { guideChange, patternsOf } from '../guide-detections';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../../../..');

const FRAGMENT = 'upgrade-instructions/pending/postgres-create-index-postcheck-checks-ordering';
const CHANGE_ID = 'postgres-postcheck-create-index-ordering';

const fixture = (name: string) => readFileSync(join(here, 'fixtures', name), 'utf-8');

const writtenNow = [
  fixture('written-now.ops.json'),
  readFileSync(
    join(repoRoot, 'test/integration/test/planner-golden/fixtures/postgres/planned.golden.json'),
    'utf-8',
  ),
  ...['prisma-8-demo', 'prisma-8-postgis-demo'].flatMap((example) => {
    const root = join(repoRoot, 'examples', example, 'migrations/app');
    return readdirSync(root).map((migration) =>
      readFileSync(join(root, migration, 'ops.json'), 'utf-8'),
    );
  }),
];

describe.each(['app', 'extension'])('%s detection of the createIndex postcheck', (audience) => {
  const patterns = patternsOf(guideChange(`${FRAGMENT}/${audience}/instructions.md`, CHANGE_ID));

  it('finds the check an earlier release wrote', () => {
    expect(patterns.map((pattern) => pattern.test(fixture('written-before.ops.json')))).toEqual(
      patterns.map(() => true),
    );
  });

  it('skips every ops.json this release writes', () => {
    expect(
      writtenNow.filter((content) => patterns.some((pattern) => pattern.test(content))),
    ).toEqual([]);
  });
});
