---
changes:
  - id: postgis-operations-named-after-st-functions
    summary: |
      PostGIS's query operations are named after PostGIS's `ST_` functions: `location.contains(area)` becomes `location.stContains(area)`, and `fns.distance(...)` becomes `fns.stDistance(...)`. Rename the calls in your extension's code, tests and fixtures, on `geometry` fields and in `fns`. The old names no longer exist, so TypeScript reports each typed call that is left.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '[''"]@prisma/orm-extension-postgis(?:/[^''"]*)?[''"]'
        - '\bfns\s*\.\s*(?:contains|distance|within|intersects)\s*\('
        - '\.\s*(?:distanceSphere|dwithin|intersectsBbox)\s*\('
---

# PostGIS operations have the `st` prefix

## `postgis-operations-named-after-st-functions`

This applies only to an extension that works with PostGIS geometry: its own code that calls PostGIS's operations, such as a collection method that filters a geometry field or an operation built from them, and its tests and fixtures that register `@prisma/orm-extension-postgis`. An extension's own operations keep their names. The detection finds the files that import the package, calls of the old names through `fns`, and calls of the three names only PostGIS has. A file that calls `contains`, `distance`, `within` or `intersects` on a geometry field without importing the package is not listed, so also look for the calls yourself: find the fields typed `postgis.Geometry` in your fixture contracts, and the fields of codec `pg/geometry@1` your code handles, then search for the old names called on those fields, and for `fns.<old name>(` with such a field or a geometry value as its first argument.

| Before | After |
| --- | --- |
| `contains` | `stContains` |
| `distance` | `stDistance` |
| `distanceSphere` | `stDistanceSphere` |
| `dwithin` | `stDwithin` |
| `intersects` | `stIntersects` |
| `intersectsBbox` | `stIntersectsBbox` |
| `within` | `stWithin` |

```typescript
// before: a collection method that keeps the rows near a geometry
collection.where((row) => row[field].dwithin(center, radius));
// before: a test of your extension beside PostGIS
db.sql.public.place.select('distance', (f, fns) => fns.distance(f.location, center));

// after
collection.where((row) => row[field].stDwithin(center, radius));
db.sql.public.place.select('distance', (f, fns) => fns.stDistance(f.location, center));
```

Rename a call only when its field, or the first argument of the `fns` call, is a PostGIS geometry. Methods of the same name on anything else, such as another extension's operation or a DOM node's `contains`, stay, and so do the names you gave to selected columns. The arguments, the results, the contract and the database are unchanged. `stDistance` now uses the `<->` operator where `distance` used `ST_Distance`, so SQL you compare or log reads differently; the value is the same.
