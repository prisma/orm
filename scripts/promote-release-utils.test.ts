import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  compareVersions,
  formatPromotion,
  PromotionError,
  planPromotion,
  promotionPlan,
  type RegistryState,
  registryStateFrom,
  releaseRootMismatch,
  releaseTagOf,
} from './promote-release-utils.ts';
import { readPublishedManifests } from './release-plan-workspace.ts';

function state(
  versions: readonly string[],
  latest: string | undefined,
  published: Record<string, string> = {},
): RegistryState {
  return { versions, latest, published };
}

function plan(
  packages: readonly { name: string; version: string }[],
  registry: Record<string, RegistryState>,
  rootVersion = '8.1.0',
  allowDowngrade = false,
) {
  return planPromotion({
    rootVersion,
    packages,
    registry: new Map(Object.entries(registry)),
    allowDowngrade,
  });
}

describe('registryStateFrom', () => {
  it('reads versions, the latest tag and publish times', () => {
    const stdout = JSON.stringify({
      versions: ['8.0.1', '8.1.0'],
      'dist-tags': { latest: '8.0.1', next: '8.1.0' },
      time: { created: '2026-01-01T00:00:00.000Z', '8.1.0': '2026-02-01T00:00:00.000Z' },
    });
    assert.deepEqual(registryStateFrom('a', { status: 0, stdout, stderr: '' }), {
      versions: ['8.0.1', '8.1.0'],
      latest: '8.0.1',
      published: { created: '2026-01-01T00:00:00.000Z', '8.1.0': '2026-02-01T00:00:00.000Z' },
    });
  });

  it('reads a single version given as a string, and no dist-tags', () => {
    const stdout = JSON.stringify({ versions: '8.1.0' });
    assert.deepEqual(registryStateFrom('a', { status: 0, stdout, stderr: '' }), {
      versions: ['8.1.0'],
      latest: undefined,
      published: {},
    });
  });

  it('reads a package the registry does not have as empty', () => {
    assert.deepEqual(
      registryStateFrom('a', { status: 1, stdout: '', stderr: 'npm error code E404' }),
      { versions: [], latest: undefined, published: {} },
    );
  });

  it('stops on any other failure', () => {
    assert.throws(
      () => registryStateFrom('a', { status: 1, stdout: '', stderr: 'ETIMEDOUT' }),
      (error: unknown) => error instanceof PromotionError && /Could not read a/.test(error.message),
    );
  });
});

describe('releaseRootMismatch', () => {
  it('accepts release data at the requested version', () => {
    assert.equal(releaseRootMismatch('8.1.0', '8.1.0'), undefined);
  });

  it('names both versions and the tag to check out when they differ', () => {
    assert.match(
      releaseRootMismatch('8.1.0', '8.2.0') ?? '',
      /release 8\.1\.0, not 8\.2\.0.*v8\.2\.0/,
    );
  });
});

describe('compareVersions', () => {
  it('orders versions by Semantic Versioning precedence', () => {
    const ordered = [
      '8.0.0-rc.9',
      '8.0.0-rc.25',
      '8.0.1-dev.40',
      '8.0.1-ea.0',
      '8.0.1-preview.2',
      '8.0.1-rc.0',
      '8.0.1',
      '8.1.0',
      '10.0.0',
    ];
    for (let index = 1; index < ordered.length; index++) {
      const [lower, higher] = [ordered[index - 1] ?? '', ordered[index] ?? ''];
      assert.ok(compareVersions(lower, higher) < 0, higher);
      assert.ok(compareVersions(higher, lower) > 0, higher);
    }
    assert.equal(compareVersions('8.1.0', '8.1.0'), 0);
  });
});

describe('releaseTagOf', () => {
  it('gives latest to every package on the release candidates', () => {
    assert.equal(
      releaseTagOf('8.0.0-rc.26', { name: 'a', version: '8.0.0-rc.26' }, state(['9.0.0'], '9.0.0')),
      'latest',
    );
  });

  it('gives a package below GA its level once it had a GA version published before the release', () => {
    const registry = state(['8.0.1', '9.0.0-preview.0'], '8.0.1', {
      '8.0.1': '2026-01-01T00:00:00.000Z',
      '9.0.0-preview.0': '2026-06-01T00:00:00.000Z',
    });
    assert.equal(
      releaseTagOf('9.0.0', { name: 'a', version: '9.0.0-preview.0' }, registry),
      'preview',
    );
  });

  it('ignores a GA version published after the release, which the publish could not have seen', () => {
    const registry = state(['8.1.0-preview.0', '8.2.0'], '8.2.0', {
      '8.1.0-preview.0': '2026-01-01T00:00:00.000Z',
      '8.2.0': '2026-06-01T00:00:00.000Z',
    });
    assert.equal(
      releaseTagOf('8.1.0', { name: 'a', version: '8.1.0-preview.0' }, registry),
      'latest',
    );
  });

  it('gives latest to a GA package', () => {
    assert.equal(
      releaseTagOf('8.1.0', { name: 'a', version: '8.1.0' }, state(['8.1.0'], '8.0.1')),
      'latest',
    );
  });
});

