import type { OCRItem, OCRResult } from '../types/models';

// 货币符号到ISO代码的映射
const CURRENCY_SYMBOL_MAP: Record<string, string> = {
  '¥': 'CNY',
  '￥': 'CNY',
  '$': 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '₩': 'KRW',
  'HK$': 'HKD',
  'NT$': 'TWD',
  'A$': 'AUD',
  'CA$': 'CAD',
  '฿': 'THB',
  'S$': 'SGD',
};

// 支付类App中常见的分类标签（不是消费描述）
const CATEGORY_LABELS = new Set([
  '餐饮美食', '酒店旅游', '交通出行', '购物消费', '生活服务',
  '娱乐休闲', '医疗健康', '教育培训', '充值缴费', '转账退款',
  '公益捐赠', '金融保险', '投资理财', '票务出行', '日用百货',
  '数码电器', '服饰美容', '母婴亲子', '运动健身', '宠物',
  '住房物业', '通讯网络', '汽车交通', '飞机火车', '公共出行',
  '餐饮 美食', '酒店 旅游', '交通 出行', '购物 消费', '生活 服务',
  '娱乐 休闲', '医疗 健康', '教育 培训', '充值 缴费', '转账 退款',
]);

// 判断是否为时间戳行
function isTimestamp(line: string): boolean {
  const trimmed = line.trim();
  if (/^\d{1,2}[-/.]\d{1,2}\s+\d{1,2}:\d{2}/.test(trimmed)) return true;
  if (/^\d{1,2}:\d{2}$/.test(trimmed)) return true;
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(trimmed)) return true;
  if (/^\d{1,2}[-/.]\d{1,2}$/.test(trimmed)) return true;
  if (/^\d{6,}$/.test(trimmed)) return true;
  return false;
}

// 判断是否为分类标签
function isCategoryLabel(line: string): boolean {
  const trimmed = line.trim();
  if (CATEGORY_LABELS.has(trimmed)) return true;
  const noSpace = trimmed.replace(/\s/g, '');
  return CATEGORY_LABELS.has(noSpace);
}

