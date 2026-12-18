/**
 * 分类常量与校验（内置分类 + 用户自定义分类）
 * 支出记录里 Expense.category 一直存「分类名称」字符串；自定义分类也沿用名称，
 * 这样历史数据、备份、明细、统计等所有直接展示 category 的地方无需额外映射。
 * customCategories 实体另带稳定 id（custom-xxx），用于账号级同步与去重。
 */

import type { CustomCategory } from '../types/models'

export const BUILTIN_CATEGORIES = ['餐饮', '住宿', '交通', '门票', '购物', '娱乐', '其他']

export const MAX_CATEGORY_NAME_LENGTH = 8

export const CUSTOM_CATEGORY_PREFIX = 'custom-'

/** 归一化：去首尾空白、连续空白压成一个空格 */
export function normalizeCategoryName(raw: string): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim()
}

/** 同名判断键（忽略大小写与多余空白） */
export function categoryKey(name: string): string {
  return normalizeCategoryName(name).toLowerCase()
}

/** 校验分类名：返回错误文案；通过返回 null */
export function validateCategoryName(raw: string, existingNames: string[]): string | null {
  const name = normalizeCategoryName(raw)
  if (!name) return '请输入分类名'
  if ([...name].length > MAX_CATEGORY_NAME_LENGTH) {
    return `分类名最多 ${MAX_CATEGORY_NAME_LENGTH} 个字`
  }
  const key = categoryKey(name)
  if (existingNames.some((item) => categoryKey(item) === key)) return '该分类已存在'
  return null
}

/** 内置分类 + 自定义分类（按创建时间排序、同名去重）的完整可选列表 */
export function buildCategoryNames(custom: CustomCategory[]): string[] {
  const names = [...BUILTIN_CATEGORIES]
  const seen = new Set(names.map(categoryKey))
  const ordered = [...custom].sort((a, b) => a.createdAt - b.createdAt)
  for (const item of ordered) {
    const key = categoryKey(item.name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    names.push(item.name)
  }
  return names
}
