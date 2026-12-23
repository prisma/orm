import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import matter from 'gray-matter';

const workflow = matter(
  `---\n${readFileSync(new URL('../.github/workflows/publish.yml', import.meta.url), 'utf8')}\n---`,
).data;
const moveStep = workflow.jobs.promote.steps.find((step) => step.id === 'move');
const markStep = workflow.jobs['mark-latest'].steps.at(-1);
const semverLt = workflow.env.SEMVER_LT;
const latestOf = workflow.env.LATEST_OF;

function read(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

// Runs the move step against a stand-in registry client that logs its calls, and a stand-in curl.
// `latest` gives a package's current latest, which only curl's answer has: the client answers with an
// older one, as it can for five minutes after a move. `missing` lists name@version the registry
// lacks; `failing` lists name@version whose move of latest fails; `unticked` lists packages whose
// trusted publisher refuses every tag change; `removalFails` lists packages whose throwaway tag
// cannot be removed.
function runMove(
  plan,
  {
    latest = {},
    missing = [],
    failing = [],
    unticked = [],
    removalFails = [],
    allowDowngrade = false,
    lookupFailsOnce = [],
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'promote-move-'));
  try {
    const calls = join(dir, 'calls');
    const list = (values) => values.map((value) => `"${value}"`).join(' ');
    writeFileSync(
      join(dir, 'npm'),
      [
        '#!/usr/bin/env bash',
        `echo "$*" >> "${calls}"`,
        'if [ "$1" = view ] && [ "$3" = version ]; then',
        `  for m in ${list(missing)}; do [ "$m" = "$2" ] && exit 0; done`,
        '  echo "${2##*@}"; exit 0',
        'fi',
        'if [ "$1" = view ]; then echo 0.0.0; exit 0; fi',
        `for u in ${list(unticked)}; do [ "$1" = dist-tag ] && [ "\${3%@*}" = "$u" ] && exit 1; done`,
        `for r in ${list(removalFails)}; do [ "$2" = rm ] && [ "$3" = "$r" ] && exit 1; done`,
        `for f in ${list(failing)}; do [ "$f" = "$3" ] && [ "$4" = latest ] && exit 1; done`,
        'exit 0',
        '',
      ].join('\n'),
    );
    const address = (name) =>
      `https://registry.npmjs.org/-/package/${name.replace('/', '%2f')}/dist-tags`;
    writeFileSync(
      join(dir, 'curl'),
      [
        '#!/usr/bin/env bash',
        ...lookupFailsOnce.map(
          (name) =>
            `[[ "$*" = *" ${address(name)}" ]] && [ ! -e "${dir}/lookup-failed" ] && touch "${dir}/lookup-failed" && exit 22`,
        ),
        'case "$*" in',
        ...Object.entries(latest).map(
          ([name, version]) => `  *" ${address(name)}") echo '{"latest":"${version}"}';;`,
        ),
        '  *"/-/package/@prisma%2form-"?"/dist-tags") echo \'{"latest":"0.0.0"}\';;',
        '  *) exit 22;;',
        'esac',
        '',
      ].join('\n'),
    );
    for (const name of ['npm', 'curl']) chmodSync(join(dir, name), 0o755);
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const result = spawnSync('bash', ['--norc', '-e', '-c', moveStep.run], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        PLAN: JSON.stringify(plan),
        RUNNER_TEMP: dir,
        GITHUB_OUTPUT: output,
        GITHUB_RUN_ID: '7',
        GITHUB_RUN_ATTEMPT: '1',
        SEMVER_LT: semverLt,
        LATEST_OF: latestOf,
        ALLOW_DOWNGRADE: String(allowDowngrade),
      },
    });
    return {
      status: result.status,
      log: `${result.stdout}${result.stderr}`,
      moves: read(calls)
        .split('\n')
        .filter((line) => line.startsWith('dist-tag add') && line.endsWith(' latest')),
      probes: read(calls)
        .split('\n')
        .filter((line) => line.endsWith(' promote-check-7-1')),
      output: read(output).trim(),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const plan = {
  version: '8.1.0',
  packages: ['a', 'b', 'c'].map((letter) => ({ name: `@prisma/orm-${letter}`, version: '8.1.0' })),
};

describe('the promotion jobs of publish.yml', () => {
  it('give the npm identity only to the job that runs no repository code and cannot write the repository', () => {
    const { publish, check, promote } = workflow.jobs;
    assert.equal(promote.environment, 'npm-promote');
    assert.deepEqual(promote.permissions, { 'id-token': 'write' });
    assert.ok(promote.steps.every((step) => step.uses === undefined));
    assert.deepEqual(check.permissions, { contents: 'read' });
    assert.deepEqual(workflow.jobs['mark-latest'].permissions, { contents: 'write' });
    assert.match(promote.if, /refs\/heads\/main/);
    assert.match(promote.if, /!inputs\.dry-run/);
    assert.match(promote.if, /inputs\.promote-version != ''/);
    assert.match(check.if, /inputs\.promote-version != ''/);
    assert.match(publish.if, /inputs\.promote-version == ''/);
  });

  it('keep the job name and the run title by which promote-together in prisma/prisma-cli finds them', () => {
    assert.equal(workflow.jobs.check.name, 'Check the promotion');
    assert.equal(
      workflow['run-name'],
      "${{ inputs.promote-version != '' && format('Promote {0} to latest{1}', inputs.promote-version, inputs.dry-run && ' (dry run)' || '') || '' }}",
    );
  });

  it('use no stored npm token and write no npm credentials', () => {
    const jobs = ['check', 'promote', 'mark-latest'].map((name) => workflow.jobs[name]);
    const envKeys = [
      workflow.env,
      ...jobs.flatMap((job) => [job.env, ...job.steps.map((step) => step.env)]),
    ].flatMap((env) => Object.keys(env ?? {}));
    assert.ok(
      !envKeys.some((key) => /NODE_AUTH_TOKEN|NPM_.*TOKEN|NPM_CONFIG/.test(key)),
      envKeys.join(', '),
    );
    for (const job of jobs) {
      assert.doesNotMatch(
        JSON.stringify(job),
        /secrets\.|_authToken|NPM_CONFIG_USERCONFIG|\.npmrc/,
      );
    }
  });

  it('install an exact npm version for the promotion', () => {
    const install = workflow.jobs.promote.steps.find((step) => step.name === 'Install npm');
    assert.match(install.run, /npm@\d+\.\d+\.\d+ *$/m);
    assert.match(install.run, /--ignore-scripts/);
  });
});

describe('the npm version check', () => {
  const step = workflow.jobs.promote.steps.find((s) => s.name === 'Check the npm version');

  function accepts(version) {
    const dir = mkdtempSync(join(tmpdir(), 'promote-npm-version-'));
    try {
      writeFileSync(join(dir, 'npm'), `#!/usr/bin/env bash\necho ${version}\n`);
      chmodSync(join(dir, 'npm'), 0o755);
      const result = spawnSync('bash', ['--norc', '-e', '-c', step.run], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { PATH: `${dir}:${process.env.PATH}`, SEMVER_LT: semverLt },
      });
      return result.status === 0;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('accepts only an npm that can move a dist-tag through trusted publishing', () => {
    const versions = ['10.9.4', '11.20.9', '11.21.0', '11.21.3', '12.1.9', '12.2.0', '13.0.0'];
    assert.deepEqual(Object.fromEntries(versions.map((v) => [v, accepts(v)])), {
      '10.9.4': false,
      '11.20.9': false,
      '11.21.0': true,
      '11.21.3': true,
      '12.1.9': false,
      '12.2.0': true,
      '13.0.0': true,
    });
  });
});

describe('the permission check before any move', () => {
  it('adds and removes a throwaway tag on every package, even when latest is already there', () => {
    const result = runMove(plan, {
      latest: { '@prisma/orm-a': '8.1.0', '@prisma/orm-b': '8.1.0', '@prisma/orm-c': '8.1.0' },
    });
    assert.equal(result.status, 0, result.log);
    assert.deepEqual(
      { moves: result.moves, probes: result.probes },
      {
        moves: [],
        probes: ['a', 'b', 'c'].flatMap((letter) => [
          `dist-tag add @prisma/orm-${letter}@8.1.0 promote-check-7-1`,
          `dist-tag rm @prisma/orm-${letter} promote-check-7-1`,
        ]),
      },
    );
  });

  it('moves nothing and names every package whose trusted publisher cannot move tags', () => {
    const result = runMove(plan, { unticked: ['@prisma/orm-b', '@prisma/orm-c'] });
    assert.notEqual(result.status, 0);
    assert.deepEqual(result.moves, []);
    assert.match(
      result.log,
      /npm refused a tag change on: @prisma\/orm-b @prisma\/orm-c\. Nothing moved\..*tick "Allow npm dist-tag"/,
    );
  });

  it('warns about a throwaway tag it cannot remove, and still moves, since adding a tag new to the run proved the permission', () => {
    const result = runMove(plan, { removalFails: ['@prisma/orm-a'] });
    assert.equal(result.status, 0, result.log);
    assert.equal(result.moves.length, 3);
    assert.match(result.log, /Could not remove the promote-check-7-1 tag from: @prisma\/orm-a\./);
  });
});

describe('the move step', () => {
  it('moves latest for each package not already there', () => {
    const result = runMove(plan, { latest: { '@prisma/orm-a': '8.1.0' } });
    assert.equal(result.status, 0, result.log);
    assert.deepEqual(
      { moves: result.moves, output: result.output },
      {
        moves: [
          'dist-tag add @prisma/orm-b@8.1.0 latest',
          'dist-tag add @prisma/orm-c@8.1.0 latest',
        ],
        output: 'version=8.1.0',
      },
    );
  });

  for (const [what, packages] of [
    ['a name that is not one of ours', [{ name: 'left-pad', version: '8.1.0' }]],
    ['a version that is not a version', [{ name: '@prisma/orm-a', version: '8.1.0 --tag x' }]],
    ['no package', []],
  ]) {
    it(`refuses a plan with ${what}, before any registry call`, () => {
      const result = runMove({ version: '8.1.0', packages });
      assert.notEqual(result.status, 0);
      assert.deepEqual(result.moves, []);
    });
  }

  it('moves nothing when a package is missing from the registry', () => {
    const result = runMove(plan, { missing: ['@prisma/orm-c@8.1.0'] });
    assert.notEqual(result.status, 0);
    assert.deepEqual(result.moves, []);
    assert.match(result.log, /@prisma\/orm-c@8\.1\.0 is not on the registry/);
  });

  it('says which packages moved, and that a rerun finishes, when a move fails part-way', () => {
    const result = runMove(plan, { failing: ['@prisma/orm-b@8.1.0'] });
    assert.notEqual(result.status, 0);
    assert.match(
      result.log,
      /Moved in this run: @prisma\/orm-a\. Run the workflow again to move the rest/,
    );
    assert.deepEqual(result.moves, [
      'dist-tag add @prisma/orm-a@8.1.0 latest',
      'dist-tag add @prisma/orm-b@8.1.0 latest',
      'dist-tag add @prisma/orm-b@8.1.0 latest',
    ]);
  });
});

describe('semver_lt', () => {
  it('orders versions by Semantic Versioning precedence, prerelease identifiers included', () => {
    const ordered = [
      '8.0.0-rc.9',
      '8.0.0-rc.10',
      '8.0.1-dev.40',
      '8.0.1-ea.0',
      '8.0.1-preview.2',
      '8.0.1-rc.0',
      '8.0.1',
      '8.1.0',
      '8.10.0',
      '10.0.0',
    ];
    const pairs = ordered.flatMap((lower, index) =>
      ordered.slice(index + 1).map((higher) => [lower, higher]),
    );
    const script = [
      semverLt,
      ...pairs.map(
        ([lower, higher]) =>
          `semver_lt ${lower} ${higher} && ! semver_lt ${higher} ${lower} || echo "wrong: ${lower} ${higher}"`,
      ),
      ...ordered.map((version) => `! semver_lt ${version} ${version} || echo "wrong: ${version}"`),
    ].join('\n');
    const result = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { LC_ALL: 'C' } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '');
  });
});

describe('the move step and a plan older than latest', () => {
  const stale = { version: '8.1.0', packages: [{ name: '@prisma/orm-a', version: '8.1.0' }] };

  it('refuses to move latest back, and moves nothing, when the plan is from an earlier run', () => {
    const result = runMove(stale, { latest: { '@prisma/orm-a': '8.2.0' } });
    assert.notEqual(result.status, 0);
    assert.deepEqual(result.moves, []);
    assert.match(result.log, /from 8\.2\.0 back to 8\.1\.0.*allow-downgrade/);
  });

  it('moves latest back with allow-downgrade on', () => {
    const result = runMove(stale, { latest: { '@prisma/orm-a': '8.2.0' }, allowDowngrade: true });
    assert.equal(result.status, 0, result.log);
    assert.deepEqual(result.moves, ['dist-tag add @prisma/orm-a@8.1.0 latest']);
  });

  it('moves nothing when reading the current latest fails, since a move back cannot be ruled out', () => {
    const result = runMove(stale, {
      latest: { '@prisma/orm-a': '8.2.0' },
      lookupFailsOnce: ['@prisma/orm-a'],
    });
    assert.notEqual(result.status, 0);
    assert.deepEqual(result.moves, []);
    assert.match(result.log, /Reading the current latest of @prisma\/orm-a failed/);
  });

  it('treats a latest on a development build as no release, so moving off it is not back', () => {
    const result = runMove(stale, { latest: { '@prisma/orm-a': '8.2.0-dev.3' } });
    assert.equal(result.status, 0, result.log);
    assert.deepEqual(result.moves, ['dist-tag add @prisma/orm-a@8.1.0 latest']);
  });
});

// Runs the mark-latest step against a stand-in GitHub client. `prerelease` says whether the
// release is a pre-release; `latest` is the tag of GitHub's current Latest release, if any.
// `latest` is the tag of GitHub's current Latest release; leave it out for a repository with none,
// or set `lookupFails` for a lookup that fails for another reason.
function runMark(
  version,
  { prerelease = false, latest, lookupFails = false, allowDowngrade = false } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'promote-mark-'));
  try {
    const calls = join(dir, 'calls');
    writeFileSync(
      join(dir, 'gh'),
      [
        '#!/usr/bin/env bash',
        `echo "$*" >> "${calls}"`,
        `if [ "$1 $2" = "release view" ]; then echo ${prerelease}; exit 0; fi`,
        lookupFails
          ? 'if [ "$1" = api ]; then echo "gh: Server Error (HTTP 502)" >&2; exit 1; fi'
          : latest === undefined
            ? 'if [ "$1" = api ]; then echo "gh: Not Found (HTTP 404)" >&2; exit 1; fi'
            : `if [ "$1" = api ]; then echo ${latest}; exit 0; fi`,
        'exit 0',
        '',
      ].join('\n'),
    );
    chmodSync(join(dir, 'gh'), 0o755);
    const result = spawnSync('bash', ['--norc', '-e', '-c', markStep.run], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        VERSION: version,
        GITHUB_REPOSITORY: 'prisma/orm',
        RUNNER_TEMP: dir,
        SEMVER_LT: semverLt,
        ALLOW_DOWNGRADE: String(allowDowngrade),
      },
    });
    return {
      status: result.status,
      log: `${result.stdout}${result.stderr}`,
      edits: read(calls)
        .split('\n')
        .filter((line) => line.startsWith('release edit')),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('the mark-latest step', () => {
  const edit = ['release edit v8.1.0 --repo prisma/orm --latest'];

  it('marks a stable release Latest when it is newer than the current one, or there is none', () => {
    assert.deepEqual(runMark('8.1.0', { latest: 'v8.0.1' }).edits, edit);
    assert.deepEqual(runMark('8.1.0').edits, edit);
  });

  it('marks nothing when reading the current Latest release fails, since a move back cannot be ruled out', () => {
    const result = runMark('8.1.0', { lookupFails: true });
    assert.notEqual(result.status, 0);
    assert.deepEqual(result.edits, []);
    assert.match(result.log, /Reading the repository's Latest release failed/);
  });

  it('leaves a pre-release unmarked', () => {
    const result = runMark('8.0.0-rc.26', { prerelease: true, latest: 'v8.0.0-rc.25' });
    assert.equal(result.status, 0, result.log);
    assert.deepEqual(result.edits, []);
  });

  it('refuses to mark an older release Latest, as a rerun of an earlier run would', () => {
    const result = runMark('8.1.0', { latest: 'v8.2.0' });
    assert.notEqual(result.status, 0);
    assert.deepEqual(result.edits, []);
    assert.match(result.log, /v8\.2\.0, newer than v8\.1\.0.*allow-downgrade/);
  });

  it('marks an older release Latest with allow-downgrade on', () => {
    assert.deepEqual(runMark('8.1.0', { latest: 'v8.2.0', allowDowngrade: true }).edits, edit);
  });
});
