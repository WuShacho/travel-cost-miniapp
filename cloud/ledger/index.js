// 共享账本云函数（Milestone 2）
// 将旅途 / 成员 / 支出以 tripCode 为纽带存入共享集合，任何加入者可读写同一旅途数据。
// 云函数以管理员上下文运行，天然跨用户共享（不受按 openid 的文档 ACL 限制）。
//
// 集合：
//   trips     文档字段含业务 id、tripCode
//   members   文档字段含业务 id、tripId
//   expenses  文档字段含业务 id、tripId
//   userProfiles 账号级资料（每个 openid 一条：自定义分类）
//
// action:
//   pull       { tripId }            -> { success, trip, members, expenses }
//   pullByCode { code }              -> { success, trip, members, expenses }
//   push       { trip, members, expenses } -> { success }  （按业务 id 做 LWW upsert）
//   login      { legacyUserId? }     -> { success, openid }（取微信 OPENID；顺带把旧本地随机 userId 的云端引用迁移到 openid）
//   pullMine   {}                    -> { success, bundles, profile }（按 OPENID 反查该用户全部旅途与自定义分类，启动时全量拉回）
//   pushProfile { customCategories } -> { success, customCategories }（按 openid 并集合并自定义分类，返回合并后结果）
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command

const TRIPS = 'trips'
const MEMBERS = 'members'
const EXPENSES = 'expenses'
const PROFILES = 'userProfiles'

// 分页拉取（云数据库单次 get 上限 20/100，做安全循环）
async function fetchAll(collection, where) {
  const MAX = 100
  let skip = 0
  const out = []
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const res = await db.collection(collection).where(where).skip(skip).limit(MAX).get()
    out.push(...res.data)
    if (res.data.length < MAX) break
    skip += MAX
  }
  return out
}

// 去掉云端记录簿字段，仅回传业务字段
function strip(doc) {
  if (!doc) return doc
  const { _id, _openid, ...rest } = doc
  return rest
}

// 时间戳（越大越新）；members 无 updatedAt，用 deletedAt ?? joinedAt
function stampTrip(x) {
  return x.updatedAt || 0
}
function stampExpense(x) {
  return x.updatedAt || 0
}
function stampMember(x) {
  return x.deletedAt || x.joinedAt || 0
}

// 自定义分类：清洗（缺 id/name 的脏数据丢弃）+ 同名去重 + 按创建时间排序
function normalizeCategories(list) {
  if (!Array.isArray(list)) return []
  const out = []
  const seen = new Set()
  for (const item of list) {
    if (!item || typeof item.id !== 'string' || typeof item.name !== 'string') continue
    const name = item.name.replace(/\s+/g, ' ').trim()
    const key = name.toLowerCase()
    if (!name || !item.id || seen.has(key)) continue
    seen.add(key)
    out.push({ id: item.id, name, createdAt: Number(item.createdAt) || 0 })
  }
  return out.sort((a, b) => a.createdAt - b.createdAt)
}

// 账号级自定义分类合并：按 id 并集（同 id 取更早创建），再按名称去重
function mergeCategories(a, b) {
  const byId = new Map()
  for (const item of [...normalizeCategories(a), ...normalizeCategories(b)]) {
    const current = byId.get(item.id)
    if (!current || item.createdAt < current.createdAt) byId.set(item.id, item)
  }
  const seen = new Set()
  const merged = []
  for (const item of [...byId.values()].sort((a, b) => a.createdAt - b.createdAt)) {
    const key = item.name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(item)
  }
  return merged
}

// 单条 LWW upsert：按业务 id 查，存在则仅当传入更新时覆盖，不存在则新增
async function upsert(collection, entity, stamp) {
  if (!entity || !entity.id) return
  const existing = await db.collection(collection).where({ id: entity.id }).limit(1).get()
  if (existing.data.length > 0) {
    const cur = existing.data[0]
    if (stamp(entity) >= stamp(cur)) {
      await db.collection(collection).doc(cur._id).update({ data: entity })
    }
  } else {
    await db.collection(collection).add({ data: entity })
  }
}

async function loadBundle(trip) {
  const [members, expenses] = await Promise.all([
    fetchAll(MEMBERS, { tripId: trip.id }),
    fetchAll(EXPENSES, { tripId: trip.id }),
  ])
  return {
    success: true,
    trip: strip(trip),
    members: members.map(strip),
    expenses: expenses.map(strip),
  }
}

// 判断是否“集合不存在”错误（云数据库集合不会自动创建，首次 push/pull 会命中）
function isCollectionMissing(err) {
  if (!err) return false
  const msg = `${err.errMsg || err.message || ''}`
  return err.errCode === -502005 || /COLLECTION_NOT_EXIST|502005/i.test(msg)
}

async function ensureCollections() {
  for (const name of [TRIPS, MEMBERS, EXPENSES, PROFILES]) {
    try {
      await db.createCollection(name)
    } catch (err) {
      // 已存在时忽略
    }
  }
}

