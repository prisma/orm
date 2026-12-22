---
changes:
  - id: postgis-operations-named-after-st-functions
    summary: |
      PostGIS's query operations are named after PostGIS's `ST_` functions: `location.contains(area)` becomes `location.stContains(area)`, and `fns.distance(...)` becomes `fns.stDistance(...)`. Rename the calls on `geometry` fields and in `fns`. The old names no longer exist, so TypeScript reports each call that is left.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\bfns\s*\.\s*(?:contains|distance|within|intersects)\s*\('
        - '[\w$\])]\s*\.\s*[\w$]+\s*\.\s*(?:contains|distance|within|intersects)\s*\('
        - '\.\s*(?:distanceSphere|dwithin|intersectsBbox)\s*\('
        - '\[\s*[''"](?:contains|distance|distanceSphere|dwithin|within|intersects|intersectsBbox)[''"]\s*\]'
---

# PostGIS operations have the `st` prefix

## `postgis-operations-named-after-st-functions`

This applies only to code that uses `@prisma/orm-extension-postgis`.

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

Rename a call only when its field, or the first argument of the `fns` call, is a PostGIS geometry. Methods of the same name on other objects, such as a DOM node's `contains`, stay, and so do the names you gave to selected columns. The arguments, the SQL, the contract and the database are unchanged.
