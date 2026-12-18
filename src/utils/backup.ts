/**
 * 备份导入导出（Milestone 3）
 * - JSON 备份：把 BackupFile 序列化为文件（可分享 / 打开留存），导入时解析并校验。
 * - PDF 报表：Canvas 渲染中文报表 → 嵌入 JPEG → 组装 PDF，并把 BackupFile JSON 内嵌于文件尾，
 *   因此导出的 PDF 既是可读报表，也能被本应用重新导入。
 * 导入统一走 parseBackup：同时兼容纯 JSON 文件与内嵌 JSON 的 PDF。
 */
import Taro from '@tarojs/taro'
import type { BackupFile, Expense, Member } from '../types/models'
import { calculateTotals, calculateSettlement } from './settlement'
import { formatNumber } from './format'
import { currencySymbol } from './ui'

const DATA_MARKER = '---TRAVEL-LEDGER-BACKUP---'
const END_MARKER = '---END-BACKUP---'

/* ===== JSON 序列化 / 解析 ===== */

export function serializeBackup(backup: BackupFile): string {
  return JSON.stringify(backup, null, 2)
}

/** 从文本中解析 BackupFile：兼容纯 JSON 与内嵌标记（PDF）两种来源 */
export function parseBackup(content: string): BackupFile {
  let jsonStr = content.trim()
  const markerIdx = content.indexOf(DATA_MARKER)
  if (markerIdx !== -1) {
    const start = markerIdx + DATA_MARKER.length
    const endIdx = content.indexOf(END_MARKER, start)
    jsonStr = content.substring(start, endIdx >= 0 ? endIdx : content.length).trim()
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonStr)
  } catch {
    throw new Error('备份文件解析失败，请确认选择的是本应用导出的文件')
  }
  const backup = parsed as Partial<BackupFile>
  if (!backup || !backup.trip || !Array.isArray(backup.expenses) || !Array.isArray(backup.members)) {
    throw new Error('备份文件格式不正确，缺少旅途或记录数据')
  }
  return backup as BackupFile
}

/* ===== 文件写入 / 分享 ===== */

/** 安全文件名片段（去掉不适合文件名的字符） */
function safeSlug(title: string): string {
  return (title || '旅途账本').replace(/[\\/:*?"<>|\s]/g, '_').slice(0, 20)
}

function writeTextFile(fileName: string, text: string): Promise<string> {
  const filePath = `${Taro.env.USER_DATA_PATH}/${fileName}`
  return new Promise((resolve, reject) => {
    Taro.getFileSystemManager().writeFile({
      filePath,
      data: text,
      encoding: 'utf-8',
      success: () => resolve(filePath),
      fail: (err) => reject(new Error(err.errMsg || '写入文件失败')),
    })
  })
}

/** 分享文件到会话；不支持时回退为打开文档（打开界面自带分享菜单） */
async function shareOrOpenFile(filePath: string, fileType?: keyof any): Promise<void> {
  const share = (Taro as any).shareFileMessage as
    | ((opts: { filePath: string; success?: () => void; fail?: (e: any) => void }) => void)
    | undefined
  if (typeof share === 'function') {
    try {
      await new Promise<void>((resolve, reject) => {
        share({ filePath, success: () => resolve(), fail: (e) => reject(e) })
      })
      return
    } catch {
      /* 回退到 openDocument */
    }
  }
  await new Promise<void>((resolve, reject) => {
    Taro.openDocument({
      filePath,
      fileType: fileType as any,
      showMenu: true,
      success: () => resolve(),
      fail: (err) => reject(new Error(err.errMsg || '打开文件失败')),
    })
  })
}

/** 导出 JSON 备份文件并分享 / 打开 */
export async function exportBackupJson(backup: BackupFile): Promise<void> {
  const fileName = `${safeSlug(backup.trip.title)}-备份-${new Date().toISOString().slice(0, 10)}.json`
  const filePath = await writeTextFile(fileName, serializeBackup(backup))
  await shareOrOpenFile(filePath, 'json')
}

/** 让用户选择聊天文件并读取为文本 */
export function chooseBackupFileContent(): Promise<string> {
  return new Promise((resolve, reject) => {
    Taro.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['json', 'pdf'],
      success: (res) => {
        const file = res.tempFiles[0]
        if (!file) {
          reject(new Error('未选择文件'))
          return
        }
        Taro.getFileSystemManager().readFile({
          filePath: file.path,
          encoding: 'utf-8',
          success: (r) => resolve(r.data as string),
          fail: (err) => reject(new Error(err.errMsg || '读取文件失败')),
        })
      },
      fail: (err) => reject(new Error(err.errMsg || '未选择文件')),
    })
  })
}

/* ===== PDF 报表（Canvas → JPEG → PDF，内嵌 BackupFile JSON） ===== */

const CANVAS_ID = 'backupReportCanvas'
const CANVAS_W = 595
const CANVAS_H = 842
const RENDER_SCALE = 3
const EXPORT_SCALE = 4

function memberName(members: Member[], id: string | null): string {
  return members.find((m) => m.id === id)?.name ?? '同行者'
}

