import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import semver from 'semver';
import {
  assertCanonicalBase,
  composeDevVersion,
  computeNextMinor,
  computeNextReleaseVersion,
  latestDevVersionOf,
  planDispatchPublish,
  planPushPublish,
} from './determine-version-utils.ts';

describe('computeNextMinor', () => {
  it('advances 0.7.0 to 0.8.0', () => {
    assert.equal(computeNextMinor('0.7.0'), '0.8.0');
  });

  it('zeros the patch component', () => {
    assert.equal(computeNextMinor('1.2.5'), '1.3.0');
  });

  it('ignores pre-release suffixes on the input', () => {
    assert.equal(computeNextMinor('0.7.0-dev.5'), '0.8.0');
  });
});

describe('computeNextReleaseVersion', () => {
  it('advances an rc base to the next rc', () => {
    assert.equal(computeNextReleaseVersion('8.0.0-rc.1'), '8.0.0-rc.2');
  });

  it('advances a multi-digit rc counter', () => {
    assert.equal(computeNextReleaseVersion('8.0.0-rc.9'), '8.0.0-rc.10');
    assert.equal(computeNextReleaseVersion('8.0.0-rc.41'), '8.0.0-rc.42');
  });

  it('transitions a pre-8 stable base onto the v8 rc line', () => {
    assert.equal(computeNextReleaseVersion('0.17.0'), '8.0.0-rc.1');
    assert.equal(computeNextReleaseVersion('0.18.0'), '8.0.0-rc.1');
  });

  it('advances a stable 8.x base to the next minor', () => {
    assert.equal(computeNextReleaseVersion('8.0.1'), '8.1.0');
    assert.equal(computeNextReleaseVersion('8.1.0'), '8.2.0');
  });

  it('refuses 8.0.0, since release 8.0 is cut as 8.0.1', () => {
    assert.throws(() => computeNextReleaseVersion('8.0.0'), /8\.0\.1/);
  });

  it('rejects a non-canonical base', () => {
    assert.throws(() => computeNextReleaseVersion('8.0.0-dev.1'), /not canonical/);
  });
});

describe('composeDevVersion', () => {
  it('starts at dev.1 when no dev build exists yet', () => {
    assert.deepEqual(composeDevVersion('0.17.0', undefined), {
      version: '0.17.0-dev.1',
      tag: 'dev',
    });
  });

  it('increments the counter when the latest dev build shares the base', () => {
    assert.deepEqual(composeDevVersion('0.17.0', '0.17.0-dev.4'), {
      version: '0.17.0-dev.5',
      tag: 'dev',
    });
  });

  it('resets the counter when the base moved on', () => {
    assert.deepEqual(composeDevVersion('0.18.0', '0.17.0-dev.9'), {
      version: '0.18.0-dev.1',
      tag: 'dev',
    });
  });

  it('numbers a development build on the release candidates as release 8.0, 8.0.1-dev.N, starting at 1', () => {
    assert.deepEqual(composeDevVersion('8.0.0-rc.25', undefined), {
      version: '8.0.1-dev.1',
      tag: 'dev',
    });
    assert.deepEqual(composeDevVersion('8.0.0-rc.25', '8.0.0-rc.25-dev.25'), {
      version: '8.0.1-dev.1',
      tag: 'dev',
    });
  });

  it('continues the counter within the release candidates, across a new release candidate', () => {
    assert.deepEqual(composeDevVersion('8.0.0-rc.25', '8.0.1-dev.3'), {
      version: '8.0.1-dev.4',
      tag: 'dev',
    });
    assert.deepEqual(composeDevVersion('8.0.0-rc.26', '8.0.1-dev.4'), {
      version: '8.0.1-dev.5',
      tag: 'dev',
    });
  });

  it('numbers a development build after release 8.0 as release 8.1, starting at 1', () => {
    assert.deepEqual(composeDevVersion('8.0.1', '8.0.1-dev.40'), {
      version: '8.1.0-dev.1',
      tag: 'dev',
    });
    assert.deepEqual(composeDevVersion('8.0.1', '8.1.0-dev.2'), {
      version: '8.1.0-dev.3',
      tag: 'dev',
    });
  });

  it('numbers a development build after release 8.1 as release 8.2, starting at 1', () => {
    assert.deepEqual(composeDevVersion('8.1.0', '8.1.0-dev.7'), {
      version: '8.2.0-dev.1',
      tag: 'dev',
    });
    assert.deepEqual(composeDevVersion('8.1.0', '8.2.0-dev.7'), {
      version: '8.2.0-dev.8',
      tag: 'dev',
    });
  });

  it('starts at 1 when the dev tag holds a development build of a package version, not of a release', () => {
    assert.deepEqual(composeDevVersion('8.0.1', '8.1.0-ea.0-dev.4'), {
      version: '8.1.0-dev.1',
      tag: 'dev',
    });
  });

  it('stops on a development build with an unknown suffix, naming it', () => {
    assert.throws(
      () => composeDevVersion('8.1.0', '8.1.0-beta.1-dev.2'),
      /"8\.1\.0-beta\.1-dev\.2"/,
    );
  });

  it('resets the counter across the stable-to-rc transition', () => {
    assert.deepEqual(composeDevVersion('8.0.0-rc.1', '0.17.0-dev.12'), {
      version: '8.0.1-dev.1',
      tag: 'dev',
    });
  });
});