describe('planPromotion', () => {
  it('moves latest for every package the release put under latest, and leaves a leveled one alone', () => {
    const promotion = plan(
      [
        { name: '@prisma/orm-toolchain', version: '9.1.0' },
        { name: '@prisma/orm-postgres', version: '9.1.0' },
        { name: '@prisma/orm-mongo', version: '9.1.0-rc.0' },
      ],
      {
        '@prisma/orm-toolchain': state(['9.0.0', '9.1.0'], '9.0.0'),
        '@prisma/orm-postgres': state(['9.0.0', '9.1.0'], '9.0.0'),
        '@prisma/orm-mongo': state(['8.0.1', '9.1.0-rc.0'], '8.0.1', {
          '8.0.1': '2026-01-01T00:00:00.000Z',
          '9.1.0-rc.0': '2027-01-01T00:00:00.000Z',
        }),
      },
      '9.1.0',
    );
    assert.deepEqual(promotion, {
      moves: [
        { name: '@prisma/orm-postgres', version: '9.1.0', from: '9.0.0', back: false },
        { name: '@prisma/orm-toolchain', version: '9.1.0', from: '9.0.0', back: false },
      ],
      unchanged: [],
      leveled: [{ name: '@prisma/orm-mongo', version: '9.1.0-rc.0', tag: 'rc' }],
    });
  });

  it('moves nothing on a second run, when latest is already at the release', () => {
    const promotion = plan([{ name: 'a', version: '8.1.0' }], { a: state(['8.1.0'], '8.1.0') });
    assert.deepEqual(promotion, {
      moves: [],
      unchanged: [{ name: 'a', version: '8.1.0' }],
      leveled: [],
    });
  });

  it('moves latest for a package that has none, or only a development build from its first publish', () => {
    const promotion = plan(
      [
        { name: 'a', version: '8.0.0-rc.26' },
        { name: 'b', version: '8.0.0-rc.26' },
      ],
      {
        a: state(['8.0.0-rc.26'], undefined),
        b: state(['8.0.1-dev.3', '8.0.0-rc.26'], '8.0.1-dev.3'),
      },
      '8.0.0-rc.26',
    );
    assert.deepEqual(promotion.moves, [
      { name: 'a', version: '8.0.0-rc.26', from: undefined, back: false },
      { name: 'b', version: '8.0.0-rc.26', from: '8.0.1-dev.3', back: false },
    ]);
  });

  it('refuses to move latest back to an older release', () => {
    assert.throws(
      () =>
        plan(
          [{ name: 'a', version: '8.0.0-rc.24' }],
          { a: state(['8.0.0-rc.24', '8.0.0-rc.25'], '8.0.0-rc.25') },
          '8.0.0-rc.24',
        ),
      (error: unknown) =>
        error instanceof PromotionError &&
        error.message.includes('  a: 8.0.0-rc.25 -> 8.0.0-rc.24') &&
        error.message.includes('allow-downgrade'),
    );
  });

  it('moves latest back when the downgrade is allowed, and marks the move', () => {
    const promotion = plan(
      [{ name: 'a', version: '8.0.0-rc.24' }],
      { a: state(['8.0.0-rc.24', '8.0.0-rc.25'], '8.0.0-rc.25') },
      '8.0.0-rc.24',
      true,
    );
    assert.deepEqual(promotion.moves, [
      { name: 'a', version: '8.0.0-rc.24', from: '8.0.0-rc.25', back: true },
    ]);
  });

  it('refuses, naming each package missing at its version, so nothing moves', () => {
    assert.throws(
      () =>
        plan(
          [
            { name: 'a', version: '8.1.0' },
            { name: 'b', version: '8.1.0' },
            { name: 'c', version: '8.1.0' },
          ],
          { a: state(['8.1.0'], '8.0.1'), b: state(['8.0.1'], '8.0.1') },
        ),
      (error: unknown) =>
        error instanceof PromotionError &&
        error.message.includes('  b@8.1.0') &&
        error.message.includes('  c@8.1.0') &&
        !error.message.includes('  a@') &&
        /catching up: wait a few minutes/.test(error.message),
    );
  });
});

describe('formatPromotion and promotionPlan', () => {
  const promotion = {
    moves: [
      { name: 'b', version: '8.1.0', from: '8.0.1', back: false },
      { name: 'd', version: '8.0.1', from: '8.1.0', back: true },
    ],
    unchanged: [{ name: 'a', version: '8.1.0' }],
    leveled: [{ name: 'c', version: '8.1.0-preview.1', tag: 'preview' }],
  };

  it('prints each package, and says when a move goes back', () => {
    assert.equal(
      formatPromotion(promotion),
      [
        'b: latest moves 8.0.1 -> 8.1.0',
        'd: latest moves back 8.1.0 -> 8.0.1',
        'a: latest is already 8.1.0',
        'c: 8.1.0-preview.1 is under preview; latest stays',
        "2 to move, 1 already there, 1 under a level's tag.",
      ].join('\n'),
    );
  });

  it('hands the promote job every package the release put under latest, and no leveled one', () => {
    assert.deepEqual(promotionPlan('8.1.0', promotion), {
      version: '8.1.0',
      packages: [
        { name: 'a', version: '8.1.0' },
        { name: 'b', version: '8.1.0' },
        { name: 'd', version: '8.0.1' },
      ],
    });
  });

  it('moves the toolchain last, whatever the other names are', () => {
    const names = ['@prisma/orm-toolchain', '@prisma/orm-vite', '@prisma/orm-cache'];
    const moves = names.map((name) => ({ name, version: '8.1.0', from: '8.0.1', back: false }));
    const { packages } = promotionPlan('8.1.0', { moves, unchanged: [], leveled: [] });
    assert.deepEqual(
      packages.map(({ name }) => name),
      ['@prisma/orm-cache', '@prisma/orm-vite', '@prisma/orm-toolchain'],
    );
  });

  it('has the toolchain last among the packages this repository publishes', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const moves = [...readPublishedManifests(root).values()].map(({ name, version }) => ({
      name,
      version,
      from: undefined,
      back: false,
    }));
    const { packages } = promotionPlan('8.1.0', { moves, unchanged: [], leveled: [] });
    assert.equal(packages.at(-1)?.name, '@prisma/orm-toolchain');
  });
});
