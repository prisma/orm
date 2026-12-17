import { describe, expect, it } from 'vitest';
import { schemaFor } from '../src/schema';

describe('schemaFor', () => {
  it('declares the requested number of models in groups of ten linked organizations', () => {
    const schema = schemaFor(20);
    expect(schema.match(/^model \w+ \{$/gm)).toEqual([
      'model Organization0 {',
      'model User0 {',
      'model Project0 {',
      'model Task0 {',
      'model Comment0 {',
      'model Tag0 {',
      'model TaskTag0 {',
      'model Attachment0 {',
      'model Invoice0 {',
      'model InvoiceLine0 {',
      'model Organization1 {',
      'model User1 {',
      'model Project1 {',
      'model Task1 {',
      'model Comment1 {',
      'model Tag1 {',
      'model TaskTag1 {',
      'model Attachment1 {',
      'model Invoice1 {',
      'model InvoiceLine1 {',
    ]);
    expect(schema).not.toContain('Organization2');
  });

  it('links the organizations of every group in a ring, so each group has the same relations', () => {
    const schema = schemaFor(20);
    expect(schema).toContain(
      'previous     Organization1? @relation("Chain0", fields: [previousId], references: [id])',
    );
    expect(schema).toContain('next         Organization1[] @relation("Chain1")');
    expect(schema).toContain(
      'previous     Organization0? @relation("Chain1", fields: [previousId], references: [id])',
    );
    expect(schema).toContain('next         Organization0[] @relation("Chain0")');
  });

  it('links the organization of a single group to itself', () => {
    const schema = schemaFor(10);
    expect(schema).toContain(
      'previous     Organization0? @relation("Chain0", fields: [previousId], references: [id])',
    );
    expect(schema).toContain('next         Organization0[] @relation("Chain0")');
  });

  it('refuses a model count that is not a multiple of ten', () => {
    expect(() => schemaFor(15)).toThrow('15 is not a multiple of 10');
  });
});
