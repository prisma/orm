import { blindCast } from '@internal/utils/casts';
import { type Type, type } from 'arktype';
import { UNBOUND_DOMAIN_NAMESPACE_ID } from './default-namespace';
import { asNamespaceId, type NamespaceId } from './namespace-id';

export interface CrossReference {
  readonly namespace: NamespaceId;
  readonly model: string;
  /**
   * Contract-space identity for cross-space relations. When present, the
   * referenced model lives in a different contract space. Absent for local
   * (same-space) relations.
   */
  readonly space?: string;
}

export const CrossReferenceSchema = /* @__PURE__ */ blindCast<
  Type<CrossReference>,
  'namespace is validated as string at runtime and branded to NamespaceId by asNamespaceId in crossRef(); the schema accepts plain strings but the public type reflects the branded shape'
>(
  /* @__PURE__ */ type({
    '+': 'reject',
    namespace: 'string',
    model: 'string',
    'space?': 'string',
  }),
);

export function crossRef(
  model: string,
  namespace: string = UNBOUND_DOMAIN_NAMESPACE_ID,
  space?: string,
): CrossReference {
  return {
    namespace: asNamespaceId(namespace),
    model,
    ...(space !== undefined ? { space } : {}),
  };
}
