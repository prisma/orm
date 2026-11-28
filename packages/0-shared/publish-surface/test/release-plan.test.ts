import { describe, expect, it } from 'vitest';
import {
  firstVersionOfMinor,
  formatVersion,
  type Numbering,
  type PackageKind,
  parseVersion,
  planInputFor,
  planRelease,
  type ReleaseLine,
  type ReleasePlanInput,
  releaseOfRootVersion,
  rootVersionOfRelease,
} from '../src/release-plan';

/**
 * A small graph with every shape the plan distinguishes: platform packages, a GA facade and a GA
 * extension on them, a Preview facade, an Early Access facade on its own Early Access target, a
 * second Early Access facade built on the first, a Preview extension naming the GA facade, and a
 * package with its own version.
 */
const graph: Record<string, { numbering: Numbering; kind: PackageKind; uses: string[] }> = {
  framework: { numbering: 'ga', kind: 'platform', uses: [] },
  family: { numbering: 'ga', kind: 'platform', uses: ['framework'] },
  target: { numbering: 'ga', kind: 'platform', uses: ['family', 'framework'] },
  postgres: { numbering: 'ga', kind: 'facade', uses: ['family', 'framework', 'target'] },
  pgvector: { numbering: 'ga', kind: 'extension', uses: ['framework', 'target'] },
  mongo: { numbering: 'preview', kind: 'facade', uses: ['framework'] },
  'target-mysql': { numbering: 'ea', kind: 'platform', uses: ['framework'] },
  mysql: { numbering: 'ea', kind: 'facade', uses: ['framework', 'target-mysql'] },
  mariadb: { numbering: 'ea', kind: 'facade', uses: ['mysql', 'target-mysql'] },
  supabase: { numbering: 'preview', kind: 'extension', uses: ['postgres'] },
  'better-auth': { numbering: 'preview', kind: 'library-integration', uses: ['framework'] },
  paradedb: { numbering: { firstVersion: '0.18.0' }, kind: 'extension', uses: ['framework'] },
};

const AT_8_1 = {
  framework: '8.1.0',
  family: '8.1.0',
  target: '8.1.0',
  postgres: '8.1.0',
  pgvector: '8.1.0',
  mongo: '8.1.0-preview.0',
  'target-mysql': '8.1.0-ea.0',
  mysql: '8.1.0-ea.0',
  mariadb: '8.1.0-ea.0',
  supabase: '8.1.0-preview.0',
  'better-auth': '8.1.0-preview.0',
  paradedb: '0.18.0',
};

const AT_8_0: Record<string, string> = Object.fromEntries(
  Object.entries(AT_8_1).map(([name, version]) => [name, version.replace(/^8\.1\.0/, '8.0.1')]),
);

const GA = new Set(['framework', 'family', 'target', 'postgres', 'pgvector']);

type PlanContext = Omit<ReleasePlanInput, keyof ReleaseLine>;

function input(
  overrides: Partial<PlanContext> &
    ({ readonly line?: 'levels' } | Extract<ReleaseLine, { line: 'release-candidates' }>) & {
      levelChanges?: Record<string, Numbering>;
    },
): ReleasePlanInput {
  const { levelChanges = {}, ...rest } = overrides;
  const context: PlanContext = {
    release: { major: 8, minor: 1 },
    current: AT_8_1,
    numbering: new Map(
      Object.entries(graph).map(([name, entry]) => [name, levelChanges[name] ?? entry.numbering]),
    ),
    kinds: Object.fromEntries(Object.entries(graph).map(([name, entry]) => [name, entry.kind])),
    uses: Object.fromEntries(Object.entries(graph).map(([name, entry]) => [name, entry.uses])),
    everGa: GA,
    bump: [],
    dev: undefined,
    ...rest,
  };
  return rest.line === 'release-candidates'
    ? { ...context, line: 'release-candidates', rcCounter: rest.rcCounter }
    : { ...context, line: 'levels' };
}

/** One package's line of a plan: version, tag, and each range, in the order the package names them. */
function line(plan: ReturnType<typeof planRelease>, name: string): string {
  const planned = plan[name];
  if (planned === undefined) throw new Error(`no plan for ${name}`);
  const ranges = Object.entries(planned.ranges).map(([named, range]) => `${named} ${range}`);
  return [planned.version, planned.tag, ...ranges].join(' ');
}

