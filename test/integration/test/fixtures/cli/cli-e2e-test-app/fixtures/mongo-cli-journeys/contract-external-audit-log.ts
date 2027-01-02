import { defineContract, field, model, type } from '@internal/mongo/contract-builder';

const User = model('User', {
  collection: 'users',
  fields: { _id: field.scalar(type.ObjectId()) },
});
const AuditLog = model('AuditLog', {
  collection: 'audit_log',
  controlPolicy: 'external',
  fields: { _id: field.scalar(type.ObjectId()) },
});

export const contract = defineContract({ models: { User, AuditLog } });
