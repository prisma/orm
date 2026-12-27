# @internal/extension-postgis

Geospatial data for Prisma 8 on PostgreSQL, powered by [PostGIS](https://postgis.net).

Model points, lines, and polygons as first-class columns, query them with typed spatial functions, predicates, aggregates and nearest-first ordering, and let the framework handle the wire format and SRID metadata. Your contract declares the `postgis` extension, and the planner creates it.

## What you get

- **`Geometry` column type** — store Points, LineStrings, Polygons, and their Multi-\* variants as a single `geometry` column. Optional SRID parameter (e.g. `Geometry(4326)` for WGS84 lng/lat) flows through to `contract.d.ts` and DDL.
- **GeoJSON-shaped runtime values** — read and write geometries as plain `{ type, coordinates }` objects. No PostGIS-specific client APIs to learn.
- **Query operations** on geometry columns: constructors and conversions, measures, distance in metres, spatial predicates, `stBuffer` and `stCentroid`. See [Operations reference](#operations-reference).
- **Aggregates**: `stExtent`, `stUnion` and `stCollect`.
- **Nearest first**: `<field>_nearest(geometry, { maxDistance })`, ordered by `stDistance`, the `<->` operator, so a GiST index serves it. On SRID 4326 that is an order by degrees; `stDistanceMeters` orders by metres.
- **Indexes**: GiST, SP-GiST and BRIN on a geometry column, and a GiST index on the column cast to `geography` for distances in metres. See [Indexes](#indexes).
- **`CREATE EXTENSION` from your contract** — declare `postgis` in your contract and `prisma db init` and `prisma db migrate` create it before the tables that use `geometry`; `prisma db sign` and `prisma db verify` check it is where the contract says.
- **Both authoring paths** — works with PSL schemas and the TypeScript contract builder.

## Prerequisites

The PostGIS extension must be installable on your PostgreSQL server. Most managed providers (RDS, Cloud SQL, Supabase, Neon, …) include it; for local development the easiest route is the `postgis/postgis` Docker image, or a multi-arch fork like `imresamu/postgis` on Apple Silicon hosts.

Prisma Postgres does not offer PostGIS, so use another host for a database that needs it.

On Azure Database for PostgreSQL, add `POSTGIS` to the server parameter `azure.extensions` first. Until it is on that allow-list, `CREATE EXTENSION postgis` fails, and so does `prisma db init`.

## Installation

```bash
pnpm add @prisma/orm-extension-postgis
```

## Quick start

**1. Register the extension in `prisma.config.ts`:**

```typescript
import { definePrismaConfig } from 'prisma/config';
import postgis from '@prisma/orm-extension-postgis/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [postgis],
    db: { connection: process.env['DATABASE_URL']! },
  }),
});
```

**2. Declare the extension and a geometry column in your schema (PSL):**

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension postgis {}

types {
  WgsGeometry = postgis.Geometry(4326)
}

model Cafe {
  id       Uuid        @id @onCreate(uuid())
  name     String
  location WgsGeometry
  @@map("cafe")
}
```

**3. Emit the contract and apply the migration:**

```bash
pnpm prisma contract emit   # generates contract.json + contract.d.ts
pnpm prisma db init         # CREATE EXTENSION postgis + CREATE TABLE
```

The package brings the `geometry` type; your contract declares the PostgreSQL extension. Choose where the extension goes:

- `extension postgis {}` puts it in schema `public`, which is on the default search path.
- `namespace extensions { extension postgis {} }` puts it in schema `extensions`. This works when `extensions` is already on the search path of the connections that run migrations and queries, as it is on Supabase for the `postgres` role. Otherwise a migration that creates a column of its type fails with `type "geometry" does not exist`; declare the extension at the top level instead.
- `namespace unbound { extension postgis {} }` lets PostgreSQL pick the schema: the first one on the search path. Verification accepts it in any schema on the search path except Prisma's own. If your database role is named `prisma`, that first schema is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema instead.

In a TypeScript contract, list the declaration in `entities`:

```typescript
import { extension, unbound } from '@prisma/orm-postgres/contract-builder';

// entities: [extension('postgis')]                              schema public
// entities: [extension('postgis', { namespace: 'extensions' })] schema extensions
// entities: [extension('postgis', { namespace: unbound })]      wherever the search path finds it
```

**4. Wire the extension into the runtime:**

```typescript
// src/prisma/db.ts
import postgis from '@prisma/orm-extension-postgis/runtime';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './contract.d';
import contractJson from './contract.json' with { type: 'json' };

export const contract = contractFromJson<Contract>(contractJson);

export const db = postgres({
  contract,
  extensions: [postgis],
  url: process.env['DATABASE_URL']!,
});
```

The client must register the runtime extension, as `extensions: [postgis]` does here. Without it, the geometry codec, the field methods, the `fns` functions, the aggregates and `<field>_nearest` are missing.

**5. Query:**

```typescript
import { point } from '@prisma/orm-extension-postgis/geojson';
import { db } from './prisma/db';

const ferryBuilding = point(-122.3937, 37.7955, 4326);

// The five nearest cafes within 5 km, nearest first.
const closest = await db.orm.public.Cafe.where((c) => c.location.stDwithinMeters(ferryBuilding, 5_000))
  .orderBy((c) => c.location.stDistanceMeters(ferryBuilding).asc())
  .limit(5)
  .all();

// The same, with each cafe's distance in metres.
const withMetres = await db.query(
  db.sql.public.cafe
    .select('id', 'name')
    .select('meters', (f, fns) => fns.stDistanceMeters(f.location, ferryBuilding))
    .where((f, fns) => fns.stDwithinMeters(f.location, ferryBuilding, 5_000))
    .orderBy((f, fns) => fns.stDistanceMeters(f.location, ferryBuilding), { direction: 'asc' })
    .limit(5)
    .build(),
);
```

On a large table, add a GiST index on the column cast to `geography`, which serves the `stDwithinMeters` filter (see [Indexes](#indexes)). There is also `<field>_nearest`, whose order a GiST index serves without a radius. On an SRID 4326 column it orders by degrees, not metres, so it can put the wrong cafe first (see [Nearest first](#nearest-first)).

## Authoring schemas

### PSL

`postgis.Geometry(srid)` declares an SRID-constrained `geometry` column. Aliasing it via a `types {}` block keeps the SRID in one place when you have several geometry fields. The alias is expanded into each column, so every column stores its own `srid` and the contract does not store the alias.

```prisma
types {
  WgsGeometry = postgis.Geometry(4326)
}

model Route {
  id   Uuid        @id @onCreate(uuid())
  name String
  path WgsGeometry        // LineStrings, polygons, points — all valid runtime values
  @@map("route")
}
```

`Geometry` without an SRID (`postgis.Geometry()`) is also valid for schemas that mix SRIDs at the row level.

### TypeScript contract builder

```typescript
import { geometry } from '@prisma/orm-extension-postgis/column-types';
import postgis from '@prisma/orm-extension-postgis/pack';
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver], extensions: { postgis } },
  ({ field, model, type }) => ({
    entities: [extension('postgis')],
    models: {
      Cafe: model('Cafe', {
        fields: {
          id: field.column(type.Int()).id(),
          name: field.column(type.String()),
          location: field.column(geometry({ srid: 4326 })), // SRID-constrained
        },
      }).sql({ table: 'cafe' }),
    },
  }),
);
```

`geometry({ srid })` is the dimensioned form (emits `geometry(Geometry, 4326)` in DDL). `geometryColumn`, from the same module, is the unconstrained form for schemas that need flexibility.

## Geometry values

Runtime geometries are GeoJSON-shaped objects: `{ type, coordinates, srid? }`. Build them with the constructors from `@prisma/orm-extension-postgis/geojson` rather than constructing the literals by hand — the constructors keep the coordinate ordering straight (`[lng, lat]`) and attach SRID metadata in one place.

```typescript
import { bboxPolygon, point, polygon } from '@prisma/orm-extension-postgis/geojson';