describe('parseVersion', () => {
  it.each([
    ['8.1.0', { major: 8, minor: 1, patch: 0, level: undefined, dev: undefined }],
    [
      '8.0.0-rc.26',
      { major: 8, minor: 0, patch: 0, level: { name: 'rc', counter: 26 }, dev: undefined },
    ],
    [
      '8.1.0-preview.3',
      { major: 8, minor: 1, patch: 0, level: { name: 'preview', counter: 3 }, dev: undefined },
    ],
    [
      '8.1.0-ea.0-dev.4',
      { major: 8, minor: 1, patch: 0, level: { name: 'ea', counter: 0 }, dev: 4 },
    ],
    [
      '8.0.0-rc.26-dev.2',
      { major: 8, minor: 0, patch: 0, level: { name: 'rc', counter: 26 }, dev: 2 },
    ],
    ['8.1.2-dev.7', { major: 8, minor: 1, patch: 2, level: undefined, dev: 7 }],
  ])('reads %s', (text, parsed) => {
    expect(parseVersion(text)).toEqual(parsed);
    expect(formatVersion(parseVersion(text))).toBe(text);
  });

  it.each([
    '8.1',
    '8.1.0-beta.1',
    '8.1.0-rc',
    'v8.1.0',
    '8.1.0-dev.x',
    '08.1.0',
    '8.1.0-preview.01',
  ])('refuses %s, naming it', (text) => {
    expect(() => parseVersion(text)).toThrow(`"${text}"`);
  });
});

