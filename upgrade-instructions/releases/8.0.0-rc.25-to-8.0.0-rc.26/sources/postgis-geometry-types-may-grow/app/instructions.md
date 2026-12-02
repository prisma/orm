---
changes:
  - id: app-geometry-may-gain-types
    summary: |
      A PostGIS geometry (`Geometry`, also published as `GeometryValue`) may be of a type a later 8.x release adds, such as a geometry collection, which has no `coordinates`. The union gains a member whose `type` is a `FutureCase` and which carries only `type` and `srid`, so code that reads `coordinates` before checking `type` no longer compiles: check `type` first, for example `if (geometry.type === 'Point') use(geometry.coordinates)`. A `switch` over `type` that handles every type needs a `default` branch; to keep the compiler's check that every type you know is handled, assign the value there to `FutureCase` in place of `never`, as in `const later: FutureCase = geometry.type`. `FutureCase` is a type every entry of `@prisma/orm-extension-postgis` exports, so import it from the entry you import `Geometry` from, such as `import type { FutureCase, Geometry } from '@prisma/orm-extension-postgis/geojson'`. It only stands for a later type in the type, and no code can write it; at run time a later type arrives under its own name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:Geometry|GeometryValue)\b'
        - '\.coordinates\b'
---