// Point — note: longitude first, latitude second.
const sightglass = point(-122.4106, 37.7765, 4326);

// Polygon — one outer ring. An open ring is closed for you. For holes, write the polygon literally, with one ring per hole after the outer ring.
const soma = polygon(
  [
    [-122.418, 37.77],
    [-122.4, 37.77],
    [-122.4, 37.785],
    [-122.418, 37.785],
    [-122.418, 37.77],
  ],
  4326,
);

// Axis-aligned bbox polygon — handy for "what's in this map viewport?" queries.
const downtownViewport = bboxPolygon([-122.425, 37.775, -122.4, 37.8], 4326);
```

For `LineString`, `MultiPoint`, `MultiLineString`, and `MultiPolygon`, build the object literally:

```typescript
import type { Geometry } from '@prisma/orm-extension-postgis/geojson';

const route: Geometry = {
  type: 'LineString',
  coordinates: [[-122.4194, 37.7749], [-122.4106, 37.7765]],
  srid: 4326,
};
```

## Querying

Every operation is a method on a `geometry` field in the ORM client, and a function in `fns` in the SQL query builder and in ORM `where` and `orderBy` callbacks. `stMakePoint` and `stMakeEnvelope` apply to no field, so they are `fns` only. Each name is `st` followed by the PostGIS function's name in camel case, with one capital per word: `stContains` calls `ST_Contains`, `stSetSrid` calls `ST_SetSRID`, and `ST_DWithin` is `stDwithin`, not `stDWithin`. Four names do not call a function of the same name: `stDistance` uses the `<->` operator, `stIntersectsBbox` uses `&&`, and `stDistanceMeters` and `stDwithinMeters` call `ST_Distance` and `ST_DWithin` on `geography`. Each group of operations in the [reference](#operations-reference) is used the same way as the examples below.

```typescript
// Places inside a polygon, boundary included.
await db.orm.public.Place.where((p) => p.location.stCoveredBy(tenSquare)).all();

