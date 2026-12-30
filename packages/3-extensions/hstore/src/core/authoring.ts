import type { AuthoringTypeNamespace } from '@internal/framework-components/authoring';
import { HSTORE_CODEC_ID } from './constants';

export const hstoreAuthoringTypes = {
  hstore: {
    Hstore: {
      kind: 'typeConstructor',
      inferred: true,
      documentation: 'A set of keys and text values, stored as hstore.',
      output: { codecId: HSTORE_CODEC_ID },
    },
  },
} as const satisfies AuthoringTypeNamespace;