describe('planRelease', () => {
  it('fixes one GA package within 8.1: its patch moves, nothing else does', () => {
    const plan = planRelease(input({ bump: ['framework'] }));

    expect({
      framework: line(plan, 'framework'),
      family: line(plan, 'family'),
      pgvector: line(plan, 'pgvector'),
      mongo: line(plan, 'mongo'),
    }).toEqual({
      framework: '8.1.1 latest',
      family: '8.1.0 latest framework ~8.1.0',
      pgvector: '8.1.0 latest framework ^8.1.0 target ^8.1.0',
      mongo: '8.1.0-preview.0 latest framework ~8.1.0',
    });
  });

  it('fixes one package below GA within 8.1: its counter moves', () => {
    const plan = planRelease(input({ bump: ['mysql'] }));

    expect({ mysql: line(plan, 'mysql'), mariadb: line(plan, 'mariadb') }).toEqual({
      mysql: '8.1.0-ea.1 latest framework ~8.1.0 target-mysql ~8.1.0-ea.0',
      mariadb: '8.1.0-ea.0 latest mysql ~8.1.0-ea.0 target-mysql ~8.1.0-ea.0',
    });
  });

  it('tags a release below GA with its level when the package has had a GA release', () => {
    const plan = planRelease(input({ bump: ['mysql'], everGa: new Set([...GA, 'mysql']) }));

    expect(line(plan, 'mysql')).toBe('8.1.0-ea.1 ea framework ~8.1.0 target-mysql ~8.1.0-ea.0');
  });

  it('makes a package that was Preview at 8.1 GA at 8.2', () => {
    const plan = planRelease(
      input({ release: { major: 8, minor: 2 }, levelChanges: { mongo: 'ga' } }),
    );

    expect({
      mongo: line(plan, 'mongo'),
      framework: line(plan, 'framework'),
      mysql: line(plan, 'mysql'),
      supabase: line(plan, 'supabase'),
      paradedb: line(plan, 'paradedb'),
    }).toEqual({
      mongo: '8.2.0 latest framework ~8.2.0',
      framework: '8.2.0 latest',
      mysql: '8.2.0-ea.0 latest framework ~8.2.0 target-mysql ~8.2.0-ea.0',
      supabase: '8.2.0-preview.0 latest postgres ^8.2.0',
      paradedb: '0.18.0 latest framework ^8.2.0',
    });
  });

  it.each([
    ['a package below GA naming a GA one: a tilde on the minor', 'mysql', 'framework ~8.1.0'],
    ['an extension below GA: a caret', 'supabase', 'postgres ^8.1.0'],
    [
      'an Early Access facade naming an Early Access one: a tilde on its first version',
      'mariadb',
      'mysql ~8.1.0-ea.0',
    ],
    ['a library integration: a caret', 'better-auth', 'framework ^8.1.0'],
    [
      'a package with its own version: a caret, its version untouched',
      'paradedb',
      '0.18.0 latest framework ^8.1.0',
    ],
  ])('writes for %s', (_case, name, expected) => {
    expect(line(planRelease(input({})), name)).toContain(expected);
  });

  it('gives what is published today on the 8.0.0 release candidates, the package with its own version included', () => {
    const plan = planRelease(
      input({
        release: { major: 8, minor: 0 },
        line: 'release-candidates',
        rcCounter: 26,
        current: Object.fromEntries(Object.keys(graph).map((name) => [name, '8.0.0-rc.25'])),
        everGa: new Set(),
      }),
    );

    expect({
      paradedb: line(plan, 'paradedb'),
      mariadb: line(plan, 'mariadb'),
      supabase: line(plan, 'supabase'),
    }).toEqual({
      paradedb: '8.0.0-rc.26 latest framework 8.0.0-rc.26',
      mariadb: '8.0.0-rc.26 latest mysql 8.0.0-rc.26 target-mysql 8.0.0-rc.26',
      supabase: '8.0.0-rc.26 latest postgres 8.0.0-rc.26',
    });
  });

  describe('a development build', () => {
    const everyLine = (plan: ReturnType<typeof planRelease>) =>
      Object.fromEntries(Object.keys(plan).map((name) => [name, line(plan, name)]));
    const uniform = (version: string) =>
      Object.fromEntries(
        Object.entries(graph).map(([name, entry]) => [
          name,
          [version, 'dev', ...entry.uses.map((named) => `${named} ${version}`)].join(' '),
        ]),
      );

    it.each([
      [
        'of release 8.0, built on the release candidates',
        {
          release: { major: 8, minor: 0 },
          current: Object.fromEntries(Object.keys(graph).map((name) => [name, '8.0.0-rc.26'])),
          everGa: new Set<string>(),
        },
        '8.0.1-dev.4',
      ],
      ['of release 8.1', {}, '8.1.0-dev.4'],
      ['of release 8.1, with a fix to one package', { bump: ['framework'] }, '8.1.0-dev.4'],
      [
        'of release 8.1, from a tree stamped for an earlier development build',
        { current: Object.fromEntries(Object.keys(graph).map((name) => [name, '8.1.0'])) },
        '8.1.0-dev.4',
      ],
    ])(
      '%s gives every package the release root version with -dev.N, names each at it, and tags dev',
      (_case, overrides, version) => {
        expect(everyLine(planRelease(input({ ...overrides, dev: 4 })))).toEqual(uniform(version));
      },
    );

    it('refuses one on the release-candidate line, naming the version it is numbered as', () => {
      expect(() =>
        planRelease(
          input({
            release: { major: 8, minor: 0 },
            line: 'release-candidates',
            rcCounter: 26,
            current: Object.fromEntries(Object.keys(graph).map((name) => [name, '8.0.0-rc.26'])),
            everGa: new Set(),
            dev: 4,
          }),
        ),
      ).toThrow(/8\.0\.1-dev\.4/);
    });
  });

  describe('refuses', () => {
    it.each([
      [
        'a package naming one of ours at a lower level',
        input({
          levelChanges: { postgres: 'ga', target: 'preview', family: 'preview', framework: 'ga' },
          current: { ...AT_8_1, target: '8.1.0-preview.0', family: '8.1.0-preview.0' },
        }),
        'family (preview)',
      ],
      [
        'a version with an unknown suffix',
        input({ current: { ...AT_8_1, mongo: '8.1.0-beta.1' } }),
        'mongo: "8.1.0-beta.1"',
      ],
      ['a level changing within a minor', input({ levelChanges: { mongo: 'ea' } }), 'mongo'],
      [
        'a release older than the current version',
        input({ release: { major: 8, minor: 0 } }),
        'framework',
      ],
      [
        'a development build as the current version',
        input({ current: { ...AT_8_1, mongo: '8.1.0-preview.0-dev.3' } }),
        'mongo: "8.1.0-preview.0-dev.3"',
      ],
      [
        'a package that names one with its own version',
        input({ uses: { ...input({}).uses, framework: ['paradedb'] } }),
        'paradedb',
      ],
      ['a bump of an unknown package', input({ bump: ['nope'] }), 'nope'],
      ['a package with no level', input({ current: { ...AT_8_1, extra: '8.1.0' } }), 'extra'],
      [
        'a name in uses that is not one of ours',
        input({ uses: { ...input({}).uses, mongo: ['ghost'] } }),
        'ghost',
      ],
      [
        'a release-candidate counter that is not a count',
        input({ line: 'release-candidates', rcCounter: -1, release: { major: 8, minor: 0 } }),
        'rcCounter',
      ],
      [
        'a release that is not a major and minor',
        input({ release: { major: 8, minor: 1.5 } }),
        'release 8.1.5',
      ],
      ['a development build counter that is not a count', input({ dev: -1 }), 'dev -1'],
      [
        'a package with no declared kind',
        input({
          kinds: Object.fromEntries(
            Object.entries(input({}).kinds).filter(([name]) => name !== 'mongo'),
          ),
        }),
        'mongo has no declared kind',
      ],
      [
        'a numbering for a package with no current version',
        input({ numbering: new Map([...input({}).numbering, ['ghost', 'ga']]) }),
        'ghost has a declared numbering',
      ],
      [
        'a release-candidate counter that is not a whole number',
        input({ line: 'release-candidates', rcCounter: 1.5, release: { major: 8, minor: 0 } }),
        'rcCounter 1.5',
      ],
      [
        'an own version this repository does not publish',
        input({
          release: { major: 8, minor: 0 },
          current: { ...AT_8_0, paradedb: '8.0.0-rc.26' },
          levelChanges: { paradedb: { firstVersion: '0.18' } },
        }),
        'paradedb: its own version "0.18"',
      ],
      [
        'a package still at a release candidate of 8.0 when others have left them',
        input({
          release: { major: 8, minor: 0 },
          current: { ...AT_8_0, mongo: '8.0.0-rc.26' },
          levelChanges: { mongo: 'rc' },
        }),
        'mongo: "8.0.0-rc.26"',
      ],
      [
        'a release other than 8.0 planned from the release candidates, which would skip release 8.0',
        input({
          current: Object.fromEntries(Object.keys(graph).map((name) => [name, '8.0.0-rc.26'])),
        }),
        'leave the release candidates only at release 8.0',
      ],
      [
        'a platform package still at a release candidate of 8.0 when its facade has left them',
        input({
          release: { major: 8, minor: 0 },
          current: { ...AT_8_0, 'target-mysql': '8.0.0-rc.26' },
        }),
        'target-mysql: "8.0.0-rc.26"',
      ],
      [
        'a release-candidate counter of 0',
        input({ line: 'release-candidates', rcCounter: 0, release: { major: 8, minor: 0 } }),
        'starts at 1',
      ],
      [
        'a release-candidate line of a release other than 8.0',
        input({ line: 'release-candidates', rcCounter: 1, release: { major: 9, minor: 0 } }),
        'only the 8.0.0 release candidates',
      ],
      [
        'a package below GA at a patch that is not its minor’s first',
        input({ current: { ...AT_8_1, 'target-mysql': '8.1.1-ea.0' } }),
        'target-mysql: "8.1.1-ea.0"',
      ],
      [
        'a package below GA at patch 0 of release 8.0',
        input({
          release: { major: 8, minor: 0 },
          current: { ...AT_8_0, mongo: '8.0.0-preview.0' },
        }),
        'mongo: "8.0.0-preview.0"',
      ],
      [
        'a level going down within a minor whose packages all hold one release candidate',
        input({
          current: Object.fromEntries(
            Object.keys(graph).map((name) => [name, name === 'paradedb' ? '0.18.0' : '8.1.0-rc.2']),
          ),
          levelChanges: Object.fromEntries(
            Object.entries(graph)
              .filter(([name, entry]) => typeof entry.numbering === 'string' && name !== 'mariadb')
              .map(([name]) => [name, 'rc']),
          ),
        }),
        'mariadb',
      ],
      [
        'a bump on the release candidates',
        input({
          line: 'release-candidates',
          rcCounter: 26,
          release: { major: 8, minor: 0 },
          bump: ['framework'],
        }),
        'bump',
      ],
    ])('%s', (_case, given, named) => {
      expect(() => planRelease(given)).toThrow(named);
    });
  });

  it('moves every package to its level’s first version of 8.0 at the first release with levels', () => {
    const plan = planRelease(
      input({
        release: { major: 8, minor: 0 },
        everGa: new Set(),
        current: Object.fromEntries(Object.keys(graph).map((name) => [name, '8.0.0-rc.26'])),
        levelChanges: { mongo: 'rc' },
      }),
    );

    expect({
      framework: line(plan, 'framework'),
      mongo: line(plan, 'mongo'),
      mysql: line(plan, 'mysql'),
      supabase: line(plan, 'supabase'),
      paradedb: line(plan, 'paradedb'),
    }).toEqual({
      framework: '8.0.1 latest',
      mongo: '8.0.1-rc.0 latest framework ~8.0.1',
      mysql: '8.0.1-ea.0 latest framework ~8.0.1 target-mysql ~8.0.1-ea.0',
      supabase: '8.0.1-preview.0 latest postgres ^8.0.1',
      paradedb: '0.18.0 latest framework ^8.0.1',
    });
  });

  it('lets a package that has never been GA go down at a new minor', () => {
    const plan = planRelease(
      input({ release: { major: 8, minor: 2 }, levelChanges: { mongo: 'ea' } }),
    );

    expect(line(plan, 'mongo')).toBe('8.2.0-ea.0 latest framework ~8.2.0');
  });

  it.each([
    ['at a new minor', { major: 8, minor: 2 }],
    ['within the minor', { major: 8, minor: 1 }],
  ])('keeps a GA package GA %s, until the next major', (_case, release) => {
    expect(() => planRelease(input({ release, levelChanges: { postgres: 'preview' } }))).toThrow(
      /postgres.*stays GA until the next major version/,
    );
  });

  it('lets a GA package start a new major below GA, tagged with its level', () => {
    const plan = planRelease(
      input({ release: { major: 9, minor: 0 }, levelChanges: { postgres: 'preview' } }),
    );

    expect({
      framework: line(plan, 'framework'),
      postgres: line(plan, 'postgres'),
      mongo: line(plan, 'mongo'),
      supabase: line(plan, 'supabase'),
      paradedb: line(plan, 'paradedb'),
    }).toEqual({
      framework: '9.0.0 latest',
      postgres: '9.0.0-preview.0 preview family ~9.0.0 framework ~9.0.0 target ~9.0.0',
      mongo: '9.0.0-preview.0 latest framework ~9.0.0',
      supabase: '9.0.0-preview.0 latest postgres ~9.0.0-preview.0',
      paradedb: '0.18.0 latest framework ^9.0.0',
    });
  });

  it('moves a package up within 8.0 from 8.0.1-ea.N to 8.0.1-rc.0, and ranges on it follow', () => {
    const plan = planRelease(
      input({
        release: { major: 8, minor: 0 },
        current: { ...AT_8_0, mysql: '8.0.1-ea.2' },
        levelChanges: { mysql: 'rc', 'target-mysql': 'rc' },
      }),
    );

    expect({
      mysql: line(plan, 'mysql'),
      mariadbOnMysql: plan['mariadb']?.ranges['mysql'],
    }).toEqual({
      mysql: '8.0.1-rc.0 latest framework ~8.0.1 target-mysql ~8.0.1-rc.0',
      mariadbOnMysql: '~8.0.1-rc.0',
    });
  });

  it('moves a package up within 8.0 from 8.0.1-rc.N to GA at 8.0.1, and ranges on it are ~8.0.1', () => {
    const plan = planRelease(
      input({
        release: { major: 8, minor: 0 },
        current: { ...AT_8_0, mongo: '8.0.1-rc.2' },
        levelChanges: { mongo: 'ga' },
        uses: { ...input({}).uses, mysql: ['framework', 'target-mysql', 'mongo'] },
      }),
    );

    expect({
      mongo: line(plan, 'mongo'),
      mysqlOnMongo: plan['mysql']?.ranges['mongo'],
    }).toEqual({
      mongo: '8.0.1 latest framework ~8.0.1',
      mysqlOnMongo: '~8.0.1',
    });
  });

  it('fixes packages within 8.0: a GA one’s patch moves to 8.0.2, one below GA keeps 8.0.1 and raises its counter', () => {
    const plan = planRelease(
      input({
        release: { major: 8, minor: 0 },
        current: { ...AT_8_0, mongo: '8.0.1-rc.0' },
        levelChanges: { mongo: 'rc' },
        bump: ['framework', 'mongo', 'mysql'],
      }),
    );

    expect({
      framework: line(plan, 'framework'),
      mongo: line(plan, 'mongo'),
      mysql: line(plan, 'mysql'),
      mariadb: line(plan, 'mariadb'),
    }).toEqual({
      framework: '8.0.2 latest',
      mongo: '8.0.1-rc.1 latest framework ~8.0.1',
      mysql: '8.0.1-ea.1 latest framework ~8.0.1 target-mysql ~8.0.1-ea.0',
      mariadb: '8.0.1-ea.0 latest mysql ~8.0.1-ea.0 target-mysql ~8.0.1-ea.0',
    });
  });

  it.each([
    ['rc', '8.1.0-rc.0 latest framework ~8.1.0'],
    ['ga', '8.1.0 latest framework ~8.1.0'],
  ])('lets a level go up to %s within a minor', (level, expected) => {
    const plan = planRelease(input({ levelChanges: { mongo: level as Numbering } }));

    expect(line(plan, 'mongo')).toBe(expected);
  });

  it('gives an extension a tilde within the minor on a package below GA, and a caret on a GA one', () => {
    const plan = planRelease(
      input({ uses: { ...input({}).uses, 'better-auth': ['framework', 'mongo'] } }),
    );

    expect(line(plan, 'better-auth')).toBe(
      '8.1.0-preview.0 latest framework ^8.1.0 mongo ~8.1.0-preview.0',
    );
  });

  describe('a package with its own version', () => {
    it('keeps its version at a later release', () => {
      expect(line(planRelease(input({ release: { major: 8, minor: 2 } })), 'paradedb')).toBe(
        '0.18.0 latest framework ^8.2.0',
      );
    });

    it('raises its patch when it gets a fix', () => {
      expect(line(planRelease(input({ bump: ['paradedb'] })), 'paradedb')).toBe(
        '0.18.1 latest framework ^8.1.0',
      );
    });
  });

  it('starts an rc package at X.Y.0-rc.0 in a later minor', () => {
    const plan = planRelease(
      input({ release: { major: 8, minor: 2 }, levelChanges: { mongo: 'rc' } }),
    );

    expect(line(plan, 'mongo')).toBe('8.2.0-rc.0 latest framework ~8.2.0');
  });
});

