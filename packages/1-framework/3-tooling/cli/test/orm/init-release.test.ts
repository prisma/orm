import { afterEach, describe, expect, it, vi } from 'vitest';
import { releaseVersionOf } from '../../src/orm/init-release';
import { lookUpReleaseVersion } from '../../src/orm/registry-keywords';

const TOOLCHAIN = '@prisma/orm-toolchain';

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

  it('finds none for a release the package has no version of', () => {
    expect(
      releaseVersionOf({ '8.0.0-rc.44': { [TOOLCHAIN]: '8.0.0-rc.44' } }, '8.0.0-rc.45'),
    ).toEqual({ kind: 'none-admits' });
  });

  it('cannot tell for a package that names no toolchain peer', () => {
    expect(releaseVersionOf({ '1.0.0': { pg: '^8.0.0' } }, '8.0.0-rc.45')).toEqual({
      kind: 'unknown',
    });
  });
});

describe('lookUpReleaseVersion', () => {
  const requested: string[] = [];

  function registry(documents: Readonly<Record<string, unknown>>): void {
    vi.stubGlobal('fetch', async (url: string | URL) => {
      requested.push(String(url));
      const body = documents[String(url)];
      return body === undefined
        ? new Response('{}', { status: 404 })
        : new Response(JSON.stringify(body), { status: 200 });
    });
  }

  const options = { env: {}, signal: new AbortController().signal };

  afterEach(() => {
    vi.unstubAllGlobals();
    requested.length = 0;
  });

  it("reads the toolchain the running prisma pins, then the package's version from that release", async () => {
    registry({
      'https://registry.npmjs.org/prisma/8.0.0-rc.45': {
        name: 'prisma',
        version: '8.0.0-rc.45',
        dependencies: { [TOOLCHAIN]: '8.0.0-rc.29' },
      },
      'https://registry.npmjs.org/@prisma%2Form-postgres': {
        name: '@prisma/orm-postgres',
        versions: {
          '8.0.0-rc.28': { peerDependencies: { [TOOLCHAIN]: '8.0.0-rc.28' } },
          '8.0.0-rc.29': { peerDependencies: { [TOOLCHAIN]: '8.0.0-rc.29' } },
          '8.0.0-rc.30': { peerDependencies: { [TOOLCHAIN]: '8.0.0-rc.30' } },
        },
      },
    });

    expect(await lookUpReleaseVersion('@prisma/orm-postgres', '8.0.0-rc.45', options)).toEqual({
      kind: 'found',
      version: '8.0.0-rc.29',
    });
  });

  it('cannot tell when the running prisma is not on the registry, as for a preview build', async () => {
    registry({});

    expect(await lookUpReleaseVersion('@prisma/orm-postgres', '0.0.0-pr.123.abc', options)).toEqual(
      { kind: 'unknown' },
    );
    expect(requested).toEqual(['https://registry.npmjs.org/prisma/0.0.0-pr.123.abc']);
  });
});
