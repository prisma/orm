import { describe, expect, it } from 'vitest';
import { detectionPatterns } from '../guide-detections';

const APP_GUIDE =
  'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md';

describe('the db-init-db-update-ref-rule detection', () => {
  const matches = (content: string) =>
    detectionPatterns(APP_GUIDE, 'db-init-db-update-ref-rule').some((pattern) =>
      pattern.test(content),
    );

  it('matches db init and db update written as a command, a script, an exec form and a list', () => {
    expect([
      matches('"db:init": "prisma db init"'),
      matches('run: pnpm prisma db update --yes'),
      matches('CMD ["prisma", "db", "update"]'),
      matches('RUN ["prisma","db","init"]'),
      matches('prisma db \\\n  update'),
      matches('args:\n  - prisma\n  - db\n  - init'),
    ]).toEqual([true, true, true, true, true, true]);
  });

  it('matches a command that passes --advance-ref, whose failed write no longer fails it', () => {
    expect([
      matches('prisma db init --advance-ref db'),
      matches('prisma db update --db $URL --advance-ref staging'),
    ]).toEqual([true, true]);
  });

  it('reads the flags of each command on a line that chains several', () => {
    expect([
      matches('prisma db update && prisma db migrate --db $URL'),
      matches('prisma db init; prisma db update --db $URL'),
      matches('prisma db update --db $URL && echo done'),
      matches('prisma db migrate && prisma db update --no-advance-ref'),
    ]).toEqual([true, true, false, false]);
  });

  it('reads the flags of a command inside a JSON string only up to the end of that string', () => {
    expect([
      matches('{"local":"prisma db update","remote":"prisma db update --db $URL"}'),
      matches('"db:up": "prisma db update --config \\"a b\\" --advance-ref db"'),
      matches('{"remote":"prisma db update --db $URL"}'),
      matches('"db:up": "prisma db update --config \\"a b\\" --db $URL"'),
    ]).toEqual([true, true, false, false]);
  });

  it('does not match a command that passes --db or --no-advance-ref, or another db command', () => {
    expect([
      matches('prisma db init --db $URL'),
      matches('prisma db update --no-advance-ref'),
      matches('prisma db migrate'),
      matches('prisma db initialize'),
      matches('pnpm db:update'),
    ]).toEqual([false, false, false, false, false]);
  });

  it('does not match application code that names db, init or update', () => {
    expect([
      matches('import { db, update } from "./x";'),
      matches('const [db, init] = useThing();'),
      matches('const x = db\nupdate(y)'),
      matches('db.update(x)'),
      matches('mongodb update'),
      matches('my-db update'),
    ]).toEqual([false, false, false, false, false, false]);
  });
});
