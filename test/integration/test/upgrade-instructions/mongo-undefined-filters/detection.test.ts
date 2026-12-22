import { describe, expect, it } from 'vitest';
import { detectionPatterns } from '../guide-detections';

const GUIDE_PATHS = [
  'upgrade-instructions/pending/mongo-undefined-filters/app/instructions.md',
  'upgrade-instructions/pending/mongo-undefined-filters/extension/instructions.md',
];

function detects(guidePath: string, id: string, content: string): boolean {
  return detectionPatterns(guidePath, id).some((pattern) => pattern.test(content));
}

describe.each(GUIDE_PATHS)('the mongo-undefined-filters detections in %s', (guidePath) => {
  it.each([
    ['a dot-form where', 'db.orm.users.where({ email });'],
    ['a bracket-form where', "db.orm.users['where']({ email });"],
    ['a filter expression', "MongoFieldFilter.eq('status', status);"],
  ])('find %s', (_name, content) => {
    expect(detects(guidePath, 'mongo-undefined-filter-value-is-refused', content)).toBe(true);
  });

  it.each([
    ['a dot-form write', "db.orm.tasks.variant('bug').deleteAll();"],
    ['a bracket-form write', "db.orm.tasks.variant('bug')['deleteAll']();"],
    ['a bracket-form upsert', 'db.orm.carts["upsert"]({ create, update });'],
  ])('find %s', (_name, content) => {
    expect(detects(guidePath, 'mongo-write-with-an-empty-filter-is-refused', content)).toBe(true);
  });
});
