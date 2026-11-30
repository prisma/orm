import { deepStrictEqual } from 'node:assert/strict';
import { describe, it } from 'node:test';
import { signaturesNamingLevelsOf } from './signature-levels.mjs';

const api = (...lines) => `# header\n${lines.join('\n')}\n`;

describe('signaturesNamingLevelsOf', () => {
  it('finds a GA export and a GA member whose signature names a type below GA', () => {
    deepStrictEqual(
      signaturesNamingLevelsOf({
        packageName: '@prisma/orm-example',
        apiText: api(
          './runtime: interface Provider, required method connection(): Promise<Partial<Ea_Start>>',
          './runtime: function open(session: Preview_Session): void',
        ),
      }),
      [
        '@prisma/orm-example: ./runtime Provider.connection names Ea_Start',
        '@prisma/orm-example: ./runtime open names Preview_Session',
      ],
    );
  });

  it('allows a type below GA in an API whose own name, or member name, carries a level', () => {
    deepStrictEqual(
      signaturesNamingLevelsOf({
        packageName: '@prisma/orm-example',
        apiText: api(
          './runtime: interface Ea_Start, readonly required property [ea_start]: Rc_Detail',
          './runtime: class Base, protected required method ea_begin(owner: Ea_Start): void',
          './runtime: class Base, required method [ea_query](plan: Ea_Plan): void',
          './runtime: const ea_open: (start: Ea_Start) => void',
          './runtime: function plain(): Earth_Rock',
        ),
      }),
      [],
    );
  });

  it('finds a type below GA in a declaration a GA signature reaches without exporting it', () => {
    deepStrictEqual(
      signaturesNamingLevelsOf({
        packageName: '@prisma/orm-example',
        apiText: api(
          './runtime: function open(options: OpenOptions): void',
          '(not exported) interface OpenOptions, readonly required property session: Ea_Session',
          '(not exported) interface Ea_Hidden, readonly required property start: Ea_Start',
        ),
      }),
      ['@prisma/orm-example: (not exported) OpenOptions.session names Ea_Session'],
    );
  });
});