describe('firstVersionOfMinor', () => {
  it.each([
    ['ga', { major: 8, minor: 0 }, '8.0.1'],
    ['rc', { major: 8, minor: 0 }, '8.0.1-rc.0'],
    ['preview', { major: 8, minor: 0 }, '8.0.1-preview.0'],
    ['ea', { major: 8, minor: 0 }, '8.0.1-ea.0'],
    ['ga', { major: 8, minor: 3 }, '8.3.0'],
    ['rc', { major: 8, minor: 3 }, '8.3.0-rc.0'],
    ['preview', { major: 8, minor: 3 }, '8.3.0-preview.0'],
    ['ea', { major: 8, minor: 3 }, '8.3.0-ea.0'],
    ['ga', { major: 9, minor: 0 }, '9.0.0'],
  ] as const)('gives a %s package at %o its first version %s', (level, release, expected) => {
    expect(firstVersionOfMinor(release, level)).toBe(expected);
  });
});

/** Semantic Versioning's order of two versions this repository publishes. */
function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  const levels = ['ea', 'preview', 'rc'];
  return (
    a.major - b.major ||
    a.minor - b.minor ||
    a.patch - b.patch ||
    (a.level === undefined ? 1 : 0) - (b.level === undefined ? 1 : 0) ||
    (a.level !== undefined && b.level !== undefined
      ? levels.indexOf(a.level.name) - levels.indexOf(b.level.name) ||
        a.level.counter - b.level.counter
      : 0)
  );
}

