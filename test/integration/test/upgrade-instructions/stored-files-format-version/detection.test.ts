import { describe, expect, it } from 'vitest';
import { detectionPatterns } from '../guide-detections';
import { fixtureTree, GUIDE_PATHS } from './test-helpers';

describe.each(Object.entries(GUIDE_PATHS))('the %s guide detection', (_audience, guide) => {
  const patterns = detectionPatterns(guide, 'stored-files-format-version');
  const detects = (content: string) => patterns.some((pattern) => pattern.test(content));
  const before = fixtureTree('before');
  const after = fixtureTree('after');

  it('finds every stored file the script rewrites', () => {
    const rewritten = Object.keys(after).filter((file) => after[file] !== before[file]);
    expect(rewritten.length).toBeGreaterThan(0);
    expect(rewritten.filter((file) => !detects(before[file] ?? ''))).toEqual([]);
  });

  it('finds nothing after the script', () => {
    expect(
      Object.keys(after).filter((file) => file.endsWith('.json') && detects(after[file] ?? '')),
    ).toEqual(['app/docs/migration.json']);
  });
});
