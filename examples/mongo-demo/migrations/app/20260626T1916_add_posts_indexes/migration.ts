#!/usr/bin/env -S node
import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/67f1d52f18da541ccd030486b4ec0eb47de26edffdd25153ba30b5b9a00c474c/contract';
import endContract from '../../snapshots/67f1d52f18da541ccd030486b4ec0eb47de26edffdd25153ba30b5b9a00c474c/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/a1ebf73d8178cd813d14b3bd01ec1c29a43b3d82c071c5d2dbeea975b3ea3ea2/contract';
import startContract from '../../snapshots/a1ebf73d8178cd813d14b3bd01ec1c29a43b3d82c071c5d2dbeea975b3ea3ea2/contract.json' with {
  type: 'json',
};

class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      createIndex('posts', [{ direction: 1, field: 'authorId' }], {}),
      createIndex(
        'posts',
        [
          { direction: -1, field: 'createdAt' },
          { direction: 1, field: 'authorId' },
        ],
        {},
      ),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
