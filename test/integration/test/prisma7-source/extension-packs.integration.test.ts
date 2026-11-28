import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import citext from '@internal/extension-citext/control';
import pgvector from '@internal/extension-pgvector/control';
import postgis from '@internal/extension-postgis/control';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { dirname, join } from 'pathe';
import { describe, expect, it } from 'vitest';

const descriptors = new Map([pgvector, postgis, citext].map((pack) => [pack.id, pack]));
const internalPackages = new Map([
  ['@internal/extension-pgvector', pgvector.id],
  ['@internal/extension-postgis', postgis.id],
  ['@internal/extension-citext', citext.id],
]);
const publicPackagesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../packages/9-public',
);

interface PublishedPackage {
  readonly name: string;
  readonly exports: Record<string, string>;
  readonly devDependencies: Record<string, string>;
}

function publishedPackage(name: string): PublishedPackage {
  return JSON.parse(readFileSync(join(publicPackagesDir, name, 'package.json'), 'utf8'));
}

interface SerializedNamespaces {
  readonly storage: {
    readonly namespaces: Record<string, { readonly entries: { readonly extension?: object } }>;
  };
}

function declaredExtensions(contractJson: unknown): string[] {
  return Object.values((contractJson as SerializedNamespaces).storage.namespaces).flatMap(
    (namespace) => Object.keys(namespace.entries.extension ?? {}),
  );
}

/** Packs the binding names that are published from their own repositories, which check the pack side of the mapping. */
const packsPublishedElsewhere = new Map([
  [
    'pg_search',
    {
      id: 'paradedb',
      importName: 'paradedb',
      importPath: '@prisma/orm-extension-paradedb/control',
    },
  ],
]);

describe('the Prisma 7 binding’s extension packs', () => {
  for (const [extension, pack] of Object.entries(prisma7PostgresBinding.extensions.packs)) {
    const publishedElsewhere = packsPublishedElsewhere.get(extension);
    if (publishedElsewhere !== undefined) {
      it(`names the package published from its own repository for ${extension}`, () => {
        expect(pack).toEqual(publishedElsewhere);
      });
      continue;
    }

    it(`names the pack whose contract declares ${extension}`, () => {
      const descriptor = descriptors.get(pack.id);
      expect(descriptor?.id).toBe(pack.id);
      expect(declaredExtensions(descriptor?.contractSpace?.contractJson)).toContain(extension);
    });

    it(`names the published package that ships the pack declaring ${extension}`, () => {
      const [, packageName, entry] = /^(@[^/]+\/[^/]+)\/(.+)$/.exec(pack.importPath) ?? [];
      const published = publishedPackage(packageName ?? '');
      expect(published.name).toBe(packageName);
      expect(Object.keys(published.exports)).toContain(`./${entry}`);
      const shipped = Object.keys(published.devDependencies).map((name) =>
        internalPackages.get(name),
      );
      expect(shipped).toContain(pack.id);
    });
  }
});
