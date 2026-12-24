import { crossRef } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { defineContract, field, model } from '../src/contract-builder';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

const text = () => field.scalar(type.String());
const id = () => field.scalar(type.ObjectId());

const Cat = model('Cat', { collection: 'animals', fields: { _id: id(), purr: text() } });
const Dog = model('Dog', { collection: 'animals', fields: { _id: id(), bark: text() } });
const Owner = model('Owner', {
  collection: 'owners',
  fields: { _id: id(), name: text() },
});

const packs = { family: mongoFamilyPack, target: mongoTargetPack };

describe('the roots of a MongoDB contract', () => {
  it('are the root models under their own names, two models in one collection included', () => {
    expect(defineContract({ ...packs, models: { Cat, Dog, Owner } }).roots).toEqual({
      Cat: crossRef('Cat'),
      Dog: crossRef('Dog'),
      Owner: crossRef('Owner'),
    });
  });

  it('are the names the author gives, where the contract names them', () => {
    const contract = defineContract({
      ...packs,
      models: { Cat, Dog, Owner },
      roots: { owners: Cat, people: Owner },
    });

    expect(contract.roots).toEqual({ owners: crossRef('Cat'), people: crossRef('Owner') });
  });
});
