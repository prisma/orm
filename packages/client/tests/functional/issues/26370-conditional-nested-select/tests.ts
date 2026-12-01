import { expectTypeOf } from 'expect-type'

import testMatrix from './_matrix'
// @ts-ignore
import type { PrismaClient } from './generated/prisma/client'

declare let prisma: PrismaClient

type City = { id: string; name: string }
type Person = { id: string; name: string; hometownId: string }

testMatrix.setupTestSuite(() => {
  let teamId: string

  beforeAll(async () => {
    const team = await prisma.team.create({
      data: {
        name: 'Team',
        captain: {
          create: {
            name: 'Captain',
            hometown: { create: { name: 'Hometown' } },
          },
        },
      },
    })
    teamId = team.id
  })

  function findTeamWithOptionalFalse(getCaptain: boolean) {
    return prisma.team.findUniqueOrThrow({
      where: { id: teamId },
      select: {
        name: true,
        captain: getCaptain ? { select: { hometown: true } } : false,
      },
    })
  }

  function findTeamWithOptionalUndefined(getCaptain: boolean) {
    return prisma.team.findUniqueOrThrow({
      where: { id: teamId },
      select: {
        name: true,
        captain: getCaptain ? { select: { hometown: true } } : undefined,
      },
    })
  }

  test('conditional nested select with false makes the field optional', async () => {
    const withCaptain = await findTeamWithOptionalFalse(true)
    const withoutCaptain = await findTeamWithOptionalFalse(false)

    expect(withCaptain).toEqual({ name: 'Team', captain: { hometown: { id: expect.any(String), name: 'Hometown' } } })
    expect(withoutCaptain).toEqual({ name: 'Team' })

    expectTypeOf(withCaptain).toEqualTypeOf<{ name: string; captain?: { hometown: City } }>()
  })

  test('conditional nested select with undefined makes the field optional', async () => {
    const withCaptain = await findTeamWithOptionalUndefined(true)
    const withoutCaptain = await findTeamWithOptionalUndefined(false)

    expect(withCaptain).toEqual({ name: 'Team', captain: { hometown: { id: expect.any(String), name: 'Hometown' } } })
    expect(withoutCaptain).toEqual({ name: 'Team' })

    expectTypeOf(withCaptain).toEqualTypeOf<{ name: string; captain?: { hometown: City } }>()
  })

  test('conditional nested include makes the field optional', async () => {
    const find = (getCaptain: boolean) =>
      prisma.team.findUniqueOrThrow({
        where: { id: teamId },
        include: {
          captain: getCaptain ? { include: { hometown: true } } : false,
        },
      })

    const withCaptain = await find(true)
    const withoutCaptain = await find(false)

    expect(withCaptain.captain?.hometown.name).toBe('Hometown')
    expect(withoutCaptain).not.toHaveProperty('captain')

    expectTypeOf(withCaptain.captain).toEqualTypeOf<(Person & { hometown: City }) | undefined>()
    expectTypeOf(withCaptain.name).toEqualTypeOf<string>()
  })

  test('conditional selection spread into select makes the field optional', async () => {
    const find = (getCaptain: boolean) => {
      const captainSelect = getCaptain ? { captain: { select: { hometown: true } } } : {}

      return prisma.team.findUniqueOrThrow({
        where: { id: teamId },
        select: {
          name: true,
          ...captainSelect,
        },
      })
    }

    const withCaptain = await find(true)
    const withoutCaptain = await find(false)

    expect(withCaptain.name).toBe('Team')
    expect(withoutCaptain).toEqual({ name: 'Team' })

    expectTypeOf(withCaptain).toEqualTypeOf<{ name: string; captain?: { hometown: City } }>()
  })

  test('relation selected either fully or partially', async () => {
    const find = (selectAll: boolean) =>
      prisma.team.findUniqueOrThrow({
        where: { id: teamId },
        select: {
          captain: selectAll ? true : { select: { name: true } },
        },
      })

    const full = await find(true)
    const partial = await find(false)

    expect(full.captain).toHaveProperty('hometownId')
    expect(partial).toEqual({ captain: { name: 'Captain' } })

    expectTypeOf(full).toEqualTypeOf<{ captain: Person | { name: string } }>()
  })

  test('selection with widened boolean values keeps fields required', async () => {
    const select = { name: true, captain: true }
    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select })

    expect(team.captain.name).toBe('Captain')

    expectTypeOf(team).toEqualTypeOf<{ name: string; captain: Person }>()
  })

  test('conditional nested select on an extended client', async () => {
    const xprisma = prisma.$extends({})
    const find = (getCaptain: boolean) =>
      xprisma.team.findUniqueOrThrow({
        where: { id: teamId },
        select: {
          name: true,
          captain: getCaptain ? { select: { hometown: true } } : false,
        },
      })

    const withCaptain = await find(true)
    const withoutCaptain = await find(false)

    expect(withCaptain.captain?.hometown.name).toBe('Hometown')
    expect(withoutCaptain).toEqual({ name: 'Team' })

    expectTypeOf(withCaptain).toEqualTypeOf<{ name: string; captain?: { hometown: City } }>()
  })
})
