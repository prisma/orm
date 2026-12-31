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
  // A setup file of the tests has loaded the codecs already.
  vi.resetModules();
  const { SqlFloatCodec, SqlIntCodec, SqlCharCodec } = await import(
    '@internal/sql-relational-core/ast'
  );
  const { readsDirectly } = await import('@internal/sql-relational-core/family-wiring');
  const wrappers = [SqlIntCodec, SqlFloatCodec, SqlCharCodec].map((one) => wrap(one, 'fromWire'));
  const { PgFloatCodec, PgIntCodec, pgFloatDescriptor, pgIntDescriptor } = await import(
    '../src/core/codecs'
  );
  const int = pgIntDescriptor.factory()({ name: 'int' });
  const float = pgFloatDescriptor.factory()({ name: 'float' });
  const read = async () => {
    const { fromWire: intFromWire } = int as { fromWire: Method };
    const { fromWire: floatFromWire } = float as { fromWire: Method };
    return [
      await int.fromWire('7', {}),
      await float.fromWire('1.5', {}),
      await intFromWire('7', {}),
      await floatFromWire('1.5', {}),
      readsDirectly(int) && readsDirectly(float),
    ];
  };

  expect([int, float]).toEqual([expect.any(PgIntCodec), expect.any(PgFloatCodec)]);
  expect(await read()).toEqual([7, 1.5, 7, 1.5, true]);
  expect(wrappers.map(({ calls }) => calls())).toEqual([0, 0, 0]);
  for (const { undo } of wrappers) undo();
  expect(await read()).toEqual([7, 1.5, 7, 1.5, true]);
});
