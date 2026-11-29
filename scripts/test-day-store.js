#!/usr/bin/env node
/**
 * 大橘卡片 · 按天归档存储回归脚本
 *
 * 用法：node scripts/test-day-store.js
 *
 * 纯 Node 环境，不需要微信开发者工具：
 *   - global.wx 用内存对象模拟 get/set/remove/getStorageInfoSync
 *   - global.Date 可拨动，用来模拟跨天与重新进入
 *   - 清 require.cache 模拟杀掉小程序后冷启动
 *
 * 覆盖《本地存储-按天归档设计.md》第八节的全部验收项。
 */

'use strict';

const path = require('path');
const assert = require('assert');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const STORE = path.join(ROOT, 'life-cards/utils/store.js');
const DAYS = path.join(ROOT, 'life-cards/utils/day-store.js');

/* ---------------- 可控时钟 ---------------- */

const RealDate = global.Date;
let fakeMs = new RealDate(2026, 10, 12, 10, 0, 0).getTime();

function FakeDate() {
  if (arguments.length === 0) return new RealDate(fakeMs);
  const args = Array.prototype.slice.call(arguments);
  return new (Function.prototype.bind.apply(RealDate, [null].concat(args)))();
}
FakeDate.prototype = RealDate.prototype;
FakeDate.now = function () { return fakeMs; };
FakeDate.UTC = RealDate.UTC;
FakeDate.parse = RealDate.parse;
global.Date = FakeDate;

function setDay(y, m, d) {
  fakeMs = new RealDate(y, m - 1, d, 10, 0, 0).getTime();
}
function dayStr(y, m, d) {
  return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}
const D1 = '2026-11-12';
const D2 = '2026-11-13';

/* ---------------- wx 本地存储 mock ---------------- */

const DB = {};
let wxFail = false;      // 模拟写入抛错（容量满 / 系统异常）
let wxInfoFail = false;  // 模拟 getStorageInfoSync 不可用

function clone(v) {
  if (v === undefined || v === null || typeof v !== 'object') return v;
  return JSON.parse(JSON.stringify(v));
}

global.wx = {
  getStorageSync(k) {
    return Object.prototype.hasOwnProperty.call(DB, k) ? clone(DB[k]) : '';
  },
  setStorageSync(k, v) {
    if (wxFail) throw new Error('mock storage write failed');
    DB[k] = clone(v);
  },
  removeStorageSync(k) {
    if (wxFail) throw new Error('mock storage remove failed');
    delete DB[k];
  },
  getStorageInfoSync() {
    if (wxInfoFail) throw new Error('mock getStorageInfoSync unavailable');
    return { keys: Object.keys(DB), currentSize: 1, limitSize: 10240 };
  },
  showToast() {},
};

/* ---------------- 测试脚手架 ---------------- */

let PASS = 0;
let FAIL = 0;

function section(t) { console.log('\n' + t); }
function check(name, fn) {
  try {
    fn();
    PASS += 1;
    console.log('  PASS  ' + name);
  } catch (e) {
    FAIL += 1;
    console.log('  FAIL  ' + name + '  →  ' + (e && e.message ? e.message : e));
  }
}

function resetEnv(y, m, d) {
  Object.keys(DB).forEach(k => delete DB[k]);
  wxFail = false;
  wxInfoFail = false;
  setDay(y === undefined ? 2026 : y, m === undefined ? 11 : m, d === undefined ? 12 : d);
}

// 清掉 life-cards 下的模块缓存 = 冷启动；模块级内存缓存一并归零
function fresh() {
  Object.keys(require.cache).forEach(k => {
    if (k.indexOf(path.join(ROOT, 'life-cards')) === 0) delete require.cache[k];
  });
  const store = require(STORE);
  const days = require(DAYS);
  return { store, days };
}

function dayKeys() {
  return Object.keys(DB).filter(k => k.indexOf('lc_day_') === 0);
}

function legacyCard(rid, id, date, gesture) {
  return {
    _rid: rid, id: id, cardId: id, name: '卡' + id,
    front: '正面', back: '反面', category: 'eat', weight: 3, pool: 'base',
    drawnAt: date, swipedAt: gesture ? date : null, gesture: gesture,
    exchanged: false, revisitCount: 0, fromExchange: false
  };
}

/* ================= 场景 A：主链路 ================= */