describe('a development build and the ranges users write', () => {
  const RELEASES = ['8.0.1', '8.1.0', '8.2.0'];
  const rangesOn = (root: string): string[] => [
    `^${root}`,
    `~${root}`,
    ...['ea', 'preview', 'rc'].flatMap((level) => [`~${root}-${level}.0`, `^${root}-${level}.0`]),
  ];
  const RANGES = ['^8.0.0-rc.25', '~8.0.0-rc.25', '^8.0.0-rc.1', ...RELEASES.flatMap(rangesOn)];
  const BASES = ['8.0.0-rc.1', '8.0.0-rc.25', '8.0.0-rc.26', '8.0.1', '8.1.0'];
  const devBuilds = BASES.flatMap((base) =>
    [undefined, '8.0.1-dev.98', '8.1.0-dev.98', '8.2.0-dev.98'].map(
      (latest) => composeDevVersion(base, latest).version,
    ),
  );

  it('a range on a published development build of today accepts it, so the check below can fail', () => {
    assert.equal(semver.satisfies('8.0.0-rc.9-dev.13', '^8.0.0-rc.25'), true);
    assert.equal(semver.satisfies('8.1.0-ea.0-dev.4', '~8.1.0-ea.0'), true);
  });

  for (const range of RANGES) {
    it(`${range} accepts no development build`, () => {
      assert.deepEqual(
        devBuilds.filter((version) => semver.satisfies(version, range)),
        [],
      );
    });
  }

  it('sorts every development build above the root version it is built from', () => {
    for (const base of BASES) {
      assert.equal(semver.gt(composeDevVersion(base, undefined).version, base), true, base);
    }
  });
});

describe('development builds over a sequence of releases', () => {
  const ROOTS = ['8.0.0-rc.25', '8.0.0-rc.26', '8.0.1', '8.1.0', '8.2.0'];
  const BUILDS_PER_ROOT = 3;

  /** Every development build pushed in order, each fed the previous one as the dev tag's version. */
  function publishedInOrder(latest: string | undefined): string[] {
    const published: string[] = [];
    let tag = latest;
    for (const root of ROOTS) {
      for (let build = 0; build < BUILDS_PER_ROOT; build++) {
        tag = composeDevVersion(root, tag).version;
        published.push(tag);
      }
    }
    return published;
  }

  const repeated = (versions: readonly string[]) =>
    versions.filter((version, index) => versions.indexOf(version) !== index);

  it('the old form, a package that keeps its version with a counter that starts again for each root version, repeats a version, so the checks below can fail', () => {
    const oldForm = ROOTS.flatMap(() =>
      Array.from({ length: BUILDS_PER_ROOT }, (_, index) => `0.1.0-dev.${index + 1}`),
    );
    assert.notDeepEqual(repeated(oldForm), []);
  });

  for (const latest of [undefined, '8.0.0-rc.25-dev.25']) {
    it(`never repeats a version and each sorts above the one before, from a dev tag of ${latest ?? 'nothing'}`, () => {
      const published = publishedInOrder(latest);
      assert.equal(published.length, ROOTS.length * BUILDS_PER_ROOT);
      assert.deepEqual(repeated(published), []);
      for (let index = 1; index < published.length; index++) {
        const [before, after] = [published[index - 1] ?? '', published[index] ?? ''];
        assert.equal(semver.gt(after, before), true, `${after} after ${before}`);
      }
    });
  }
});

