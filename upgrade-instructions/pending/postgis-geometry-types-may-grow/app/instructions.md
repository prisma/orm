---
changes:
  - id: app-geometry-may-gain-types
    summary: |
      A PostGIS geometry (`Geometry`, also published as `GeometryValue`) may be of a type a later 8.x release adds, such as a geometry collection, which has no `coordinates`. The union gains a member whose `type` is `'%future added value'` and which carries only `type` and `srid`, so code that reads `coordinates` before checking `type` no longer compiles: check `type` first, for example `if (geometry.type === 'Point') use(geometry.coordinates)`. A `switch` over `type` that handles every type needs a `default` branch. `'%future added value'` only stands for a later type in the type; at run time a later type arrives under its own name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:Geometry|GeometryValue)\b'
        - '\.coordinates\b'
---
