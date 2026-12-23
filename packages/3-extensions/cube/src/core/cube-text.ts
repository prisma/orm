/** A box between two opposite corners with the same number of dimensions. PostgreSQL keeps the corners as given, and compares and measures a box by its lower and upper coordinates. */
export interface CubeBox {
  readonly from: readonly number[];
  readonly to: readonly number[];
}

/** A `cube` value: a point as its coordinates, or a box as two corners. A box whose corners are equal is a point, as PostgreSQL stores it. */
export type Cube = readonly number[] | CubeBox;

const isPoint = (cube: Cube): cube is readonly number[] => Array.isArray(cube);

const formatNumber = (value: number) => (Object.is(value, -0) ? '-0' : String(value));

const formatCorner = (corner: readonly number[]) => `(${corner.map(formatNumber).join(', ')})`;

/** The text PostgreSQL prints for the value, which it also reads. */
export function formatCube(cube: Cube): string {
  if (isPoint(cube)) return formatCorner(cube);
  const { from, to } = cube;
  const collapses = from.length === to.length && from.every((value, i) => value === to[i]);
  return collapses ? formatCorner(from) : `${formatCorner(from)},${formatCorner(to)}`;
}

const MAX_DIMENSIONS = 100;

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
const INFINITY = /^([+-]?)inf(inity)?$/i;

function parseNumber(text: string): number | undefined {
  if (NUMBER.test(text)) {
    const number = Number(text);
    const [mantissa = ''] = text.split(/e/i);
    const outOfRange = !Number.isFinite(number) || (number === 0 && /[1-9]/.test(mantissa));
    return outOfRange ? undefined : number;
  }
  const infinity = INFINITY.exec(text);
  if (infinity !== null)
    return infinity[1] === '-' ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  return /^nan$/i.test(text) ? Number.NaN : undefined;
}

function parseCorner(text: string): readonly number[] | undefined {
  if (text.trim() === '') return [];
  const numbers: number[] = [];
  const parts = text.split(',');
  if (parts.length > MAX_DIMENSIONS) return undefined;
  for (const part of parts) {
    const number = parseNumber(part.trim());
    if (number === undefined) return undefined;
    numbers.push(number);
  }
  return numbers;
}

const CORNERS = /^\(([^()]*)\)(?:\s*,\s*\(([^()]*)\))?$/;

/** Reads the forms of `cube` input PostgreSQL reads: a point, with or without parentheses, or two corners, with or without brackets around them. */
export function parseCube(text: string): Cube | undefined {
  let body = text.trim();
  const bracketed = body.startsWith('[') && body.endsWith(']');
  if (bracketed) body = body.slice(1, -1).trim();
  if (!body.includes('(')) return bracketed || body === '' ? undefined : parseCorner(body);
  const corners = CORNERS.exec(body);
  if (corners === null) return undefined;
  const [, first = '', second] = corners;
  if (bracketed && second === undefined) return undefined;
  const from = parseCorner(first);
  if (from === undefined || second === undefined) return from;
  const to = parseCorner(second);
  if (to === undefined || to.length !== from.length) return undefined;
  return from.every((value, i) => value === to[i]) ? from : { from, to };
}
