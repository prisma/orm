import { describe, expect, it } from 'vitest';
import { detectionPatterns } from '../guide-detections';

const GUIDES = [
  'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md',
  'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md',
];

describe.each(GUIDES)('the update-all-explicit-type-argument detection in %s', (guide) => {
  const matches = (content: string) =>
    detectionPatterns(guide, 'update-all-explicit-type-argument').some((pattern) =>
      pattern.test(content),
    );

  it('matches updateAll and updateAndCount called with a type argument', () => {
    expect([
      matches('await drafts.updateAll<typeof drafts>({ draft: false });'),
      matches('await drafts\n  .updateAll\n  <typeof drafts>({ draft: false });'),
      matches('const n = await drafts?.updateAndCount<typeof drafts>({ draft: false });'),
    ]).toEqual([true, true, true]);
  });

  it('does not match a call without a type argument, or another method', () => {
    expect([
      matches('await drafts.updateAll({ draft: false });'),
      matches('await drafts.updateAndCount((p) => ({ views: p.views }));'),
      matches('await drafts.update<typeof drafts>({ draft: false });'),
    ]).toEqual([false, false, false]);
  });
});
