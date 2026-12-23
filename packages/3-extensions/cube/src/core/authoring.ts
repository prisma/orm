import type { AuthoringTypeNamespace } from '@internal/framework-components/authoring';
import { CUBE_CODEC_ID } from './constants';

export const cubeAuthoringTypes = {
  cube: {
    Cube: {
      kind: 'typeConstructor',
      inferred: true,
      documentation: 'A point or box in any number of dimensions, stored as cube.',
      output: { codecId: CUBE_CODEC_ID },
    },
  },
} as const satisfies AuthoringTypeNamespace;
