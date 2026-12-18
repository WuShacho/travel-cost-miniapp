/**
 * 账本状态（本地缓存 + 云端共享集合，数据随微信账号）
 * 数据同时落 Taro Storage（本地缓存 / 离线可用）与云端共享集合 trips/members/expenses。
 * 页面 API 保持同步：写操作先本地生效并立即渲染，再异步写透云端（queueSync）；
 * 读取共享数据用异步 pullTripBundle / joinTripByCodeRemote 合并回本地（LWW）。
 * 身份 = 微信 openid（见 bootstrapFromCloud）：App 启动登录、迁移旧随机 id、
 * 全量拉回该账号旅途并回推本地数据；云端不可用时静默降级为纯本地。
 */

import Taro from '@tarojs/taro'
import { useEffect, useState } from 'react'
import type {
  BackupFile,
  CustomCategory,
  Expense,
  ExpenseKind,
  ExpenseSource,
  Member,
  Trip,
  TripStatus,
  UserIdentity,
} from '../types/models'
import {
  CUSTOM_CATEGORY_PREFIX,
  buildCategoryNames,
  categoryKey,
  normalizeCategoryName,
  validateCategoryName,
} from '../utils/categories'
import { generateId } from '../utils/format'
import { calculateSettlement } from '../utils/settlement'

const STORAGE_KEY = 'travel_ledger_state_v1'
const DEFAULT_NICKNAME = '微信用户'
const BACKUP_VERSION = '1.0'

export interface LedgerState {
  identity: UserIdentity | null
  trips: Trip[]
  members: Member[]
  expenses: Expense[]
  /** 用户自定义分类（随微信账号云同步；旧版本本地缓存无此字段时自动补空数组） */
  customCategories: CustomCategory[]
}

const EMPTY_STATE: LedgerState = {
  identity: null,
  trips: [],
  members: [],
  expenses: [],
  customCategories: [],
}

let state: LedgerState = loadState()
const listeners = new Set<() => void>()

/** 过滤损坏的自定义分类（缺 id/name 的脏数据不参与展示与同步） */
function sanitizeCategories(list: unknown): CustomCategory[] {
  if (!Array.isArray(list)) return []
  return list
    .filter(
      (item): item is CustomCategory =>
        Boolean(item) && typeof item.id === 'string' && typeof item.name === 'string' && Boolean(item.name.trim()),
    )
    .map((item) => ({ ...item, name: item.name.trim(), createdAt: Number(item.createdAt) || 0 }))
}

function loadState(): LedgerState {
  try {
    const saved = Taro.getStorageSync<LedgerState>(STORAGE_KEY)
    if (saved && Array.isArray(saved.trips)) {
      const loaded: LedgerState = {
        ...EMPTY_STATE,
        ...saved,
        members: Array.isArray(saved.members) ? saved.members : [],
        expenses: Array.isArray(saved.expenses) ? saved.expenses : [],
        customCategories: sanitizeCategories(saved.customCategories),
      }
      return reconcileIdentityAvatar(loaded)
    }
  } catch (err) {
    console.error('读取本地账本失败:', err)
  }
  return { ...EMPTY_STATE }
}

/**
 * 兼容旧数据：身份资料没记录头像、但本人成员已有头像时，用成员头像补全身份，
 * 并把各旅途里的本人头像统一，保证首页与成员列表显示同一张头像。
 */
function reconcileIdentityAvatar(loaded: LedgerState): LedgerState {
  if (!loaded.identity || (loaded.identity.avatarAuthorized && loaded.identity.avatarUrl)) return loaded
  const selfAvatar = loaded.members.find((m) => m.isCurrentUser && !m.deletedAt && m.avatarUrl)?.avatarUrl
  if (!selfAvatar) return loaded
  return {
    ...loaded,
    identity: { ...loaded.identity, avatarUrl: selfAvatar, avatarAuthorized: true },
    members: loaded.members.map((m) => (m.isCurrentUser ? { ...m, avatarUrl: selfAvatar } : m)),
  }
}

function commit(next: LedgerState) {
  state = next
  try {
    Taro.setStorageSync(STORAGE_KEY, state)
  } catch (err) {
    console.error('保存本地账本失败:', err)
  }
  listeners.forEach((listener) => listener())
}

