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

  it('cannot be set in the plain form', () => {
    const input = {
      ...packs,
      models: { Cat, Dog, Owner },
      roots: { owners: Cat, people: 'Owner' },
    };
    expect(() => defineContract(input as never)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.ARGUMENT_INVALID',
        message:
          "defineContract takes no roots. db.orm has an entry for each root model with a collection, under the model's name. Remove roots, and use in place of:\n- db.orm.owners: db.orm.Cat\n- db.orm.people: db.orm.Owner",
        meta: { roots: ['owners', 'people'] },
      }),
    );
  });

  it('cannot be set in the form with a function', () => {
    const build = () => ({ models: { Cat, Dog }, roots: { cats: Cat } });
    expect(() => defineContract(packs, build as never)).toThrow('- db.orm.cats: db.orm.Cat');
  });

  it('are refused also when they are empty or no object', () => {
    for (const roots of [{}, null, ['Cat']]) {
      expect(() => defineContract({ ...packs, models: { Cat }, roots } as never)).toThrow(
        "under the model's name. Remove roots.",
      );
    }
  });

  describe('the message for', () => {
    const refusal = (models: object, roots: object) => () =>
      defineContract({ ...packs, models, roots } as never);
    const taskOf = (options: { readonly collection?: string; readonly owner?: string }) =>
      model('Task', {
        ...options,
        fields: { _id: id(), kind: text() },
        discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
      });

    it('a variant names variant() of its base', () => {
      const Task = taskOf({ collection: 'tasks' });
      const Bug = model('Bug', { collection: 'tasks', base: Task, fields: { severity: text() } });
      expect(refusal({ Task, Bug }, { bugs: 'Bug' })).toThrow(
        "- db.orm.bugs: db.orm.Task.variant('bug')",
      );
    });

    it('a model without a collection says where its documents are, and what keeps them', () => {
      const Comment = model('Comment', { fields: { _id: id(), text: text() } });
      expect(refusal({ Comment }, { comments: Comment })).toThrow(
        '- db.orm.comments: db.orm.Comment, once the model has a collection. Look in the database for its documents: the ORM stored them in the collection "Comment", and the query builder in "comments". Write collection: \'Comment\' on "Comment", or collection: \'comments\' if that one holds them.',
      );
      expect(refusal({ Comment }, { Comment })).toThrow(
        'Its documents are in the collection "Comment": write collection: \'Comment\' on "Comment" to keep them.',
      );
    });

    it('a variant whose base has no collection names the collection to give the base', () => {
      const Task = taskOf({});
      const Bug = model('Bug', { base: Task, fields: { severity: text() } });
      expect(refusal({ Task, Bug }, { bugs: Bug })).toThrow(
        'db.orm.Task.variant(\'bug\'), once its base "Task" has a collection. Look in the database for its documents: the ORM stored them in the collection "Bug", and the query builder in "bugs". Write collection: \'Bug\' on "Task"',
      );
    });

    it('a variant with a collection its base lacks says to give it to the base', () => {
      const Task = taskOf({});
      const Bug = model('Bug', { collection: 'tasks', base: Task, fields: { severity: text() } });
      expect(defineContract({ ...packs, models: { Task, Bug } }).roots).toEqual({});
      expect(refusal({ Task, Bug }, { bugs: Bug })).toThrow(
        'db.orm.Task.variant(\'bug\'), once its base "Task" has a collection. Its documents are in the collection "tasks": write collection: \'tasks\' on "Task" to keep them.',
      );
    });

    it('a variant whose base has an owner says that the collection takes the place of the owner', () => {
      const Task = taskOf({ owner: 'Owner' });
      const Bug = model('Bug', { base: Task, fields: { severity: text() } });
      expect(refusal({ Owner, Task, Bug }, { bugs: Bug })).toThrow(
        'db.orm.Task.variant(\'bug\'), once its base "Task" has a collection in place of its owner "Owner". Look in the database',
      );
    });

    it('an embedded model, or a name that is no model, says so', () => {
      const Collar = model('Collar', { owner: Cat, fields: { color: text() } });
      expect(refusal({ Cat, Collar }, { collars: Collar, birds: 'Bird' })).toThrow(
        '- db.orm.collars: nothing, because "Collar" is embedded in "Cat"\n- db.orm.birds: the contract has no model "Bird"',
      );
    });
  });
});