/** Whether a tilde or caret range admits a version, with Semantic Versioning's rule for pre-releases. */
function admits(range: string, version: string): boolean {
  const base = parseVersion(range.slice(1));
  const v = parseVersion(version);
  if (
    v.level !== undefined &&
    (base.level === undefined ||
      v.major !== base.major ||
      v.minor !== base.minor ||
      v.patch !== base.patch)
  ) {
    return false;
  }
  if (compareVersions(version, range.slice(1)) < 0) return false;
  return range.startsWith('~')
    ? v.major === base.major && v.minor === base.minor
    : v.major === base.major;
}

const FIRST_RELEASE_WITH_LEVELS = input({
  release: { major: 8, minor: 0 },
  everGa: new Set(),
  current: Object.fromEntries(Object.keys(graph).map((name) => [name, '8.0.0-rc.26'])),
  levelChanges: { mongo: 'rc' },
});

const LATER_PLANS: Record<string, ReleasePlanInput> = {
  '8.1': input({}),
  'a fix within 8.1': input({ bump: ['framework', 'mongo', 'mysql', 'paradedb'] }),
  'levels going up within 8.1': input({
    levelChanges: { mongo: 'rc', mysql: 'preview', 'target-mysql': 'preview' },
  }),
  'a fix within 8.0': input({
    release: { major: 8, minor: 0 },
    current: { ...AT_8_0, mongo: '8.0.1-preview.2' },
    bump: ['framework', 'mongo', 'mysql', 'paradedb'],
  }),
  'a move up to rc within 8.0': input({
    release: { major: 8, minor: 0 },
    current: { ...AT_8_0, mongo: '8.0.1-preview.2' },
    levelChanges: { mongo: 'rc' },
  }),
  'a move up to GA within 8.0': input({
    release: { major: 8, minor: 0 },
    current: { ...AT_8_0, mongo: '8.0.1-preview.2' },
    levelChanges: { mongo: 'ga' },
  }),
  'an rc package of 8.0 moving up to GA': input({
    release: { major: 8, minor: 0 },
    current: { ...AT_8_0, mongo: '8.0.1-rc.3' },
    levelChanges: { mongo: 'ga' },
  }),
  '8.1 after 8.0': input({ current: AT_8_0 }),
  '8.2 with a level going down': input({
    release: { major: 8, minor: 2 },
    levelChanges: { mongo: 'ea' },
  }),
};

