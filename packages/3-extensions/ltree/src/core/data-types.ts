import { castUnchanged, type DataType, readJsonString } from '@internal/framework-components/codec';
import { sqlDataType } from '@internal/sql-contract/data-type';
import { pgText } from '@internal/target-postgres/data-types';

/**
 * A path in a tree, its labels separated by dots, such as `Top.Science.Astronomy`. Its stored form is the path as text, and it takes a value written as text unchanged.
 */
export const ltreeLtree = sqlDataType('ltree/ltree', {
  texts: [{ text: 'ltree', written: true, catalog: true }],
  read: (json) => readJsonString('ltree/ltree', json),
  casts: { [pgText.id]: castUnchanged },
});

/** A pattern that matches paths, such as `*.Science.*`. Only an operation's argument takes it. */
export const ltreeLquery = sqlDataType('ltree/lquery', {
  texts: [{ text: 'lquery', written: true, catalog: true }],
  read: (json) => readJsonString('ltree/lquery', json),
});

/** A full-text-like query over a path's labels, such as `Science & !Astronomy`. Only an operation's argument takes it. */
export const ltreeLtxtquery = sqlDataType('ltree/ltxtquery', {
  texts: [{ text: 'ltxtquery', written: true, catalog: true }],
  read: (json) => readJsonString('ltree/ltxtquery', json),
});

export const ltreeDataTypes: readonly DataType[] = [ltreeLtree, ltreeLquery, ltreeLtxtquery];
