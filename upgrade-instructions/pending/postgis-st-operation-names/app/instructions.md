---
changes:
  - id: postgis-operations-named-after-st-functions
    summary: |
      PostGIS's query operations are named after PostGIS's `ST_` functions: `location.contains(area)` becomes `location.stContains(area)`, and `fns.distance(...)` becomes `fns.stDistance(...)`. Rename the calls on `geometry` fields and in `fns`. The old names no longer exist, so TypeScript reports each typed call that is left.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '[''"]@prisma/orm-extension-postgis(?:/[^''"]*)?[''"]'
        - '\bfns\s*\.\s*(?:contains|distance|within|intersects)\s*\('
        - '\.\s*(?:distanceSphere|dwithin|intersectsBbox)\s*\('
---

# PostGIS operations have the `st` prefix

## `postgis-operations-named-after-st-functions`

This applies only to code that uses `@prisma/orm-extension-postgis`. The detection finds the files that import the package, calls of the old names through `fns`, and calls of the three names only PostGIS has. A file that calls `contains`, `distance`, `within` or `intersects` on a geometry field without importing the package is not listed, so also look for the calls yourself: find the fields typed `postgis.Geometry` in the contract, then search for the old names called on those fields, and for `fns.<old name>(` with such a field or a geometry value as its first argument.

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
// before
db.orm.public.Cafe.where((c) => c.location.within(area));
db.sql.public.cafe.select('metres', (f, fns) => fns.distanceSphere(f.location, here));

// after
db.orm.public.Cafe.where((c) => c.location.stWithin(area));
db.sql.public.cafe.select('metres', (f, fns) => fns.stDistanceSphere(f.location, here));
```

Rename a call only when its field, or the first argument of the `fns` call, is a PostGIS geometry. Methods of the same name on anything else, such as another extension's operation or a DOM node's `contains`, stay, and so do the names you gave to selected columns. The arguments, the results, the contract and the database are unchanged. `stDistance` now uses the `<->` operator where `distance` used `ST_Distance`, so SQL you compare or log reads differently; the value is the same.
