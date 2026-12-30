import type { AuthoringTypeNamespace } from '@internal/framework-components/authoring';
import { LTREE_CODEC_ID } from './constants';

export const ltreeAuthoringTypes = {
  ltree: {
    Ltree: {
      kind: 'typeConstructor',
      inferred: true,
      documentation: 'A path in a tree, such as Top.Science.Astronomy, stored as ltree.',
      output: { codecId: LTREE_CODEC_ID },
    },
  },
} as const satisfies AuthoringTypeNamespace;