function drawReport(backup: BackupFile): Promise<void> {
  return new Promise((resolve, reject) => {
    let ctx: any
    try {
      ctx = Taro.createCanvasContext(CANVAS_ID)
    } catch {
      reject(new Error('无法创建 Canvas，请重试'))
      return
    }
    const { trip, members, expenses } = backup
    const totals = calculateTotals(expenses, members)
    const transfers = calculateSettlement(expenses, members, trip.currency)
    const symbol = currencySymbol(trip.currency)

    ctx.scale(RENDER_SCALE, RENDER_SCALE)
    ctx.setFillStyle('#F7F0E2')
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H)

    const mLeft = 40
    const mRight = 555
    let y = 60

    ctx.setFillStyle('#17364A')
    ctx.setFontSize(22)
    ctx.setTextAlign('left')
    ctx.fillText(trip.title, mLeft, y)
    y += 22

    ctx.setFillStyle('#8A7C63')
    ctx.setFontSize(11)
    ctx.fillText(`旅途号 ${trip.tripCode} · 导出于 ${new Date(backup.exportedAt).toLocaleString('zh-CN')}`, mLeft, y)
    y += 28

    // 汇总
    ctx.setFillStyle('#17364A')
    ctx.setFontSize(13)
    ctx.fillText('费用汇总', mLeft, y)
    y += 20
    const summary: [string, string][] = [
      ['共同总花费', `${symbol}${formatNumber(totals.sharedTotal)}`],
      ['人均共同花费', `${symbol}${formatNumber(totals.perPersonShared)}`],
      ['个人消费总额', `${symbol}${formatNumber(totals.personalTotal)}`],
      ['同行人数', `${members.length} 人`],
    ]
    ctx.setFontSize(11)
    for (const [label, value] of summary) {
      ctx.setFillStyle('#53656D')
      ctx.setTextAlign('left')
      ctx.fillText(label, mLeft, y)
      ctx.setFillStyle('#17364A')
      ctx.setTextAlign('right')
      ctx.fillText(value, mRight, y)
      y += 17
    }
    y += 12

    // 记录明细
    ctx.setFillStyle('#17364A')
    ctx.setFontSize(13)
    ctx.setTextAlign('left')
    ctx.fillText('记录明细', mLeft, y)
    y += 18
    ctx.setStrokeStyle('#D8CBB0')
    ctx.setLineWidth(0.8)
    ctx.moveTo(mLeft, y)
    ctx.lineTo(mRight, y)
    ctx.stroke()
    y += 4

    ctx.setFontSize(10)
    for (const e of expenses) {
      if (y > CANVAS_H - 160) {
        ctx.setFillStyle('#8A7C63')
        ctx.fillText('……（更多记录见 JSON 备份）', mLeft, y + 12)
        y += 18
        break
      }
      const ty = y + 13
      ctx.setFillStyle('#17364A')
      ctx.setTextAlign('left')
      let title = e.title
      if (title.length > 16) title = title.slice(0, 15) + '…'
      ctx.fillText(title, mLeft, ty)
      ctx.setFillStyle('#8A7C63')
      const kind = e.kind === 'shared' ? '共同' : '个人'
      ctx.fillText(`${e.date} · ${memberName(members, e.payerMemberId)} · ${kind}`, mLeft + 150, ty)
      ctx.setFillStyle('#17364A')
      ctx.setTextAlign('right')
      ctx.fillText(`${symbol}${formatNumber(e.amount)}`, mRight, ty)
      y += 18
      ctx.setStrokeStyle('#E6DCC8')
      ctx.setLineWidth(0.5)
      ctx.moveTo(mLeft, y)
      ctx.lineTo(mRight, y)
      ctx.stroke()
    }
    y += 14

    // 结算建议
    if (transfers.length > 0) {
      ctx.setFillStyle('#17364A')
      ctx.setFontSize(13)
      ctx.setTextAlign('left')
      ctx.fillText('结算建议', mLeft, y)
      y += 18
      ctx.setFontSize(11)
      for (const t of transfers) {
        if (y > CANVAS_H - 60) break
        ctx.setFillStyle('#53656D')
        ctx.setTextAlign('left')
        ctx.fillText(`${memberName(members, t.fromMemberId)} 应付给 ${memberName(members, t.toMemberId)}`, mLeft, y + 12)
        ctx.setFillStyle('#D25F3F')
        ctx.setTextAlign('right')
        ctx.fillText(`${symbol}${formatNumber(t.amount)}`, mRight, y + 12)
        y += 18
      }
    }

    ctx.draw(false, () => setTimeout(() => resolve(), 200))
  })
}

function canvasToImage(): Promise<{ path: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    Taro.canvasToTempFilePath({
      canvasId: CANVAS_ID,
      fileType: 'jpg',
      quality: 0.92,
      x: 0,
      y: 0,
      width: CANVAS_W * RENDER_SCALE,
      height: CANVAS_H * RENDER_SCALE,
      destWidth: CANVAS_W * EXPORT_SCALE,
      destHeight: CANVAS_H * EXPORT_SCALE,
      success: (res: any) => resolve({ path: res.tempFilePath, width: CANVAS_W * EXPORT_SCALE, height: CANVAS_H * EXPORT_SCALE }),
      fail: (err: any) => reject(new Error(err.errMsg || 'Canvas 导出失败')),
    })
  })
}

