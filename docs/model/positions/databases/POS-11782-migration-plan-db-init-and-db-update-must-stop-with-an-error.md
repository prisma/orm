---
type: Position
description: "`migration plan`, `db init` and `db update` must stop with an error if they would have to write a validator for a collection that has a field whose stored name is one by which Extended JSON marks a BSON value, such as `$date`."
x-follows-from: [POS-28549]
---

# Scope

MongoDB, for collections whose control policy is `managed`, because the validator would hold that name. The names are `$oid`, `$date`, `$numberInt`, `$numberLong`, `$numberDouble`, `$numberDecimal`, `$binary`, `$timestamp`, `$regularExpression`, `$code`, `$symbol`, `$minKey`, `$maxKey` and `$uuid`. The error says to give the field another stored name

# Presented in

* [MongoDB](../../../design/subjects/databases/mongodb.md)
