# @internal/driver-mongo

MongoDB driver for Prisma 8. Executes wire-protocol documents against a MongoDB connection.

## Responsibilities

- **Command execution**: Sends lowered wire-protocol documents to MongoDB and returns raw results
- **Connection management**: Creates and manages the MongoDB client connection
- **Transactions**: `beginTransaction()` opens a session with a transaction, sends its requests one at a time, and ends the transaction at the first statement that fails after it was sent. It raises `DRIVER.TRANSACTION_ROLLED_BACK` after such a failure, `DRIVER.TRANSACTION_UNSUPPORTED` on a standalone server, and `RUNTIME.TRANSACTION_CLOSED` for a statement, the next batch of a row stream or a `commit()` after the transaction ended

## Entry points

- **`@internal/driver-mongo/runtime`**: the runtime driver descriptor (default export). `create()` returns a driver that is not connected; `connect(binding)` connects it to a `MongoBinding`, either `{ kind: 'url', url, dbName }` or `{ kind: 'mongoClient', client, dbName }`. `close()` closes a `MongoClient` the driver created from a URL and leaves a caller's client open. The driver opens the database with `forceServerObjectId: false`, whatever the client's own setting, because an insert result carries the `_id` and the server does not return one it made, and with `promoteBuffers: false`, because a `Buffer` has lost the subtype of binary data. `mongo()` from `@internal/mongo/runtime` creates its driver from this descriptor through the execution stack.
- **`@internal/driver-mongo/control`**: the control driver descriptor the CLI uses.
