import type { FieldInputTypes } from '../contract';
import type { Db } from '../db';

export function findUsers(db: Db) {
  return db.orm.User.all();
}

export function findUserById(db: Db, id: string) {
  return db.orm.User.where({ id }).first();
}

export function createUser(db: Db, data: Omit<FieldInputTypes['unbound']['User'], 'id'>) {
  return db.orm.User.create(data);
}
