/**
 * 拍照识别（OCR 录入）
 * chooseMedia（拍摄/相册）→ 原图持久化保留（识别失败也不丢失，可重试核对）→ 识别：
 * 真机主通道走 ocrRecognize 云函数（腾讯云通用印刷体 OCR + 本地 parseOcrText）；
 * 开发者工具内才尝试本地服务器 /api/ocr（localhost 在真机上指向手机自身，不能当主通道），
 * 本地不可用时同样回退云端。
 * 外币金额按结算币种换算：本地 /api/rates → getRate 云函数 → 按原值提示手改。
 * 勾选确认 → 批量入账。
 */
import { useState } from 'react'
import { View, Text, Image } from '@tarojs/components'
import Taro, { useRouter } from '@tarojs/taro'
import Icon from '../../components/Icon'
import NavBar from '../../components/NavBar'
import PrivacyGate from '../../components/PrivacyGate'
import { useLedger, getTrip, getTripMembers, addExpense } from '../../store'
import { parseOcrText } from '../../utils/ocrParser'
import type { OCRItem } from '../../types/models'
import { round2 } from '../../utils/settlement'
import { todayString } from '../../utils/date'
import { formatNumber } from '../../utils/format'
import { toast, getStatusBarHeight, currencySymbol } from '../../utils/ui'
import './index.scss'

/** 本地识别/汇率服务器（仅开发者工具内可用；真机 localhost 指向手机自己，不能当主通道） */
const LOCAL_API = 'http://localhost:3001'
/** 云端 OCR 单图上限 2MB，留一点余量后提前压缩 */
const CLOUD_SAFE_BYTES = Math.floor(1.9 * 1024 * 1024)
/** 最多保留的近期待识别原图数量，超出清理最旧 */
const RETAIN_MAX = 10

/** 云函数返回的结构化失败码（与 cloud/ocrRecognize/index.js 保持一致） */
interface OcrCloudResult {
  success?: boolean
  text?: string
  code?: string
  error?: string
  /** 仅用于控制台排查，不展示给用户 */
  detail?: string
  items?: OCRItem[]
}

