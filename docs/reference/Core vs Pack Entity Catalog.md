# Core vs Pack Entity Catalog

Purpose: quick reference of which features live in core vs are provided by packs.

- Feature table:
  - Columns: feature, in core, capability keys, contract shape location, relevant ADRs


| Feature                 | In core | Capability keys         | Contract shape location             | ADRs         |
| ----------------------- | ------- | ----------------------- | ----------------------------------- | ------------ |
| Tables/Columns/PK/UK/FK | Yes     | n/a                     | `tables.*`                          | ADR 005, 010 |
| Basic indexes           | Yes     | n/a                     | `tables.*.indexes[]`                | ADR 005, 010 |
| ForeignKey metadata     | Yes     | n/a                     | `tables.*.foreignKeys[]`            | ADR 005      |
| Logical enums           | Yes     | n/a                     | `enums[]`, `columns[].type.logical` | ADR 121      |
| Namespaces (RelationId) | Yes     | n/a                     | `tables.*.id = { namespace, name }` | ADR 121      |
| Partial index predicate | Pack    | n/a                     | `indexes[].ext.<ns>`                | ADR 116      |
| DISTINCT ON             | Yes     | `db.distinctOn`         | Query feature, gated                | ADR 335      |
| Distribution/shard keys | Pack    | n/a                     | `tables.*.ext.<ns>`                 | ADR 116      |
| View/materialization    | Pack    | n/a                     | `views[].ext.<ns>` or pack-managed  | ADR 116      |
| Geospatial types/op     | Pack    | n/a                     | `columns[].ext.postgis`             | ADR 112–115  |
| Vector types/op         | Pack    | n/a                     | `columns[].ext.pgvector`            | ADR 112–115  |


Notes

- A capability key names who provides it, `db.` the database or `conn.` the connection, and a contract lists the ones it requires ([ADR 335](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)). Packs declare no capabilities: their features exist on a contract that uses the pack.
- Core never interprets unknown `ext` namespaces but preserves them deterministically.

