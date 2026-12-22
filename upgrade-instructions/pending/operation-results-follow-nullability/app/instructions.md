---
changes:
  - id: operation-results-can-be-null
    summary: |
      On PostgreSQL, the result of a query operation selected in the SQL query builder is now typed `T | null` when a column or value passed to it can be null. PostgreSQL always returned null there; the type said it did not. This covers `ilike` and the full-text operations, and the operations of pgvector, PostGIS, pg_trgm, unaccent and fuzzystrmatch. PostGIS's `distance`, `distanceSphere` and `distanceMeters` are `number | null` for every column, required or not, because a distance to an empty geometry is null. Code that uses such a result as a non-null value stops compiling. Handle the null where you read the row, for example with `row.distance ?? fallback` or by skipping the row. Do not silence the error with `!`: the value can be null. A filter in the query, such as `fns.ne(f.embedding, null)`, removes those rows but does not change the type. Queries, their SQL and their results are unchanged, and a result over required columns keeps its type, apart from the three distances.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bfns\.(?:cosineDistance|cosineSimilarity|l2Distance|negativeInnerProduct|innerProduct|l1Distance|vectorDims|vectorNorm|l2Normalize|subvector|binaryQuantize|ilike|fullText(?:Matches|Rank|Headline)|trgm\w+|unaccent|fuzzy\w+|distance|distanceSphere|distanceMeters|dwithin|dwithinMeters|contains|within|intersects|intersectsBbox|covers|coveredBy|touches|crosses|overlaps|disjoint|equals|area|length|perimeter|centroid|buffer|transform|setSrid|postgisMake\w+)\s*\('
---
