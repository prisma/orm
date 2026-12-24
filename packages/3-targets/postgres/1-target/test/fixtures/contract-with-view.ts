import { readFileSync } from 'node:fs';

/** A stored PostgreSQL contract, as parsed JSON, whose model `Totals` is read from the view `customer_totals`. */
export function contractWithViewJson() {
  return JSON.parse(
    readFileSync(
      new URL(
        '../../../../../2-sql-family/1-core/contract/test/fixtures/hash-rules/postgres-view.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
}