export function getState(): LedgerState {
  return state
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 页面级 Hook：任何数据变化触发重渲染 */
export function useLedger(): LedgerState {
  const [, force] = useState(0)
  useEffect(() => subscribe(() => force((n) => n + 1)), [])
  return state
}

// ---------- 身份 ----------

export function ensureIdentity(): UserIdentity {
  if (state.identity) return state.identity
  const now = Date.now()
  const identity: UserIdentity = {
    userId: generateId(),
    nickname: DEFAULT_NICKNAME,
    avatarUrl: '',
    avatarAuthorized: false,
    createdAt: now,
    updatedAt: now,
  }
  commit({ ...state, identity })
  return identity
}

export function updateIdentity(changes: Partial<Pick<UserIdentity, 'nickname' | 'avatarUrl' | 'avatarAuthorized'>>) {
  const identity = ensureIdentity()
  const next: UserIdentity = { ...identity, ...changes, updatedAt: Date.now() }
  // 同步更新各旅途中「当前用户」成员的展示名和头像
  const members = state.members.map((member) =>
    member.isCurrentUser
      ? { ...member, name: next.nickname, avatarUrl: next.avatarAuthorized ? next.avatarUrl : '' }
      : member,
  )
  commit({ ...state, identity: next, members })
  new Set(members.filter((m) => m.isCurrentUser && !m.deletedAt).map((m) => m.tripId)).forEach(queueSync)
}

// ---------- 旅途 ----------

/** 生成不与现有旅途重复的 4 位旅途号 */
function generateTripCode(trips: Trip[]): string {
  const used = new Set(trips.filter((t) => !t.deletedAt).map((t) => t.tripCode))
  for (let i = 0; i < 50; i += 1) {
    const code = String(Math.floor(Math.random() * 10000)).padStart(4, '0')
    if (!used.has(code)) return code
  }
  return String(Date.now() % 10000).padStart(4, '0')
}

/** 状态：用户手动设置过（statusManual）以设置为准；否则按日期推导：无日期为待出发，到期自动进行中/已结束 */
export function deriveTripStatus(trip: Trip): TripStatus {
  if (trip.statusManual) return trip.status
  if (!trip.startDate) return trip.status
  const today = new Date()
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  if (todayStr < trip.startDate) return 'upcoming'
  if (trip.endDate && todayStr > trip.endDate) return 'ended'
  return 'active'
}

export const TRIP_STATUS_LABEL: Record<TripStatus, string> = {
  active: '进行中',
  upcoming: '待出发',
  ended: '已结束',
}

export interface CreateTripInput {
  title: string
  currency: string
  startDate?: string | null
  endDate?: string | null
}

export function createTrip(input: CreateTripInput): Trip {
  const identity = ensureIdentity()
  const now = Date.now()
  const trip: Trip = {
    id: generateId(),
    tripCode: generateTripCode(state.trips),
    title: input.title.trim() || '未命名旅程',
    status: 'upcoming',
    startDate: input.startDate ?? null,
    endDate: input.endDate ?? null,
    currency: input.currency || 'CNY',
    createdBy: identity.userId,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  }
  const selfMember: Member = {
    id: generateId(),
    tripId: trip.id,
    userId: identity.userId,
    name: identity.nickname,
    avatarUrl: identity.avatarAuthorized ? identity.avatarUrl : '',
    isCurrentUser: true,
    source: 'wechat',
    joinedAt: now,
    deletedAt: null,
  }
  commit({ ...state, trips: [...state.trips, trip], members: [...state.members, selfMember] })
  queueSync(trip.id)
  return trip
}

export function updateTrip(
  tripId: string,
  changes: Partial<Pick<Trip, 'title' | 'currency' | 'startDate' | 'endDate' | 'status' | 'statusManual'>>,
) {
  commit({
    ...state,
    trips: state.trips.map((trip) =>
      trip.id === tripId ? { ...trip, ...changes, updatedAt: Date.now() } : trip,
    ),
  })
  queueSync(tripId)
}

/** 手动调整旅途状态：写入 status 并标记 statusManual，之后不再按日期自动推导 */
export function setTripStatus(tripId: string, status: TripStatus) {
  updateTrip(tripId, { status, statusManual: true })
}

export function deleteTrip(tripId: string) {
  const now = Date.now()
  commit({
    ...state,
    trips: state.trips.map((trip) => (trip.id === tripId ? { ...trip, deletedAt: now, updatedAt: now } : trip)),
  })
  queueSync(tripId)
}

export function getActiveTrips(): Trip[] {
  return state.trips.filter((trip) => !trip.deletedAt)
}

export function getTrip(tripId: string): Trip | null {
  return state.trips.find((trip) => trip.id === tripId && !trip.deletedAt) ?? null
}

/** 输入 4 位旅途号加入（M1 本地查找；M2 换成云端查询） */
export function joinTripByCode(code: string): Trip | null {
  const trip = getActiveTrips().find((item) => item.tripCode === code)
  if (!trip) return null
  ensureSelfMember(trip.id)
  return trip
}

/** 确保当前用户是该旅途成员（分享进入 / 旅途号加入时调用） */
export function ensureSelfMember(tripId: string): Member {
  const identity = ensureIdentity()
  const existing = state.members.find(
    (member) => member.tripId === tripId && member.isCurrentUser && !member.deletedAt,
  )
  if (existing) return existing
  const member: Member = {
    id: generateId(),
    tripId,
    userId: identity.userId,
    name: identity.nickname,
    avatarUrl: identity.avatarAuthorized ? identity.avatarUrl : '',
    isCurrentUser: true,
    source: 'wechat',
    joinedAt: Date.now(),
    deletedAt: null,
  }
  commit({ ...state, members: [...state.members, member] })
  queueSync(tripId)
  return member
}

// ---------- 成员 ----------

export function getTripMembers(tripId: string): Member[] {
  return state.members.filter((member) => member.tripId === tripId && !member.deletedAt)
}

/** 直接添加同行者：先记账后邀请场景，立即参与统计与结算 */
export function addDirectMember(tripId: string, name: string): Member {
  const member: Member = {
    id: generateId(),
    tripId,
    userId: null,
    name: name.trim() || `同行者${getTripMembers(tripId).length + 1}`,
    avatarUrl: '',
    isCurrentUser: false,
    source: 'direct',
    joinedAt: Date.now(),
    deletedAt: null,
  }
  commit({ ...state, members: [...state.members, member] })
  queueSync(tripId)
  return member
}

/** 更新成员头像（房间页点头像更换；当前用户成员同步更新身份头像及所有旅途中的本人头像） */
export function updateMemberAvatar(memberId: string, avatarUrl: string) {
  const member = state.members.find((m) => m.id === memberId && !m.deletedAt)
  if (!member) return
  // 当前用户：所有旅途里的本人成员都要同步，保证各页面头像一致
  const members = state.members.map((m) =>
    m.id === memberId || (member.isCurrentUser && m.isCurrentUser) ? { ...m, avatarUrl } : m,
  )
  let identity = state.identity
  if (member.isCurrentUser) {
    identity = { ...ensureIdentity(), avatarUrl, avatarAuthorized: Boolean(avatarUrl), updatedAt: Date.now() }
  }
  commit({ ...state, members, identity })
  new Set(
    members.filter((m) => (m.id === memberId || m.isCurrentUser) && !m.deletedAt).map((m) => m.tripId),
  ).forEach(queueSync)
}

/**
 * 移除成员（软删除）：页面侧限旅程创建者操作。
 * 有关联账目（付款人 / 个人归属）的成员不可移除，避免结算丢账。
 */
export function removeMember(memberId: string): { ok: boolean; reason?: string } {
  const member = state.members.find((m) => m.id === memberId && !m.deletedAt)
  if (!member) return { ok: false, reason: '成员不存在' }
  if (member.isCurrentUser) return { ok: false, reason: '不能移除自己' }
  const hasExpense = state.expenses.some(
    (e) =>
      !e.deletedAt &&
      e.tripId === member.tripId &&
      (e.payerMemberId === memberId || e.ownerMemberId === memberId),
  )
  if (hasExpense) return { ok: false, reason: '该成员已有关联账目，请先删除或修改相关记录' }
  commit({
    ...state,
    members: state.members.map((m) => (m.id === memberId ? { ...m, deletedAt: Date.now() } : m)),
  })
  queueSync(member.tripId)
  return { ok: true }
}

// ---------- 支出 ----------

export function getTripExpenses(tripId: string): Expense[] {
  return state.expenses
    .filter((expense) => expense.tripId === tripId && !expense.deletedAt)
    .sort((a, b) => (b.date === a.date ? b.createdAt - a.createdAt : b.date > a.date ? 1 : -1))
}

export interface AddExpenseInput {
  tripId: string
  title: string
  amount: number
  currency: string
  originalAmount?: number | null
  exchangeRate?: number | null
  category: string
  date: string
  payerMemberId: string
  kind: ExpenseKind
  ownerMemberId?: string | null
  source?: ExpenseSource
  sourceFileId?: string | null
}

export function addExpense(input: AddExpenseInput): Expense {
  const identity = ensureIdentity()
  const now = Date.now()
  const expense: Expense = {
    id: generateId(),
    tripId: input.tripId,
    title: input.title.trim() || '未命名支出',
    amount: input.amount,
    currency: input.currency,
    originalAmount: input.originalAmount ?? null,
    exchangeRate: input.exchangeRate ?? null,
    category: input.category,
    date: input.date,
    payerMemberId: input.payerMemberId,
    kind: input.kind,
    ownerMemberId: input.kind === 'personal' ? input.ownerMemberId ?? null : null,
    source: input.source ?? 'manual',
    sourceFileId: input.sourceFileId ?? null,
    createdBy: identity.userId,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  }
  commit({ ...state, expenses: [...state.expenses, expense] })
  queueSync(input.tripId)
  return expense
}

export function updateExpense(
  expenseId: string,
  changes: Partial<Pick<Expense, 'title' | 'amount' | 'category' | 'date' | 'payerMemberId' | 'kind' | 'ownerMemberId'>>,
) {
  commit({
    ...state,
    expenses: state.expenses.map((expense) =>
      expense.id === expenseId ? { ...expense, ...changes, updatedAt: Date.now() } : expense,
    ),
  })
  const tripId = state.expenses.find((expense) => expense.id === expenseId)?.tripId
  if (tripId) queueSync(tripId)
}

export function deleteExpense(expenseId: string) {
  const now = Date.now()
  commit({
    ...state,
    expenses: state.expenses.map((expense) =>
      expense.id === expenseId ? { ...expense, deletedAt: now, updatedAt: now } : expense,
    ),
  })
  const tripId = state.expenses.find((expense) => expense.id === expenseId)?.tripId
  if (tripId) queueSync(tripId)
}

/** 旅途累计共同支出（项目卡展示用；个人支出不计入） */
export function getTripSharedTotal(tripId: string): number {
  return getTripExpenses(tripId)
    .filter((expense) => expense.kind === 'shared')
    .reduce((sum, expense) => sum + expense.amount, 0)
}

// ---------- 自定义分类 ----------

export interface AddCategoryResult {
  ok: boolean
  reason?: string
  category?: CustomCategory
}

/** 自定义分类（按创建时间升序，供记一笔页渲染在「+」之前） */
export function getCustomCategories(): CustomCategory[] {
  return [...state.customCategories].sort((a, b) => a.createdAt - b.createdAt)
}

/** 新增自定义分类：空名/超长/同名（含内置分类）均拒绝；成功后本地立即生效并异步写透云端 */
export function addCustomCategory(rawName: string): AddCategoryResult {
  const existing = buildCategoryNames(state.customCategories)
  const reason = validateCategoryName(rawName, existing)
  if (reason) return { ok: false, reason }
  const category: CustomCategory = {
    id: `${CUSTOM_CATEGORY_PREFIX}${generateId()}`,
    name: normalizeCategoryName(rawName),
    createdAt: Date.now(),
  }
  commit({ ...state, customCategories: [...state.customCategories, category] })
  queueProfileSync()
  return { ok: true, category }
}

// ---------- 云端共享同步（Milestone 2） ----------

const LEDGER_FN = 'ledger'

interface RemoteBundle {
  success?: boolean
  trip?: Trip | null
  members?: Member[]
  expenses?: Expense[]
  error?: string
}

/** 账号级资料（目前仅自定义分类），由 ledger 云函数按 openid 存取 */
interface RemoteProfile {
  customCategories?: CustomCategory[]
  updatedAt?: number
}

let syncTimer: ReturnType<typeof setTimeout> | null = null
const pendingTripIds = new Set<string>()
const syncRetryCount = new Map<string, number>()
const SYNC_MAX_RETRY = 3

function callLedger(action: string, payload: Record<string, unknown>) {
  return Taro.cloud.callFunction({ name: LEDGER_FN, data: { action, ...payload } })
}

/** 收集某旅途的完整实体束（含软删除项，供 LWW 覆盖云端） */
function collectBundle(tripId: string) {
  const trip = state.trips.find((t) => t.id === tripId) ?? null
  const members = state.members.filter((m) => m.tripId === tripId)
  const expenses = state.expenses.filter((e) => e.tripId === tripId)
  return { trip, members, expenses }
}

/** 写透队列：合并 400ms 内的多次改动，按旅途批量 push 到云端 */
export function queueSync(tripId: string) {
  if (!tripId) return
  pendingTripIds.add(tripId)
  if (syncTimer) return
  syncTimer = setTimeout(() => {
    void flushSync()
  }, 400)
}

async function flushSync() {
  syncTimer = null
  const ids = [...pendingTripIds]
  pendingTripIds.clear()
  for (const tripId of ids) {
    const bundle = collectBundle(tripId)
    if (!bundle.trip) continue
    try {
      await callLedger('push', bundle)
      syncRetryCount.delete(tripId)
    } catch (err) {
      console.error('云端写透失败:', err)
      // 限次重试：避免创建旅程时的单次网络抖动导致云端永远没有该旅程（好友分享进入会拉不到）
      const attempts = (syncRetryCount.get(tripId) ?? 0) + 1
      syncRetryCount.set(tripId, attempts)
      if (attempts <= SYNC_MAX_RETRY) {
        setTimeout(() => queueSync(tripId), 2000 * attempts)
      }
    }
  }
}

/** 按业务 id 做 LWW 合并：传入项（stamp 更大或相等）覆盖本地同 id 项 */
function mergeById<T extends { id: string }>(local: T[], incoming: T[], stamp: (item: T) => number): T[] {
  const map = new Map(local.map((item) => [item.id, item]))
  for (const item of incoming) {
    const current = map.get(item.id)
    if (!current || stamp(item) >= stamp(current)) map.set(item.id, item)
  }
  return [...map.values()]
}

const stampUpdated = (x: { updatedAt: number }) => x.updatedAt || 0
const stampMember = (x: Member) => x.deletedAt || x.joinedAt || 0

// ---------- 自定义分类云同步（账号级，不走旅途 bundle） ----------

let profileSyncTimer: ReturnType<typeof setTimeout> | null = null
let profileRetryCount = 0
const PROFILE_MAX_RETRY = 3

/** 自定义分类写透队列：合并短时间内的多次新增，一次 pushProfile */
function queueProfileSync() {
  if (profileSyncTimer) return
  profileSyncTimer = setTimeout(() => {
    void flushProfileSync()
  }, 400)
}

async function flushProfileSync() {
  profileSyncTimer = null
  try {
    const res = await callLedger('pushProfile', { customCategories: state.customCategories })
    profileRetryCount = 0
    const result = res.result as { customCategories?: CustomCategory[] } | undefined
    if (Array.isArray(result?.customCategories)) applyRemoteCategories(result.customCategories)
  } catch (err) {
    console.error('自定义分类云端同步失败:', err)
    profileRetryCount += 1
    if (profileRetryCount <= PROFILE_MAX_RETRY) {
      setTimeout(() => queueProfileSync(), 2000 * profileRetryCount)
    }
  }
}

/** 合并本地与云端自定义分类：按 id 并集 + 同名去重，保持创建顺序 */
function mergeCategories(local: CustomCategory[], remote: CustomCategory[]): CustomCategory[] {
  const byId = new Map<string, CustomCategory>()
  for (const item of [...local, ...remote]) {
    const name = normalizeCategoryName(item?.name ?? '')
    if (!item?.id || !name) continue
    const normalized: CustomCategory = { ...item, name, createdAt: Number(item.createdAt) || 0 }
    const current = byId.get(item.id)
    if (!current || normalized.createdAt < current.createdAt) byId.set(item.id, normalized)
  }
  const seen = new Set<string>()
  const merged: CustomCategory[] = []
  for (const item of [...byId.values()].sort((a, b) => a.createdAt - b.createdAt)) {
    const key = categoryKey(item.name)
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(item)
  }
  return merged
}

/**
 * 把云端自定义分类合并回本地并落盘。
 * 返回 true 表示本地存在云端没有的分类（需要回推，供新设备/离线新增补齐云端）。
 */
function applyRemoteCategories(remote: CustomCategory[] | undefined): boolean {
  if (!Array.isArray(remote)) return false
  const merged = mergeCategories(state.customCategories, sanitizeCategories(remote))
  if (JSON.stringify(merged) !== JSON.stringify(state.customCategories)) {
    commit({ ...state, customCategories: merged })
  }
  const remoteIds = new Set(sanitizeCategories(remote).map((item) => item.id))
  return merged.some((item) => !remoteIds.has(item.id))
}

/** 将云端实体束合并回本地，并按当前身份重算 isCurrentUser（本地视图字段） */
function applyRemoteBundle(bundle: RemoteBundle) {
  if (!bundle || !bundle.trip) return
  const uid = state.identity?.userId ?? null
  const trips = mergeById<Trip>(state.trips, [bundle.trip], stampUpdated)
  const members = mergeById<Member>(state.members, bundle.members ?? [], stampMember).map((member) => ({
    ...member,
    isCurrentUser: !!(uid && member.userId === uid),
  }))
  const expenses = mergeById<Expense>(state.expenses, bundle.expenses ?? [], stampUpdated)
  commit({ ...state, trips, members, expenses })
}

/** 拉取某旅途的云端最新数据并合并（房间页进入 / 显示时调用） */
export async function pullTripBundle(tripId: string): Promise<void> {
  if (!tripId) return
  try {
    const res = await callLedger('pull', { tripId })
    applyRemoteBundle(res.result as RemoteBundle)
  } catch (err) {
    console.error('拉取云端旅途失败:', err)
  }
}

/** 通过旅途号加入：优先云端共享查询，成功则合并并加入自己；云端不可用时回退本地 */
export async function joinTripByCodeRemote(code: string): Promise<Trip | null> {
  const trimmed = code.trim()
  if (!trimmed) return null
  try {
    const res = await callLedger('pullByCode', { code: trimmed })
    const bundle = res.result as RemoteBundle
    if (bundle?.success && bundle.trip) {
      applyRemoteBundle(bundle)
      ensureSelfMember(bundle.trip.id) // 加入自己为成员并写透云端
      return getTrip(bundle.trip.id)
    }
  } catch (err) {
    console.error('云端加入旅途失败:', err)
  }
  // 回退：本地查找（离线或云端异常时仍可用）
  return joinTripByCode(trimmed)
}

// ---------- 账号级云端引导（数据随微信账号） ----------

/**
 * 把本地身份从旧随机 userId 迁移到微信 openid（同一微信账号 = 同一 userId）。
 * 重映射成员归属 / 旅途创建者 / 支出创建者的全部引用，老数据一条不丢。
 */
function migrateIdentityToOpenid(openid: string): string | null {
  const identity = state.identity
  if (!identity || identity.userId === openid) return null
  const legacyUserId = identity.userId
  commit({
    ...state,
    identity: { ...identity, userId: openid, updatedAt: Date.now() },
    trips: state.trips.map((trip) =>
      trip.createdBy === legacyUserId ? { ...trip, createdBy: openid } : trip,
    ),
    members: state.members.map((member) =>
      member.userId === legacyUserId ? { ...member, userId: openid } : member,
    ),
    expenses: state.expenses.map((expense) =>
      expense.createdBy === legacyUserId ? { ...expense, createdBy: openid } : expense,
    ),
  })
  console.log(`身份已迁移到微信账号: ${legacyUserId} -> ${openid}`)
  return legacyUserId
}

/**
 * App 启动时调用：登录拿 openid → 迁移本地身份 → 拉回该账号全部旅途（新设备首登不再空白）
 * → 全量回推本地数据（把迁移后的成员引用与仅本地的老数据写透云端）。
 * 云端不可用/未登录时静默失败，完全不影响本地使用。
 */
export async function bootstrapFromCloud(): Promise<void> {
  try {
    if (!Taro.cloud) return
    const res = await callLedger('login', state.identity ? { legacyUserId: state.identity.userId } : {})
    const openid = (res.result as { openid?: string } | undefined)?.openid
    if (!openid) return
    migrateIdentityToOpenid(openid)
    const mine = await callLedger('pullMine', {})
    const mineResult = mine.result as { bundles?: RemoteBundle[]; profile?: RemoteProfile } | undefined
    if (Array.isArray(mineResult?.bundles)) {
      for (const bundle of mineResult.bundles) applyRemoteBundle(bundle)
    }
    // 自定义分类随账号拉回并合并；本地有云端没有的（新设备离线新增）反过来写透
    const needsProfilePush = applyRemoteCategories(mineResult?.profile?.customCategories)
    if (needsProfilePush) queueProfileSync()
    // 回推全部本地旅途：迁移后的成员 userId 需要覆盖云端旧值；仅本地的老数据也需上传
    for (const trip of state.trips) queueSync(trip.id)
  } catch (err) {
    console.error('云端账号引导失败（保持本地数据可用）:', err)
  }
}

// ---------- 导入导出（Milestone 3） ----------

/** 构建当前旅途的备份快照（含结算快照） */
export function buildBackup(tripId: string): BackupFile | null {
  const trip = state.trips.find((t) => t.id === tripId && !t.deletedAt)
  if (!trip) return null
  const members = getTripMembers(tripId)
  const expenses = getTripExpenses(tripId)
  return {
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    trip,
    members,
    expenses,
    settlementSnapshot: calculateSettlement(expenses, members, trip.currency),
  }
}

/**
 * 导入备份：以备份内容新建一个旅途（新 id / 新旅途号），避免与现有数据冲突。
 * 成员与支出均重映射 id；支出标记 source='import'，导入后仍可继续编辑/删除/结算/再导出。
 */
export function importBackup(backup: BackupFile): Trip | null {
  if (!backup || !backup.trip || !Array.isArray(backup.expenses)) return null
  const identity = ensureIdentity()
  const now = Date.now()
  const newTripId = generateId()
  const trip: Trip = {
    ...backup.trip,
    id: newTripId,
    tripCode: generateTripCode(state.trips),
    title: backup.trip.title || '导入的旅程',
    currency: backup.trip.currency || 'CNY',
    createdBy: identity.userId,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  }

  const memberIdMap = new Map<string, string>()
  const members: Member[] = (backup.members ?? []).map((source) => {
    const id = generateId()
    memberIdMap.set(source.id, id)
    return {
      ...source,
      id,
      tripId: newTripId,
      isCurrentUser: !!(source.userId && source.userId === identity.userId),
      deletedAt: null,
    }
  })
  // 确保当前用户在成员中（导入别人备份时把自己加进去）
  if (!members.some((m) => m.isCurrentUser)) {
    members.push({
      id: generateId(),
      tripId: newTripId,
      userId: identity.userId,
      name: identity.nickname,
      avatarUrl: identity.avatarAuthorized ? identity.avatarUrl : '',
      isCurrentUser: true,
      source: 'wechat',
      joinedAt: now,
      deletedAt: null,
    })
  }

  const fallbackPayer = members[0]?.id ?? ''
  const remap = (id: string | null): string | null => (id ? memberIdMap.get(id) ?? null : null)
  const expenses: Expense[] = backup.expenses.map((source) => {
    const payer = remap(source.payerMemberId) ?? fallbackPayer
    return {
      ...source,
      id: generateId(),
      tripId: newTripId,
      payerMemberId: payer,
      ownerMemberId: source.kind === 'personal' ? remap(source.ownerMemberId) ?? payer : null,
      source: 'import',
      createdBy: identity.userId,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
  })

  commit({
    ...state,
    trips: [...state.trips, trip],
    members: [...state.members, ...members],
    expenses: [...state.expenses, ...expenses],
  })
  queueSync(newTripId)
  return trip
}