describe('planPushPublish', () => {
  it('plans a dev-only publish when the root version is unchanged', () => {
    assert.deepEqual(
      planPushPublish('8.0.0-rc.7', { available: true, version: '8.0.0-rc.7' }, '8.0.1-dev.3'),
      { version: '8.0.1-dev.4', tag: 'dev', release: false },
    );
  });

  it('plans a release under next, never latest, plus a dev follow-up when the root version changed', () => {
    assert.deepEqual(
      planPushPublish('8.0.0-rc.7', { available: true, version: '8.0.0-rc.6' }, '8.0.0-rc.6-dev.1'),
      { version: '8.0.0-rc.7', tag: 'next', release: true, devVersion: '8.0.1-dev.1' },
    );
  });

  it('continues the dev counter in the follow-up across a new release candidate', () => {
    assert.deepEqual(
      planPushPublish('8.0.0-rc.7', { available: true, version: '8.0.0-rc.6' }, '8.0.1-dev.2'),
      { version: '8.0.0-rc.7', tag: 'next', release: true, devVersion: '8.0.1-dev.3' },
    );
  });

  it('falls back to the dev path when the previous version is unreadable', () => {
    assert.deepEqual(planPushPublish('8.0.0-rc.7', { available: false }, undefined), {
      version: '8.0.1-dev.1',
      tag: 'dev',
      release: false,
    });
  });

  it('plans a stable release with its dev follow-up, numbered as the release after it', () => {
    assert.deepEqual(
      planPushPublish('8.1.0', { available: true, version: '8.0.1' }, '8.1.0-dev.5'),
      { version: '8.1.0', tag: 'next', release: true, devVersion: '8.2.0-dev.1' },
    );
  });

  it('plans release 8.0 as 8.0.1 after the release candidates, its dev follow-up numbered as release 8.1', () => {
    assert.deepEqual(
      planPushPublish('8.0.1', { available: true, version: '8.0.0-rc.35' }, '8.0.1-dev.4'),
      { version: '8.0.1', tag: 'next', release: true, devVersion: '8.1.0-dev.1' },
    );
  });
});

describe('planDispatchPublish', () => {
  it('plans a release with a dev follow-up for a real next dispatch, the recovery path', () => {
    assert.deepEqual(planDispatchPublish('8.0.0-rc.7', 'next', false, '8.0.0-rc.6-dev.1'), {
      version: '8.0.0-rc.7',
      tag: 'next',
      release: true,
      devVersion: '8.0.1-dev.1',
    });
  });

  it('continues the dev counter when dev is already on the upcoming release', () => {
    assert.deepEqual(planDispatchPublish('8.0.0-rc.7', 'next', false, '8.0.1-dev.2'), {
      version: '8.0.0-rc.7',
      tag: 'next',
      release: true,
      devVersion: '8.0.1-dev.3',
    });
  });

  it('plans a release with no dev follow-up for a dry run', () => {
    assert.deepEqual(planDispatchPublish('8.0.0-rc.7', 'next', true, '8.0.0-rc.6-dev.1'), {
      version: '8.0.0-rc.7',
      tag: 'next',
      release: true,
    });
  });

  it('plans no release and no dev follow-up for another tag', () => {
    assert.deepEqual(planDispatchPublish('8.0.0-rc.7', 'beta', false, '8.0.0-rc.6-dev.1'), {
      version: '8.0.0-rc.7',
      tag: 'beta',
      release: false,
    });
  });

  it('refuses latest, which only the promotion workflow moves', () => {
    for (const isDryRun of [false, true]) {
      assert.throws(
        () => planDispatchPublish('8.0.0-rc.7', 'latest', isDryRun, undefined),
        /never moves the latest dist-tag.*dist-tag=next.*promote-version=8\.0\.0-rc\.7/,
      );
    }
  });
});

