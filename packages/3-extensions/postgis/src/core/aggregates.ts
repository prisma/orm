import type {
  SqlAggregateDescriptor,
  SqlAggregateLowering,
} from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { CastExpr, FunctionCallExpr } from '@internal/sql-relational-core/ast';
import { POSTGIS_GEOMETRY_CODEC_ID } from './constants';

const call =
  (fn: string): SqlAggregateLowering =>
  ({ expr }) =>
    FunctionCallExpr.of(fn, expr === undefined ? [] : [expr]);

/** `ST_Extent` returns a `box2d`, which no codec reads and which keeps no SRID, so its result is cast to `geometry` and given the inputs' SRID back. */
const extentAsGeometry: SqlAggregateLowering = (context) =>
  FunctionCallExpr.of('ST_SetSRID', [
    CastExpr.as(call('ST_Extent')(context), 'geometry'),
    FunctionCallExpr.of('MAX', [call('ST_SRID')(context)]),
  ]);

const overGeometry = <const Operation extends string>(
  operation: Operation,
  lower: SqlAggregateLowering,
) =>
  ({
    operation,
    input: { kind: 'codec', codecId: POSTGIS_GEOMETRY_CODEC_ID },
    output: { kind: 'codec', codecId: POSTGIS_GEOMETRY_CODEC_ID },
    nullable: true,
    lower,
  }) as const;

/** The PostGIS aggregates over `geometry`: the bounding box, the union and the collection of a set of geometries. Every ORM collection and `fns` gets them, so they take the package's name as a prefix. Each is outside the SQL aggregate alphabet, so it is available in a projection only. */
export const postgisAggregateDescriptors = [
  overGeometry('postgisExtent', extentAsGeometry),
  overGeometry('postgisUnion', call('ST_Union')),
  overGeometry('postgisCollect', call('ST_Collect')),
] as const satisfies ReadonlyArray<SqlAggregateDescriptor>;
