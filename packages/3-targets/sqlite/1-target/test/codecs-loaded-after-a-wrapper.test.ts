import { expect, it, vi } from 'vitest';

type Method = (this: unknown, value: unknown, ctx: object) => Promise<unknown>;

/** Wraps a method on a class, as a file for instrumentation does before it loads anything else, and counts its calls. */
function wrap(codecClass: { prototype: object }, name: 'fromWire' | 'toWire') {
  const { prototype } = codecClass;
  const own: Method = Reflect.get(prototype, name);
  let calls = 0;
  Reflect.set(prototype, name, function (this: unknown, value: unknown, ctx: object) {
    calls += 1;
    return own.call(this, value, ctx);
  });
  return { calls: () => calls, undo: () => Reflect.set(prototype, name, own) };
}

it('our codecs convert in their own way when their parents were wrapped before they loaded', async () => {
  // Another file may have loaded the codecs already.
  vi.resetModules();
  const { SqlCharCodec, SqlFloatCodec, SqlIntCodec, SqlRawCodec, SqlVarcharCodec } = await import(
    '@internal/sql-relational-core/ast'
  );
  const { readsDirectly, writesDirectly } = await import(
    '@internal/sql-relational-core/family-wiring'
  );
  const wrappers = [SqlIntCodec, SqlFloatCodec, SqlCharCodec, SqlRawCodec].map((one) =>
    wrap(one, 'fromWire'),
  );
  wrappers.push(wrap(SqlFloatCodec, 'toWire'));
  // SQLite uses this class itself, so its wrapper has to be called.
  const varcharWrapper = wrap(SqlVarcharCodec, 'fromWire');
  const codecs = await import('../src/core/codecs');
  const instance = { name: 'test' };
  const int = codecs.sqliteSqlIntDescriptor.factory()(instance);
  const float = codecs.sqliteSqlFloatDescriptor.factory()(instance);
  const char = codecs.sqliteSqlCharDescriptor.factory({ length: 3 })(instance);
  const raw = codecs.sqliteSqlRawDescriptor.factory({ sql: 'blob' })(instance);
  const varchar = codecs.sqliteSqlVarcharDescriptor.factory({ length: 3 })(instance);
  const check = async () => {
    expect([
      await (int as { fromWire: Method }).fromWire('7', {}),
      await (float as { fromWire: Method }).fromWire('Infinity', {}),
      await char.fromWire('a  ', {}),
      await raw.fromWire(['01'], {}),
    ]).toEqual([7, Number.POSITIVE_INFINITY, 'a  ', new Uint8Array([1])]);
    await expect(float.toWire(Number.NaN, {})).rejects.toThrow();
    expect([int, float, char, raw].map(readsDirectly)).toEqual([true, true, true, true]);
    expect(writesDirectly(float)).toBe(true);
  };

  await check();
  expect(wrappers.map(({ calls }) => calls())).toEqual([0, 0, 0, 0, 0]);
  expect([readsDirectly(varchar), await varchar.fromWire('a', {}), varcharWrapper.calls()]).toEqual(
    [false, 'a', 1],
  );
  for (const { undo } of [...wrappers, varcharWrapper]) undo();
  await check();
  expect([readsDirectly(varchar), await varchar.fromWire('a', {}), varcharWrapper.calls()]).toEqual(
    [true, 'a', 1],
  );
});
