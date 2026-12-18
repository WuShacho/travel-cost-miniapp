// 格式化金额显示（人民币）
export function formatCNY(value: number): string {
  if (isNaN(value)) return '¥0.00';
  return '¥' + value.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// 格式化数字
export function formatNumber(value: number): string {
  if (isNaN(value)) return '0.00';
  return value.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// 生成唯一ID
export function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}
