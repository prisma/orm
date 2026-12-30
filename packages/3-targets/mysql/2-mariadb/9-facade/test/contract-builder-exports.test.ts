import * as mysqlContractBuilder from '@internal/mysql/contract-builder';
import { describe, expect, it } from 'vitest';
import * as mariadbContractBuilder from '../src/exports/contract-builder';

const mariadbNameOfMysqlList: Readonly<Record<string, string>> = {
  mysql8_4: 'mariadb10_11',
  mysqlDriver: 'mariadbDriver',
};

describe("MariaDB's contract-builder entry", () => {
  it("exports every value MySQL's exports, with MariaDB's own capability lists in place of MySQL's", () => {
    expect(Object.keys(mariadbContractBuilder).sort()).toEqual(
      Object.keys(mysqlContractBuilder)
        .map((name) => mariadbNameOfMysqlList[name] ?? name)
        .sort(),
    );
  });
});
