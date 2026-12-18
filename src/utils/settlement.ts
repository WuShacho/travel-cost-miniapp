/**
 * 结算算法（handoff/SETTLEMENT_LOGIC.md）
 *
 * 规则：
 * - 共同支出：计入共同总花费，按「当前旅途成员」均分（新成员也参与已有共同支出的均分，不使用旧人数快照）。
 * - 个人支出：单独统计，不计入共同总花费和人均共同花费。
 * - 个人代付：付款人 != 归属人时，归属人需在结算中偿还付款人。
 * - 转账简化：余额贪心匹配，生成最少转账笔数；金额展示统一保留两位小数。
 *
 * 本文件为纯函数，不依赖任何页面/云端状态，先通过单元测试再接页面。
 */

import type { Expense, Member, SettlementTransfer } from '../types/models';

/** 余额判定阈值：|balance| <= EPSILON 视为已结清 */
export const EPSILON = 0.005;

/** 四舍五入保留两位小数 */
export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** 过滤软删除后的有效成员 */
export function activeMembers(members: Member[]): Member[] {
  return members.filter((m) => m.deletedAt == null);
}

/** 过滤软删除后的有效支出 */
export function activeExpenses(expenses: Expense[]): Expense[] {
  return expenses.filter((e) => e.deletedAt == null);
}

/** 单个成员的应承担明细：人均共同花费 + 个人消费 */
export interface MemberBreakdown {
  memberId: string;
  /** 人均共同花费 */
  sharedShare: number;
  /** 该成员个人消费总额 */
  personalTotal: number;
  /** 应承担合计 = sharedShare + personalTotal */
  total: number;
}

/** 旅途总额统计 */
export interface TripTotals {
  /** 共同总花费 = sum(shared) */
  sharedTotal: number;
  /** 人均共同花费 = 共同总花费 / 当前成员数 */
  perPersonShared: number;
  /** 个人消费总额 = sum(personal) */
  personalTotal: number;
  /** 每个成员的应承担明细 */
  breakdown: MemberBreakdown[];
}

/**
 * 总额统计：
 * 共同总花费 / 人均共同花费 / 个人消费总额 / 每人应承担明细。
 * 个人支出不计入共同总花费与人均共同花费。
 */
export function calculateTotals(expenses: Expense[], members: Member[]): TripTotals {
  const liveMembers = activeMembers(members);
  const liveExpenses = activeExpenses(expenses);
  const memberCount = liveMembers.length;

  let sharedTotal = 0;
  let personalTotal = 0;
  const personalByMember = new Map<string, number>();

  for (const expense of liveExpenses) {
    if (expense.kind === 'shared') {
      sharedTotal += expense.amount;
    } else {
      personalTotal += expense.amount;
      if (expense.ownerMemberId) {
        personalByMember.set(
          expense.ownerMemberId,
          (personalByMember.get(expense.ownerMemberId) ?? 0) + expense.amount,
        );
      }
    }
  }

  const perPersonShared = memberCount > 0 ? sharedTotal / memberCount : 0;

  const breakdown: MemberBreakdown[] = liveMembers.map((member) => {
    const personal = personalByMember.get(member.id) ?? 0;
    return {
      memberId: member.id,
      sharedShare: round2(perPersonShared),
      personalTotal: round2(personal),
      total: round2(perPersonShared + personal),
    };
  });

  return {
    sharedTotal: round2(sharedTotal),
    perPersonShared: round2(perPersonShared),
    personalTotal: round2(personalTotal),
    breakdown,
  };
}

/**
 * 余额计算：正数应收，负数应付。
 *
 * 共同支出：payer += amount；每个当前成员 -= amount / 当前成员数。
 * 个人支出：payer == owner 时不影响结算；payer != owner（代付）时 payer += amount，owner -= amount。
 */
export function calculateBalances(expenses: Expense[], members: Member[]): Map<string, number> {
  const liveMembers = activeMembers(members);
  const liveExpenses = activeExpenses(expenses);
  const memberCount = liveMembers.length;

  const balances = new Map<string, number>();
  for (const member of liveMembers) {
    balances.set(member.id, 0);
  }
  if (memberCount === 0) return balances;

  const add = (memberId: string, delta: number) => {
    if (!balances.has(memberId)) return; // 忽略指向已删除/未知成员的记录
    balances.set(memberId, (balances.get(memberId) ?? 0) + delta);
  };

  for (const expense of liveExpenses) {
    if (expense.kind === 'shared') {
      const share = expense.amount / memberCount;
      add(expense.payerMemberId, expense.amount);
      for (const member of liveMembers) {
        add(member.id, -share);
      }
    } else {
      const owner = expense.ownerMemberId;
      if (!owner || owner === expense.payerMemberId) continue; // 个人自付不产生结算
      add(expense.payerMemberId, expense.amount);
      add(owner, -expense.amount);
    }
  }

  return balances;
}

/**
 * 转账简化：贪心匹配债务与债权，生成最少转账笔数的完整方案。
 * 债务方（balance < -EPSILON）按欠款绝对值降序，债权方（balance > EPSILON）按应收金额降序。
 */
export function simplifyTransfers(
  balances: Map<string, number>,
  currency: string,
): SettlementTransfer[] {
  const debtors: Array<{ memberId: string; balance: number }> = [];
  const creditors: Array<{ memberId: string; balance: number }> = [];

  for (const [memberId, balance] of balances) {
    if (balance < -EPSILON) debtors.push({ memberId, balance });
    else if (balance > EPSILON) creditors.push({ memberId, balance });
  }

  debtors.sort((a, b) => a.balance - b.balance); // 欠款绝对值降序
  creditors.sort((a, b) => b.balance - a.balance); // 应收金额降序

  const transfers: SettlementTransfer[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const amount = Math.min(-debtor.balance, creditor.balance);

    const rounded = round2(amount);
    if (rounded > 0) {
      transfers.push({
        fromMemberId: debtor.memberId,
        toMemberId: creditor.memberId,
        amount: rounded,
        currency,
      });
    }

    debtor.balance += amount;
    creditor.balance -= amount;

    if (debtor.balance > -EPSILON) i += 1;
    if (creditor.balance < EPSILON) j += 1;
  }

  return transfers;
}

/**
 * 结算建议入口：由当前成员列表和全部支出记录动态计算完整最小转账方案。
 */
export function calculateSettlement(
  expenses: Expense[],
  members: Member[],
  currency: string,
): SettlementTransfer[] {
  return simplifyTransfers(calculateBalances(expenses, members), currency);
}
