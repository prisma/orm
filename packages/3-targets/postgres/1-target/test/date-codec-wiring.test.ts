import { describe, expect, it } from 'vitest';
import { postgresAggregateDescriptors } from '../src/core/aggregates';
import { postgresAuthoringTypes } from '../src/core/authoring';
import { codecDescriptorMap } from '../src/core/codec-type-map';
import { codecDescriptors } from '../src/core/codecs';
import * as dateCodecs from '../src/core/date-codecs';
import * as intervalStringCodec from '../src/core/interval-string-codec';
import { postgresCodecRegistry } from '../src/core/registry';
import * as codecIds from '../src/exports/codec-ids';
import * as publishedCodecs from '../src/exports/codecs';

const codecId = 'pg/timestamptz-date@1';

const codecs = { ...publishedCodecs, ...dateCodecs, ...intervalStringCodec };

describe('Postgres Date codec wiring', () => {
  it('exports and registers the Date descriptor without claiming native inference', () => {
    expect(codecIds).toHaveProperty('PG_TIMESTAMPTZ_DATE_CODEC_ID', codecId);
    expect(codecs).toHaveProperty('PgTimestamptzDateCodec');
    expect(codecs).toHaveProperty('PgTimestamptzDateDescriptor');
    expect(codecs).toHaveProperty('pgTimestamptzDateColumn');
    const descriptor = postgresCodecRegistry.descriptorFor(codecId);
    expect(descriptor).toBeDefined();
    expect(codecs).toHaveProperty('pgTimestamptzDateDescriptor', descriptor);
    expect(codecDescriptorMap).toHaveProperty('timestamptz-date', descriptor);
    expect(codecDescriptors.filter((entry) => entry.codecId === codecId)).toEqual([descriptor]);
  });

  it('preserves the Date representation for min and max, but does not offer sum or avg', () => {
    const rows = postgresAggregateDescriptors.filter(
      (row) => row.input.kind === 'codec' && row.input.codecId === codecId,
    );
    expect(rows).toEqual(
      ['min', 'max'].map((operation) => ({
        operation,
        input: { kind: 'codec', codecId },
        output: { kind: 'self' },
        nullable: true,
      })),
    );
  });

  it('builds the created-at and updated-at aliases on the Date codec at millisecond precision', () => {
    const { CreatedAt, UpdatedAt } = postgresAuthoringTypes.temporal;
    expect([CreatedAt.output.type, UpdatedAt.output.type]).toEqual([
      { codecId, typeParams: { precision: 3 } },
      { codecId, typeParams: { precision: 3 } },
    ]);
  });
});
