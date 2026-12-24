import { describe, expect, it } from 'vitest';
import { literalDefaultsFromCreateTable } from '../src/core/migrations/create-table-defaults';

const foo = `CREATE TABLE \`Foo\` (
  \`id\` int NOT NULL,
  \`x\` varchar(1) NOT NULL DEFAULT 0xF09F8CB1,
  \`y\` varchar(1) NOT NULL DEFAULT '日',
  \`z\` varchar(1) NOT NULL DEFAULT 'a',
  \`t\` text NOT NULL DEFAULT (_utf8mb4'????'),
  \`q\` varchar(4) NOT NULL DEFAULT '?',
  \`mixed\` varchar(8) NOT NULL DEFAULT 0x61F09F8CB162,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`;

describe('literal defaults from SHOW CREATE TABLE', () => {
  it('reads a 4-byte character default that MySQL prints as hex, and keeps a real question mark', () => {
    expect(Object.fromEntries(literalDefaultsFromCreateTable(foo))).toEqual({
      x: '🌱',
      y: '日',
      z: 'a',
      q: '?',
      mixed: 'a🌱b',
    });
  });

  it('unescapes a quoted default and reads a hex default that sits before COMMENT', () => {
    const create = `CREATE TABLE \`Esc\` (
  \`id\` int NOT NULL,
  \`a\` varchar(16) NOT NULL DEFAULT 'a\\\\b',
  \`c\` varchar(16) DEFAULT NULL,
  \`d\` varchar(16) NOT NULL DEFAULT 0xF09F8CB1 COMMENT 'note',
  \`e\` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT 0xF09F8CB1,
  \`we\`\`ird\` varchar(8) NOT NULL DEFAULT 0xF09F8CB1,
  \`quoted\` varchar(16) NOT NULL DEFAULT 'it''s?',
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;
    expect(Object.fromEntries(literalDefaultsFromCreateTable(create))).toEqual({
      a: 'a\\b',
      d: '🌱',
      e: '🌱',
      'we`ird': '🌱',
      quoted: "it's?",
    });
  });

  it('leaves out an expression default, which information_schema already reports whole', () => {
    expect(literalDefaultsFromCreateTable(foo).has('t')).toBe(false);
  });

  it('skips a parenthesis inside the quoted table name before reading column defaults', () => {
    const create = `CREATE TABLE \`a(b\` (
  \`x\` varchar(1) NOT NULL DEFAULT 0xF09F8CB1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;
    expect(Object.fromEntries(literalDefaultsFromCreateTable(create))).toEqual({
      x: '🌱',
    });
  });
});
