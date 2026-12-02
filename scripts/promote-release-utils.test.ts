import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatPromotion,
  type PlannedTag,
  PromotionError,
  planPromotion,
  type RegistryState,
} from './promote-release-utils.ts';

const plan: Record<string, PlannedTag> = {
  '@prisma/orm-toolchain': { version: '8.1.0', tag: 'latest' },
  '@prisma/orm-postgres': { version: '8.1.0', tag: 'latest' },
  '@prisma/orm-mongo': { version: '8.1.0-preview.1', tag: 'preview' },
};

function registry(entries: Record<string, RegistryState>): Map<string, RegistryState> {
  return new Map(Object.entries(entries));
}

describe('planPromotion', () => {
  it('moves latest for every package the plan gives latest, and leaves a leveled package alone', () => {
    const promotion = planPromotion(
      plan,
      registry({
        '@prisma/orm-toolchain': { versions: ['8.0.1', '8.1.0'], latest: '8.0.1' },
        '@prisma/orm-postgres': { versions: ['8.0.1', '8.1.0'], latest: '8.0.1' },
        '@prisma/orm-mongo': { versions: ['8.0.1', '8.1.0-preview.1'], latest: '8.0.1' },
      }),
    );
    assert.deepEqual(promotion, {
      moves: [
        { name: '@prisma/orm-postgres', version: '8.1.0', from: '8.0.1' },
        { name: '@prisma/orm-toolchain', version: '8.1.0', from: '8.0.1' },
      ],
      unchanged: [],
      leveled: [{ name: '@prisma/orm-mongo', version: '8.1.0-preview.1', tag: 'preview' }],
    });
  });

  it('moves nothing on a second run, when latest is already at the release', () => {
    const promotion = planPromotion(
      plan,
      registry({
        '@prisma/orm-toolchain': { versions: ['8.1.0'], latest: '8.1.0' },
        '@prisma/orm-postgres': { versions: ['8.1.0'], latest: '8.1.0' },
        '@prisma/orm-mongo': { versions: ['8.1.0-preview.1'], latest: '8.0.1' },
      }),
    );
    assert.deepEqual(
      { moves: promotion.moves, unchanged: promotion.unchanged.map(({ name }) => name) },
      { moves: [], unchanged: ['@prisma/orm-postgres', '@prisma/orm-toolchain'] },
    );
  });

  it('moves latest for a package that has none yet', () => {
    const promotion = planPromotion(
      { '@prisma/orm-toolchain': { version: '8.0.0-rc.26', tag: 'latest' } },
      registry({ '@prisma/orm-toolchain': { versions: ['8.0.0-rc.26'], latest: undefined } }),
    );
    assert.deepEqual(promotion.moves, [
      { name: '@prisma/orm-toolchain', version: '8.0.0-rc.26', from: undefined },
    ]);
  });

  it('refuses, naming each package missing at its version, so nothing moves', () => {
    assert.throws(
      () =>
        planPromotion(
          plan,
          registry({
            '@prisma/orm-toolchain': { versions: ['8.1.0'], latest: '8.0.1' },
            '@prisma/orm-postgres': { versions: ['8.0.1'], latest: '8.0.1' },
          }),
        ),
      (error: unknown) =>
        error instanceof PromotionError &&
        error.message.includes('  @prisma/orm-postgres@8.1.0') &&
        error.message.includes('  @prisma/orm-mongo@8.1.0-preview.1') &&
        !error.message.includes('orm-toolchain'),
    );
  });
});

describe('formatPromotion', () => {
  it('prints each package, and says a dry run would move', () => {
    const text = formatPromotion(
      {
        moves: [{ name: '@prisma/orm-toolchain', version: '8.1.0', from: '8.0.1' }],
        unchanged: [{ name: '@prisma/orm-postgres', version: '8.1.0' }],
        leveled: [{ name: '@prisma/orm-mongo', version: '8.1.0-preview.1', tag: 'preview' }],
      },
      true,
    );
    assert.equal(
      text,
      [
        '@prisma/orm-toolchain: latest would move 8.0.1 -> 8.1.0',
        '@prisma/orm-postgres: latest is already 8.1.0',
        '@prisma/orm-mongo: 8.1.0-preview.1 is under preview; latest stays',
        "1 to move, 1 already there, 1 under a level's tag.",
      ].join('\n'),
    );
  });
});
