import type { MongoTextForm } from '@internal/mongo-contract/data-type';

/** The one form in which `mongoTimeText` writes a time. The storage hash of every contract with such a field has this text, so it stays as it is when the reader changes. */
export const MONGO_TIME_TEXT_FORM: MongoTextForm = {
  pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\\.[0-9]{3}$(?!\\n)',
  example: '09:30:00.000',
};

/** Every form that `mongoDurationText` reads. It is fixed for the same reason as {@link MONGO_TIME_TEXT_FORM}. */
export const MONGO_DURATION_TEXT_FORM: MongoTextForm = {
  pattern:
    '^([+-]P(?!$)([0-9]+Y)?([0-9]+M)?([0-9]+W)?([0-9]+D)?(T(?!$)([0-9]+H)?([0-9]+M)?([0-9]+(\\.[0-9]+)?S)?)?|P(?!$)(-?[0-9]+Y)?(-?[0-9]+M)?(-?[0-9]+W)?(-?[0-9]+D)?(T(?!$)(-?[0-9]+H)?(-?[0-9]+M)?(-?[0-9]+(\\.[0-9]+)?S)?)?)$(?!\\n)',
  example: 'PT1H30M',
};
