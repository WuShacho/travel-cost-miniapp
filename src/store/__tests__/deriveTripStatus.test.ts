import { describe, expect, it, vi } from 'vitest'

vi.mock('@tarojs/taro', () => {
  const taro = {
    getStorageSync: () => null,
    setStorageSync: () => {},
    cloud: undefined,
  }
  return { default: taro, useDidShow: () => {}, useRouter: () => ({ params: {} }) }
})

import { deriveTripStatus } from '../index'
import type { Trip } from '../../types/models'

const day = (offset: number) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const makeTrip = (overrides: Partial<Trip>): Trip => ({
  id: 't1',
  tripCode: '0001',
  title: '测试',
  status: 'upcoming',
  startDate: null,
  endDate: null,
  currency: 'CNY',
  createdBy: 'u1',
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  ...overrides,
})

describe('deriveTripStatus', () => {
  it('无日期无手动手势 → 用存储的默认状态（待出发）', () => {
    expect(deriveTripStatus(makeTrip({}))).toBe('upcoming')
  })

  it('未手动设置：未来日期 → 待出发', () => {
    expect(deriveTripStatus(makeTrip({ startDate: day(3), endDate: day(6) }))).toBe('upcoming')
  })

  it('未手动设置：当前日期在区间内 → 进行中', () => {
    expect(deriveTripStatus(makeTrip({ startDate: day(-1), endDate: day(2) }))).toBe('active')
  })

  it('未手动设置：过去日期 → 已结束', () => {
    expect(deriveTripStatus(makeTrip({ startDate: day(-5), endDate: day(-2) }))).toBe('ended')
  })

  it('手动设置后以设置为准（未来日期也显示手动状态）', () => {
    expect(
      deriveTripStatus(makeTrip({ status: 'ended', statusManual: true, startDate: day(3), endDate: day(6) })),
    ).toBe('ended')
    expect(
      deriveTripStatus(makeTrip({ status: 'active', statusManual: true, startDate: day(-5), endDate: day(-2) })),
    ).toBe('active')
  })

  it('老数据缺 statusManual 字段时仍按日期自动推导', () => {
    const legacy = makeTrip({ startDate: day(-5), endDate: day(-2) })
    delete (legacy as { statusManual?: boolean }).statusManual
    expect(deriveTripStatus(legacy)).toBe('ended')
  })
})
