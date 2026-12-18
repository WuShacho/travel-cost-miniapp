/** 日期展示辅助：存储用 YYYY-MM-DD，展示用「M月D日」 */

export function todayString(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/** '2026-07-20' -> '7月20日'；非法输入原样返回 */
export function formatMonthDay(date: string | null | undefined): string {
  if (!date) return ''
  const parts = date.split('-')
  if (parts.length !== 3) return date
  return `${Number(parts[1])}月${Number(parts[2])}日`
}

/** '2026-07-20' -> '2026年7月20日' */
export function formatFullDate(date: string | null | undefined): string {
  if (!date) return ''
  const parts = date.split('-')
  if (parts.length !== 3) return date
  return `${parts[0]}年${Number(parts[1])}月${Number(parts[2])}日`
}

/** 旅途卡片日期区间：无日期显示「日期待定」 */
export function formatDateRange(start: string | null, end: string | null): string {
  if (!start) return '日期待定'
  if (!end || end === start) return formatMonthDay(start)
  return `${formatMonthDay(start)}—${formatMonthDay(end)}`
}