describe('assertCanonicalBase', () => {
  it('accepts a clean release', () => {
    assert.doesNotThrow(() => assertCanonicalBase('0.7.0'));
    assert.doesNotThrow(() => assertCanonicalBase('1.2.3'));
    assert.doesNotThrow(() => assertCanonicalBase('8.0.1'));
    assert.doesNotThrow(() => assertCanonicalBase('8.1.0'));
  });

  it('refuses a Prisma 8 version that is not a root version, saying why', () => {
    assert.throws(() => assertCanonicalBase('8.0.0'), /release 8\.0 is cut as 8\.0\.1/);
    assert.throws(() => assertCanonicalBase('8.0.2'), /8\.0\.1/);
    assert.throws(() => assertCanonicalBase('8.1.1'), /8\.1\.0/);
  });

  it('accepts an rc base', () => {
    assert.doesNotThrow(() => assertCanonicalBase('8.0.0-rc.1'));
    assert.doesNotThrow(() => assertCanonicalBase('8.0.0-rc.42'));
  });

  it('rejects a dev suffix', () => {
    assert.throws(() => assertCanonicalBase('0.7.0-dev.1'), /not canonical/);
    assert.throws(() => assertCanonicalBase('8.0.0-rc.1-dev.2'), /not canonical/);
  });

  it('rejects non-rc pre-release suffixes', () => {
    assert.throws(() => assertCanonicalBase('8.0.0-beta.1'), /not canonical/);
    assert.throws(() => assertCanonicalBase('8.0.0-rc'), /not canonical/);
    assert.throws(() => assertCanonicalBase('8.0.0-rc.'), /not canonical/);
  });

  it('rejects rc bases outside the 8.0.0 line', () => {
    assert.throws(() => assertCanonicalBase('0.17.0-rc.1'), /not canonical/);
    assert.throws(() => assertCanonicalBase('8.0.1-rc.1'), /not canonical/);
    assert.throws(() => assertCanonicalBase('8.1.0-rc.1'), /not canonical/);
    assert.throws(() => assertCanonicalBase('9.0.0-rc.1'), /not canonical/);
  });

  it('rejects rc.0, saying the counter starts at 1', () => {
    assert.throws(() => assertCanonicalBase('8.0.0-rc.0'), /not canonical.*starts at 1/);
  });

  it('rejects a missing component', () => {
    assert.throws(() => assertCanonicalBase('0.7'), /not canonical/);
  });

  it('rejects an empty string', () => {
    assert.throws(() => assertCanonicalBase(''), /not canonical/);
  });

  it('rejects components with leading zeros', () => {
    assert.throws(() => assertCanonicalBase('01.2.3'), /not canonical/);
    assert.throws(() => assertCanonicalBase('1.02.3'), /not canonical/);
    assert.throws(() => assertCanonicalBase('1.2.03'), /not canonical/);
    assert.throws(() => assertCanonicalBase('8.0.0-rc.01'), /not canonical/);
  });
});

describe('latestDevVersionOf', () => {
  it('counts a tagged build that the registry does not show yet', () => {
    assert.equal(
      latestDevVersionOf('8.0.0-rc.29', ['8.0.1-dev.141', '8.0.1-dev.142', '8.0.1-dev.99']),
      '8.0.1-dev.142',
    );
  });

  it('counts a registry build that has no tag', () => {
    assert.equal(
      latestDevVersionOf('8.0.0-rc.29', ['8.0.1-dev.143', '8.0.1-dev.142']),
      '8.0.1-dev.143',
    );
  });

  it('ignores builds of other releases, and tags that are not versions', () => {
    assert.equal(
      latestDevVersionOf('8.0.1', ['8.0.1-dev.144', '8.0.0-rc.25-dev.3', '8.1.0-dev.old']),
      undefined,
    );
  });
});