section('场景 A｜空启动 → 发牌 → 划卡 → 撤销 → 回看 → 跨天');
resetEnv();
let env = fresh();
let store = env.store;
let days = env.days;
let board = [];

check('1. 空存储启动：索引为空、all() 为 []、不抛错', () => {
  assert.deepStrictEqual(days.all(), []);
  assert.strictEqual(wx.getStorageSync(days.SCHEMA_KEY), days.SCHEMA);
  assert.strictEqual(days.day(D1).cards.length, 0);
});

check('2. 发牌：当天桶生成卡片，全部没划过，untouched 与卡数一致', () => {
  board = store.drawToday();
  assert.ok(board.length >= 1, '发牌不应为空');
  const d = days.day(D1);
  assert.strictEqual(d.date, D1);
  assert.strictEqual(d.v, days.SCHEMA);
  assert.strictEqual(d.cards.length, board.length);
  assert.ok(d.cards.every(c => c.gesture === null), '新发的卡 gesture 应为 null');
  assert.ok(d.cards.every(c => c.drawnAt === D1), '归桶日应为发牌日');
  const s = days.daySummary(D1);
  assert.strictEqual(s.untouched.length, d.cards.length);
  assert.strictEqual(s.swiped.length, 0);
});

check('3. 划卡：gesture / swipedAt 落当天，划过与没划的分组正确', () => {
  const g = ['up', 'down', 'hold'];
  const used = [];
  for (let i = 0; i < Math.min(board.length, 3); i++) {
    store.markCard(board[i].id, g[i]);
    used.push(g[i]);
  }
  const d = days.day(D1);
  assert.strictEqual(d.cards.length, board.length, '划卡不应改变历史条数');
  const s = days.daySummary(D1);
  assert.strictEqual(s.swiped.length, used.length);
  assert.strictEqual(s.untouched.length, board.length - used.length);
  used.forEach(k => assert.strictEqual(s.byGesture[k].length, 1));
  const first = d.cards.find(c => c.cardId === board[0].id);
  assert.strictEqual(first.gesture, 'up');
  assert.strictEqual(first.swipedAt, D1);
  assert.deepStrictEqual(wx.getStorageSync(days.INDEX_KEY), [D1], '只应有当天一个桶');
});

check('4. 撤销：回到没划，历史条数不变，不再计入划过', () => {
  store.undoCard(board[0].id);
  const d = days.day(D1);
  const first = d.cards.find(c => c.cardId === board[0].id);
  assert.strictEqual(first.gesture, null);
  assert.strictEqual(first.swipedAt, null);
  assert.strictEqual(d.cards.length, board.length);
  assert.strictEqual(days.daySummary(D1).byGesture.up.length, 0);
});

check('5. 月历圆点：当月有标记，换月份不串', () => {
  const marks = store.getMonthMarks(2026, 11);
  assert.ok(marks[D1] > 0, '当天应有圆点');
  assert.strictEqual(marks[D1], days.day(D1).cards.length);
  assert.deepStrictEqual(store.getMonthMarks(2026, 10), {});
});

check('6. 抽屉回看：getDayCards 含没划的卡，分组数据可直接渲染', () => {
  const list = store.getDayCards(D1);
  assert.strictEqual(list.length, board.length);
  assert.ok(list.some(c => !c.gesture), '没划的卡必须能被页面读到');
  const s = store.getDaySummary(D1);
  assert.strictEqual(s.all.length, list.length);
  assert.ok(s.untouched.every(c => c.name && c.front), '没划的卡也要有卡面字段');
  assert.ok(!('count' in s) && !('streak' in s) && !('score' in s),
    '回看数据里不应出现天数 / 统计 / 评分字段');
});

check('7. 跨天：新的一天新建桶，昨天内容一字不改', () => {
  const before = JSON.stringify(days.day(D1));
  setDay(2026, 11, 13);
  days._resetCache(); // 模拟冷启动
  const next = store.drawToday();
  assert.ok(next.length >= 1);
  assert.strictEqual(JSON.stringify(days.day(D1)), before, '历史桶不能被改写');
  assert.ok(days.day(D2).cards.length > 0, '新的一天应有自己的桶');
  assert.deepStrictEqual(wx.getStorageSync(days.INDEX_KEY), [D1, D2]);
  assert.strictEqual(dayKeys().length, 2);
});

/* ================= 场景 B：换牌 / 兑换 / 盲盒 ================= */

