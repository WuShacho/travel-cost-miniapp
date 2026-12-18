/**
 * 旅途详情（房间）
 * 旅途号/成员/统计 → 全部记录 → 结算建议 → 数据与报表；固定底部「拍照识别 / 记一笔」。
 * 弹层：邀请同行者、结算币种、记录详情（可编辑）、删除记录确认。
 */
import { useMemo, useState } from 'react'
import { View, Text, Image, Input, Button, Canvas } from '@tarojs/components'
import Taro, { useRouter, useShareAppMessage, useShareTimeline, useDidShow } from '@tarojs/taro'
import Avatar from '../../components/Avatar'
import BottomSheet from '../../components/BottomSheet'
import FeedbackFloat from '../../components/FeedbackFloat'
import Icon from '../../components/Icon'
import NavBar from '../../components/NavBar'
import PrivacyGate from '../../components/PrivacyGate'
import {
  useLedger,
  getTrip,
  updateTrip,
  getTripMembers,
  getTripExpenses,
  addDirectMember,
  removeMember,
  updateMemberAvatar,
  ensureIdentity,
  joinTripByCodeRemote,
  pullTripBundle,
  ensureSelfMember,
  queueSync,
  updateExpense,
  deleteExpense,
  buildBackup,
  importBackup,
} from '../../store'
import { calculateTotals, calculateSettlement } from '../../utils/settlement'
import type { Expense, Member } from '../../types/models'
import { formatNumber } from '../../utils/format'
import { formatMonthDay } from '../../utils/date'
import { toast, getStatusBarHeight, currencySymbol, CURRENCY_NAME } from '../../utils/ui'
import {
  exportBackupJson,
  exportBackupPdf,
  chooseBackupFileContent,
  parseBackup,
  CANVAS_REPORT_ID,
} from '../../utils/backup'
import mapTexture from '../../assets/travel-journal-hero.jpg'
import { getShareCoverPath } from '../../utils/shareCover'
import './index.scss'

const CURRENCY_OPTIONS = ['CNY', 'JPY', 'USD', 'EUR']

