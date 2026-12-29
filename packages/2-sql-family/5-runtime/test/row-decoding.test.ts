import {
  ColumnRef,
  ProjectionItem,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { sharedColumns } from '@internal/sql-relational-core/family-wiring';
import { describe, expect, it } from 'vitest';
import { RowDecoding, sqlNativeArrayListDecoder } from '../src/codecs/decoding';

const columns = ['id', 'email'].map((name) => ProjectionItem.of(name, ColumnRef.of('users', name)));
const select = (projection: ReadonlyArray<ProjectionItem>) =>
  SelectAst.from(TableSource.named('users')).withProjection(projection);
const answer = ['id', 'email'];
const names = { id: 'key', email: 'mail' };

function decoders(projection: ReadonlyArray<ProjectionItem>) {
  const decoding = new RowDecoding(undefined);
  return (
    fields: readonly string[],
    given?: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ) =>
    decoding.valuesDecoder(
      fields,
      decoding.contextOf(select(projection)),
      signal === undefined ? {} : { signal },
      sqlNativeArrayListDecoder,
      given,
    );
}

describe('the decoder of a list of columns that queries share', () => {
  it('is made once for the same answer', () => {
    const decoderFor = decoders(sharedColumns(columns));
    const decode = decoderFor(answer, names);

    expect(decoderFor([...answer], names)).toBe(decode);
    expect(decode([1, 'a@example.com'])).toEqual({ key: 1, mail: 'a@example.com' });
  });

  it('is made again when the server answers with other columns', () => {
    const decoderFor = decoders(sharedColumns(columns));

    expect(decoderFor(answer)([1, 'a'])).toEqual({ id: 1, email: 'a' });
    expect(decoderFor(['email', 'id'])(['a', 1])).toEqual({ id: 1, email: 'a' });
    expect(() => decoderFor(['id'])([1])).toThrow('Row missing projection alias "email"');
    expect(decoderFor(answer)([1, 'a'])).toEqual({ id: 1, email: 'a' });
  });

  it('is made again for other names', () => {
    const decoderFor = decoders(sharedColumns(columns));

    expect(decoderFor(answer, names)([1, 'a'])).toEqual({ key: 1, mail: 'a' });
    expect(decoderFor(answer)([1, 'a'])).toEqual({ id: 1, email: 'a' });
  });

  it('never outlives a call that can be aborted', () => {
    const decoderFor = decoders(sharedColumns(columns));
    const { signal } = new AbortController();
    const abortable = decoderFor(answer, names, AbortSignal.abort());

    expect(() => abortable([1, 'a'])).toThrow('aborted');
    expect(decoderFor(answer, names, signal)).not.toBe(decoderFor(answer, names, signal));
    expect(decoderFor(answer, names)([1, 'a'])).toEqual({ key: 1, mail: 'a' });
  });
});

it('the decoder of any other list is made for each query', () => {
  const decoderFor = decoders(columns);

  expect(decoderFor(answer)).not.toBe(decoderFor(answer));
});
