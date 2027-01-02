import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';

const objectId = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });

export const contract = defineContract({
  models: {
    Post: model('Post', {
      collection: 'posts',
      fields: {
        id: objectId(),
        tagIDs: field.scalar(type.ObjectId()).many().mongo({ field: 'tag_ids' }),
      },
      relations: { tags: rel.hasMany('Tag', { from: 'tagIDs', to: 'id' }) },
    }),
    Tag: model('Tag', {
      collection: 'tags',
      fields: { id: objectId() },
      relations: { posts: rel.hasMany('Post', { from: 'id', to: 'tagIDs' }) },
    }),
    Student: model('Student', {
      collection: 'students',
      fields: {
        id: field.scalar(type.String()).mongo({ field: '_id' }),
        courseIDs: field.scalar(type.Int32()).many(),
      },
      relations: { courses: rel.hasMany('Course', { from: 'courseIDs', to: 'id' }) },
    }),
    Course: model('Course', {
      collection: 'courses',
      fields: {
        id: field.scalar(type.Int64BigInt()).mongo({ field: '_id' }),
        studentIDs: field.scalar(type.String()).many(),
      },
      relations: { students: rel.hasMany('Student', { from: 'studentIDs', to: 'id' }) },
    }),
    Person: model('Person', {
      collection: 'people',
      fields: { id: objectId(), followingIDs: field.scalar(type.ObjectId()).many() },
      relations: {
        following: rel.hasMany('Person', { from: 'followingIDs', to: 'id' }),
        followers: rel.hasMany('Person', { from: 'id', to: 'followingIDs' }),
      },
    }),
  },
});
