import { readFileSync } from 'node:fs';
import { join } from 'pathe';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readRunningToolchainVersion, releaseVersionOf } from '../../src/orm/init-release';
import {
  lookUpReleaseVersion,
  REGISTRY_LOOKUP_TIMEOUT_MILLIS,
  REGISTRY_PACKUMENT_LIMIT_BYTES,
} from '../../src/orm/registry-keywords';

const TOOLCHAIN = '@prisma/orm-toolchain';

describe('readRunningToolchainVersion', () => {
  it('finds the published toolchain through its own #toolchain-manifest import', () => {
    const manifest = JSON.parse(
      readFileSync(
        join(import.meta.dirname, '../../../../../9-public/@prisma/orm-toolchain/package.json'),
        'utf-8',
      ),
    );

    expect({
      name: manifest.name,
      mapping: manifest.imports?.['#toolchain-manifest'],
    }).toEqual({ name: TOOLCHAIN, mapping: './package.json' });
  });

  it('gives no version when the code does not run from @prisma/orm-toolchain, as from source', () => {
    expect(readRunningToolchainVersion()).toBeUndefined();
  });
});

describe('releaseVersionOf', () => {
  it('picks the version whose toolchain peer is the running toolchain, on the release candidates', () => {
    expect(
      releaseVersionOf(
        {
          '8.0.0-rc.44': { [TOOLCHAIN]: '8.0.0-rc.44' },
          '8.0.0-rc.45': { [TOOLCHAIN]: '8.0.0-rc.45' },
          '8.0.0-rc.46': { [TOOLCHAIN]: '8.0.0-rc.46' },
        },
        '8.0.0-rc.45',
      ),
    ).toEqual({ kind: 'found', version: '8.0.0-rc.45' });
  });

  it('picks the newest version at a maturity level of its own whose toolchain range admits the running one', () => {
    expect(
      releaseVersionOf(
        {
          '8.1.0-ea.0': { [TOOLCHAIN]: '~8.1.0' },
          '8.1.0-ea.1': { [TOOLCHAIN]: '~8.1.0' },
          '8.2.0-ea.0': { [TOOLCHAIN]: '~8.2.0' },
          '8.0.1-ea.0': { [TOOLCHAIN]: '~8.0.1' },
        },
        '8.1.2',
      ),
    ).toEqual({ kind: 'found', version: '8.1.0-ea.1' });
  });

  it('finds none for a release the package has no version of, naming its newest', () => {
    expect(
      releaseVersionOf(
        {
          '8.0.0-rc.43': { [TOOLCHAIN]: '8.0.0-rc.43' },
          '8.0.0-rc.44': { [TOOLCHAIN]: '8.0.0-rc.44' },
        },
        '8.0.0-rc.45',
      ),
    ).toEqual({
      kind: 'none-admits',
      newest: { version: '8.0.0-rc.44', toolchainRange: '8.0.0-rc.44' },
    });
  });

  it('ties no version to a release for a package that names no toolchain peer', () => {
    expect(releaseVersionOf({ '1.0.0': { pg: '^8.0.0' } }, '8.0.0-rc.45')).toEqual({
      kind: 'no-toolchain-peer',
    });
  });
});

