/**
 * Family-agnostic utilities consumed across the framework. Currently exposes the JSON canonicaliser used to derive stable cache keys from `JsonValue`-shaped data (e.g. {@link CodecRef.typeParams}).
 */

export type { ValidatorDescription } from '../shared/standard-schema-issues';
export { standardSchemaIssues } from '../shared/standard-schema-issues';
export { canonicalizeJson } from '../utils/canonicalize-json';
