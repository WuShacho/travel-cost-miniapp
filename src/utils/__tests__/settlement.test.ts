/**
 * 结算算法单元测试
 * 覆盖 handoff/SETTLEMENT_LOGIC.md 的 3 个必测例子，以及关键红线断言。
 */

import { describe, expect, it } from 'vitest';
import type { Expense, Member } from '../../types/models';
import {
  calculateBalances,
  calculateSettlement,
  calculateTotals,
  round2,
  simplifyTransfers,
} from '../settlement';

const NOW = 1700000000000;

function makeMember(id: string, name: string, overrides: Partial<Member> = {}): Member {
  return {
    id,
    tripId: 'trip-1',
    userId: null,
    name,
    avatarUrl: '',
    isCurrentUser: false,
    source: 'direct',
    joinedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

function makeExpense(overrides: Partial<Expense> & Pick<Expense, 'id' | 'amount' | 'payerMemberId' | 'kind'>): Expense {
  return {
    tripId: 'trip-1',
    title: '测试支出',
    currency: 'CNY',
    originalAmount: null,
    exchangeRate: null,
    category: '其他',
    date: '2026-07-28',
    ownerMemberId: null,
    source: 'manual',
    sourceFileId: null,
    createdBy: 'user-1',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

const xiaolin = makeMember('m-xiaolin', '小林', { isCurrentUser: true });
const azhe = makeMember('m-azhe', '阿哲');
const qixi = makeMember('m-qixi', '七喜');

describe('例 1：共同支出 + 个人代付（¥252 案例）', () => {
  const members = [xiaolin, azhe];
  const expenses = [
    // 小林支付共同支出 ¥168
    makeExpense({ id: 'e1', amount: 168, payerMemberId: xiaolin.id, kind: 'shared' }),
    // 小林支付阿哲个人支出 ¥168（代付）
    makeExpense({ id: 'e2', amount: 168, payerMemberId: xiaolin.id, kind: 'personal', ownerMemberId: azhe.id }),
  ];

  it('共同支出人均 ¥84，个人支出不计入共同总花费', () => {
    const totals = calculateTotals(expenses, members);
    expect(totals.sharedTotal).toBe(168);
    expect(totals.perPersonShared).toBe(84);
    expect(totals.personalTotal).toBe(168);
  });

  it('阿哲应承担明细 = 人均共同 ¥84 + 个人消费 ¥168 = ¥252', () => {
    const totals = calculateTotals(expenses, members);
    const azheRow = totals.breakdown.find((b) => b.memberId === azhe.id);
    expect(azheRow).toEqual({
      memberId: azhe.id,
      sharedShare: 84,
      personalTotal: 168,
      total: 252,
    });
  });

  it('结算建议：阿哲向小林转 ¥252', () => {
    const transfers = calculateSettlement(expenses, members, 'CNY');
    expect(transfers).toEqual([
      { fromMemberId: azhe.id, toMemberId: xiaolin.id, amount: 252, currency: 'CNY' },
    ]);
  });
});

describe('例 2：新增成员后参与已有共同支出（3 人均分 ¥300）', () => {
  // 七喜为后加入成员，同样参与已有共同支出的均分（不使用旧人数快照）
  const members = [xiaolin, azhe, qixi];
  const expenses = [
    makeExpense({ id: 'e1', amount: 300, payerMemberId: xiaolin.id, kind: 'shared' }),
  ];

  it('当前 3 人均分，每人 ¥100', () => {
    const totals = calculateTotals(expenses, members);
    expect(totals.sharedTotal).toBe(300);
    expect(totals.perPersonShared).toBe(100);
  });

  it('结算建议：阿哲向小林转 ¥100；七喜向小林转 ¥100（完整方案，不止一条）', () => {
    const transfers = calculateSettlement(expenses, members, 'CNY');
    expect(transfers).toHaveLength(2);
    expect(transfers).toEqual(
      expect.arrayContaining([
        { fromMemberId: azhe.id, toMemberId: xiaolin.id, amount: 100, currency: 'CNY' },
        { fromMemberId: qixi.id, toMemberId: xiaolin.id, amount: 100, currency: 'CNY' },
      ]),
    );
  });
});

describe('例 3：个人自付不产生结算', () => {
  const members = [xiaolin, azhe];
  const expenses = [
    // 阿哲支付阿哲自己的个人支出 ¥68
    makeExpense({ id: 'e1', amount: 68, payerMemberId: azhe.id, kind: 'personal', ownerMemberId: azhe.id }),
  ];

  it('个人消费总额 ¥68，共同总花费 ¥0', () => {
    const totals = calculateTotals(expenses, members);
    expect(totals.personalTotal).toBe(68);
    expect(totals.sharedTotal).toBe(0);
    expect(totals.perPersonShared).toBe(0);
  });

  it('结算建议为空', () => {
    expect(calculateSettlement(expenses, members, 'CNY')).toEqual([]);
  });
});

describe('边界与红线', () => {
  it('软删除的支出不参与统计与结算', () => {
    const members = [xiaolin, azhe];
    const expenses = [
      makeExpense({ id: 'e1', amount: 168, payerMemberId: xiaolin.id, kind: 'shared' }),
      makeExpense({ id: 'e2', amount: 999, payerMemberId: xiaolin.id, kind: 'shared', deletedAt: NOW }),
    ];
    const totals = calculateTotals(expenses, members);
    expect(totals.sharedTotal).toBe(168);
    expect(calculateSettlement(expenses, members, 'CNY')).toEqual([
      { fromMemberId: azhe.id, toMemberId: xiaolin.id, amount: 84, currency: 'CNY' },
    ]);
  });

  it('无支出时余额全为 0，结算为空', () => {
    const members = [xiaolin, azhe, qixi];
    const balances = calculateBalances([], members);
    expect([...balances.values()]).toEqual([0, 0, 0]);
    expect(calculateSettlement([], members, 'CNY')).toEqual([]);
  });

  it('除不尽金额保留两位小数，且方案覆盖全部债务（100 / 3）', () => {
    const members = [xiaolin, azhe, qixi];
    const expenses = [
      makeExpense({ id: 'e1', amount: 100, payerMemberId: xiaolin.id, kind: 'shared' }),
    ];
    const transfers = calculateSettlement(expenses, members, 'CNY');
    expect(transfers).toHaveLength(2);
    for (const t of transfers) {
      expect(t.toMemberId).toBe(xiaolin.id);
      expect(t.amount).toBe(33.33);
      expect(t.amount).toBe(round2(t.amount));
    }
  });

  it('多人多笔场景生成完整最小转账方案（4 人不只显示一条）', () => {
    const may = makeMember('m-may', '小美');
    const members = [xiaolin, azhe, qixi, may];
    const expenses = [
      makeExpense({ id: 'e1', amount: 400, payerMemberId: xiaolin.id, kind: 'shared' }),
      makeExpense({ id: 'e2', amount: 200, payerMemberId: azhe.id, kind: 'shared' }),
    ];
    // 人均 150：小林 +250、阿哲 +50、七喜 -150、小美 -150
    const transfers = calculateSettlement(expenses, members, 'CNY');
    expect(transfers.length).toBeGreaterThan(1);
    // 所有转账后余额应全部清零
    const balances = calculateBalances(expenses, members);
    for (const t of transfers) {
      balances.set(t.fromMemberId, round2((balances.get(t.fromMemberId) ?? 0) + t.amount));
      balances.set(t.toMemberId, round2((balances.get(t.toMemberId) ?? 0) - t.amount));
    }
    for (const balance of balances.values()) {
      expect(Math.abs(balance)).toBeLessThanOrEqual(0.005);
    }
    const total = transfers.reduce((sum, t) => sum + t.amount, 0);
    expect(round2(total)).toBe(300);
  });

  it('直接 simplifyTransfers：接近 0 的余额不生成转账', () => {
    const balances = new Map<string, number>([
      ['a', 0.004],
      ['b', -0.004],
    ]);
    expect(simplifyTransfers(balances, 'CNY')).toEqual([]);
  });
});