section('场景 B｜换牌、兑换、盲盒都落在当天桶，不产生多余桶');
resetEnv();
env = fresh();
store = env.store;
days = env.days;
board = store.drawToday();

check('8a. 换牌：旧卡未划记录移走、新卡补进当天桶', () => {
  const before = days.day(D1).cards.length;
  const oldId = board[0].id;
  const made = store.swapCard(oldId);
  assert.ok(made && made.id, '换牌应返回一张新卡');
  const after = days.day(D1).cards;
  assert.strictEqual(after.length, before, '换牌只换卡，不增加历史条数');
  assert.ok(!after.some(c => c.cardId === oldId && !c.gesture), '旧卡未划记录应被清掉');
  assert.ok(after.some(c => c.cardId === made.id), '新卡应在当天桶里');
  assert.deepStrictEqual(wx.getStorageSync(days.INDEX_KEY), [D1]);
});

check('8b. 揭盲盒：并入当天桶，索引不变', () => {
  resetEnv();
  const e2 = fresh();
  const cards = e2.store.drawToday();
  assert.ok(cards.length >= 1);
  const before = e2.days.day(D1).cards.length;
  const ok = e2.store.joinBlindCard({ id: 'blind_test', name: '盲盒', front: '正面', back: '反面' });
  assert.strictEqual(ok, true);
  assert.strictEqual(e2.days.day(D1).cards.length, before + 1);
  assert.deepStrictEqual(wx.getStorageSync(e2.days.INDEX_KEY), [D1]);
});

check('8c. 兑换：奖励卡落在当天桶并自动记为「做了」，不改写已有记录', () => {
  resetEnv();
  const seed = [
    legacyCard('e1', 'eat_01', D1, 'up'),
    legacyCard('e2', 'sleep_01', D1, 'up'),
    legacyCard('e3', 'move_01', D1, 'up'),
    legacyCard('e4', 'work_01', D1, null)
  ];
  wx.setStorageSync('lc_user_cards', seed);
  const e3 = fresh();
  const before = e3.days.day(D1).cards.length;
  const reward = e3.store.doExchange('daily');
  assert.ok(reward && reward.id, '当天 3 张做过应可日兑');
  const after = e3.days.day(D1).cards;
  assert.strictEqual(after.length, before + 1);
  // 2026-11-12 新口径：兑换即自动划入已做队列，卡片不再是「未划」
  const got = after.filter(c => c.cardId === reward.id)[0];
  assert.ok(got, '奖励卡应落在当天桶');
  assert.strictEqual(got.gesture, 'up', '兑换卡直接记为做了');
  assert.strictEqual(got.fromExchange, true);
  assert.strictEqual(got.swipedAt, D1);
  const seeded = ['eat_01', 'sleep_01', 'move_01', 'work_01'];
  assert.strictEqual(
    after.filter(c => seeded.indexOf(c.cardId) >= 0 && c.gesture === 'up').length,
    3, '已有记录不被改写');
  assert.strictEqual(after.filter(c => c.gesture === 'up').length, 4,
    '已有 3 张做过 + 兑换卡自动入账 1 张');
  const board = wx.getStorageSync('lc_today');
  assert.ok(!board || !Array.isArray(board.cards) ||
    !board.cards.some(c => c.id === reward.id), '兑换卡不进待划牌面');
  assert.deepStrictEqual(wx.getStorageSync(e3.days.INDEX_KEY), [D1]);
});

/* ================= 场景 C：旧数据搬家 ================= */

section('场景 C｜旧扁平数组一次性搬家，幂等且可回看');
resetEnv();
const old = [
  legacyCard('a1', 'eat_01', '2026-11-09', 'up'),
  legacyCard('a2', 'sleep_01', '2026-11-09', null),
  legacyCard('a3', 'move_01', '2026-11-10', 'hold'),
  legacyCard('a4', 'work_01', '2026-11-11', null)
];
wx.setStorageSync('lc_user_cards', old);
env = fresh();
store = env.store;
days = env.days;

check('9a. 迁移：三天数据切成三个桶，条数与状态一致，旧键删除', () => {
  assert.strictEqual(days.all().length, 4);
  const idx = wx.getStorageSync(days.INDEX_KEY);
  assert.deepStrictEqual(idx, ['2026-11-09', '2026-11-10', '2026-11-11']);
  assert.strictEqual(dayKeys().length, 3);
  assert.strictEqual(days.dayCards('2026-11-09').length, 2);
  const s = store.getDaySummary('2026-11-09');
  assert.strictEqual(s.swiped.length, 1);
  assert.strictEqual(s.untouched.length, 1, '那天没划的卡也要搬过来');
  assert.strictEqual(s.byGesture.up.length, 1);
  assert.strictEqual(wx.getStorageSync('lc_user_cards'), '', '旧键应被删除');
});