export default function RoomPage() {
  useLedger()
  const router = useRouter()
  const tripId = router.params.tripId ?? ''
  const trip = getTrip(tripId)

  const [inviteOpen, setInviteOpen] = useState(false)
  const [currencyOpen, setCurrencyOpen] = useState(false)
  const [detailExpense, setDetailExpense] = useState<Expense | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Expense | null>(null)
  const [removeMemberTarget, setRemoveMemberTarget] = useState<Member | null>(null)
  const [editing, setEditing] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editAmount, setEditAmount] = useState('')
  const [joinCode, setJoinCode] = useState('')
  const [directName, setDirectName] = useState('')
  const [avatarUploading, setAvatarUploading] = useState(false)
  // 分享卡片进入时本地还没有该旅程，先展示同步中，拉完云端再判定是否真不存在
  const [syncingRemote, setSyncingRemote] = useState(() => Boolean(tripId && !getTrip(tripId)))

  const members = trip ? getTripMembers(trip.id) : []
  const expenses = trip ? getTripExpenses(trip.id) : []
  const totals = useMemo(() => calculateTotals(expenses, members), [expenses, members])
  const transfers = useMemo(
    () => (trip ? calculateSettlement(expenses, members, trip.currency) : []),
    [expenses, members, trip],
  )
  const memberName = (memberId: string) => members.find((m) => m.id === memberId)?.name ?? '同行者'
  const memberAvatar = (memberId: string) => members.find((m) => m.id === memberId)?.avatarUrl ?? ''
  const symbol = currencySymbol(trip?.currency ?? 'CNY')
  // 管理员 = 旅程创建者，可长按成员头像移除成员
  const identity = ensureIdentity()
  const isAdmin = trip ? trip.createdBy === identity.userId : false

  // 分享卡片：必须带 imageUrl，否则微信聊天里标题下方是一大块空白
  useShareAppMessage(() => ({
    title: trip ? `一起记账：${trip.title}` : '旅途账本',
    path: trip ? `/pages/room/index?tripId=${trip.id}` : '/pages/index/index',
    imageUrl: getShareCoverPath(),
  }))

  // 朋友圈分享：单页模式打开，query 携带 tripId，点「前往小程序」后可进入对应旅程
  useShareTimeline(() => ({
    title: trip ? `一起记账：${trip.title}` : '旅途账本',
    query: trip ? `tripId=${trip.id}` : '',
  }))

  // 进入 / 回到房间页时同步云端：拉取共享数据；分享进入的好友自动加入成员；本地较新数据回推自愈
  const syncFromRemote = async () => {
    if (!tripId) return
    if (!getTrip(tripId)) setSyncingRemote(true)
    await pullTripBundle(tripId)
    if (getTrip(tripId)) {
      ensureSelfMember(tripId) // 分享卡片进入的好友加入成员，参与均分与共同编辑（已是成员则无副作用）
      queueSync(tripId) // 把本地较新的数据写透回云端，修复早期推送失败遗留
    }
    setSyncingRemote(false)
  }

  useDidShow(() => {
    void syncFromRemote()
  })

  if (!trip) {
    return (
      <View className='room-screen' style={{ paddingTop: `${getStatusBarHeight() + 40}px` }}>
        <View className='room-missing'>
          {syncingRemote ? (
            <>
              <Text className='serif'>正在同步旅程…</Text>
              <Text className='room-missing-sub'>首次通过分享进入需要从云端拉取账本</Text>
            </>
          ) : (
            <>
              <Text className='serif'>旅程不存在或已删除</Text>
              <Text className='room-missing-sub'>可能是网络原因未同步成功，可重试一次</Text>
              <View className='sheet-primary-button' onClick={() => void syncFromRemote()}>
                重新同步
              </View>
              <View className='sheet-text-button' onClick={() => Taro.redirectTo({ url: '/pages/index/index' })}>
                返回全部旅程
              </View>
            </>
          )}
        </View>
      </View>
    )
  }

  const backToProjects = () => {
    if (Taro.getCurrentPages().length > 1) Taro.navigateBack()
    else Taro.redirectTo({ url: '/pages/index/index' })
  }

  const copyTripCode = () => {
    Taro.setClipboardData({ data: trip.tripCode, success: () => toast('旅途号已复制') })
  }

  const openDetail = (expense: Expense) => {
    setDetailExpense(expense)
    setEditing(false)
    setEditTitle(expense.title)
    setEditAmount(String(expense.amount))
  }
  const saveDetailEdit = () => {
    if (!detailExpense) return
    updateExpense(detailExpense.id, {
      title: editTitle.trim() || detailExpense.title,
      amount: Number(editAmount) || detailExpense.amount,
    })
    setDetailExpense(null)
    toast('修改已保存')
  }

  const confirmJoinOther = async () => {
    const target = await joinTripByCodeRemote(joinCode)
    if (!target) {
      toast('未找到该旅途号，请与同行者确认')
      return
    }
    setInviteOpen(false)
    setJoinCode('')
    toast(`已通过旅途号 ${target.tripCode} 加入`)
    Taro.redirectTo({ url: `/pages/room/index?tripId=${target.id}` })
  }

  const confirmDirectAdd = () => {
    const member = addDirectMember(trip.id, directName)
    setDirectName('')
    setInviteOpen(false)
    toast(`已直接添加同行者「${member.name}」`)
  }

  /** 成员头像持久化：先传云存储换永久 fileID（其他成员/设备可见），失败复制到本地用户目录兜底 */
  const persistMemberAvatar = async (tempPath: string, member: Member): Promise<string> => {
    const ext = /\.(png|jpe?g|webp)$/i.exec(tempPath)?.[1] ?? 'png'
    const ownerKey = member.userId ?? member.id
    try {
      const res = await Taro.cloud.uploadFile({
        cloudPath: `avatars/${ownerKey}-${Date.now()}.${ext}`,
        filePath: tempPath,
      })
      if (res.fileID) return res.fileID
    } catch (err) {
      console.error('成员头像上传云端失败:', err)
    }
    try {
      const target = `${Taro.env.USER_DATA_PATH}/member-avatar-${ownerKey}.${ext}`
      Taro.getFileSystemManager().copyFileSync(tempPath, target)
      return target
    } catch (err) {
      console.error('成员头像本地持久化失败:', err)
      return tempPath
    }
  }

  /** 点击成员头像：从相册/拍照设置或更换头像，也可恢复默认占位图 */
  const changeMemberAvatar = (member: Member) => {
    if (avatarUploading) return
    const hasAvatar = Boolean(member.avatarUrl)
    Taro.showActionSheet({
      itemList: hasAvatar ? ['从相册更换', '拍照更换', '恢复默认头像'] : ['从相册选择头像', '拍摄头像照片'],
      success: async ({ tapIndex }) => {
        if (hasAvatar && tapIndex === 2) {
          updateMemberAvatar(member.id, '')
          toast('已恢复默认头像')
          return
        }
        try {
          const media = await Taro.chooseMedia({
            count: 1,
            mediaType: ['image'],
            sizeType: ['compressed'],
            sourceType: [tapIndex === 0 ? 'album' : 'camera'],
          })
          const tempPath = media.tempFiles[0]?.tempFilePath
          if (!tempPath) return
          setAvatarUploading(true)
          Taro.showLoading({ title: '头像上传中…' })
          const avatarUrl = await persistMemberAvatar(tempPath, member)
          Taro.hideLoading()
          updateMemberAvatar(member.id, avatarUrl)
          toast('头像已更新')
        } catch (err) {
          Taro.hideLoading()
          const e = err as { errMsg?: string; message?: string; errno?: number }
          const msg = e?.errMsg || e?.message || ''
          if (/cancel/i.test(msg)) return
          if (e?.errno === 112 || /privacy|scope/i.test(msg)) {
            toast('未获得相册/相机隐私授权，请检查隐私保护指引设置')
          } else {
            Taro.showModal({ title: '头像设置失败', content: msg || '未知错误，请重试', showCancel: false })
          }
        } finally {
          setAvatarUploading(false)
        }
      },
    })
  }

  const confirmRemoveMember = () => {
    if (!removeMemberTarget) return
    const res = removeMember(removeMemberTarget.id)
    setRemoveMemberTarget(null)
    toast(res.ok ? `已移除成员「${removeMemberTarget.name}」` : res.reason ?? '移除失败')
  }

  const handleExport = () => {
    const backup = buildBackup(trip.id)
    if (!backup) {
      toast('暂无可导出的数据')
      return
    }
    Taro.showActionSheet({
      itemList: ['导出 PDF 报表', '导出 JSON 备份'],
      success: async ({ tapIndex }) => {
        try {
          Taro.showLoading({ title: '生成中…' })
          if (tapIndex === 0) await exportBackupPdf(backup)
          else await exportBackupJson(backup)
          Taro.hideLoading()
        } catch (err) {
          Taro.hideLoading()
          console.error('导出失败:', err)
          toast(err instanceof Error ? err.message : '导出失败')
        }
      },
    })
  }

  const handleImport = async () => {
    try {
      const content = await chooseBackupFileContent()
      const backup = parseBackup(content)
      const imported = importBackup(backup)
      if (!imported) {
        toast('备份内容无效')
        return
      }
      toast(`已导入「${imported.title}」`)
      Taro.redirectTo({ url: `/pages/room/index?tripId=${imported.id}` })
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      if (msg && !/cancel/i.test(msg)) toast(msg || '导入失败')
    }
  }

  const expenseCaption = (expense: Expense) => {
    if (expense.source === 'import') return '备份导入 · 可编辑'
    const kindLabel = expense.kind === 'shared' ? '共同' : `${memberName(expense.ownerMemberId ?? expense.payerMemberId)}个人`
    return `${formatMonthDay(expense.date)} · ${memberName(expense.payerMemberId)}支付 · ${kindLabel}`
  }

  return (
    <View className='room-screen'>
      <NavBar transparent backLabel='全部旅程' onBack={backToProjects} />
      <View className='hero-section' style={{ paddingTop: '8px' }}>
        <Image className='hero-map' src={mapTexture} mode='aspectFill' />
        <View className='hero-map-fade' />
        <View className='hero-topline'>
          <View className='hero-copy'>
            <Text className='eyebrow'>共同旅行账本</Text>
            <Text className='hero-title serif'>{trip.title}</Text>
          </View>
          <View className='invite-button' onClick={() => setInviteOpen(true)}>
            <Icon name='share' size={32} color='#17364a' />
            <Text>邀请</Text>
          </View>
        </View>

        <View className='room-code-row'>
          <Text>旅途号</Text>
          <Text className='room-code-value'>{trip.tripCode}</Text>
          <View className='room-code-copy' onClick={copyTripCode}>
            <Icon name='copy' size={24} color='#d25f3f' />
          </View>
        </View>
        <Text className='people-count'>{members.length}人同行</Text>
        <FeedbackFloat />

        <View className='member-row'>
          {members.map((member) => (
            <View
              className='member'
              key={member.id}
              onLongPress={() => {
                if (isAdmin && !member.isCurrentUser) setRemoveMemberTarget(member)
              }}
            >
              <View className='member-avatar' onClick={() => changeMemberAvatar(member)}>
                <Avatar src={member.avatarUrl} size={84} iconSize={40} />
                <View className='member-avatar-edit'>
                  <Icon name='pencil' size={18} color='#fff9ef' />
                </View>
              </View>
              <Text className={`member-name ${member.isCurrentUser ? 'current' : ''}`}>{member.name}</Text>
            </View>
          ))}
          <View className='member-add' onClick={() => setInviteOpen(true)}>
            <Icon name='plus' size={36} color='#8d9c89' />
          </View>
        </View>
        <Text className='member-manage-hint'>
          {isAdmin && members.length > 1 ? '点击头像可更换 · 长按成员头像可移除' : '点击成员头像可更换头像'}
        </Text>

        <View className='total-block'>
          <View className='total-figures'>
            <View className='total-primary'>
              <Text className='total-label'>共同总花费</Text>
              <View className='total-amount serif'>
                <Text className='total-symbol'>{symbol}</Text>
                <Text className='total-value'>{formatNumber(totals.sharedTotal)}</Text>
              </View>
            </View>
            <View className='average-spend'>
              <Text className='total-label'>人均花费</Text>
              <Text className='average-value serif'>
                {symbol}
                {formatNumber(totals.perPersonShared)}
              </Text>
              <Text className='average-caption'>按 {members.length} 人平均</Text>
            </View>
          </View>
          <View className='personal-spend-summary'>
            <Text>个人消费</Text>
            <Text className='personal-total serif'>
              {symbol}
              {formatNumber(totals.personalTotal)}
            </Text>
            <Text className='personal-caption'>不均分，代付进结算</Text>
          </View>
          <View className='member-spend-breakdown'>
            {totals.breakdown.map((item) => (
              <View className='breakdown-cell' key={item.memberId}>
                <View className='breakdown-head'>
                  <Text className='breakdown-name'>{memberName(item.memberId)}</Text>
                  <Text className='breakdown-total serif'>
                    {symbol}
                    {formatNumber(item.total)}
                  </Text>
                </View>
                <Text className='breakdown-caption'>
                  人均 {symbol}
                  {formatNumber(item.sharedShare)} · 个人消费 {symbol}
                  {formatNumber(item.personalTotal)}
                </Text>
              </View>
            ))}
          </View>
          <View className='currency-select' onClick={() => setCurrencyOpen(true)}>
            <Text>{trip.currency}</Text>
            <Icon name='chevron-down' size={24} color='#17364a' />
          </View>
        </View>
      </View>

      <View className='ledger-section'>
        <View className='section-heading'>
          <View>
            <Text className='eyebrow'>JOURNAL</Text>
            <Text className='section-title serif'>最近记录</Text>
          </View>
          <Text className='section-side'>共 {expenses.length} 笔</Text>
        </View>
        <View className='expense-list'>
          {expenses.map((expense) => {
            const payer = members.find((m) => m.id === expense.payerMemberId)
            return (
            <View className='expense-row' key={expense.id}>
              <View className='expense-main' onClick={() => openDetail(expense)}>
                <Avatar src={payer?.avatarUrl} size={80} iconSize={38} />
                <View className='expense-copy'>
                  <Text className='expense-title serif'>{expense.title}</Text>
                  <Text className='expense-caption'>{expenseCaption(expense)}</Text>
                </View>
                <View className='expense-value'>
                  <Text className='expense-amount serif'>
                    {symbol}
                    {formatNumber(expense.amount)}
                  </Text>
                  {expense.originalAmount != null ? (
                    <Text className='expense-original'>
                      {expense.currency} {formatNumber(expense.originalAmount)}
                    </Text>
                  ) : null}
                </View>
              </View>
              <View className='expense-delete' onClick={() => setDeleteTarget(expense)}>
                <Icon name='trash' size={26} color='#d25f3f' />
              </View>
            </View>
            )
          })}
          {expenses.length === 0 ? (
            <View className='expense-empty'>
              <Icon name='reader' size={46} color='#d25f3f' />
              <Text className='expense-empty-title serif'>还没有记录</Text>
              <Text className='expense-empty-sub'>开始旅程后，第一笔消费会出现在这里</Text>
            </View>
          ) : null}
        </View>
      </View>

      {expenses.length > 0 ? (
        <View className='settlement-card'>
          <View className='settlement-heading'>
            <View className='settlement-icon'>
              <Icon name='update' size={32} color='#f7f0e2' />
            </View>
            <View className='settlement-copy'>
              <Text className='eyebrow'>结算建议</Text>
              <Text className='settlement-title serif'>
                {transfers.length > 0 ? `最少 ${transfers.length} 笔转账可结清` : '暂无共同支出需要结算'}
              </Text>
              <Text className='settlement-sub'>共同支出均分，个人代付计入应还款</Text>
            </View>
          </View>
          {transfers.length > 0 ? (
            <View className='settlement-list'>
              {transfers.map((transfer) => (
                <View className='settlement-item' key={`${transfer.fromMemberId}-${transfer.toMemberId}`}>
                  <View className='settlement-names'>
                    <Avatar src={memberAvatar(transfer.fromMemberId)} size={44} iconSize={22} />
                    <Text className='settlement-name serif'>{memberName(transfer.fromMemberId)}</Text>
                    <Icon name='chevron-right' size={24} color='#d25f3f' />
                    <Avatar src={memberAvatar(transfer.toMemberId)} size={44} iconSize={22} />
                    <Text className='settlement-name serif'>{memberName(transfer.toMemberId)}</Text>
                  </View>
                  <Text className='settlement-amount serif'>
                    {symbol}
                    {formatNumber(transfer.amount)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      <View className='data-section'>
        <View className='section-heading'>
          <View>
            <Text className='eyebrow'>ARCHIVE</Text>
            <Text className='section-title serif'>数据与报表</Text>
          </View>
        </View>
        <View className='data-row first' onClick={handleExport}>
          <View className='data-icon'>
            <Icon name='file' size={32} color='#f7f0e2' />
          </View>
          <View className='data-copy'>
            <Text className='data-title serif'>导出 PDF 报表</Text>
            <Text className='data-sub'>用于备份、恢复与长期留存</Text>
          </View>
          <Icon name='chevron-right' size={28} color='#d25f3f' />
        </View>
        <View className='data-row' onClick={handleImport}>
          <View className='data-icon'>
            <Icon name='upload' size={32} color='#f7f0e2' />
          </View>
          <View className='data-copy'>
            <Text className='data-title serif'>导入备份文件</Text>
            <Text className='data-sub'>PDF / JSON · 导入后每笔仍可编辑</Text>
          </View>
          <Icon name='chevron-right' size={28} color='#d25f3f' />
        </View>
      </View>

      <View className='room-footer'>
        <View
          className='footer-action secondary'
          onClick={() => Taro.navigateTo({ url: `/pages/ocr-review/index?tripId=${trip.id}` })}
        >
          <Icon name='camera' size={40} color='#17364a' />
          <View className='footer-action-copy'>
            <Text className='footer-action-sub'>快速录入</Text>
            <Text className='footer-action-title serif'>拍照识别</Text>
          </View>
        </View>
        <View
          className='footer-action primary'
          onClick={() => Taro.navigateTo({ url: `/pages/expense-edit/index?tripId=${trip.id}` })}
        >
          <Icon name='pencil' size={40} color='#fff9ef' />
          <View className='footer-action-copy'>
            <Text className='footer-action-sub'>新增支出</Text>
            <Text className='footer-action-title serif'>记一笔</Text>
          </View>
        </View>
      </View>

      <BottomSheet
        open={inviteOpen}
        title='邀请同行者'
        description='分享小程序直接加入，或输入 4 位旅途号。'
        onClose={() => setInviteOpen(false)}
      >
        <View className='invite-sheet'>
          <Button className='share-card' openType='share'>
            <View className='share-card-icon'>
              <Icon name='share' size={34} color='#fff' />
            </View>
            <View className='share-card-copy'>
              <Text className='share-card-title serif'>分享微信小程序</Text>
              <Text className='share-card-sub'>好友点开后直接进入「{trip.title}」</Text>
            </View>
            <Icon name='chevron-right' size={28} color='#d25f3f' />
          </Button>
          <View className='room-code-card'>
            <Text className='room-code-card-label'>本次旅途号</Text>
            <Text className='room-code-card-value serif'>{trip.tripCode}</Text>
            <View className='room-code-card-copy' onClick={copyTripCode}>
              <Icon name='copy' size={24} color='#d25f3f' />
              <Text>复制</Text>
            </View>
          </View>
          <View className='join-divider'>
            <Text>加入其他旅途</Text>
          </View>
          <View className='join-row'>
            <Input
              className='join-input'
              type='number'
              maxlength={4}
              placeholder='输入 4 位旅途号'
              placeholderClass='input-placeholder'
              value={joinCode}
              onInput={(event) => setJoinCode(event.detail.value.replace(/\D/g, ''))}
            />
            <View
              className={`join-button ${joinCode.length !== 4 ? 'disabled' : ''}`}
              onClick={() => joinCode.length === 4 && confirmJoinOther()}
            >
              加入
            </View>
          </View>
          <View className='join-divider'>
            <Text>直接添加</Text>
          </View>
          <View className='direct-add-member'>
            <View className='direct-add-icon'>
              <Icon name='plus' size={32} color='#8d9c89' />
            </View>
            <View className='direct-add-copy'>
              <Text className='direct-add-title serif'>直接添加同行者</Text>
              <Text className='direct-add-sub'>先加入账本，稍后再补微信邀请或头像</Text>
            </View>
          </View>
          <View className='direct-add-row'>
            <Input
              className='direct-add-input'
              placeholder='同行者昵称'
              placeholderClass='input-placeholder'
              value={directName}
              onInput={(event) => setDirectName(event.detail.value)}
            />
            <View
              className={`join-button ${directName.trim() === '' ? 'disabled' : ''}`}
              onClick={() => directName.trim() !== '' && confirmDirectAdd()}
            >
              添加
            </View>
          </View>
        </View>
      </BottomSheet>

      <BottomSheet
        open={currencyOpen}
        title='旅程结算币种'
        description='默认人民币，外币消费会按消费日汇率换算。'
        onClose={() => setCurrencyOpen(false)}
      >
        <View className='currency-sheet'>
          {CURRENCY_OPTIONS.map((item) => (
            <View
              className={`currency-row ${trip.currency === item ? 'selected' : ''}`}
              key={item}
              onClick={() => {
                updateTrip(trip.id, { currency: item })
                setCurrencyOpen(false)
              }}
            >
              <View className='currency-row-copy'>
                <Text className='currency-row-code serif'>{item}</Text>
                <Text className='currency-row-name'>{CURRENCY_NAME[item]}</Text>
              </View>
              {trip.currency === item ? <Icon name='check' size={30} color='#d25f3f' /> : null}
            </View>
          ))}
        </View>
      </BottomSheet>

      <BottomSheet open={Boolean(detailExpense)} title='记录详情' onClose={() => setDetailExpense(null)}>
        {detailExpense && !editing ? (
          <View className='detail-sheet'>
            <View className='detail-stamp serif'>{detailExpense.category.slice(0, 1)}</View>
            <Text className='detail-title serif'>{detailExpense.title}</Text>
            <Text className='detail-amount serif'>
              {symbol}
              {formatNumber(detailExpense.amount)}
            </Text>
            {detailExpense.originalAmount != null ? (
              <Text className='detail-original'>
                {detailExpense.currency} {formatNumber(detailExpense.originalAmount)}
              </Text>
            ) : null}
            {detailExpense.source === 'import' ? (
              <View className='import-source-note'>
                <Icon name='check' size={24} color='#d25f3f' />
                <Text>由备份文件导入，可继续编辑</Text>
              </View>
            ) : null}
            <View className='detail-fields'>
              <View className='detail-field'>
                <Text className='detail-field-label'>分类</Text>
                <Text className='detail-field-value'>{detailExpense.category}</Text>
              </View>
              <View className='detail-field'>
                <Text className='detail-field-label'>日期</Text>
                <Text className='detail-field-value'>{formatMonthDay(detailExpense.date)}</Text>
              </View>
              <View className='detail-field'>
                <Text className='detail-field-label'>付款人</Text>
                <View className='detail-field-person'>
                  <Avatar src={memberAvatar(detailExpense.payerMemberId)} size={40} iconSize={20} />
                  <Text className='detail-field-value'>{memberName(detailExpense.payerMemberId)}</Text>
                </View>
              </View>
              {detailExpense.kind === 'personal' ? (
                <View className='detail-field'>
                  <Text className='detail-field-label'>个人归属</Text>
                  <View className='detail-field-person'>
                    <Avatar
                      src={memberAvatar(detailExpense.ownerMemberId ?? detailExpense.payerMemberId)}
                      size={40}
                      iconSize={20}
                    />
                    <Text className='detail-field-value'>
                      {memberName(detailExpense.ownerMemberId ?? detailExpense.payerMemberId)}
                    </Text>
                  </View>
                </View>
              ) : null}
              <View className='detail-field'>
                <Text className='detail-field-label'>分摊</Text>
                <Text className='detail-field-value'>{detailExpense.kind === 'shared' ? '同行者均分' : '个人支出'}</Text>
              </View>
            </View>
            <View className='detail-button' onClick={() => setEditing(true)}>
              <Icon name='pencil' size={28} color='#17364a' />
              <Text>编辑这笔记录</Text>
            </View>
            <View
              className='detail-button delete'
              onClick={() => {
                setDeleteTarget(detailExpense)
                setDetailExpense(null)
              }}
            >
              <Icon name='trash' size={28} color='#d25f3f' />
              <Text>删除这笔记录</Text>
            </View>
          </View>
        ) : null}
        {detailExpense && editing ? (
          <View className='edit-expense-sheet'>
            {detailExpense.source === 'import' ? (
              <View className='import-source-note'>
                <Icon name='check' size={24} color='#d25f3f' />
                <Text>来自备份文件，可正常修改</Text>
              </View>
            ) : null}
            <Text className='sheet-label'>项目名称</Text>
            <Input
              className='sheet-input serif'
              value={editTitle}
              placeholderClass='input-placeholder'
              onInput={(event) => setEditTitle(event.detail.value)}
            />
            <Text className='sheet-label spaced'>金额（{trip.currency}）</Text>
            <Input
              className='sheet-input serif'
              type='digit'
              value={editAmount}
              placeholderClass='input-placeholder'
              onInput={(event) => setEditAmount(event.detail.value)}
            />
            <View className='sheet-primary-button' onClick={saveDetailEdit}>
              保存修改
            </View>
          </View>
        ) : null}
      </BottomSheet>

      <BottomSheet
        open={Boolean(removeMemberTarget)}
        title='移除成员'
        description={removeMemberTarget ? `确认将「${removeMemberTarget.name}」移出本旅程？` : ''}
        onClose={() => setRemoveMemberTarget(null)}
      >
        <View className='delete-sheet'>
          <View className='delete-warning-icon'>
            <Icon name='trash' size={40} color='#d25f3f' />
          </View>
          <Text className='delete-title serif'>移除后不再参与均分与结算</Text>
          <Text className='delete-copy'>已有关联账目的成员无法移除，需先删除或修改相关记录。</Text>
          <View className='delete-actions'>
            <View className='delete-btn' onClick={() => setRemoveMemberTarget(null)}>
              取消
            </View>
            <View className='delete-btn destructive' onClick={confirmRemoveMember}>
              确认移除
            </View>
          </View>
        </View>
      </BottomSheet>

      <PrivacyGate />

      <BottomSheet
        open={Boolean(deleteTarget)}
        title='删除记录'
        description={deleteTarget ? `确认删除“${deleteTarget.title}”？` : ''}
        onClose={() => setDeleteTarget(null)}
      >
        <View className='delete-sheet'>
          <View className='delete-warning-icon'>
            <Icon name='trash' size={40} color='#d25f3f' />
          </View>
          <Text className='delete-title serif'>这笔记录将被删除</Text>
          <Text className='delete-copy'>删除后会从当前旅程账本和对应统计中移除，若是共同支出也会重新结算。</Text>
          <View className='delete-actions'>
            <View className='delete-btn' onClick={() => setDeleteTarget(null)}>
              取消
            </View>
            <View
              className='delete-btn destructive'
              onClick={() => {
                if (!deleteTarget) return
                const title = deleteTarget.title
                deleteExpense(deleteTarget.id)
                setDeleteTarget(null)
                toast(`已删除记录“${title}”`)
              }}
            >
              确认删除
            </View>
          </View>
        </View>
      </BottomSheet>

      {/* 隐藏 Canvas：导出 PDF 报表时离屏渲染 */}
      <Canvas
        canvasId={CANVAS_REPORT_ID}
        style={{ position: 'fixed', left: '-9999px', top: '0', width: '1785px', height: '2526px' }}
      />
    </View>
  )
}
