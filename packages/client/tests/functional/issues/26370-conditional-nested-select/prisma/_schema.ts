import { foreignKeyForProvider, idForProvider } from '../../../_utils/idForProvider'
import testMatrix from '../_matrix'

export default testMatrix.setupSchema(({ provider }) => {
  return /* Prisma */ `
  generator client {
    provider = "prisma-client-js"
  }

  datasource db {
    provider = "${provider}"
  }

  model Team {
    id        ${idForProvider(provider)}
    name      String
    captainId ${foreignKeyForProvider(provider)}
    captain   Person @relation(fields: [captainId], references: [id])
  }

  model Person {
    id         ${idForProvider(provider)}
    name       String
    hometownId ${foreignKeyForProvider(provider)}
    hometown   City   @relation(fields: [hometownId], references: [id])
    teams      Team[]
  }

  model City {
    id     ${idForProvider(provider)}
    name   String
    people Person[]
  }
  `
})
