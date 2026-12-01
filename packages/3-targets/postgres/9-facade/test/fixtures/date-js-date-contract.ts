import { defineContract } from '../../src/exports/contract-builder';

export const dateJsDateContract = defineContract({}, ({ model, field, type, rel }) => {
  const CalendarDate = model('CalendarDate', {
    fields: {
      id: field.column(type.Int()).id(),
      day: field.column(type.DateJsDate()),
      optional: field.column(type.Date({ as: 'jsDate' })).optional(),
      days: field.column(type.DateJsDate()).many({ elementsNullable: true }),
    },
  });
  const CalendarEvent = model('CalendarEvent', {
    fields: { id: field.column(type.Int()).id(), dateId: field.column(type.Int()) },
    relations: { calendar: rel.belongsTo(CalendarDate, { from: 'dateId', to: 'id' }) },
  });
  return { models: { CalendarDate, CalendarEvent } };
});
