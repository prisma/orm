import { crossRef } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { defineContract, field, model } from '../src/contract-builder';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

const id = () => field.scalar(type.ObjectId());
const text = () => field.scalar(type.String());

const Cat = model('Cat', { collection: 'animals', fields: { _id: id(), purr: text() } });
const Dog = model('Dog', { collection: 'animals', fields: { _id: id(), bark: text() } });
const Collar = model('Collar', { owner: Cat, fields: { color: text() } });
const Task = model('Task', {
  collection: 'tasks',
  fields: { _id: id(), kind: text() },
  discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
});
const Bug = model('Bug', { collection: 'tasks', base: Task, fields: { severity: text() } });

const input = {
  family: mongoFamilyPack,
  target: mongoTargetPack,
  models: { Cat, Dog, Collar, Task, Bug },
};

describe('the roots of a MongoDB contract', () => {
  it('are the root models under their own names, two models in one collection included', () => {
    expect(defineContract(input).roots).toEqual({
      Cat: crossRef('Cat'),
      Dog: crossRef('Dog'),
      Task: crossRef('Task'),
    });
  });

  it('are those that the author sets', () => {
    expect(defineContract({ ...input, roots: { cats: Cat, bugs: 'Bug' } }).roots).toEqual({
      cats: crossRef('Cat'),
      bugs: crossRef('Bug'),
    });
  });
});
