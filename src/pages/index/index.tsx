/**
 * 我的旅程（首页）
 * 旅程项目列表（进行中→待出发→已结束，创建时间新到旧）、左滑/长按/角标删除（二次确认）、
 * 加入旅程 / 新建旅程 / 微信身份 弹层。
 */
import { useMemo, useRef, useState } from 'react'
import { View, Text, Image, Input, Button } from '@tarojs/components'
import type { ITouchEvent } from '@tarojs/components'
import Taro, { useShareAppMessage, useShareTimeline } from '@tarojs/taro'
import Avatar from '../../components/Avatar'
import BottomSheet from '../../components/BottomSheet'
import FeedbackFloat from '../../components/FeedbackFloat'
import Icon from '../../components/Icon'
import NavBar from '../../components/NavBar'
import { getAppVersion } from '../../utils/version'
import {
  useLedger,
  getActiveTrips,
  getTripMembers,
  getTripSharedTotal,
  createTrip,
  deleteTrip,
  joinTripByCodeRemote,
  deriveTripStatus,
  TRIP_STATUS_LABEL,
  setTripStatus,
  ensureIdentity,
  updateIdentity,
} from '../../store'
import type { Trip, TripStatus } from '../../types/models'
import { formatNumber } from '../../utils/format'
import { formatDateRange } from '../../utils/date'
import { toast } from '../../utils/ui'
import mapTexture from '../../assets/hokkaido-paper-map.jpg'
import { getShareCoverPath } from '../../utils/shareCover'
import './index.scss'

const STATUS_PRIORITY: Record<TripStatus, number> = { active: 0, upcoming: 1, ended: 2 }
const STATUS_OPTIONS: TripStatus[] = ['upcoming', 'active', 'ended']
const CREATE_CURRENCIES = ['CNY', 'JPY', 'USD', 'EUR']

