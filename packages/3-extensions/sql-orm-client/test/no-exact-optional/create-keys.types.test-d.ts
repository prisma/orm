import { expectTypeOf, test } from 'vitest';
import type { Collection } from '../../src/collection';
import type { Contract } from '../fixtures/create-keys/generated/contract';

declare const documents: Collection<Contract, 'Document'>;

type DocumentRow = Parameters<typeof documents.create>[0];

declare const sheets: NonNullable<DocumentRow['sheets']>;

// With `exactOptionalPropertyTypes` an optional property refuses `undefined`, so these calls compile only without it, as in release 8.0.1.
test('a row whose key or own callback may be undefined is accepted beside another callback', () => {
  expectTypeOf((folder: DocumentRow['folder']) =>
    documents.create({ title: 'Plan', folder, sheets }),
  ).toBeFunction();
  expectTypeOf((tenantId: number | undefined, folderNumber: number | undefined) =>
    documents.create({ title: 'Plan', tenantId, folderNumber, sheets }),
  ).toBeFunction();
});

test('a row that certainly lacks its key is refused', () => {
  // @ts-expect-error tenantId and folderNumber are required
  documents.create({ title: 'Plan', sheets });
});
