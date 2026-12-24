# `include` over a list of ids, on `main` as it is

The riskiest assumption in [the spec](../spec.md), run on 2026-12-24 at `a992a9c81c` against MongoDB 8, with the TypeScript contract here and no change to the ORM. It ran from a folder inside `examples/mongo-demo`, which has the packages it imports.

```text
Post.include('tags'):  [["two",2,["b","a"]],["dangling",2,["b"]],["empty",0,[]],["nokey",null,[]]]
Tag.include('posts'):  [["a",["two"]],["b",["two","dangling"]]]
```

The assumption holds in both directions: every id is matched, an id with no document is left out, and an empty or missing list loads nothing. The related documents come in no promised order: the list held `a, b` and `b, a` came back. The missing list itself still reads as `undefined`, which another project owns.
