/**
 * 自定义分类工具单元测试
 * 覆盖名称归一化、空名/超长/同名校验，以及「内置 + 自定义」列表拼接去重。
 */

import { describe, expect, it } from 'vitest'
import type { CustomCategory } from '../../types/models'
import {
  BUILTIN_CATEGORIES,
  MAX_CATEGORY_NAME_LENGTH,
  buildCategoryNames,
  categoryKey,
  normalizeCategoryName,
  validateCategoryName,
} from '../categories'

function makeCustom(name: string, createdAt: number, id = `custom-${createdAt}`): CustomCategory {
  return { id, name, createdAt }
}

describe('normalizeCategoryName', () => {
  it('去除首尾空白并把连续空白压成一个空格', () => {
    expect(normalizeCategoryName('  咖啡  ')).toBe('咖啡')
    expect(normalizeCategoryName('下午\t 茶')).toBe('下午 茶')
    expect(normalizeCategoryName('')).toBe('')
  })
})

describe('validateCategoryName', () => {
  const existing = [...BUILTIN_CATEGORIES, '咖啡']

  it('空名或纯空白拒绝', () => {
    expect(validateCategoryName('', existing)).toBe('请输入分类名')
    expect(validateCategoryName('   ', existing)).toBe('请输入分类名')
  })

  it('超过 8 个字拒绝，恰好 8 个字通过', () => {
    const eight = '一二三四五六七八'
    expect([...eight].length).toBe(MAX_CATEGORY_NAME_LENGTH)
    expect(validateCategoryName(eight, existing)).toBeNull()
    expect(validateCategoryName(`${eight}九`, existing)).toBe(`分类名最多 ${MAX_CATEGORY_NAME_LENGTH} 个字`)
  })

  it('与内置分类同名（忽略大小写与空白）拒绝', () => {
    expect(validateCategoryName(' 餐饮 ', existing)).toBe('该分类已存在')
  })

  it('与已有自定义分类同名拒绝', () => {
    expect(validateCategoryName('咖啡', existing)).toBe('该分类已存在')
  })

  it('新名称通过', () => {
    expect(validateCategoryName('咖啡', BUILTIN_CATEGORIES)).toBeNull()
  })
})

describe('buildCategoryNames', () => {
  it('内置分类在前，自定义按创建时间追加', () => {
    const names = buildCategoryNames([makeCustom('咖啡', 200), makeCustom('洗衣', 100)])
    expect(names.slice(0, BUILTIN_CATEGORIES.length)).toEqual(BUILTIN_CATEGORIES)
    expect(names.slice(BUILTIN_CATEGORIES.length)).toEqual(['洗衣', '咖啡'])
  })

  it('同名自定义只保留一条（忽略大小写）', () => {
    const names = buildCategoryNames([makeCustom('Cafe', 100), makeCustom('cafe', 200)])
    expect(names.filter((name) => categoryKey(name) === 'cafe')).toHaveLength(1)
  })

  it('自定义名与内置分类同名时不重复展示', () => {
    const names = buildCategoryNames([makeCustom('餐饮', 100)])
    expect(names.filter((name) => name === '餐饮')).toHaveLength(1)
  })
})
