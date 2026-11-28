import { describe, expect, it } from 'vitest';
import { fixtureIndexTypeControl, fixtureIndexTypePack } from '../fixture-index-type-pack/pack';
import {
  composePostgresStack,
  printContract,
  readPsl,
  serializedWithoutCapabilities,
} from './print-and-read-back';

const stack = composePostgresStack([fixtureIndexTypeControl]);
const packRefs = [fixtureIndexTypePack];

describe("a printed contract with an index of an extension pack's index type", () => {
  it('writes the type and options and reads back as the same contract', async () => {
    const authored = await readPsl(
      `// use prisma-8
model Doc {
  id   Int    @id
  body String
  @@index([body], type: "fixture_am", options: { key_column: "id" }, map: "doc_body_fixture_idx")
}
`,
      { stack, packRefs },
    );
    const { text, sourceSettings } = printContract(authored, stack);

    expect(text).toContain('type: "fixture_am"');
    expect(text).toContain('options: { key_column: "id" }');
    const printed = await readPsl(text, { stack, packRefs, sourceSettings });
    expect(serializedWithoutCapabilities(printed)).toEqual(serializedWithoutCapabilities(authored));
  });
});
