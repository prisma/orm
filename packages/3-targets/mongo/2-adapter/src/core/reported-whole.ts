/** Options for `listCollections` and `listIndexes`. The driver's own regular expressions keep only the options `i`, `m` and `s`, so a check would not find one with `x`, and a validator printed from one would lose it. */
export const REPORTED_WHOLE = { bsonRegExp: true } as const;
