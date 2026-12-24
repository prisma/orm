import { describe, expect, it } from 'vitest';
import { freezeMongoFieldShape } from '../src/result-shape';

describe('freezeMongoFieldShape', () => {
  it('keeps enum members that are objects apart from the ones it was given', () => {
    const square = { sides: 4, corners: ['a', 'b'] };
    const shape = freezeMongoFieldShape({
      kind: 'leaf',
      codecId: 'mongo/json@1',
      nullable: false,
      members: [square, 'circle', null],
    });

    square.sides = 3;
    square.corners.push('c');

    expect(shape).toEqual({
      kind: 'leaf',
      codecId: 'mongo/json@1',
      nullable: false,
      members: [{ sides: 4, corners: ['a', 'b'] }, 'circle', null],
    });
  });
});
