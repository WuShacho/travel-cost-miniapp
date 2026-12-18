/**
 * 交接包数据模型（handoff/DATA_MODEL.md）
 * 多人旅途共同记账：Trip / Member / Expense / SettlementTransfer / BackupFile
 */

/** 旅途状态：进行中 / 待出发 / 已结束 */
export type TripStatus = 'active' | 'upcoming' | 'ended';

/** 支出类型：共同支出 / 个人支出 */
export type ExpenseKind = 'shared' | 'personal';

/** 记录来源：手动 / 拍照识别 / 导入 */
export type ExpenseSource = 'manual' | 'ocr' | 'import';

/** 成员来源：微信加入 / 直接添加 */
export type MemberSource = 'wechat' | 'direct';

export interface UserIdentity {
  userId: string;
  nickname: string;
  avatarUrl: string;
  avatarAuthorized: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Trip {
  id: string;
  /** 4 位旅途号，用户可输入加入（UI 统一使用「旅途号」） */
  tripCode: string;
  title: string;
  /** 状态：未手动设置时仅作为默认值（待出发），展示以日期推导为准 */
  status: TripStatus;
  /** 用户手动改过状态后为 true；此后不再按日期自动推导，老数据缺省视为未手动设置 */
  statusManual?: boolean;
  startDate: string | null;
  endDate: string | null;
  /** 结算币种，默认 CNY */
  currency: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Member {
  id: string;
  tripId: string;
  /** 绑定微信用户；直接添加的成员可为空 */
  userId: string | null;
  name: string;
  avatarUrl: string;
  isCurrentUser: boolean;
  source: MemberSource;
  joinedAt: number;
  deletedAt: number | null;
}

export interface Expense {
  id: string;
  tripId: string;
  title: string;
  /** 换算到旅途结算币种后的金额，参与统计与结算 */
  amount: number;
  /** 记录币种 */
  currency: string;
  /** 原始币种金额（非结算币种时记录） */
  originalAmount: number | null;
  /** 到结算币种的汇率 */
  exchangeRate: number | null;
  category: string;
  date: string;
  /** 谁付款 */
  payerMemberId: string;
  kind: ExpenseKind;
  /** 个人支出的归属人；共同支出为空 */
  ownerMemberId: string | null;
  source: ExpenseSource;
  sourceFileId: string | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

/** 结算转账建议（计算结果，不持久化） */
export interface SettlementTransfer {
  fromMemberId: string;
  toMemberId: string;
  amount: number;
  currency: string;
  reason?: string;
}

/** JSON 备份文件格式 */
export interface BackupFile {
  version: string;
  exportedAt: number;
  trip: Trip;
  members: Member[];
  expenses: Expense[];
  /** 导出当时结算快照，可选；导入时以 expenses 为准写回 */
  settlementSnapshot?: SettlementTransfer[];
}

/** 用户自定义分类（随微信账号同步；支出记录仍保存分类名称，兼容历史数据） */
export interface CustomCategory {
  /** 稳定 id，形如 custom-xxx */
  id: string;
  /** 展示名（≤8 字），同时作为 Expense.category 的值 */
  name: string;
  createdAt: number;
}

/** OCR 识别出的单条消费 */
export interface OCRItem {
  amount: number;
  currency: string;
  description: string;
}

/** OCR 识别结果 */
export interface OCRResult {
  items: OCRItem[];
  rawText: string;
}
