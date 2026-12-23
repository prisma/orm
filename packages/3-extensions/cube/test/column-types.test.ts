import { describe, expect, it } from 'vitest';
import { cube } from '../src/exports/column-types';
import { contract } from './fixtures/contract';

describe('cube column type', () => {
  it('describes a pg/cube@1 column', () => {
    expect(cube()).toEqual({ codecId: 'pg/cube@1' });
  });

  it('builds a column of the cube/cube data type', () => {
    const [namespace] = Object.values(contract.storage.namespaces);
    expect(namespace?.entries.table?.['place']?.columns['position']).toMatchObject({
      dataType: 'cube/cube',
      codecId: 'pg/cube@1',
    });
  });
});