async function handle(event) {
  const { action } = event

  if (action === 'pull') {
    const { tripId } = event
    if (!tripId) return { success: false, error: '缺少 tripId' }
    const res = await db.collection(TRIPS).where({ id: tripId }).limit(1).get()
    if (res.data.length === 0) return { success: false, error: '旅途不存在' }
    return await loadBundle(res.data[0])
  }

  if (action === 'pullByCode') {
    const code = (event.code || '').trim()
    if (!code) return { success: false, error: '缺少旅途号' }
    const res = await db
      .collection(TRIPS)
      .where({ tripCode: code, deletedAt: _.eq(null) })
      .limit(1)
      .get()
    if (res.data.length === 0) return { success: false, error: '未找到该旅途号' }
    return await loadBundle(res.data[0])
  }

  if (action === 'push') {
    const { trip, members = [], expenses = [] } = event
    if (!trip || !trip.id) return { success: false, error: '缺少旅途数据' }
    await upsert(TRIPS, trip, stampTrip)
    for (const member of members) {
      await upsert(MEMBERS, member, stampMember)
    }
    for (const expense of expenses) {
      await upsert(EXPENSES, expense, stampExpense)
    }
    return { success: true }
  }

  if (action === 'pushProfile') {
    // 账号级资料：每个 openid 一条，自定义分类按并集合并（多设备离线各加各的也不会互相覆盖）
    const { OPENID } = cloud.getWXContext()
    if (!OPENID) return { success: false, error: '无法获取微信身份' }
    const incoming = normalizeCategories(event.customCategories)
    const existing = await db.collection(PROFILES).where({ userId: OPENID }).limit(1).get()
    let merged = incoming
    if (existing.data.length > 0) {
      merged = mergeCategories(existing.data[0].customCategories, incoming)
      await db
        .collection(PROFILES)
        .doc(existing.data[0]._id)
        .update({ data: { customCategories: merged, updatedAt: Date.now() } })
    } else {
      await db.collection(PROFILES).add({
        data: { userId: OPENID, customCategories: merged, updatedAt: Date.now() },
      })
    }
    return { success: true, customCategories: merged }
  }

  if (action === 'login') {
    const { OPENID } = cloud.getWXContext()
    if (!OPENID) return { success: false, error: '无法获取微信身份' }
    // 旧版本身份是设备本地随机 id：把云端 members/trips 里指向旧 id 的引用迁移到 openid，
    // 使老用户在任意设备登录后 pullMine 都能命中自己的历史旅途（老数据不丢）。
    const legacyUserId = (event.legacyUserId || '').trim()
    if (legacyUserId && legacyUserId !== OPENID) {
      await remapField(MEMBERS, 'userId', legacyUserId, OPENID)
      await remapField(TRIPS, 'createdBy', legacyUserId, OPENID)
      // 说明：expenses.createdBy 仅作展示溯源、不参与任何按用户查询，不迁移以避免全表扫描。
    }
    return { success: true, openid: OPENID }
  }

  if (action === 'pullMine') {
    // 始终使用调用上下文里的 OPENID，不信任客户端传入的 userId（用户只能拉取自己的数据）
    const { OPENID } = cloud.getWXContext()
    if (!OPENID) return { success: false, error: '无法获取微信身份' }
    const links = await fetchAll(MEMBERS, { userId: OPENID, deletedAt: _.eq(null) })
    const owned = await fetchAll(TRIPS, { createdBy: OPENID })
    const tripIds = [...new Set([...links.map((m) => m.tripId), ...owned.map((t) => t.id)])]
    const MAX_TRIPS = 100
    const bundles = []
    for (const tripId of tripIds.slice(0, MAX_TRIPS)) {
      const res = await db.collection(TRIPS).where({ id: tripId }).limit(1).get()
      if (res.data.length === 0) continue
      const [members, expenses] = await Promise.all([
        fetchAll(MEMBERS, { tripId }),
        fetchAll(EXPENSES, { tripId }),
      ])
      bundles.push({
        trip: strip(res.data[0]),
        members: members.map(strip),
        expenses: expenses.map(strip),
      })
    }
    // 账号级自定义分类一并返回（集合不存在时由外层 ensureCollections 创建后重试）
    let profile = null
    const profileRes = await db.collection(PROFILES).where({ userId: OPENID }).limit(1).get()
    if (profileRes.data.length > 0) {
      profile = {
        customCategories: normalizeCategories(profileRes.data[0].customCategories),
        updatedAt: profileRes.data[0].updatedAt || 0,
      }
    }
    return { success: true, bundles, profile }
  }

  return { success: false, error: `未知 action: ${action}` }
}

// 把某集合中 from -> to 的引用字段批量改写（分页全量，best-effort，失败不阻断 login）
async function remapField(collection, field, from, to) {
  try {
    const docs = await fetchAll(collection, { [field]: from })
    for (const doc of docs) {
      await db.collection(collection).doc(doc._id).update({ data: { [field]: to } })
    }
    if (docs.length > 0) console.log(`remap ${collection}.${field}: ${docs.length} 条 ${from} -> ${to}`)
  } catch (err) {
    console.error(`remap ${collection}.${field} 失败（不影响 login 返回）:`, err)
  }
}

exports.main = async (event) => {
  try {
    return await handle(event)
  } catch (err) {
    // 集合不存在 → 自动建集合后重试一次（避免首次使用时 push 静默失败，导致好友分享进入拉不到旅程）
    if (isCollectionMissing(err)) {
      await ensureCollections()
      try {
        return await handle(event)
      } catch (retryErr) {
        console.error('ledger 重试仍失败:', retryErr)
        return { success: false, error: retryErr.message || '云端处理失败' }
      }
    }
    console.error('ledger 云函数异常:', err)
    return { success: false, error: err.message || '云端处理失败' }
  }
}
