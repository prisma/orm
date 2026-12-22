---
changes:
  - id: operation-results-can-be-null
    summary: |
      On PostgreSQL, the result of a query operation selected in the SQL query builder is now typed `T | null` when a column or value passed to it can be null. PostgreSQL always returned null there; the type said it did not. This covers `ilike` and the full-text operations, and the operations of pgvector, PostGIS, pg_trgm, unaccent, fuzzystrmatch and ltree. PostGIS's `distance`, `distanceSphere` and `distanceMeters` are `number | null` for every column, required or not, because a distance to an empty geometry is null. Code that uses such a result as a non-null value stops compiling. Handle the null where you read the row, for example with `row.distance ?? fallback` or by skipping the row. Do not silence the error with `!`: the value can be null. A filter in the query, such as `fns.ne(f.embedding, null)`, removes those rows but does not change the type. A result that can be null is also refused where a value that is not null is required, in the SQL query builder and in the ORM's `fns`: as the text of a `tsquery` parser, such as `fns.websearchToTsquery(fns.unaccent(f.nullableName))`, as the update value of a required field, or as an argument of your own function that takes `Expression<{ codecId: …; nullable: false }>`; give it a value in SQL, for example ``fns.raw`coalesce(${fns.unaccent(f.nullableName)}, '')`.returns('pg/text@1')``. Queries, their SQL and their results are unchanged, and a result over required columns keeps its type, apart from the three distances.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bfns\.(?:cosineDistance|cosineSimilarity|l2Distance|negativeInnerProduct|innerProduct|l1Distance|vectorDims|vectorNorm|l2Normalize|subvector|binaryQuantize|ilike|fullText(?:Matches|Rank|Headline)|trgm\w+|unaccent|isAncestorOf|isDescendantOf|matchesLquery|matchesLtxtquery|nlevel|subpath|subltree|fuzzy\w+|distance|distanceSphere|distanceMeters|dwithin|dwithinMeters|contains|within|intersects|intersectsBbox|covers|coveredBy|touches|crosses|overlaps|disjoint|equals|area|length|perimeter|centroid|buffer|transform|setSrid|postgisMake\w+)\s*\('
  - id: in-over-a-list-with-nulls-can-be-null
    summary: |
      In the SQL query builder and the ORM's `fns`, `fns.in(value, list)` and `fns.notIn(value, list)` are now typed as conditions that can be null when `list` is a list column or parameter whose elements can be null. The database returns null there when the value is not found and the list holds a null. In a `where` nothing changes. A selected result becomes `boolean | null`, so handle the null where you read the row.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bfns\.(?:in|notIn)\s*\('
---