// 判断是否为噪声行
function isNoise(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 2) return true;
  if (/^[\d\s.,:|-]+$/.test(trimmed)) return true;
  const noSpaceTrimmed = trimmed.replace(/\s/g, '');
  if (/^(total|subtotal|税|合计|小计|总计|金额|amount|balance|change|找零|微信|支付宝|alipay|wechat|支付|付款|实付|结算|订单|order|#|序号|日期|入离|入住|离店|天数|晚数|time|date|更多|查看|详情|账单|交易|记录|收支|明细|评价|已完成|待付款|已付款)/i.test(noSpaceTrimmed)) return true;
  if (isTimestamp(trimmed)) return true;
  if (isCategoryLabel(trimmed)) return true;
  return false;
}

// 判断一个数字字符串是否可能是日期/时间的一部分
function isDateLikeNumber(numStr: string): boolean {
  const dotMatch = numStr.match(/^(\d{1,2})\.(\d{1,2})$/);
  if (dotMatch) {
    const month = parseInt(dotMatch[1]);
    const day = parseInt(dotMatch[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return true;
  }
  const dashMatch = numStr.match(/^(\d{1,2})-(\d{1,2})$/);
  if (dashMatch) {
    const month = parseInt(dashMatch[1]);
    const day = parseInt(dashMatch[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return true;
  }
  if (/^\d{6,}$/.test(numStr)) return true;
  return false;
}

interface LineParseResult {
  amounts: Array<{ value: number; currency: string }>;
  description: string;
}

function parseLine(line: string): LineParseResult {
  const amounts: Array<{ value: number; currency: string }> = [];

  const noSpaceLine = line.replace(/\s/g, '');
  if (/入离|入住|离店|天数|晚数|日期/i.test(noSpaceLine)) {
    return { amounts: [], description: line.trim() };
  }

  const labelsToRemove = [
    '交易描述', '结算金额', '实付款', '订单金额', '消费金额',
    '支付金额', '交易金额', '商品名称', '商品描述', '商户名称',
    '商户名', '订单编号', '交易编号', '商品明细', '消费明细',
  ];
  let cleanedLine = line;
  for (const label of labelsToRemove) {
    if (noSpaceLine.startsWith(label)) {
      const regex = new RegExp('^' + label.split('').join('\\s*') + '\\s*', 'i');
      cleanedLine = cleanedLine.replace(regex, '');
      break;
    }
  }

  // 匹配带货币符号的金额
  const symbolRegex = /(-?)\s*((?:HK|NT|A|CA|S)?\$|¥|￥|￡|€|₩|฿)\s*([\d,]+\.?\d*)/gi;
  let match;
  while ((match = symbolRegex.exec(cleanedLine)) !== null) {
    const valueStr = match[3].replace(/,/g, '');
    const value = parseFloat(valueStr);
    if (!isNaN(value) && value > 0) {
      const symbol = match[2].trim();
      const currency = CURRENCY_SYMBOL_MAP[symbol.toUpperCase()] || CURRENCY_SYMBOL_MAP[symbol] || 'USD';
      amounts.push({ value: Math.ceil(value), currency });
      cleanedLine = cleanedLine.replace(match[0], '');
    }
  }

  // 匹配负号金额
  if (amounts.length === 0) {
    const negativeRegex = /(?<!\d)-\s*([\d,]+(?:\.\d+)?)(?!\d)/g;
    while ((match = negativeRegex.exec(cleanedLine)) !== null) {
      const valueStr = match[1].replace(/,/g, '');
      const value = parseFloat(valueStr);
      if (!isNaN(value) && value > 0 && !isDateLikeNumber(match[1])) {
        amounts.push({ value: Math.ceil(value), currency: 'CNY' });
        cleanedLine = cleanedLine.replace(match[0], '');
      }
    }
  }

  // 匹配纯数字金额（排除日期/时间）
  if (amounts.length === 0 && !isTimestamp(cleanedLine)) {
    const cleanedForNumbers = cleanedLine
      .replace(/\d{1,2}:\d{2}/g, '')
      .replace(/\b(0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])\b/g, '')
      .replace(/\d{4}[-/.]\d{1,2}([-/.]\d{1,4})?/g, '')
      .replace(/\b\d{6,}\b/g, '');

    const decimalRegex = /([\d,]+\.\d{1,2})(?!\d)/g;
    while ((match = decimalRegex.exec(cleanedForNumbers)) !== null) {
      const valueStr = match[1].replace(/,/g, '');
      const value = parseFloat(valueStr);
      if (!isNaN(value) && value > 0 && !isDateLikeNumber(match[1])) {
        amounts.push({ value: Math.ceil(value), currency: 'CNY' });
        cleanedLine = cleanedLine.replace(match[0], '');
      }
    }
  }

  const description = cleanedLine
    .replace(/\(-\)/g, '')
    .replace(/\(\)/g, '')
    .replace(/[-]\s*[\d,]+\.?\d*\s*(元)?/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { amounts, description };
}

// 预处理OCR文本：修复常见误识别
function preprocessText(text: string): string {
  return text
    .replace(/[\u201c\u201d\u2018\u2019"'][A-Za-z]x?(?=\d)/g, '¥')
    .replace(/(^|\s)[A-Za-z](?=\d)/gm, '$1¥');
}

// 主函数：解析OCR文本，提取金额-描述配对
export function parseOcrText(rawText: string): OCRResult {
  const text = preprocessText(rawText);
  const lines = text.split('\n').filter((l) => l.trim().length > 0);

  const items: OCRItem[] = [];
  const usedDescLines = new Set<number>();

  const lineResults: Array<{
    lineIndex: number;
    amounts: Array<{ value: number; currency: string }>;
    description: string;
  }> = [];

  for (let i = 0; i < lines.length; i++) {
    const result = parseLine(lines[i]);
    lineResults.push({
      lineIndex: i,
      amounts: result.amounts,
      description: result.description,
    });
  }

  for (const lineResult of lineResults) {
    for (const amount of lineResult.amounts) {
      let description = '';

      if (lineResult.description && !isNoise(lineResult.description)) {
        description = lineResult.description;
        usedDescLines.add(lineResult.lineIndex);
      }

      if (!description) {
        for (let j = lineResult.lineIndex - 1; j >= 0; j--) {
          if (usedDescLines.has(j)) continue;
          const descLine = lineResults[j]?.description || lines[j].trim();
          if (descLine && !isNoise(descLine)) {
            description = descLine;
            usedDescLines.add(j);
            break;
          }
        }
      }

      if (!description) {
        for (let j = lineResult.lineIndex + 1; j < lines.length; j++) {
          if (usedDescLines.has(j)) continue;
          const descLine = lineResults[j]?.description || lines[j].trim();
          if (descLine && !isNoise(descLine)) {
            description = descLine;
            usedDescLines.add(j);
            break;
          }
        }
      }

      items.push({
        amount: amount.value,
        currency: amount.currency,
        description: description || '（未识别描述，请手动填写）',
      });
    }
  }

  return { items, rawText: text };
}
