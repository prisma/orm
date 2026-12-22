# @prisma/orm-extension-postgis

Geospatial columns, operators, and indexes for Prisma 8 on PostgreSQL, powered by [PostGIS](https://postgis.net).

> **Maturity level: Generally Available.** From release 8.0, no later 8.x release breaks code that uses this package. Until release 8.0 it is published as `8.0.0-rc.N`, like every Prisma 8 package, and any of those versions may contain breaking changes. See the [versioning and support policy](https://www.prisma.io/docs/versioning-and-support#maturity-levels).

```bash
pnpm add @prisma/orm-extension-postgis
```

Model points, lines, and polygons as first-class columns, query them with a type-safe DSL, and let the framework handle the wire format, SRID metadata, and `CREATE EXTENSION postgis`.

## Entrypoints

| Namespace | Surface |
| --- | --- |
| `/pack` | the extension pack an application composes into `extensions: [...]` — pure, no runtime imports |
| `/column-types` | the `Geometry(srid?)` column author |
| `/codec-types`, `/operation-types` | types emitted contracts reference |
| `/geojson` | GeoJSON value shapes for runtime reads and writes |
| `/runtime` | the runtime extension that registers codecs, operations, aggregates and `<field>_nearest` |
| `/control` | the control descriptor that gives `prisma` the geometry type's migration hooks and the query operations |

## Responsibilities

Geometry storage and query semantics: the `geometry` column type and its SRID parameter, GeoJSON-shaped runtime values, query operations (constructors and conversions, measures, distances in the SRID's units and in metres, spatial predicates, `buffer` and `centroid`), the aggregates `postgisExtent`, `postgisUnion` and `postgisCollect`, and nearest-first ordering with `<field>_nearest`. Works with both PSL and TypeScript contract authoring. The package does not create the PostGIS server extension: your contract declares `extension postgis {}`, and the planner creates it before the tables that use `geometry`.

For the schema, every operation and the indexes, see the [package documentation](https://github.com/prisma/orm/tree/main/packages/3-extensions/postgis#readme).

The PostGIS server extension must be installable on your PostgreSQL server. Most managed providers include it; locally, the `postgis/postgis` Docker image is the shortest route.