describe('every range the plan writes admits the version the plan gives the package it names', () => {
  const plans = { 'the first release with levels': FIRST_RELEASE_WITH_LEVELS, ...LATER_PLANS };

  it.each(Object.entries(plans))('%s', (_case, given) => {
    const plan = planRelease(given);
    const refused = Object.entries(plan).flatMap(([user, planned]) =>
      Object.entries(planned.ranges)
        .filter(([named, range]) => !admits(range, plan[named]?.version ?? ''))
        .map(([named, range]) => `${user} writes ${range} on ${named} at ${plan[named]?.version}`),
    );
    expect(refused).toEqual([]);
  });
});

describe('a planned version never sorts below the version a package has', () => {
  /** Each package whose planned version sorts below its current one, with both versions. */
  function movedBack(given: ReleasePlanInput): string[] {
    const plan = planRelease(given);
    return Object.entries(plan)
      .filter(([name, planned]) => compareVersions(planned.version, given.current[name] ?? '') < 0)
      .map(([name, planned]) => `${name}: ${given.current[name]} to ${planned.version}`);
  }

  it.each(Object.entries(LATER_PLANS))('%s', (_case, given) => {
    expect(movedBack(given)).toEqual([]);
  });

  it('at the first release with levels, moves back only ParadeDB, which leaves the release number', () => {
    expect(movedBack(FIRST_RELEASE_WITH_LEVELS)).toEqual(['paradedb: 8.0.0-rc.26 to 0.18.0']);
  });
});

