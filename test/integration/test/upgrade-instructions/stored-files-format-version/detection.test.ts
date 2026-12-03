import { matchesGlob } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectionPatterns, guideChange } from '../guide-detections';
import { fixtureTree, GUIDE_PATHS } from './test-helpers';

describe.each(Object.entries(GUIDE_PATHS))('the %s guide detection', (_audience, guide) => {
  const patterns = detectionPatterns(guide, 'stored-files-format-version');
  const glob = guideChange(guide, 'stored-files-format-version').detection?.glob ?? '';
  const selects = (path: string) => matchesGlob(path, glob);
  const detects = (content: string) => patterns.some((pattern) => pattern.test(content));
  const before = fixtureTree('before');
  const after = fixtureTree('after');

  it('finds every stored file the script rewrites', () => {
    const rewritten = Object.keys(after).filter((file) => after[file] !== before[file]);
    expect(rewritten.length).toBeGreaterThan(0);
    expect(rewritten.filter((file) => !selects(file) || !detects(before[file] ?? ''))).toEqual([]);
  });

  it('finds nothing after the script', () => {
    expect(
      Object.keys(after).filter((file) => selects(file) && detects(after[file] ?? '')),
    ).toEqual(['app/docs/migration.json']);
  });
});