// Places within 111 km of a point, measured on the spheroid.
await db.orm.public.Place.where((p) => p.location.stDwithinMeters(point(0, 1, 4326), 111_000)).all();

// Places less than 2 units of the SRID from a point.
await db.orm.public.Place.where((p) => p.location.stDistance(point(3, 3, 4326)).lt(2)).all();

// Places that touch a polygon's boundary.
await db.orm.public.Place.where((p) => p.location.stTouches(tenSquare)).all();

// Places nearest a point first, only those within 3 units of the SRID.
await db.orm.public.Place.using.location_nearest(point(2, 2, 4326), { maxDistance: 3 }).all();
```

An operation that returns a geometry or a number can be passed to another through `fns`:

```typescript
db.sql.public.region
  .select('centroid', (f, fns) => fns.stCentroid(f.boundary))
  .select('bufferedArea', (_f, fns) => fns.stArea(fns.stBuffer(point(0, 0, 4326), 1)))
  .select('mercator', (_f, fns) => fns.stTransform(fns.stMakePoint(1, 0, 4326), 3857))
  .build();
```

User-supplied geometries are bound as parameters, not interpolated. The codec encodes them as EWKT on the wire; see [Wire format](#wire-format).

## Operations reference

On a field and in `fns`, the field is the first argument of the `fns` form.

The three distances are always typed `number | null`. Every other result is null only when the geometry or another argument is. Its type says so, in `fns` and as a method of a field.

| Method | SQL | Returns |
| --- | --- | --- |
| `stSetSrid(srid)` | `ST_SetSRID(self, srid)` | geometry |
| `stTransform(srid)` | `ST_Transform(self, srid)` | geometry |
| `stArea()` | `ST_Area(self)` | `float8` |
| `stLength()` | `ST_Length(self)` | `float8` |
| `stPerimeter()` | `ST_Perimeter(self)` | `float8` |
| `stDistance(other)` | `self <-> other` | `float8`, in the SRID's units, or null when either geometry is empty; the same value as `ST_Distance`, and a GiST index serves an order by it |
| `stDistanceSphere(other)` | `ST_DistanceSphere(self, other)` | `float8`, metres on a sphere, or null when either geometry is empty |
| `stDistanceMeters(other)` | `ST_Distance(self::geography, other::geography)` | `float8`, metres on the spheroid, or null when either geometry is empty |
| `stDwithin(other, distance)` | `ST_DWithin(self, other, distance)` | `boolean` |
| `stDwithinMeters(other, metres)` | `ST_DWithin(self::geography, other::geography, metres)` | `boolean` |
| `stContains(other)` | `ST_Contains(self, other)` | `boolean` |
| `stWithin(other)` | `ST_Within(self, other)` | `boolean` |
| `stCovers(other)` | `ST_Covers(self, other)` | `boolean` |
| `stCoveredBy(other)` | `ST_CoveredBy(self, other)` | `boolean` |
| `stIntersects(other)` | `ST_Intersects(self, other)` | `boolean` |
| `stIntersectsBbox(other)` | `self && other` | `boolean` |
| `stTouches(other)` | `ST_Touches(self, other)` | `boolean` |
| `stCrosses(other)` | `ST_Crosses(self, other)` | `boolean` |
| `stOverlaps(other)` | `ST_Overlaps(self, other)` | `boolean` |
| `stDisjoint(other)` | `ST_Disjoint(self, other)` | `boolean` |
| `stEquals(other)` | `ST_Equals(self, other)` | `boolean` |
| `stBuffer(radius)` | `ST_Buffer(self, radius)` | geometry |
| `stCentroid()` | `ST_Centroid(self)` | geometry |

In `fns` only:

| Function | SQL | Returns |
| --- | --- | --- |
| `stMakePoint(x, y, srid?)` | `ST_MakePoint(x, y)`, in `ST_SetSRID(..., srid)` when `srid` is given | geometry |
| `stMakeEnvelope(xmin, ymin, xmax, ymax, srid)` | `ST_MakeEnvelope(...)` | geometry |

In `stMakePoint`, `x` is the longitude and `y` the latitude. Without `srid` the point has SRID 0, and PostGIS refuses to compare it with a column of SRID 4326 ("Operation on mixed SRID geometries"), so pass `4326` when you compare with such a column.

`stContains` is false for a point on the boundary; `stCovers` is true. `stWithin` and `stCoveredBy` are the same pair the other way round.

### Distance in metres

`stDistanceMeters` and `stDwithinMeters` cast both sides to `geography`, so they measure in metres on the spheroid whatever the SRID's units. The geometries must be longitude and latitude (SRID 4326). An index on the column cast to `geography` serves `stDwithinMeters`; see [Indexes](#indexes). `stDistanceSphere` measures on a sphere, which is faster and less exact.

### Nearest first

`<field>_nearest(geometry, maxDistanceOrOptions?)` is a collection method for each `geometry` field. It orders by `stDistance`, the `<->` operator, nearest first. Its second argument is `maxDistance` as a bare number, as in pgvector, or an options object `{ maxDistance }`. Without `maxDistance`, a GiST index on the field serves the order, and rows whose field is null come last.

`maxDistance` keeps only the rows within that distance, inclusive (pgvector's `maxDistance` is exclusive), through `ST_DWithin`. The GiST index then serves the `maxDistance` filter, and PostgreSQL sorts the rows it finds. `Infinity` keeps every row whose field is not null. An undefined `maxDistance`, one that is `NaN`, negative or not a number, an option other than `maxDistance`, or a second argument that is neither a number nor an object, such as `null`, is refused with `ORM.ARGUMENT_INVALID`, because ignoring it would return rows at any distance. It is in the units of the column's SRID: **degrees for SRID 4326**, not metres. For a limit in metres, filter with `stDwithinMeters` instead:

```typescript
await db.orm.public.Place.where((p) => p.location.stDwithinMeters(point(2, 2, 4326), 400_000))
  .using.location_nearest(point(2, 2, 4326))
  .all();