function readFileAsBase64(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    Taro.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success: (res) => resolve(res.data as string),
      fail: (err) => reject(new Error(err.errMsg || '读取文件失败')),
    })
  })
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function base64ToBytes(b64: string): number[] {
  const lookup: number[] = new Array(128).fill(-1)
  for (let i = 0; i < 64; i += 1) lookup[B64_CHARS.charCodeAt(i)] = i
  const bytes: number[] = []
  let buffer = 0
  let bits = 0
  for (let i = 0; i < b64.length; i += 1) {
    const code = b64.charCodeAt(i)
    if (code >= 128 || code === 61) {
      if (code === 61) break
      continue
    }
    const val = lookup[code]
    if (val < 0) continue
    buffer = (buffer << 6) | val
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((buffer >> bits) & 0xff)
    }
  }
  return bytes
}

function bytesToBase64(bytes: number[]): string {
  let result = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] & 0xff
    const b = i + 1 < bytes.length ? bytes[i + 1] & 0xff : 0
    const c = i + 2 < bytes.length ? bytes[i + 2] & 0xff : 0
    const triplet = (a << 16) | (b << 8) | c
    result += B64_CHARS[(triplet >> 18) & 0x3f]
    result += B64_CHARS[(triplet >> 12) & 0x3f]
    result += i + 1 < bytes.length ? B64_CHARS[(triplet >> 6) & 0x3f] : '='
    result += i + 2 < bytes.length ? B64_CHARS[triplet & 0x3f] : '='
  }
  return result
}

/** 组装内嵌 JPEG 图片的单页 PDF，并在文件尾追加 BackupFile JSON（可再导入） */
function buildImagePdfBytes(jpegBytes: number[], imgWidth: number, imgHeight: number, backup: BackupFile): number[] {
  const bytes: number[] = []
  const addStr = (s: string) => {
    for (let i = 0; i < s.length; i += 1) bytes.push(s.charCodeAt(i) & 0xff)
  }
  const addRaw = (bs: number[]) => {
    for (const b of bs) bytes.push(b)
  }

  addStr('%PDF-1.4\n')
  bytes.push(0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a)

  const contentStream = 'q 595 0 0 842 0 0 cm /Im1 Do Q'
  const offsets: number[] = []

  offsets.push(bytes.length)
  addStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')
  offsets.push(bytes.length)
  addStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n')
  offsets.push(bytes.length)
  addStr('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n')
  offsets.push(bytes.length)
  addStr(`4 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream\nendobj\n`)
  offsets.push(bytes.length)
  addStr(`5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgWidth} /Height ${imgHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`)
  addRaw(jpegBytes)
  addStr('\nendstream\nendobj\n')

  const xrefOffset = bytes.length
  addStr(`xref\n0 ${offsets.length + 1}\n`)
  addStr('0000000000 65535 f \r\n')
  for (const offset of offsets) {
    addStr(`${offset.toString().padStart(10, '0')} 00000 n \r\n`)
  }
  addStr(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`)

  // 内嵌 BackupFile JSON（转义为纯 ASCII，避免编码问题）
  const jsonData = JSON.stringify(backup).replace(/[\u0080-\uFFFF]/g, (ch) =>
    '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'),
  )
  addStr(`\n${DATA_MARKER}\n${jsonData}\n${END_MARKER}`)
  return bytes
}

/** 导出 PDF 报表（含内嵌备份），并分享 / 打开 */
export async function exportBackupPdf(backup: BackupFile): Promise<void> {
  await drawReport(backup)
  const { path: jpegPath, width, height } = await canvasToImage()
  const jpegBytes = base64ToBytes(await readFileAsBase64(jpegPath))
  const pdfBytes = buildImagePdfBytes(jpegBytes, width, height, backup)
  const pdfBase64 = bytesToBase64(pdfBytes)
  const fileName = `${safeSlug(backup.trip.title)}-报表-${new Date().toISOString().slice(0, 10)}.pdf`
  const filePath = `${Taro.env.USER_DATA_PATH}/${fileName}`
  await new Promise<void>((resolve, reject) => {
    Taro.getFileSystemManager().writeFile({
      filePath,
      data: pdfBase64,
      encoding: 'base64',
      success: () => resolve(),
      fail: (err) => reject(new Error(err.errMsg || '写入文件失败')),
    })
  })
  await shareOrOpenFile(filePath, 'pdf')
  try {
    Taro.getFileSystemManager().unlink({ filePath: jpegPath })
  } catch {
    /* ignore */
  }
}

export const CANVAS_REPORT_ID = CANVAS_ID
export const CANVAS_REPORT_WIDTH = CANVAS_W
export const CANVAS_REPORT_HEIGHT = CANVAS_H