describe('lookUpReleaseVersion', () => {
  const REGISTRY = 'https://registry.npmjs.org';
  const TAGS_URL = `${REGISTRY}/-/package/@prisma%2Form-postgres/dist-tags`;
  const PACKUMENT_URL = `${REGISTRY}/@prisma%2Form-postgres`;
  const requested: { readonly url: string; readonly accept: string | null }[] = [];

  type Answer = () => Promise<Response>;

  function json(body: unknown): Answer {
    return async () => new Response(JSON.stringify(body), { status: 200 });
  }

  function manifestAt(version: string, toolchainRange: string): Answer {
    return json({
      name: '@prisma/orm-postgres',
      version,
      peerDependencies: { [TOOLCHAIN]: toolchainRange },
    });
  }

  /** A body that sends its first bytes and then nothing more. */
  function stalled(): Answer {
    return async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"name":'));
          },
        }),
        { status: 200 },
      );
  }

  function registry(answers: Readonly<Record<string, Answer>>): void {
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
      requested.push({ url: String(url), accept: new Headers(init?.headers).get('accept') });
      const answer = answers[String(url)];
      return answer === undefined ? new Response('{}', { status: 404 }) : answer();
    });
  }

  const options = { env: {}, signal: new AbortController().signal };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    requested.length = 0;
  });

  it("finds the release's version among the versions the dist-tags name, without the full list", async () => {
    registry({
      [TAGS_URL]: json({ latest: '8.0.0-rc.28', next: '8.0.0-rc.29', dev: '8.0.0-rc.30-dev.3' }),
      [`${PACKUMENT_URL}/8.0.0-rc.28`]: manifestAt('8.0.0-rc.28', '8.0.0-rc.28'),
      [`${PACKUMENT_URL}/8.0.0-rc.29`]: manifestAt('8.0.0-rc.29', '8.0.0-rc.29'),
      [`${PACKUMENT_URL}/8.0.0-rc.30-dev.3`]: manifestAt('8.0.0-rc.30-dev.3', '8.0.0-rc.30-dev.3'),
    });

    expect(await lookUpReleaseVersion('@prisma/orm-postgres', '8.0.0-rc.29', options)).toEqual({
      kind: 'found',
      version: '8.0.0-rc.29',
    });
    expect(requested.map(({ url }) => url)).not.toContain(PACKUMENT_URL);
  });

  it('reads the abbreviated list of every version when no dist-tag admits the running toolchain', async () => {
    registry({
      [TAGS_URL]: json({ latest: '8.0.0-rc.28' }),
      [`${PACKUMENT_URL}/8.0.0-rc.28`]: manifestAt('8.0.0-rc.28', '8.0.0-rc.28'),
      [PACKUMENT_URL]: json({
        name: '@prisma/orm-postgres',
        versions: {
          '8.0.0-rc.27': { peerDependencies: { [TOOLCHAIN]: '8.0.0-rc.27' } },
          '8.0.0-rc.28': { peerDependencies: { [TOOLCHAIN]: '8.0.0-rc.28' } },
        },
      }),
    });

    expect(await lookUpReleaseVersion('@prisma/orm-postgres', '8.0.0-rc.27', options)).toEqual({
      kind: 'found',
      version: '8.0.0-rc.27',
    });
    expect(requested.find(({ url }) => url === PACKUMENT_URL)?.accept).toMatch(
      /^application\/vnd\.npm\.install-v1\+json/,
    );
  });

  it('names the registry and the newest version when no version admits the running toolchain', async () => {
    registry({
      [TAGS_URL]: json({ latest: '8.0.0-rc.28' }),
      [`${PACKUMENT_URL}/8.0.0-rc.28`]: manifestAt('8.0.0-rc.28', '8.0.0-rc.28'),
      [PACKUMENT_URL]: json({
        name: '@prisma/orm-postgres',
        versions: { '8.0.0-rc.28': { peerDependencies: { [TOOLCHAIN]: '8.0.0-rc.28' } } },
      }),
    });

    expect(await lookUpReleaseVersion('@prisma/orm-postgres', '8.0.0-rc.45', options)).toEqual({
      kind: 'none-admits',
      registry: REGISTRY,
      newest: { version: '8.0.0-rc.28', toolchainRange: '8.0.0-rc.28' },
    });
  });

  it('reads no full list for a package whose tagged versions name no toolchain peer', async () => {
    registry({
      [TAGS_URL]: json({ latest: '1.0.0' }),
      [`${PACKUMENT_URL}/1.0.0`]: json({ name: '@prisma/orm-postgres', version: '1.0.0' }),
    });

    expect(await lookUpReleaseVersion('@prisma/orm-postgres', '8.0.0-rc.45', options)).toEqual({
      kind: 'no-toolchain-peer',
    });
    expect(requested.map(({ url }) => url)).not.toContain(PACKUMENT_URL);
  });

  it('reads the abbreviated list of every version when the dist-tags cannot be read', async () => {
    registry({
      [PACKUMENT_URL]: json({
        name: '@prisma/orm-postgres',
        versions: { '8.0.0-rc.29': { peerDependencies: { [TOOLCHAIN]: '8.0.0-rc.29' } } },
      }),
    });

    expect(await lookUpReleaseVersion('@prisma/orm-postgres', '8.0.0-rc.29', options)).toEqual({
      kind: 'found',
      version: '8.0.0-rc.29',
    });
  });

  it('reads the abbreviated list of every version when a tagged version cannot be read', async () => {
    registry({
      [TAGS_URL]: json({ latest: '8.0.0-rc.28', next: '8.0.0-rc.29' }),
      [`${PACKUMENT_URL}/8.0.0-rc.28`]: manifestAt('8.0.0-rc.28', '8.0.0-rc.28'),
      [`${PACKUMENT_URL}/8.0.0-rc.29`]: async () => new Response('oops', { status: 500 }),
      [PACKUMENT_URL]: json({
        name: '@prisma/orm-postgres',
        versions: { '8.0.0-rc.29': { peerDependencies: { [TOOLCHAIN]: '8.0.0-rc.29' } } },
      }),
    });

    expect(await lookUpReleaseVersion('@prisma/orm-postgres', '8.0.0-rc.29', options)).toEqual({
      kind: 'found',
      version: '8.0.0-rc.29',
    });
  });

  it('says the registry has no such package only when the list of every version is missing too', async () => {
    registry({});

    expect(await lookUpReleaseVersion('@prisma/orm-postgres', '8.0.0-rc.29', options)).toEqual({
      kind: 'unread',
      registry: REGISTRY,
      cause: 'the registry has no package @prisma/orm-postgres',
    });
    expect(requested.map(({ url }) => url)).toEqual([TAGS_URL, PACKUMENT_URL]);
  });

  it('says the registry could not be read when an answer is not JSON', async () => {
    registry({
      [TAGS_URL]: async () => new Response('<html>proxy login</html>', { status: 200 }),
      [PACKUMENT_URL]: async () => new Response('<html>proxy login</html>', { status: 200 }),
    });

    expect(await lookUpReleaseVersion('@prisma/orm-postgres', '8.0.0-rc.45', options)).toEqual({
      kind: 'unread',
      registry: REGISTRY,
      cause: expect.stringMatching(/^the registry's answer is not a package manifest/),
    });
  });

  it('says the registry could not be read when the list of versions is larger than the limit', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    registry({
      [TAGS_URL]: json({ latest: '8.0.0-rc.28' }),
      [`${PACKUMENT_URL}/8.0.0-rc.28`]: manifestAt('8.0.0-rc.28', '8.0.0-rc.28'),
      [PACKUMENT_URL]: async () => {
        let sent = 0;
        return new Response(
          new ReadableStream({
            pull(controller) {
              sent += chunk.byteLength;
              controller.enqueue(chunk);
              if (sent > REGISTRY_PACKUMENT_LIMIT_BYTES) controller.close();
            },
          }),
          { status: 200 },
        );
      },
    });

    expect(await lookUpReleaseVersion('@prisma/orm-postgres', '8.0.0-rc.45', options)).toEqual({
      kind: 'unread',
      registry: REGISTRY,
      cause: `the registry's answer is larger than ${REGISTRY_PACKUMENT_LIMIT_BYTES / 1024 / 1024} MiB`,
    });
  });

  it('gives every read one time limit together', async () => {
    vi.useFakeTimers();
    registry({
      [TAGS_URL]: async () => {
        await new Promise((resolve) => setTimeout(resolve, REGISTRY_LOOKUP_TIMEOUT_MILLIS - 1));
        return new Response(JSON.stringify({ latest: '8.0.0-rc.28' }), { status: 200 });
      },
      [`${PACKUMENT_URL}/8.0.0-rc.28`]: stalled(),
      [PACKUMENT_URL]: stalled(),
    });

    const pending = lookUpReleaseVersion('@prisma/orm-postgres', '8.0.0-rc.45', options);
    await vi.advanceTimersByTimeAsync(REGISTRY_LOOKUP_TIMEOUT_MILLIS);

    expect(await pending).toEqual({
      kind: 'unread',
      registry: REGISTRY,
      cause: `the registry did not answer within ${REGISTRY_LOOKUP_TIMEOUT_MILLIS / 1000} seconds`,
    });
  });

  it('rethrows the reason when the run is cancelled', async () => {
    registry({ [TAGS_URL]: stalled() });
    const run = new AbortController();
    const reason = new DOMException('cancelled', 'AbortError');

    const pending = lookUpReleaseVersion('@prisma/orm-postgres', '8.0.0-rc.45', {
      env: {},
      signal: run.signal,
    });
    run.abort(reason);

    await expect(pending).rejects.toBe(reason);
  });
});