describe('no range release 8.0 writes admits a published release candidate', () => {
  const plans = {
    'the first release with levels': FIRST_RELEASE_WITH_LEVELS,
    'the first release with levels, a package naming one at rc': {
      ...FIRST_RELEASE_WITH_LEVELS,
      uses: { ...FIRST_RELEASE_WITH_LEVELS.uses, mysql: ['framework', 'target-mysql', 'mongo'] },
    },
    ...Object.fromEntries(
      Object.entries(LATER_PLANS).filter(([, given]) => given.release.minor === 0),
    ),
  };

  it.each(Object.entries(plans))('%s', (_case, given) => {
    const plan = planRelease(given);
    const admitted = Object.entries(plan).flatMap(([user, planned]) =>
      Object.entries(planned.ranges)
        .filter(([, range]) =>
          ['8.0.0-rc.1', '8.0.0-rc.26', '8.0.0-rc.35'].some((rc) => admits(range, rc)),
        )
        .map(([named, range]) => `${user} writes ${range} on ${named}`),
    );
    expect(admitted).toEqual([]);
  });
});

describe('ReleaseLine', () => {
  it('holds a release-candidate counter on the release-candidate line only', () => {
    const lines: ReleaseLine[] = [
      { line: 'release-candidates', rcCounter: 26 },
      { line: 'levels' },
      // @ts-expect-error the levels line has no release-candidate counter
      { line: 'levels', rcCounter: 26 },
      // @ts-expect-error the release-candidate line needs its counter
      { line: 'release-candidates' },
    ];
    expect(lines).toHaveLength(4);
  });
});

