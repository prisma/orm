import { idForProvider } from '../../_utils/idForProvider'
import testMatrix from '../_matrix'

export default testMatrix.setupSchema(({ provider }) => {
  return /* Prisma */ `
  generator client {
    provider = "prisma-client-js"
  }

  datasource db {
    provider = "${provider}"
  }

  model TestModel {
    id ${idForProvider(provider)}
    bytes Bytes[]
    times DateTime[] @db.Time(3)
  }
  `
})
