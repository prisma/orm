---
changes:
  - id: operation-template-in-parentheses
    summary: |
      The SQL adapters render each query operation's lowering template, each comparison, each raw SQL expression, each check for `NULL`, `NOT` and `EXISTS` in its own parentheses, so a template needs no outer pair of its own and tests that compare rendered SQL need the new text.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - 'template:\s*[\x27"`]\((?:[^\x27"`()]|\([^\x27"`()]*\))*\)[\x27"`]'
---

# Query operation templates render in parentheses

## `operation-template-in-parentheses`

The SQL adapters for PostgreSQL, SQLite, MySQL and MariaDB now render the text of every query operation's `lowering.template` inside a pair of parentheses, wherever the operation is used, and every comparison, raw SQL expression (a `RawExpr` node), check for `NULL`, `NOT` and `EXISTS` as well. A whole raw statement renders as written. A template such as `({{self}} && {{arg0}})` therefore renders as `(("geo"."shape" && $1::geometry))`. It still runs the same, but remove the outer parentheses from the template so its SQL has one pair: write `{{self}} && {{arg0}}`. The detection finds a template written as one quoted string that wraps its whole text; check templates built in a variable, ones that contain quotes, and ones with more than one level of nested parentheses by hand.

Tests that compare the SQL a query renders change to the new text, for example `WHERE ("post"."id" = $1)` instead of `WHERE "post"."id" = $1`, `WHERE ("post"."title" IS NULL)` instead of `WHERE "post"."title" IS NULL`, and `SELECT (ST_Distance("geo"."shape", $1::geometry)) AS "distance"` instead of `SELECT ST_Distance("geo"."shape", $1::geometry) AS "distance"`.
