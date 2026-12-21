# @prisma/orm-extension-pgvector

Embedding columns and vector similarity search for Prisma 8 on PostgreSQL, powered by [pgvector](https://github.com/pgvector/pgvector).

> **Maturity level: Generally Available.** From release 8.0, no later 8.x release breaks code that uses this package. Until release 8.0 it is published as `8.0.0-rc.N`, like every Prisma 8 package, and any of those versions may contain breaking changes. See the [versioning and support policy](https://www.prisma.io/docs/versioning-and-support#maturity-levels).

```bash
pnpm add @prisma/orm-extension-pgvector
```

## Entrypoints

| Namespace | Surface |
| --- | --- |
| `/pack` | the extension pack an application composes into `extensions: [...]` — pure, no runtime imports |
| `/column-types` | the `vector()` or `vector(n)` column author |
| `/codec-types`, `/operation-types` | types emitted contracts reference |
| `/runtime` | the runtime extension that registers the codec and operations |
| `/control` | the control descriptor and baseline migration that install the server extension |

## Responsibilities

Variable or fixed-dimension vector storage and search: the `pg/vector@1` codec (`number[]` at runtime; in `contract.d.ts`, `Vector<N>` for `vector(n)` and `number[]` for `vector()`), pgvector's distances (`cosineDistance`, `l2Distance`, `innerProduct`, `l1Distance` and more) and functions (`vectorNorm`, `l2Normalize`, `subvector` and more), `avg` and `sum` over vectors, nearest-neighbour search with `<field>_nearest`, and the `hnsw` and `ivfflat` index types. The application declares the `vector` extension in its contract, for example `extension vector {}`.