/** 可区分的识别失败：只把友好提示给用户，不展示 SDK 原始 errMsg */
class OcrFailure extends Error {
  code: string

  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

/** 是否运行在微信开发者工具（只有工具内才尝试本地识别服务） */
function isDevTools(): boolean {
  try {
    return Taro.getSystemInfoSync().platform === 'devtools'
  } catch {
    return false
  }
}

/** 从本地路径推断图片后缀；无后缀时按相册照片常见的 jpg 处理（云端还会按文件头校正） */
function imageExt(filePath: string): string {
  const matched = /\.(png|jpe?g|webp|bmp|gif)$/i.exec(filePath)
  if (!matched) return 'jpg'
  const ext = matched[1].toLowerCase()
  return ext === 'jpeg' ? 'jpg' : ext
}

/** 读取本地文件大小（字节）；失败返回 0，按可识别处理 */
function fileSizeOf(filePath: string): Promise<number> {
  return new Promise((resolve) => {
    Taro.getFileSystemManager().getFileInfo({
      filePath,
      success: (res) => resolve(res.size || 0),
      fail: () => resolve(0),
    })
  })
}

/** 超过云端 2MB 上限时先压缩，保证整张图完整而不是被裁切（70 不够再降到 40） */
async function prepareImageForCloud(filePath: string): Promise<string> {
  const size = await fileSizeOf(filePath)
  if (!size || size <= CLOUD_SAFE_BYTES) return filePath
  for (const quality of [70, 40]) {
    try {
      const compressed = await Taro.compressImage({ src: filePath, quality })
      const compressedSize = await fileSizeOf(compressed.tempFilePath)
      if (compressedSize > 0 && compressedSize <= CLOUD_SAFE_BYTES) return compressed.tempFilePath
    } catch (err) {
      // png 截图等 compressImage 不支持的格式会走到这里，继续尝试下一档
      console.error(`压缩识别图片失败（quality=${quality}）:`, err)
    }
  }
  throw new OcrFailure('IMAGE_TOO_LARGE', '图片超过 2MB')
}

/** 把各类失败翻译为用户能看懂的提示，同时保留重试与手动记账入口 */
function describeOcrFailure(err: unknown): string {
  if (err instanceof OcrFailure) {
    switch (err.code) {
      case 'IMAGE_TOO_LARGE':
      case 'UNSUPPORTED_IMAGE':
        return '图片过大或格式不支持（识别上限 2MB），请重新拍摄，或截取小票部分后重试'
      case 'TENCENT_OCR_NOT_CONFIGURED':
      case 'TENCENT_OCR_AUTH':
        return '识别服务暂不可用，请先手动记账'
      case 'TENCENT_OCR_QUOTA':
        return '识别服务繁忙，请稍后重试，或先手动记账'
      case 'TENCENT_OCR_FAILED':
        return '识别服务暂时不可用，请稍后重试，或先手动记账'
      case 'OCR_QUOTA':
        return '识别服务暂不可用，请稍后重试，或先手动记账'
      case 'OCR_PERMISSION':
        return '识别服务暂未开通，请先手动记账'
      case 'EMPTY_TEXT':
        return '没有识别到文字，请换一张更清晰的小票照片'
      case 'DOWNLOAD_FAILED':
      case 'EMPTY_FILE':
        return '图片上传失败，请检查网络后重试'
      case 'OCR_SYSTEM':
        return '识别服务系统繁忙，请稍后重试'
      default:
        return '这张照片暂时无法识别，请重试或手动记账'
    }
  }
  const raw = `${(err as { errMsg?: string })?.errMsg ?? ''} ${err instanceof Error ? err.message : ''}`
  if (/FUNCTIONS_NOT_FOUND|-505005/i.test(raw)) return '云端识别服务未部署，请稍后重试，或先手动记账'
  if (/timeout|超时|-504002/i.test(raw)) return '识别超时，请检查网络后重试'
  if (/privacy|scope/i.test(raw)) return '未获得相册/相机权限，请在隐私设置中允许后重试'
  if (/request:fail|uploadFile:fail|network/i.test(raw)) return '网络连接失败，请检查网络后重试'
  return '识别服务暂时不可用，请稍后重试，或先手动记账'
}

/** 原图保留目录（用户数据目录，清理重启不丢） */
const retainDir = () => `${Taro.env.USER_DATA_PATH}/ocr-receipts`

const CATEGORIES = ['餐饮', '住宿', '交通', '门票', '购物', '娱乐', '其他']

const CATEGORY_KEYWORDS: Array<[string, string]> = [
  ['餐饮', '餐|饭|拉面|面食|咖啡|奶茶|饮|小吃|早餐|午餐|晚餐|宵夜|火锅|烧烤|料理|食堂|菜'],
  ['住宿', '酒店|宾馆|民宿|客栈|旅馆|住宿|房费|押金'],
  ['交通', '油费|加油|打车|出租|滴滴|地铁|公交|高铁|火车|机票|航班|船票|高速|停车|车费|车票'],
  ['门票', '门票|入场|景区|观光|缆车票|索道'],
  ['购物', '超市|便利|商场|购物|百货|特产|零食|水果|药妆|免税'],
  ['娱乐', '电影|KTV|娱乐|游戏|游艺|演出|温泉|桑拿'],
]

/** 依据识别描述猜测分类（无命中回退「其他」） */
function guessCategory(description: string): string {
  for (const [category, pattern] of CATEGORY_KEYWORDS) {
    if (new RegExp(pattern).test(description)) return category
  }
  return '其他'
}

interface DetectedItem {
  title: string
  category: string
  currency: string
  originalAmount: number
  amount: number
  rate: number | null
}

interface OcrApiResponse {
  success?: boolean
  error?: string
  results?: Array<{ items?: OCRItem[]; rawText?: string }>
}

type Stage = 'idle' | 'recognizing' | 'review' | 'failed'

export default function OcrReviewPage() {
  useLedger()
  const router = useRouter()
  const tripId = router.params.tripId ?? ''
  const trip = getTrip(tripId)
  const members = trip ? getTripMembers(trip.id) : []
  const selfMember = members.find((m) => m.isCurrentUser) ?? members[0]

  const [stage, setStage] = useState<Stage>('idle')
  const [preview, setPreview] = useState('')
  const [retainedPath, setRetainedPath] = useState('')
  const [errorHint, setErrorHint] = useState('')
  const [items, setItems] = useState<DetectedItem[]>([])
  const [selected, setSelected] = useState<boolean[]>([])
  const [saving, setSaving] = useState(false)

  const settleCurrency = trip?.currency ?? 'CNY'

  if (!trip) {
    return (
      <View className='ocr-screen' style={{ paddingTop: `${getStatusBarHeight() + 40}px` }}>
        <View className='ocr-missing serif'>旅程不存在或已删除</View>
      </View>
    )
  }

  const back = () => Taro.navigateBack()

  /** 原图持久化：复制到用户数据目录，识别失败/重试/人工核对都还能用；超出上限清理最旧文件 */
  const retainReceiptImage = (tempPath: string): string => {
    const ext = /\.(png|jpe?g|webp)$/i.exec(tempPath)?.[1] ?? 'png'
    const manager = Taro.getFileSystemManager()
    const dir = retainDir()
    try {
      manager.mkdirSync(dir, true)
    } catch {
      // 目录已存在
    }
    const target = `${dir}/rcpt-${Date.now()}-${Math.floor(Math.random() * 1e4)}.${ext}`
    manager.copyFileSync(tempPath, target)
    try {
      const files = manager
        .readdirSync(dir)
        .filter((name) => /^rcpt-/.test(name))
        .sort()
      while (files.length > RETAIN_MAX) {
        const oldest = files.shift()
        if (!oldest) break
        try {
          manager.unlinkSync(`${dir}/${oldest}`)
        } catch (err) {
          console.error('清理旧原图失败:', err)
        }
      }
    } catch (err) {
      console.error('枚举保留原图失败:', err)
    }
    return target
  }

  /** 识别通道一：本地服务器 /api/ocr（仅开发者工具内使用，与网页端共用同一解析服务） */
  const recognizeViaLocalServer = async (filePath: string): Promise<OCRItem[]> => {
    const upload = await Taro.uploadFile({ url: `${LOCAL_API}/api/ocr`, filePath, name: 'images', timeout: 5000 })
    const data = JSON.parse(upload.data) as OcrApiResponse
    if (!data.success) throw new Error(data.error || '本地识别服务返回失败')
    const items = data.results?.flatMap((result) => result.items ?? []) ?? []
    return items
  }

  /** 识别通道二（真机主通道）：云存储 + ocrRecognize 云函数（腾讯云 OCR），文本走本地 parseOcrText */
  const recognizeViaCloud = async (filePath: string): Promise<OCRItem[]> => {
    const preparedPath = await prepareImageForCloud(filePath)
    const cloudPath = `ocr/${Date.now()}-${Math.floor(Math.random() * 1e6)}.${imageExt(preparedPath)}`
    const uploaded = await Taro.cloud.uploadFile({ cloudPath, filePath: preparedPath })
    try {
      const ocrRes = await Taro.cloud.callFunction({ name: 'ocrRecognize', data: { fileID: uploaded.fileID } })
      const ocr = (ocrRes.result || {}) as OcrCloudResult
      if (!ocr.success || !ocr.text) {
        // detail 只进控制台，方便真机联调，不向用户展示 SDK 原始信息
        console.warn('云端 OCR 识别失败:', ocr.code || '', ocr.detail || ocr.error || '')
        throw new OcrFailure(ocr.code || 'OCR_FAILED', ocr.error || '云端未识别到文字')
      }
      return parseOcrText(ocr.text).items
    } finally {
      // 识别用的临时云文件不长期保留，清理失败不影响识别结果
      Taro.cloud.deleteFile({ fileList: [uploaded.fileID] }).catch(() => {})
    }
  }

  /** 换算汇率：本地 /api/rates → getRate 云函数 → null（按原值提示手改） */
  const fetchRate = async (currency: string): Promise<number | null> => {
    if (currency === settleCurrency) return null
    try {
      const res = await Taro.request({ url: `${LOCAL_API}/api/rates`, data: { from: currency, to: settleCurrency } })
      const data = res.data as { success?: boolean; rate?: number }
      if (data?.success && data.rate && data.rate > 0) return data.rate
    } catch (err) {
      console.error('本地汇率服务不可用:', err)
    }
    try {
      const res = await Taro.cloud.callFunction({ name: 'getRate', data: { from: currency, to: settleCurrency } })
      const result = res.result as { success?: boolean; rate?: number }
      if (result?.success && result.rate && result.rate > 0) return result.rate
    } catch (err) {
      console.error('云端换算汇率失败:', err)
    }
    return null
  }

  const runRecognize = async (filePath: string) => {
    setStage('recognizing')
    Taro.showLoading({ title: '识别中…' })
    let rawItems: OCRItem[] = []
    try {
      if (isDevTools()) {
        // 开发者工具内优先本地识别服务（带 5s 超时），失败再回退云端
        try {
          rawItems = await recognizeViaLocalServer(filePath)
        } catch (err) {
          console.warn('本地识别服务不可用，改用云端识别:', err)
          rawItems = await recognizeViaCloud(filePath)
        }
      } else {
        // 真机 localhost 指向手机自身，本地服务必然不可用，主通道直接走云端
        rawItems = await recognizeViaCloud(filePath)
      }
    } catch (err) {
      Taro.hideLoading()
      console.error('拍照识别失败:', err)
      setErrorHint(describeOcrFailure(err))
      setStage('failed') // 原图已保留在 retainedPath，可直接重试
      return
    }

    if (!rawItems.length) {
      Taro.hideLoading()
      setErrorHint('未识别到消费金额，可重试或换一张更清晰的小票')
      setStage('failed')
      return
    }

    const detected: DetectedItem[] = []
    for (const item of rawItems) {
      const rate = await fetchRate(item.currency)
      detected.push({
        title: item.description || '消费',
        category: guessCategory(item.description),
        currency: item.currency,
        originalAmount: item.amount,
        amount: rate ? round2(item.amount * rate) : round2(item.amount),
        rate,
      })
    }
    Taro.hideLoading()
    setItems(detected)
    setSelected(detected.map(() => true))
    setStage('review')
  }

  const startRecognize = () => {
    Taro.showActionSheet({
      itemList: ['拍摄照片', '从相册选择'],
      success: async ({ tapIndex }) => {
        try {
          const media = await Taro.chooseMedia({
            count: 1,
            mediaType: ['image'],
            sizeType: ['original'],
            sourceType: [tapIndex === 0 ? 'camera' : 'album'],
          })
          const tempPath = media.tempFiles[0]?.tempFilePath
          if (!tempPath) return
          // 立即持久化原图：后续识别失败也不丢，可重试或人工核对
          const retained = retainReceiptImage(tempPath)
          setRetainedPath(retained)
          setPreview(retained)
          setErrorHint('')
          await runRecognize(retained)
        } catch (err) {
          const e = err as { errMsg?: string; message?: string; errno?: number }
          const msg = e?.errMsg || e?.message || ''
          if (/cancel/i.test(msg)) return
          // errno 112：隐私保护指引未声明相册/摄像头权限，真机排查时给出明确指引
          if (e?.errno === 112 || /privacy|scope/i.test(msg)) {
            toast('未获得相册/相机隐私授权，请检查隐私保护指引设置')
            return
          }
          // 真机排查用：把原始错误原样抛出，便于定位（此前只显示笼统提示，看不到 errMsg）
          Taro.showModal({ title: '选择图片失败', content: msg || '未知错误，请重试', showCancel: false })
        }
      },
    })
  }

  const toggle = (index: number) => {
    setSelected((list) => list.map((v, i) => (i === index ? !v : v)))
  }

  const selectedCount = selected.filter(Boolean).length

  const confirm = () => {
    if (saving) return
    if (!selfMember) {
      toast('请先返回旅程添加成员')
      return
    }
    if (selectedCount === 0) {
      toast('请至少选择一笔记录')
      return
    }
    setSaving(true)
    const date = todayString()
    items.forEach((item, index) => {
      if (!selected[index]) return
      addExpense({
        tripId: trip.id,
        title: item.title,
        amount: item.amount,
        currency: item.currency,
        originalAmount: item.currency === settleCurrency ? null : item.originalAmount,
        exchangeRate: item.rate,
        category: item.category,
        date,
        payerMemberId: selfMember.id,
        kind: 'shared',
        source: 'ocr',
        sourceFileId: null,
      })
    })
    setSaving(false)
    toast(`已添加 ${selectedCount} 笔识别记录`)
    back()
  }

  return (
    <View className='ocr-screen'>
      <NavBar title='拍照识别' onBack={back} />

      <View className='ocr-content'>
        {stage === 'idle' ? (
          <View className='ocr-picker' onClick={startRecognize}>
            <Icon name='camera' size={64} color='#d25f3f' />
            <Text className='ocr-picker-title serif'>拍摄或选择小票</Text>
            <Text className='ocr-picker-sub'>自动识别账单金额，确认后即可记账</Text>
          </View>
        ) : (
          <View className='receipt-frame'>
            {preview ? <Image className='receipt-img' src={preview} mode='aspectFill' /> : null}
            <View className='scan-corner top-left' />
            <View className='scan-corner top-right' />
            <View className='scan-corner bottom-left' />
            <View className='scan-corner bottom-right' />
          </View>
        )}

        {stage === 'review' ? (
          <>
            <View className='ocr-summary'>
              <View className='ocr-summary-icon'>
                <Icon name='reader' size={32} color='#f7f0e2' />
              </View>
              <View className='ocr-summary-copy'>
                <Text className='ocr-summary-title serif'>识别完成</Text>
                <Text className='ocr-summary-sub'>找到 {items.length} 笔消费，请核对后添加</Text>
              </View>
              <Icon name='check' size={30} color='#d25f3f' />
            </View>

            <View className='detected-list'>
              {items.map((item, index) => (
                <View className={`detected-row ${selected[index] ? 'selected' : ''}`} key={index} onClick={() => toggle(index)}>
                  <View className='check-box'>{selected[index] ? <Icon name='check' size={22} color='#fff' /> : null}</View>
                  <View className='detected-copy'>
                    <Text className='detected-title serif'>{item.title}</Text>
                    <Text className='detected-sub'>
                      {item.category}
                      {item.currency !== settleCurrency ? ` · ${item.currency} ${formatNumber(item.originalAmount)}` : ''}
                      {item.currency !== settleCurrency && item.rate == null ? ' · 未取到汇率按原值' : ''}
                    </Text>
                  </View>
                  <Text className='detected-amount serif'>
                    {currencySymbol(settleCurrency)}
                    {formatNumber(item.amount)}
                  </Text>
                </View>
              ))}
            </View>

            <Text className='ocr-note'>识别金额按当日汇率估算，确认后仍可在记录详情中手动修改。</Text>
            <View className={`save-button ${saving ? 'disabled' : ''}`} onClick={confirm}>
              确认添加 {selectedCount} 笔
            </View>
          </>
        ) : null}

        {stage === 'recognizing' ? <Text className='ocr-note center'>正在识别小票，请稍候…</Text> : null}

        {stage === 'failed' ? (
          <>
            <View className='ocr-failed-card'>
              <Icon name='warning' size={40} color='#d25f3f' />
              <Text className='ocr-failed-title serif'>识别未成功</Text>
              <Text className='ocr-failed-sub'>{errorHint || '识别失败，请重试'}</Text>
              <Text className='ocr-failed-note'>原图已为你保留，可重试识别或核对后手动记账</Text>
            </View>
            <View className='save-button' onClick={() => retainedPath && runRecognize(retainedPath)}>
              重试识别
            </View>
            <View
              className='sheet-text-button'
              onClick={() => Taro.navigateTo({ url: `/pages/expense-edit/index?tripId=${trip.id}` })}
            >
              手动记账
            </View>
            <View className='sheet-text-button' onClick={() => { setStage('idle'); setPreview(''); setRetainedPath('') }}>
              重新拍摄 / 选择
            </View>
          </>
        ) : null}
      </View>

      <PrivacyGate />
    </View>
  )
}