```

That example filters in metres but orders by planar distance in degrees. Away from the equator a degree of longitude is shorter than a degree of latitude, so this order can differ from the order in metres. For the exact order in metres, sort by `stDistanceMeters`, which no index serves:

```typescript
await db.orm.public.Place.where((p) => p.location.stDwithinMeters(point(2, 2, 4326), 400_000))
  .orderBy((p) => p.location.stDistanceMeters(point(2, 2, 4326)).asc())
  .all();
```

### Aggregates

| Aggregate | SQL | Returns |
| --- | --- | --- |
| `stExtent` | `ST_SetSRID(ST_Extent(x)::geometry, MAX(ST_SRID(x)))` | the bounding box, as a polygon (a point or line when the input is degenerate), with the column's SRID |
| `stUnion` | `ST_Union(x)` | the union of the geometries |
| `stCollect` | `ST_Collect(x)` | a Multi-\* geometry of the inputs |

They are ORM aggregates, include reducers and `fns` in an aggregate position of the SQL query builder. Every collection gets them, whatever its fields. They are available in a projection only, not in `having` or `orderBy`. An aggregate cannot be passed to another function either: `fns.stArea(fns.stCollect(f.location))` throws when the query is built.

```typescript
await db.orm.public.Region.aggregate((aggregate) => ({ union: aggregate.stUnion('boundary') }));
await db.orm.public.Region.select('id').include('places', (places) => places.stCollect('location')).all();
await db.orm.public.Place.groupBy('regionId').aggregate((aggregate) => ({ extent: aggregate.stExtent('location') }));
```

- `stExtent` over zero rows is `null`. It keeps the column's SRID. PostGIS's bounding box has none, so the lowering sets it back from the inputs. On a column declared without an SRID, every row must have the same SRID: rows of different SRIDs give a box labelled with the largest one, with no error.
- `stCollect` of geometries of different types, and `stUnion` of some mixes, return a GeometryCollection, which the codec does not read yet: the query fails with a decode error.

## Indexes

GiST, SP-GiST and BRIN indexes on a geometry column use their default operator classes, so they are ordinary indexes with a `type`. The GiST index serves the order of `<field>_nearest` and of `stDistance`, the `maxDistance` filter, `stDwithin`, `stIntersectsBbox` and the predicates other than `stDisjoint`, which PostGIS never serves from an index. For `stDwithinMeters`, index the column cast to `geography`, as an expression index. In PSL:

```prisma
model Place {
  id       Int                    @id
  location postgis.Geometry(4326)

  @@index([location], type: "gist", name: "place_location")
  @@index([location], type: "spgist", name: "place_location_spgist")
  @@index([location], type: "brin", name: "place_location_brin")
  @@index(expression: sql`("location"::geography)`, type: "gist", name: "place_location_geography")
  @@map("place")
}
```

In a TypeScript contract:

```typescript
Place: model('Place', {
  fields: {
    id: field.column(type.Int()).id(),
    location: field.column(geometry({ srid: 4326 })),
  },
}).sql(({ cols, constraints }) => ({
  table: 'place',
  indexes: [
    constraints.index([cols.location], { type: 'gist', options: {}, name: 'place_location' }),
    constraints.index({
      expression: sql`("location"::geography)`,
      type: 'gist',
      options: {},
      name: 'place_location_geography',
    }),
  ],
})),
```

- In the expression, the column is the database column name, quoted.
- The index's name gains a hash suffix, as every named index does.
- `db verify` checks an expression index by its name only, so a change made by hand to the expression in the database is not detected.
- BRIN suits large tables whose rows are inserted roughly in spatial order; it serves bounding-box filters, not `<field>_nearest`.

## SRID and units

- Declare an SRID at the column level (`postgis.Geometry(4326)` / `geometry({ srid: 4326 })`) to constrain the column and have the runtime preserve the SRID through writes.
- `point(lng, lat, srid)`, `polygon(ring, srid)`, and `bboxPolygon(box, srid)` attach the SRID to the value; the codec emits it as `SRID=4326;…` on the wire.
- `stDistance`, `stDwithin`, `stLength`, `stPerimeter`, `stBuffer` and `<field>_nearest`'s `maxDistance` use the units of the SRID: degrees for SRID 4326. `stArea` uses their square: square degrees for SRID 4326, square metres for a projected SRID in metres. For metres on longitude and latitude, use `stDistanceMeters`, `stDwithinMeters` or `stDistanceSphere`, or `stTransform` to a projected SRID first.

## Wire format

- **JS → SQL**: values are emitted as EWKT (`SRID=4326;POINT(-122.39 37.79)`) and cast to `::geometry`. SRID is preserved through the `SRID=…;` prefix.
- **SQL → JS**: `node-postgres` returns `geometry` columns as hex-encoded EWKB. The codec parses Point, LineString, Polygon, MultiPoint, MultiLineString, and MultiPolygon. Z and M coordinates are **not** supported in this release; if a column carries them, decoding throws so the mismatch is visible rather than silent.

## Capabilities

The extension declares no capabilities. The `geometry` codec, the operations and the aggregates are available wherever the contract lists the extension and the client registers its runtime.

## Types

For consumers that need to reference the value or operation shapes directly:

```typescript
import type { CodecTypes, Geometry } from '@prisma/orm-extension-postgis/codec-types';
import type { OperationTypes, QueryOperationTypes } from '@prisma/orm-extension-postgis/operation-types';

