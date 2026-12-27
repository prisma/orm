import { describe, expect, it } from 'vitest';
import { parseRefDocument, printRefDocument } from '../../src/formats/ref/versions';

const content = {
  hash: 'c'.repeat(64),
  invariants: ['backfill-users'],
  policies: { dataLoss: 'refuse' },
};

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to throw');
}

describe('ref file format version 1', () => {
  it('reads a version 1 file as this release writes it, policies included', () => {
    const written = {
      formatVersion: 1,
      hash: 'ab4b37f4e30e5935f5e9dc3b6cffb6fca4827e975950a41dfe30a10ed89f5cc3',
      invariants: ['backfill-exit-code'],
      policies: {
        change: ['migrate'],
        dataProtection: {
          dataLoss: 'data-loss-with-consent',
          accessWidening: 'access-widening-forbidden',
        },
      },
    };
    expect(parseRefDocument(written, '/r/production.json').assertOk()).toEqual({
      hash: 'ab4b37f4e30e5935f5e9dc3b6cffb6fca4827e975950a41dfe30a10ed89f5cc3',
      invariants: ['backfill-exit-code'],
      policies: {
        change: ['migrate'],
        dataProtection: {
          dataLoss: 'data-loss-with-consent',
          accessWidening: 'access-widening-forbidden',
        },
      },
    });
  });

  it('reads a version 1 file without policies, as head.json is written', () => {
    const written = {
      formatVersion: 1,
      hash: 'a0e4c3476c5fa8ce9aa00e6c403b4718161a5d06ff775f9cf14adfc0b675fd6c',
      invariants: [],
    };
    expect(parseRefDocument(written, '/r/head.json').assertOk()).toEqual({
      hash: 'a0e4c3476c5fa8ce9aa00e6c403b4718161a5d06ff775f9cf14adfc0b675fd6c',
      invariants: [],
    });
  });

  it('prints the format version first', () => {
    const document = printRefDocument(content);
    expect(Object.keys(document)[0]).toBe('formatVersion');
    expect(document).toEqual({ formatVersion: 1, ...content });
  });

  it('prints no policies for a ref without them', () => {
    expect(printRefDocument({ hash: content.hash, invariants: [] })).toEqual({
      formatVersion: 1,
      hash: content.hash,
      invariants: [],
    });
  });

  it('parses what it prints into the same ref', () => {
    const printed = JSON.parse(JSON.stringify(printRefDocument(content)));
    expect(parseRefDocument(printed, '/r/prod.json').assertOk()).toEqual(content);
  });

  it('refuses a file written by a newer release', () => {
    expect(
      caught(() => parseRefDocument({ ...content, formatVersion: 2 }, '/r/prod.json')),
    ).toMatchObject({ code: 'MIGRATION.FORMAT_VERSION_NEWER', where: { path: '/r/prod.json' } });
  });

  it('refuses a file with the old schemaVersion field', () => {
    expect(
      caught(() => parseRefDocument({ schemaVersion: '1', ...content }, '/r/prod.json')),
    ).toMatchObject({ code: 'MIGRATION.FORMAT_VERSION_MISSING' });
  });

  it('refuses a field it does not know', () => {
    const result = parseRefDocument({ formatVersion: 1, ...content, note: 'x' }, '/r/prod.json');
    expect(result.ok).toBe(false);
    expect(result.ok ? undefined : result.failure).toContain('note');
  });
});

describe('a ref file with no formatVersion, which a release candidate wrote', () => {
  it('is refused, with the advice to follow the upgrade instructions', () => {
    expect(caught(() => parseRefDocument(content, '/r/prod.json'))).toMatchObject({
      code: 'MIGRATION.FORMAT_VERSION_MISSING',
      why: expect.stringMatching(/ A pre-release of Prisma 8 wrote this file\.$/),
      nextActions: [
        {
          kind: 'open-url',
          label:
            'Follow the upgrade guide of each release since the one that wrote the file; the `stored-files-format-version` script of the 8.0.0-rc.25 to 8.0.0-rc.26 guide adds the format version',
          url: 'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading',
        },
      ],
      where: { path: '/r/prod.json' },
    });
  });
});
