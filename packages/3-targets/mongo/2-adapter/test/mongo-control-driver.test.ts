import type { ControlDriverInstance } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { isMongoControlDriver } from '../src/core/migrations/mongo-control-driver';

const taggedClose = { familyId: 'mongo', targetId: 'mongo', close: async () => {} } as const;

describe('isMongoControlDriver', () => {
  it('true when the mongo control driver exposes an execute() transport and a db', () => {
    const driver = { ...taggedClose, execute: async function* () {}, db: {} };
    expect(isMongoControlDriver(driver)).toBe(true);
  });

  it('false when the execute() transport is absent', () => {
    const driver = { ...taggedClose, db: {} };
    expect(isMongoControlDriver(driver)).toBe(false);
  });

  it.each([{}, { db: undefined }, { db: null }])('false when the db is missing: %o', (rest) => {
    const driver = { ...taggedClose, execute: async function* () {}, ...rest };
    expect(isMongoControlDriver(driver)).toBe(false);
  });

  it('false when targetId is not mongo even with an execute() transport and a db', () => {
    const driver: ControlDriverInstance<'mongo', string> = {
      familyId: 'mongo',
      targetId: 'other',
      close: async () => {},
      execute: async function* () {},
      db: {},
    } as ControlDriverInstance<'mongo', string>;
    expect(isMongoControlDriver(driver)).toBe(false);
  });
});