export default function ProjectsPage() {
  useLedger()
  const identity = ensureIdentity()
  const trips = getActiveTrips()

  // 首页可转发给好友 / 分享到朋友圈（落地首页，好友自行创建或输旅途号加入）
  useShareAppMessage(() => ({
    title: '旅途小账本：同行有账，旅途有迹',
    path: '/pages/index/index',
    imageUrl: getShareCoverPath(),
  }))
  useShareTimeline(() => ({ title: '旅途小账本：同行有账，旅途有迹' }))

  const [swipedTripId, setSwipedTripId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Trip | null>(null)
  const [statusTarget, setStatusTarget] = useState<Trip | null>(null)
  const [joinOpen, setJoinOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [identityOpen, setIdentityOpen] = useState(false)
  const [joinCode, setJoinCode] = useState('')
  const [newTripName, setNewTripName] = useState('')
  const [newTripCurrency, setNewTripCurrency] = useState('CNY')
  const [draftNickname, setDraftNickname] = useState('')
  const [draftAvatar, setDraftAvatar] = useState('')
  const [avatarUploading, setAvatarUploading] = useState(false)
  const [nickFocus, setNickFocus] = useState(false)

  const touchStart = useRef<{ tripId: string; x: number; y: number } | null>(null)
  const suppressOpen = useRef(false)
  // 状态标签点击后短暂屏蔽卡片跳转，避免部分机型 stopPropagation 未生效时误进详情
  const statusTapAt = useRef(0)

  const sortedTrips = useMemo(
    () =>
      [...trips].sort((a, b) => {
        const diff = STATUS_PRIORITY[deriveTripStatus(a)] - STATUS_PRIORITY[deriveTripStatus(b)]
        return diff !== 0 ? diff : b.createdAt - a.createdAt
      }),
    [trips],
  )

  const enterTrip = (tripId: string) => {
    Taro.navigateTo({ url: `/pages/room/index?tripId=${tripId}` })
  }

  /** 点状态标签打开底部状态选择：不用原生 ActionSheet，避免真机小热区 / 异常被静默吞掉 */
  const openStatusPicker = (event: ITouchEvent, trip: Trip) => {
    event.stopPropagation()
    statusTapAt.current = Date.now()
    console.warn('[trip-status] open picker', trip.id, deriveTripStatus(trip))
    setStatusTarget(trip)
  }

  /** 选定状态：仍走 setTripStatus（statusManual 持久化 + 云同步），排序由 deriveTripStatus 主导不变 */
  const chooseStatus = (status: TripStatus) => {
    if (!statusTarget) return
    const tripId = statusTarget.id
    setStatusTarget(null)
    try {
      setTripStatus(tripId, status)
      console.warn('[trip-status] set', tripId, status)
      toast(`状态已改为「${TRIP_STATUS_LABEL[status]}」`)
    } catch (err) {
      console.error('[trip-status] set failed', err)
      toast('状态修改失败，请重试')
    }
  }

  const beginGesture = (event: ITouchEvent, trip: Trip) => {
    const touch = event.touches[0]
    if (!touch) return
    suppressOpen.current = false
    touchStart.current = { tripId: trip.id, x: touch.clientX, y: touch.clientY }
  }
  const moveGesture = (event: ITouchEvent, tripId: string) => {
    const start = touchStart.current
    const touch = event.touches[0]
    if (!start || start.tripId !== tripId || !touch) return
    const deltaX = touch.clientX - start.x
    const deltaY = touch.clientY - start.y
    if (Math.abs(deltaX) > 18 && Math.abs(deltaX) > Math.abs(deltaY)) {
      suppressOpen.current = true
      setSwipedTripId(deltaX < 0 ? tripId : null)
    }
  }
  const endGesture = () => {
    touchStart.current = null
  }
  const handleCardTap = (trip: Trip) => {
    if (Date.now() - statusTapAt.current < 400) return
    if (suppressOpen.current || swipedTripId === trip.id) {
      suppressOpen.current = false
      setSwipedTripId(null)
      return
    }
    enterTrip(trip.id)
  }
  const requestDelete = (trip: Trip) => {
    setSwipedTripId(null)
    setDeleteTarget(trip)
  }

  const confirmJoin = async () => {
    const trip = await joinTripByCodeRemote(joinCode)
    if (!trip) {
      toast('未找到该旅途号，请与同行者确认')
      return
    }
    setJoinOpen(false)
    setJoinCode('')
    toast(`已通过旅途号 ${trip.tripCode} 加入`)
    enterTrip(trip.id)
  }

  const confirmCreate = () => {
    const trip = createTrip({ title: newTripName, currency: newTripCurrency })
    setCreateOpen(false)
    setNewTripName('')
    setNewTripCurrency('CNY')
    toast('新旅程已创建')
    enterTrip(trip.id)
  }

  const openIdentitySheet = () => {
    setDraftNickname(identity.avatarAuthorized ? identity.nickname : '')
    setDraftAvatar(identity.avatarAuthorized ? identity.avatarUrl : '')
    setIdentityOpen(true)
  }

  /** chooseAvatar 返回的是会话级临时路径：先上传云存储换永久 fileID（其他成员可见），失败时复制到本地用户目录兜底 */
  const persistAvatar = async (tempPath: string): Promise<string> => {
    const ext = /\.(png|jpe?g|webp)$/i.exec(tempPath)?.[1] ?? 'png'
    try {
      const res = await Taro.cloud.uploadFile({
        cloudPath: `avatars/${identity.userId}-${Date.now()}.${ext}`,
        filePath: tempPath,
      })
      if (res.fileID) return res.fileID
    } catch (err) {
      console.error('头像上传云端失败:', err)
    }
    try {
      const target = `${Taro.env.USER_DATA_PATH}/avatar-${identity.userId}.${ext}`
      Taro.getFileSystemManager().copyFileSync(tempPath, target)
      return target
    } catch (err) {
      console.error('头像本地持久化失败:', err)
      return tempPath
    }
  }

  const handleChooseAvatar = async (tempPath: string) => {
    if (!tempPath) return
    setDraftAvatar(tempPath) // 先用临时路径即时预览
    setNickFocus(true) // 选完头像自动聚焦昵称框，唤起微信昵称一键填入
    setAvatarUploading(true)
    try {
      setDraftAvatar(await persistAvatar(tempPath))
    } finally {
      setAvatarUploading(false)
    }
  }

  const saveIdentity = () => {
    if (avatarUploading) return
    updateIdentity({
      nickname: draftNickname.trim() || identity.nickname,
      avatarUrl: draftAvatar,
      avatarAuthorized: Boolean(draftAvatar),
    })
    setIdentityOpen(false)
    toast(draftAvatar ? '已获取微信头像' : '已改用默认头像')
  }

  return (
    <View className='projects-screen'>
      <NavBar showBack={false} transparent />
      <View className='projects-header'>
        <View className='projects-header-copy'>
          <Text className='eyebrow'>TRAVEL LEDGER</Text>
          <Text className='projects-title serif'>我的旅程</Text>
          <Text className='projects-slogan'>同行有账，旅途有迹</Text>
          <FeedbackFloat />
        </View>
        <View className='identity-button' onClick={openIdentitySheet}>
          <Avatar src={identity.avatarAuthorized ? identity.avatarUrl : ''} size={96} iconSize={44} />
          <Text className='identity-caption'>{identity.avatarAuthorized ? '微信已授权' : '默认头像'}</Text>
        </View>
      </View>

      {!identity.avatarAuthorized ? (
        <View className='identity-notice' onClick={openIdentitySheet}>
          <Icon name='person' size={38} color='#d25f3f' />
          <View className='identity-notice-copy'>
            <Text className='identity-notice-title serif'>尚未授权微信头像</Text>
            <Text className='identity-notice-sub'>当前使用默认头像，可随时授权</Text>
          </View>
          <Icon name='chevron-right' size={32} color='#53656d' />
        </View>
      ) : null}

      <View className='project-section'>
        <View className='project-section-heading'>
          <View>
            <Text className='eyebrow'>PROJECTS</Text>
            <Text className='project-section-title serif'>旅程项目</Text>
          </View>
          <Text className='project-count'>{trips.length} 个</Text>
        </View>

        <View className='trip-list'>
          {sortedTrips.map((trip, index) => {
            const status = deriveTripStatus(trip)
            const memberCount = getTripMembers(trip.id).length
            const total = getTripSharedTotal(trip.id)
            const featured = index === 0
            return (
              <View className={`trip-card-shell ${swipedTripId === trip.id ? 'swiped' : ''}`} key={trip.id}>
                <View className='trip-swipe-delete' onClick={() => requestDelete(trip)}>
                  <Icon name='trash' size={34} color='#fff9ef' />
                  <Text>删除</Text>
                </View>
                <View
                  className={`trip-card ${featured ? 'featured' : ''}`}
                  onTouchStart={(event) => beginGesture(event as ITouchEvent, trip)}
                  onTouchMove={(event) => moveGesture(event as ITouchEvent, trip.id)}
                  onTouchEnd={endGesture}
                  onTouchCancel={endGesture}
                  onLongPress={() => {
                    suppressOpen.current = true
                    requestDelete(trip)
                  }}
                  onClick={() => handleCardTap(trip)}
                >
                  {featured ? (
                    <>
                      <Image className='trip-card-map' src={mapTexture} mode='aspectFill' />
                      <View className='trip-card-map-fade' />
                    </>
                  ) : null}
                  {/* 热区用 View 承载（≥88rpx），Text 只显示文字；避免真机小热区点不中 */}
                  <View className='trip-status-hit' onClick={(event) => openStatusPicker(event as ITouchEvent, trip)}>
                    <View className={`trip-status status-${status}`}>
                      <Text className='trip-status-text'>{TRIP_STATUS_LABEL[status]}</Text>
                    </View>
                  </View>
                  <View className='trip-card-copy'>
                    <Text className='trip-card-title serif'>{trip.title}</Text>
                    <Text className='trip-card-sub'>
                      {formatDateRange(trip.startDate, trip.endDate)} · {memberCount}人同行
                    </Text>
                  </View>
                  <View className='trip-card-total'>
                    <Text className='trip-card-total-label'>累计支出</Text>
                    <Text className='trip-card-total-value serif'>¥{formatNumber(total)}</Text>
                  </View>
                  <Text className='trip-room'>旅途号 {trip.tripCode}</Text>
                  <View className='trip-arrow'>
                    <Icon name='chevron-right' size={30} color='#d25f3f' />
                  </View>
                </View>
                <View className='trip-delete-trigger' onClick={() => requestDelete(trip)}>
                  <Icon name='trash' size={26} color='#d25f3f' />
                </View>
              </View>
            )
          })}
          {sortedTrips.length === 0 ? (
            <View className='trip-empty'>
              <Icon name='backpack' size={52} color='#d25f3f' />
              <Text className='trip-empty-title serif'>还没有旅程</Text>
              <Text className='trip-empty-sub'>点击下方「新建旅程」，开启第一本旅行账</Text>
            </View>
          ) : null}
        </View>
      </View>

      <View className='project-actions'>
        <View className='project-action secondary' onClick={() => setJoinOpen(true)}>
          <Icon name='enter' size={38} color='#17364a' />
          <View className='project-action-copy'>
            <Text className='project-action-sub'>已有旅途号</Text>
            <Text className='project-action-title serif'>加入旅程</Text>
          </View>
        </View>
        <View className='project-action primary' onClick={() => setCreateOpen(true)}>
          <Icon name='card-plus' size={38} color='#fff9ef' />
          <View className='project-action-copy'>
            <Text className='project-action-sub'>开启独立账本</Text>
            <Text className='project-action-title serif'>新建旅程</Text>
          </View>
        </View>
      </View>

      <Text className='app-version'>旅途小账本 v{getAppVersion()}</Text>

      <BottomSheet
        open={Boolean(deleteTarget)}
        title='删除旅程'
        description={deleteTarget ? `确认删除“${deleteTarget.title}”？` : ''}
        onClose={() => setDeleteTarget(null)}
      >
        <View className='delete-sheet'>
          <View className='delete-warning-icon'>
            <Icon name='trash' size={40} color='#d25f3f' />
          </View>
          <Text className='delete-title serif'>旅程数据将一并删除</Text>
          <Text className='delete-copy'>账目、成员与结算记录删除后无法恢复，建议先导出备份。</Text>
          <View className='delete-actions'>
            <View className='delete-btn' onClick={() => setDeleteTarget(null)}>
              取消
            </View>
            <View
              className='delete-btn destructive'
              onClick={() => {
                if (!deleteTarget) return
                const title = deleteTarget.title
                deleteTrip(deleteTarget.id)
                setDeleteTarget(null)
                toast(`已删除旅程“${title}”`)
              }}
            >
              确认删除
            </View>
          </View>
        </View>
      </BottomSheet>

      <BottomSheet
        open={Boolean(statusTarget)}
        title='调整旅程状态'
        description='手动设置后不再随日期自动变化。'
        onClose={() => setStatusTarget(null)}
      >
        <View className='status-sheet'>
          {STATUS_OPTIONS.map((option) => {
            const current = statusTarget ? deriveTripStatus(statusTarget) === option : false
            return (
              <View
                className={`status-option status-option-${option} ${current ? 'current' : ''}`}
                key={option}
                onClick={() => chooseStatus(option)}
              >
                <View className={`status-option-dot dot-${option}`} />
                <Text className='status-option-label'>{TRIP_STATUS_LABEL[option]}</Text>
                {current ? <Text className='status-option-current'>当前</Text> : null}
              </View>
            )
          })}
          <View className='status-sheet-cancel' onClick={() => setStatusTarget(null)}>
            取消
          </View>
        </View>
      </BottomSheet>

      <BottomSheet open={joinOpen} title='加入旅程' description='输入同行者分享的 4 位旅途号。' onClose={() => setJoinOpen(false)}>
        <View className='join-sheet'>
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
            <View className={`join-button ${joinCode.length !== 4 ? 'disabled' : ''}`} onClick={() => joinCode.length === 4 && confirmJoin()}>
              加入
            </View>
          </View>
          <View className='join-hint'>
            <Icon name='enter' size={28} color='#53656d' />
            <Text>通过微信分享卡片进入时，会自动打开对应旅程。</Text>
          </View>
        </View>
      </BottomSheet>

      <BottomSheet open={createOpen} title='新建旅程' description='每次旅行都会创建独立账本和旅途号。' onClose={() => setCreateOpen(false)}>
        <View className='create-trip-sheet'>
          <Text className='sheet-label'>旅程名称</Text>
          <Input
            className='sheet-input serif'
            placeholder='新的旅程'
            placeholderClass='input-placeholder'
            value={newTripName}
            onInput={(event) => setNewTripName(event.detail.value)}
          />
          <Text className='sheet-label spaced'>结算币种</Text>
          <View className='create-currency-row'>
            {CREATE_CURRENCIES.map((item) => (
              <View
                className={`currency-option ${newTripCurrency === item ? 'selected' : ''}`}
                key={item}
                onClick={() => setNewTripCurrency(item)}
              >
                {item}
              </View>
            ))}
          </View>
          <View className='sheet-primary-button' onClick={confirmCreate}>
            创建独立旅程
          </View>
        </View>
      </BottomSheet>

      <BottomSheet
        open={identityOpen}
        title='微信身份'
        description='头像仅用于同行成员识别，不授权也可正常使用。'
        onClose={() => setIdentityOpen(false)}
      >
        <View className='identity-sheet'>
          <Button
            className='avatar-picker'
            openType='chooseAvatar'
            onChooseAvatar={(event) => handleChooseAvatar(event.detail.avatarUrl)}
          >
            <Avatar src={draftAvatar} size={156} iconSize={64} />
          </Button>
          <Input
            className='nickname-input serif'
            type='nickname'
            placeholder='填写昵称（可一键用微信昵称）'
            placeholderClass='input-placeholder'
            focus={nickFocus}
            value={draftNickname}
            onInput={(event) => setDraftNickname(event.detail.value)}
            // 微信「昵称快速填充」的值在失焦/完成时才回写，onInput 可能拿不到
            onBlur={(event) => {
              setNickFocus(false)
              setDraftNickname(event.detail.value)
            }}
            onConfirm={(event) => setDraftNickname(event.detail.value)}
          />
          <Text className='identity-sheet-hint'>
            {avatarUploading
              ? '头像上传中…'
              : draftAvatar
                ? '已选择微信头像，点昵称框可一键用微信昵称，也可随时修改'
                : '当前采用系统默认头像'}
          </Text>
          <View className={`sheet-primary-button ${avatarUploading ? 'disabled' : ''}`} onClick={saveIdentity}>
            {avatarUploading ? '头像上传中…' : draftAvatar ? '保存微信身份' : '保存昵称'}
          </View>
          <View className='sheet-text-button' onClick={() => setIdentityOpen(false)}>
            暂不授权，使用默认头像
          </View>
        </View>
      </BottomSheet>
    </View>
  )
}