check('9b. 二次冷启动不重复迁移、不重复计数', () => {
  days._resetCache();
  assert.strictEqual(days.all().length, 4);
  assert.deepStrictEqual(wx.getStorageSync(days.INDEX_KEY),
    ['2026-11-09', '2026-11-10', '2026-11-11']);
  assert.strictEqual(dayKeys().length, 3);
  const e4 = fresh(); // 连模块都重新加载
  assert.strictEqual(e4.store.getDayCards('2026-11-09').length, 2);
});

check('9c. 月历跨月：旧数据在 11 月可见，10 月为空', () => {
  const marks = store.getMonthMarks(2026, 11);
  assert.strictEqual(marks['2026-11-09'], 2);
  assert.strictEqual(marks['2026-11-10'], 1);
  assert.strictEqual(marks['2026-11-11'], 1);
  assert.deepStrictEqual(store.getMonthMarks(2026, 10), {});
});

/* ================= 场景 D：脏数据 ================= */

section('场景 D｜脏数据归一化，绝不把坏记录带进桶里');

check('10. 非数组、缺日期、缺 _rid、重复 _rid 均能安全处理', () => {
  resetEnv();
  wx.setStorageSync('lc_user_cards', [
    null, 'oops', 42, [],
    { id: 'x1', cardId: 'x1', name: '没日期', gesture: null },
    { _rid: 'dup', id: 'x2', cardId: 'x2', drawnAt: '2026-11-08', gesture: 'up' },
    { _rid: 'dup', id: 'x2', cardId: 'x2', drawnAt: '2026-11-08', gesture: 'up' },
    { drawnAt: 'bad-date', cardId: 'x3', name: '坏日期', gesture: null }
  ]);
  const e5 = fresh();
  const all = e5.days.all();
  assert.strictEqual(all.length, 3, '3 个非对象丢弃、重复 _rid 去重后应剩 3 条');
  assert.ok(all.every(r => /^\d{4}-\d{2}-\d{2}$/.test(r.drawnAt)), '每条都要有合法归桶日');
  assert.ok(all.every(r => !!r._rid && !!r.cardId), '每条都要有稳定标识和卡 id');
  assert.strictEqual(e5.days.dayCards(D1).length, 2, '缺日期的记录归到今天');
  const rids = all.map(r => r._rid);
  assert.strictEqual(new Set(rids).size, rids.length, '标识不能重复');
});

check('10b. 旧键本身不是数组时，按新装处理且不抛错', () => {
  resetEnv();
  wx.setStorageSync('lc_user_cards', { broken: true });
  const e6 = fresh();
  assert.deepStrictEqual(e6.days.all(), []);
  assert.strictEqual(wx.getStorageSync(e6.days.SCHEMA_KEY), e6.days.SCHEMA);
});

/* ================= 场景 E：写入异常兜底 ================= */

section('场景 E｜本地写入失败不打断划卡，恢复后自动补写');

check('11. setStorageSync 抛错时保持内存态可用，下次写入重试失败桶', () => {
  resetEnv();
  const e7 = fresh();
  const cards = e7.store.drawToday();
  assert.ok(cards.length >= 1);
  wxFail = true;
  assert.doesNotThrow(() => e7.store.markCard(cards[0].id, 'up'));
  assert.ok(e7.days.day(D1).cards.some(c => c.gesture === 'up'), '内存态应已生效');
  wxFail = false;
  const secondId = cards.length > 1 ? cards[1].id : cards[0].id;
  e7.store.markCard(secondId, 'down');
  const raw = wx.getStorageSync('lc_day_' + D1);
  assert.ok(raw.cards.some(c => c.gesture === 'up'), '上次写失败的记录应被补写');
  assert.ok(raw.cards.some(c => c.gesture === 'down'));
  e7.days._resetCache();
  assert.ok(e7.days.day(D1).cards.some(c => c.gesture === 'up'), '冷启动后仍读得到');
});

/* ================= 场景 F：接口兼容与清理 ================= */

section('场景 F｜对外接口不变，恢复首次体验能清干净');

