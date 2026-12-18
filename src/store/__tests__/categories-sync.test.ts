/**
 * 自定义分类：本地持久化 + 账号云同步链路测试
 * 通过 mock @tarojs/taro 的 Storage / cloud.callFunction，验证：
 * - 新增后写入本地缓存，重启（重新加载模块）后仍在；
 * - 同名/空名/超长校验；
 * - bootstrapFromCloud 拉回云端自定义分类并按名称去重；
 * - 本地独有分类会通过 pushProfile 写透云端。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'travel_ledger_state_v1'

const mocks = vi.hoisted(() => {
  const storage = new Map<string, unknown>()
  const calls: Array<Record<string, unknown>> = []
  const remote: { profile: { customCategories: unknown[] } | null } = { profile: null }

  const cloudFunction = vi.fn(async ({ data }: { name: string; data: Record<string, unknown> }) => {
    calls.push(data)
    switch (data.action) {
      case 'login':
        return { result: { success: true, openid: 'openid-test' } }
      case 'pullMine':
        return { result: { success: true, bundles: [], profile: remote.profile } }
      case 'pushProfile':
        return { result: { success: true, customCategories: data.customCategories } }
      default:
        return { result: { success: true } }
    }
  })

  return { storage, calls, remote, cloudFunction }
})

vi.mock('@tarojs/taro', () => ({
  __esModule: true,
  default: {
    getStorageSync: (key: string) => mocks.storage.get(key),
    setStorageSync: (key: string, value: unknown) => {
      mocks.storage.set(key, value)
    },
    cloud: { callFunction: mocks.cloudFunction },
  },
}))

type Store = typeof import('../index')

function seedState(extra: Record<string, unknown> = {}) {
  mocks.storage.set(STORAGE_KEY, {
    identity: null,
    trips: [],
    members: [],
    expenses: [],
    customCategories: [],
    ...extra,
  })
}

async function loadStore(): Promise<Store> {
  vi.resetModules()
  return (await import('../index')) as Store
}

describe('自定义分类本地持久化', () => {
  beforeEach(() => {
    mocks.storage.clear()
    mocks.calls.length = 0
    mocks.remote.profile = null
    seedState()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('新增后立即生效并写入本地缓存，重启后仍在', async () => {
    const store = await loadStore()
    const result = store.addCustomCategory('  咖啡  ')
    expect(result.ok).toBe(true)
    expect(result.category?.name).toBe('咖啡')
    expect(result.category?.id.startsWith('custom-')).toBe(true)
    expect(store.getCustomCategories().map((c) => c.name)).toEqual(['咖啡'])

    const saved = mocks.storage.get(STORAGE_KEY) as { customCategories: unknown[] }
    expect(saved.customCategories).toHaveLength(1)

    // 模拟重启：保留 storage 重新加载 store
    const restarted = await loadStore()
    expect(restarted.getCustomCategories().map((c) => c.name)).toEqual(['咖啡'])
  })

  it('同名（含内置）、空名、超长分类拒绝且不落库', async () => {
    const store = await loadStore()
    expect(store.addCustomCategory('餐饮')).toMatchObject({ ok: false, reason: '该分类已存在' })
    expect(store.addCustomCategory('  ')).toMatchObject({ ok: false, reason: '请输入分类名' })
    expect(store.addCustomCategory('一二三四五六七八九')).toMatchObject({
      ok: false,
      reason: '分类名最多 8 个字',
    })
    store.addCustomCategory('咖啡')
    expect(store.addCustomCategory('咖啡')).toMatchObject({ ok: false, reason: '该分类已存在' })
    expect(store.getCustomCategories()).toHaveLength(1)
  })

  it('新增分类会排队写透云端（pushProfile）', async () => {
    vi.useFakeTimers()
    const store = await loadStore()
    store.addCustomCategory('咖啡')
    await vi.advanceTimersByTimeAsync(500)
    const push = mocks.calls.find((call) => call.action === 'pushProfile')
    expect(push).toBeTruthy()
    expect((push?.customCategories as Array<{ name: string }>).map((c) => c.name)).toEqual(['咖啡'])
  })
})

describe('bootstrapFromCloud 账号级分类合并', () => {
  beforeEach(() => {
    mocks.storage.clear()
    mocks.calls.length = 0
    mocks.remote.profile = null
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('拉回云端分类，与本机同名的去重', async () => {
    seedState({
      customCategories: [{ id: 'local-1', name: '咖啡', createdAt: 200 }],
    })
    mocks.remote.profile = {
      customCategories: [
        { id: 'remote-1', name: '咖啡', createdAt: 100 },
        { id: 'remote-2', name: '洗衣', createdAt: 300 },
      ],
    }
    const store = await loadStore()
    await store.bootstrapFromCloud()
    const names = store.getCustomCategories().map((c) => c.name)
    expect(names).toEqual(['咖啡', '洗衣'])
    expect(names.filter((name) => name === '咖啡')).toHaveLength(1)
  })

  it('本机独有的分类在启动后回推云端', async () => {
    vi.useFakeTimers()
    seedState({
      customCategories: [{ id: 'local-9', name: '烘干', createdAt: 100 }],
    })
    mocks.remote.profile = { customCategories: [] }
    const store = await loadStore()
    await store.bootstrapFromCloud()
    await vi.advanceTimersByTimeAsync(500)
    const push = mocks.calls.find((call) => call.action === 'pushProfile')
    expect(push).toBeTruthy()
    expect((push?.customCategories as Array<{ name: string }>).map((c) => c.name)).toEqual(['烘干'])
  })
})