// CodecTypes['pg/geometry@1']['output'] = Geometry (the GeoJSON union)
// Geometry<4326> is the form contract.d.ts names for an SRID 4326 column. It is the same type as Geometry<3857>, so it does not stop mixing SRIDs.
```

## Moving from Prisma 7

Prisma 7 has no geometry type, so a PostGIS column is an `Unsupported` field there, read and written through raw SQL. The [Prisma ORM 7 to 8 guide](https://www.prisma.io/docs/guides/upgrade-prisma-orm/postgresql) covers the whole upgrade. The usual way to leave the Prisma 7 schema, `contract print`, refuses it with `CONTRACT.PRINT_UNSUPPORTED`, because the column has no field; use `contract infer`, with this package's `/control` in `extensions`. In Prisma 8, declare `extension postgis {}` and give the field the PostGIS type with the same SRID:

```prisma
// Prisma 7
location Unsupported("geometry(Geometry,4326)")

// Prisma 8
location postgis.Geometry(4326)
```

Write the text in `Unsupported(...)` exactly as the database prints it, without a schema. For a column with an SRID that includes the geometry type and the SRID, with no space after the comma: `geometry(Geometry,4326)`. Prisma 7's `db pull` writes only `geometry` for it, and `db sign` then refuses and names both texts. For a column declared as plain `geometry`, `geometry` is right.

A column declared as plain `geometry` becomes `postgis.Geometry()`. The field then reads and writes GeoJSON-shaped values, and raw `ST_*` calls become the field methods above.

### A column of one geometry type

`postgis.Geometry` cannot name a subtype yet, so a column such as `geometry(Point, 4326)` has no PostGIS field type, and `contract infer` fails on it with `CONTRACT.INFER_COLUMN_TYPE_UNCLAIMED` and writes no schema. There are two ways forward.

**Keep the column as it is.** Declare the field as raw SQL. The database does not change, but the field has no PostGIS operations and no `<field>_nearest`; use raw SQL for those:

```prisma
location Raw(sql`geometry(Point,4326)`)
```

The five nearest cafes within 5 km of a point, in metres:

```typescript
const nearest = await db.query(
  db.raw.sql`
    SELECT id, ST_Distance(location::geography, here) AS meters
    FROM cafe, CAST(ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326) AS geography) AS here
    WHERE ST_DWithin(location::geography, here, 5000)
    ORDER BY meters
    LIMIT 5`
    .returnsRow({ id: 'pg/int4@1', meters: 'pg/float8@1' })
    .build(),
);
```

If the application needs typed queries on the column, change its type instead, as below.

`contract infer` writes nothing while the database has such a column. To get the rest of the schema without writing it by hand, infer it from a copy:

1. Make a scratch copy of the database. The structure is enough (`pg_dump --schema-only`).
2. In the copy only, run `ALTER TABLE cafe ALTER COLUMN location TYPE geometry(Geometry, 4326)` for each such column. If a view uses the column, drop the view in the copy first.
3. Run `prisma contract infer --db <url of the copy> --output <file>`.
4. In that file, change each such field from `postgis.Geometry(4326)` to the `Raw` form above. The schema then matches your real database.

**Change the column to `geometry(Geometry, 4326)`.** The field is then `postgis.Geometry(4326)`, with every operation, and `contract infer` writes it. A check constraint keeps the rule that every value is a point:

```sql
ALTER TABLE cafe
  ALTER COLUMN location TYPE geometry(Geometry, 4326),
  ADD CONSTRAINT cafe_location_is_point CHECK (GeometryType(location) = 'POINT');