describe('releaseOfRootVersion', () => {
  it.each([
    [
      '8.0.0-rc.26',
      {
        release: { major: 8, minor: 0 },
        line: 'release-candidates',
        rcCounter: 26,
        dev: undefined,
      },
    ],
    ['8.0.1', { release: { major: 8, minor: 0 }, line: 'levels', dev: undefined }],
    ['8.0.1-dev.2', { release: { major: 8, minor: 0 }, line: 'levels', dev: 2 }],
    ['8.1.0', { release: { major: 8, minor: 1 }, line: 'levels', dev: undefined }],
    ['8.1.0-dev.7', { release: { major: 8, minor: 1 }, line: 'levels', dev: 7 }],
  ])('reads %s', (version, expected) => {
    expect(releaseOfRootVersion(version)).toEqual(expected);
  });

  it('refuses 8.0.0-rc.0, saying the release-candidate counter starts at 1', () => {
    expect(() => releaseOfRootVersion('8.0.0-rc.0')).toThrow(/"8\.0\.0-rc\.0".*starts at 1/);
  });

  it('refuses a development build of a release candidate, naming the version it is numbered as', () => {
    expect(() => releaseOfRootVersion('8.0.0-rc.26-dev.3')).toThrow(
      /"8\.0\.0-rc\.26-dev\.3".*8\.0\.1-dev\.3/,
    );
  });

  it('refuses a release-candidate line of another release, saying only 8.0.0 has one', () => {
    expect(() => releaseOfRootVersion('9.0.0-rc.1')).toThrow(
      /9\.0\.0-rc\.1.*only the 8\.0\.0 release candidates/,
    );
  });

  it.each(['8.0.0', '8.0.0-dev.4'])(
    'refuses %s on the levels line, saying release 8.0 is cut as 8.0.1',
    (version) => {
      expect(() => releaseOfRootVersion(version)).toThrow(
        new RegExp(`"${version.replaceAll('.', '\\.')}".*8\\.0\\.1.*8\\.0\\.0-rc\\.N`),
      );
    },
  );

  it.each(['8.1.0-preview.0', '8.1.0-ea.2', '8.1.2', '8.0.2', '9.0.1', '8.0.0-beta.1'])(
    'refuses %s as a root version, naming it',
    (version) => {
      expect(() => releaseOfRootVersion(version)).toThrow(`"${version}"`);
    },
  );
});

describe('rootVersionOfRelease', () => {
  it.each([
    [{ major: 8, minor: 0 }, '8.0.1'],
    [{ major: 8, minor: 1 }, '8.1.0'],
    [{ major: 9, minor: 0 }, '9.0.0'],
  ])('gives release %o the root version %s, which reads back as that release', (release, root) => {
    expect(rootVersionOfRelease(release)).toBe(root);
    expect(releaseOfRootVersion(root).release).toEqual(release);
  });
});

describe('planInputFor', () => {
  it('reads current versions and who names whom from the published manifests', () => {
    const numbering = new Map<string, Numbering>([
      ['@prisma/orm-framework', 'ga'],
      ['@prisma/orm-postgres', 'ga'],
    ]);
    const kinds = {
      '@prisma/orm-framework': 'platform',
      '@prisma/orm-postgres': 'facade',
    } as const;

    expect(
      planInputFor({
        rootVersion: '8.1.0',
        manifests: [
          { name: '@prisma/orm-framework', version: '8.1.0' },
          {
            name: '@prisma/orm-postgres',
            version: '8.1.0-dev.3',
            peerDependencies: { '@prisma/orm-framework': 'workspace:~8.1.0', pg: '^8.22.0' },
          },
        ],
        numbering,
        kinds,
        everGa: new Set(),
      }),
    ).toEqual({
      release: { major: 8, minor: 1 },
      line: 'levels',
      dev: undefined,
      current: { '@prisma/orm-framework': '8.1.0', '@prisma/orm-postgres': '8.1.0' },
      uses: { '@prisma/orm-framework': [], '@prisma/orm-postgres': ['@prisma/orm-framework'] },
      numbering,
      kinds,
      everGa: new Set(),
      bump: [],
    });
  });
});
