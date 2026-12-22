import testMatrix from '../_matrix'

export default testMatrix.setupSchema(({ provider }) => {
  return /* Prisma */ `
    generator client {
      provider = "prisma-client-js"
    }

    datasource db {
      provider = "${provider}"
    }

    model User {
      id    String @id
      name  String
      posts Post[]
    }

    model Post {
      id       String @id
      title    String
      authorId String
      author   User   @relation(fields: [authorId], references: [id])
    }
  `
})