```

- Run it once Prisma 7 no longer migrates the database. Before that, make the change with a Prisma 7 migration that holds this SQL, and write `Unsupported("geometry(Geometry,4326)")` in the Prisma 7 schema, so the schema and the database agree.
- The values stay the same, but PostgreSQL rewrites the table and rebuilds all its indexes, and nothing can read or write the table until it finishes. Plan for that on a large table.
- PostgreSQL refuses the change while a view uses the column. Drop the view first and create it again afterwards.
- Run it before `contract infer`, which then writes the check constraint into the schema as well. If you write the schema by hand, declare the constraint with `@@check`, or a later `db update` drops it.

## Not supported yet

- Geometry subtypes such as `geometry(Point,4326)`. A column is `geometry` or `geometry(Geometry, <srid>)`, and `contract infer` fails on a column of a subtype. [A column of one geometry type](#a-column-of-one-geometry-type) gives two ways to use such a column: a `Raw` field with no operations, or a change of the column's type.
- `geography` columns. Use a `geometry` column with `stDistanceMeters` and `stDwithinMeters`.
- 3D coordinates and GeometryCollection values.
- `<field>_nearest` in metres: it orders by planar distance in the SRID's units. Ordering by `stDistanceMeters` works, but no index serves that order, so filter with `stDwithinMeters` first, and PostgreSQL sorts only the rows near the point.
- List columns of geometries (`geometry[]`). PostGIS separates the elements of a geometry array with a colon, and the Postgres target writes and reads arrays with commas.

## Testing

PGlite has no PostGIS, so the tests named `*.live.test.ts` run against a PostGIS server that `POSTGIS_URL` names. Each test file creates a database of its own on that server. In CI the package tests run against `postgis/postgis:15-3.5` and fail when `POSTGIS_URL` is not set; elsewhere they skip. The image is published for amd64 only, so on Apple Silicon it runs emulated. To run them locally, start the server with `docker compose up -d --wait postgis` at the repository root, or with:

```bash
docker run -d --rm --platform linux/amd64 -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5439:5432 postgis/postgis:15-3.5
```

Then run the package's tests:

```bash
POSTGIS_URL=postgres://postgres:postgres@127.0.0.1:5439/postgres pnpm --filter @internal/extension-postgis test
```

The ORM examples under Querying come from `test/functions.live.test.ts`, the index examples from `test/indexes.live.test.ts`, and the two ways to use a `geometry(Point, 4326)` column from `test/point-column.live.test.ts`. `test/published-readme.test.ts` checks that the published package's README repeats this README's user sections; edit both together.

## Demo

The end-to-end demo in [`examples/prisma-8-postgis-demo`](../../../examples/prisma-8-postgis-demo) walks through:

- Schema with three geometry shapes (`Point`, `LineString`, `Polygon`).
- Seeded data (five SF cafes, two delivery routes, three neighborhood polygons).
- One query file per operation — distance, radius, point-in-polygon, intersection, and bbox.
- A Next.js App Router UI that runs the queries as server components and renders the results on a Leaflet map.
- Vitest e2e tests that exercise the full pipeline against a local PostGIS container.

## References

- [PostGIS documentation](https://postgis.net/docs/)
- [Prisma 8 Architecture Overview](../../../docs/Architecture%20Overview.md)
- [Extension Packs Guide](../../../docs/reference/Extension-Packs-Naming-and-Layout.md)
