# What Prisma 6.19.3 does on MongoDB

Evidence for [the spec](../spec.md), run on 2026-12-24 against MongoDB 8. `main.prisma` is pushed and used by `run.js`; `output.txt` is the result. The schemas in `validate-only/` were run through `prisma validate`; the results are in `validate-output.txt`, and those of the two `unsup*` schemas in `output.txt`.

To run it, start a one-member replica set in a container and run `go.sh` in a Node 24 container that shares its network, with this folder mounted at `/in`.
