import { describe, expect, it } from 'vitest';
import { parseDiagnostics } from '../src/diagnostics';

const output = `Files:                         412
Lines of TypeScript:        123456
Identifiers:                 98765
Types:                       20791
Instantiations:              84851
Memory used:               203912K
Check time:                  0.65s
Total time:                  1.76s
`;

describe('parseDiagnostics', () => {
  it('reads the instantiation and type counts from --extendedDiagnostics output', () => {
    expect(parseDiagnostics(output)).toEqual({ instantiations: 84_851, types: 20_791 });
  });

  it('fails with the compiler output when a count is missing', () => {
    expect(() => parseDiagnostics('error TS2307: Cannot find module')).toThrow(
      /no "Instantiations" line[\s\S]*Cannot find module/,
    );
  });
});