check('12a. store 原有方法全部可调用，getDaySummary 为新增', () => {
  resetEnv();
  const e8 = fresh();
  const names = [
    'drawToday', 'resetAll', 'markCard', 'undoCard', 'getDesk', 'getAlbum',
    'exchangeStatus', 'doExchange', 'getProfile', 'saveProfile', 'skipProfile',
    'swapCard', 'getSwapsLeft', 'getSwipesLeft', 'canSwipe', 'undoSwap',
    'joinBlindCard', 'getMonthMarks', 'getDayCards', 'getTodaySwiped',
    'getTodayAlbum', 'syncTaskCards', 'todayMarkedMap', 'undoCardByRid',
    'getDaySummary'
  ];
  names.forEach(n => assert.strictEqual(typeof e8.store[n], 'function', n + ' 缺失'));
  // 连击奖励卡已随「多了一张」弹框一起下线（2026-11-12），不再对外暴露
  assert.strictEqual(e8.store.checkCombo, undefined, 'checkCombo 已下线');
  assert.ok(Array.isArray(e8.store.getDayCards(D1)));
  assert.strictEqual(typeof e8.store.getDaySummary(D1).byGesture.up.length, 'number');
});

check('12b. resetAll 清掉全部按天键；getStorageInfoSync 不可用时也能清', () => {
  resetEnv();
  const e9 = fresh();
  e9.store.drawToday();
  setDay(2026, 11, 13);
  e9.days._resetCache();
  e9.store.drawToday();
  assert.ok(dayKeys().length >= 2, '应先造出两个按天桶');
  e9.store.resetAll();
  assert.strictEqual(dayKeys().length, 0, '按天桶应被清空');

  resetEnv();
  const e10 = fresh();
  e10.store.drawToday();
  setDay(2026, 11, 13);
  e10.days._resetCache();
  e10.store.drawToday();
  wxInfoFail = true;
  assert.ok(dayKeys().length >= 2);
  e10.store.resetAll();
  assert.strictEqual(dayKeys().length, 0, '索引兜底也要能清干净');
});

/* ================= 场景 G：契约静态检查 ================= */

section('场景 G｜契约红线与结构约束');

check('13a. 新增文件禁词零命中', () => {
  const words = ['加油', '坚持', '会好起来的', '振作', '自律', '高效', '进度', '目标'];
  const files = [
    '本地存储-按天归档设计.md',
    'life-cards/utils/day-store.js',
    'life-cards/utils/store.js',
    'life-cards/pages/mine/mine.js',
    'life-cards/pages/mine/mine.wxml',
    'life-cards/pages/mine/mine.wxss'
  ];
  files.forEach(f => {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    words.forEach(w => {
      assert.ok(text.indexOf(w) < 0, f + ' 命中禁词「' + w + '」');
    });
  });
});

check('13b. 单日对象只有 date / v / cards，不夹带统计或评价字段', () => {
  resetEnv();
  const e11 = fresh();
  e11.store.drawToday();
  const d = wx.getStorageSync('lc_day_' + D1);
  assert.deepStrictEqual(Object.keys(d).sort(), ['cards', 'date', 'v']);
  assert.strictEqual(d.date, D1);
  assert.strictEqual(d.v, e11.days.SCHEMA);
});

check('13c. 尺寸声明零变化（本轮 WXSS 只加透明度与颜色）', () => {
  const wxss = fs.readFileSync(path.join(ROOT, 'life-cards/pages/mine/mine.wxss'), 'utf8');
  const dim = /(font-size|border-radius|padding|margin|width|height|min-height|min-width|max-width|max-height|line-height|letter-spacing)\s*:\s*([^;]+);/g;
  const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/ui-size-baseline.json'), 'utf8'));
  const expected = baseline.files['life-cards/pages/mine/mine.wxss'];
  const cleaned = wxss.replace(/\/\*[\s\S]*?\*\//g, '');
  const current = [];
  let m;
  while ((m = dim.exec(cleaned)) !== null) current.push(m[1] + ': ' + m[2].trim());
  assert.deepStrictEqual(current, expected, '抽屉页尺寸声明应与快照逐条一致');
});

/* ---------------- 汇总 ---------------- */

console.log('\n────────────────────────────');
console.log('  PASS ' + PASS + '  /  FAIL ' + FAIL);
console.log('────────────────────────────');
process.exit(FAIL === 0 ? 0 : 1);
