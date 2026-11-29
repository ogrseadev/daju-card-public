#!/usr/bin/env node
/**
 * 大橘卡片 · 「导出我点过的」回归脚本
 *
 * 用法：node scripts/test-export.js
 *
 * 纯 Node 环境：mock 微信本地存储 / 文件系统 / 剪贴板，不依赖开发者工具。
 * 覆盖：数据范围、四态状态、按天排序、脱敏、不量化、索引兜底、
 *       脏数据、文件落盘与清理、通道降级。
 */

'use strict';

const path = require('path');
const assert = require('assert');

const EXPORTER = path.resolve(__dirname, '../life-cards/utils/export.js');

/* ---------------- wx mock ---------------- */

const DB = {};
const FILES = {};
const REMOVED = [];
let clipboard = '';
let noFs = false;
let noClipboard = false;

function clone(v) {
  if (v === undefined || v === null || typeof v !== 'object') return v;
  return JSON.parse(JSON.stringify(v));
}

global.wx = {
  env: { USER_DATA_PATH: 'wxfile://usr' },
  getStorageSync(k) {
    return Object.prototype.hasOwnProperty.call(DB, k) ? clone(DB[k]) : '';
  },
  getStorageInfoSync() {
    return { keys: Object.keys(DB), currentSize: 1, limitSize: 10240 };
  },
  getFileSystemManager() {
    if (noFs) return null;
    return {
      // 微信 readdirSync 返回文件名（不含目录前缀）；这里按真实语义 mock
      readdirSync() { return Object.keys(FILES).map(p => p.replace(/^.*\//, '')); },
      writeFileSync(p, content) { FILES[p] = content; },
      unlinkSync(p) { REMOVED.push(p); delete FILES[p]; }
    };
  },
  setClipboardData(o) {
    if (noClipboard) { if (o.fail) o.fail(new Error('no clipboard')); return; }
    clipboard = o.data;
    if (o.success) o.success();
  }
};

function clearDB() {
  Object.keys(DB).forEach(k => delete DB[k]);
}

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
    console.log('  FAIL  ' + name + ' → ' + e.message);
  }
}

const ex = require(EXPORTER);

function card(over) {
  return Object.assign({
    _rid: 'r1_test', id: 'sleep_01', cardId: 'sleep_01', category: 'sleep',
    name: '睡神', front: '今天可以睡到自然醒', back: '醒来的时间，不用向谁报备',
    weight: 3, pool: 'base', art: '/images/art_sleep_01.jpg',
    drawnAt: '2026-11-10', swipedAt: '2026-11-10', gesture: 'up',
    exchanged: false, revisitCount: 0, fromExchange: false
  }, over || {});
}

function seed() {
  clearDB();
  DB['lc_days_index'] = ['2026-11-10', '2026-11-11', '2026-11-12'];
  DB['lc_day_2026-11-10'] = { date: '2026-11-10', v: 1, cards: [
    card({ gesture: 'up' }),
    card({ id: 'eat_02', cardId: 'eat_02', name: '随便吃点', category: 'eat',
      front: '凑合也行', back: '吃饱就算数', gesture: 'down' })
  ] };
  DB['lc_day_2026-11-11'] = { date: '2026-11-11', v: 1, cards: [
    card({ id: 'move_01', cardId: 'move_01', name: '下楼', category: 'move',
      front: '下楼走一圈', back: '门外的风是真的', gesture: 'hold', drawnAt: '2026-11-11' })
  ] };
  DB['lc_day_2026-11-12'] = { date: '2026-11-12', v: 1, cards: [
    card({ id: 'work_01', cardId: 'work_01', name: '翻两页', category: 'work',
      front: '随便翻两页', back: '不看多少', gesture: null, swipedAt: null,
      drawnAt: '2026-11-12', art: 'wxfile://usr/card-art-abc123.jpg' }),
    card({ id: 'daily_01', cardId: 'daily_01', name: '换来的', category: 'extra',
      front: '一张新卡', back: '收好', gesture: 'up', fromExchange: true,
      revisited: true, swipedAt: '2026-11-13', drawnAt: '2026-11-12' })
  ] };
  DB['lc_my_cards'] = {
    cards: [
      { id: 'default_sleep', name: '睡觉', front: '今天可以睡到自然醒', back: '醒来的时间，不用向谁报备', category: 'sleep' },
      { id: 'my_abc', name: '我写的', front: '第一行\n第二行', back: '划掉就好', category: 'extra', custom: true }
    ],
    active: ['my_abc'], seeded: true
  };
  DB['lc_profile'] = { done: true, now: 'resting', pace: 'slow', companion: 'sometimes' };
  DB['lc_tasks'] = { date: '2026-11-12', selected: ['move', 'people'], origin: 'user' };
  DB['lc_state'] = { lastVisitAt: '2026-11-12', absentDays: 3, exchangeCursor: { daily: '2026-11-12' } };
  DB['lc_swipes'] = { date: '2026-11-12', count: 4 };
}

/* ---------------- 用例 ---------------- */

section('A｜空存储也能导出');
clearDB();
check('days 为空、四个分区都在、不抛错', () => {
  const s = ex.build();
  assert.strictEqual(s.days.length, 0);
  assert.deepStrictEqual(s.myCards.cards, []);
  assert.strictEqual(s.profile.done, false);
  assert.deepStrictEqual(s.prefs, []);
});
check('空数据文本含占位句、不含统计数字', () => {
  const t = ex.toText(ex.build());
  assert.ok(t.indexOf('还没有留下卡片') >= 0);
  assert.ok(t.indexOf('还没有加过卡') >= 0);
  assert.ok(!/共\s*\d+\s*天/.test(t));
  assert.ok(!/连续/.test(t));
});

section('B｜按天记录与四态选择');
seed();
check('三天按日期升序，每天卡数正确', () => {
  const s = ex.build();
  assert.deepStrictEqual(s.days.map(d => d.date), ['2026-11-10', '2026-11-11', '2026-11-12']);
  assert.deepStrictEqual(s.days.map(d => d.cards.length), [2, 1, 2]);
});
check('四态中文映射与抽屉一致', () => {
  const s = ex.build();
  const labels = s.days.reduce((a, d) => a.concat(d.cards.map(c => c.gestureLabel)), []);
  assert.deepStrictEqual(labels, ['做了', '今天不做', '先放着', '还在', '做了']);
});
check('文本按天摊开，卡面文字与状态都在', () => {
  const t = ex.toText(ex.build());
  assert.ok(t.indexOf('2026-11-10 周二') >= 0);
  assert.ok(t.indexOf('睡神（睡）｜做了') >= 0);
  assert.ok(t.indexOf('今天可以睡到自然醒') >= 0);
  assert.ok(t.indexOf('下楼（动）｜先放着') >= 0);
  assert.ok(t.indexOf('翻两页（事）｜还在') >= 0);
  const p1 = t.indexOf('2026-11-10');
  const p2 = t.indexOf('2026-11-11');
  assert.ok(p1 < p2);
});
check('换来的 / 回来过 / 改天再划三种标记', () => {
  const t = ex.toText(ex.build());
  assert.ok(t.indexOf('换来的、回来过') >= 0);
  assert.ok(t.indexOf('选择在 2026-11-13') >= 0);
});

section('C｜我加的卡 / 引导 / 生活碎片');
check('我加的卡含是否放进牌面、是否自己写的', () => {
  const s = ex.build();
  assert.strictEqual(s.myCards.cards.length, 2);
  assert.strictEqual(s.myCards.cards[0].active, false);
  assert.strictEqual(s.myCards.cards[1].active, true);
  assert.strictEqual(s.myCards.cards[1].custom, true);
  const t = ex.toText(s);
  assert.ok(t.indexOf('睡觉（睡）｜收着') >= 0);
  assert.ok(t.indexOf('我写的（别的）｜放进了牌面｜自己写的') >= 0);
});
check('自定义卡换行被压平', () => {
  const t = ex.toText(ex.build());
  assert.ok(t.indexOf('第一行 第二行') >= 0);
  assert.ok(t.indexOf('第一行\n第二行') < 0);
});
check('引导与生活碎片映射为中文标签', () => {
  const s = ex.build();
  assert.strictEqual(s.profile.nowLabel, '躺着');
  assert.strictEqual(s.profile.paceLabel, '过得很慢');
  assert.deepStrictEqual(s.prefs.map(p => p.label), ['动一动', '见个人']);
  const t = ex.toText(s);
  assert.ok(t.indexOf('现在：躺着') >= 0);
  assert.ok(t.indexOf('动一动 · 见个人') >= 0);
});

section('D｜脱敏与契约红线');
check('可读视图不含内部字段，本机图片绝对路径已归一化', () => {
  const s = ex.build();
  const json = ex.toJson(s);
  assert.ok(json.indexOf('wxfile://usr') < 0, 'JSON 不应暴露本机目录');
  assert.ok(json.indexOf('http://tmp/') < 0, 'JSON 不应暴露临时目录');
  const view = JSON.stringify({ profile: s.profile, myCards: s.myCards, prefs: s.prefs, days: s.days });
  ['_rid', 'weight', 'lastVisitAt', 'absentDays', 'exchangeCursor', 'wxfile://usr'].forEach(k => {
    assert.ok(view.indexOf(k) < 0, '可读视图不应含 ' + k);
  });
});
check('图片关联：内置插画按 cardId 补齐、本机照片只留文件名', () => {
  const s = ex.build();
  const all = s.days.reduce((a, d) => a.concat(d.cards), []);
  const builtin = all.find(c => c.id === 'sleep_01');
  assert.ok(builtin, '应能找到 sleep_01');
  assert.strictEqual(builtin.art.path, '/images/art_sleep_01.jpg');
  assert.strictEqual(builtin.art.source, '内置插画');
  assert.strictEqual(builtin.art.local, false);
  const local = all.find(c => c.id === 'work_01');
  assert.ok(local, '应能找到 work_01');
  assert.strictEqual(local.art.path, 'card-art-abc123.jpg');
  assert.strictEqual(local.art.source, '本机照片');
  assert.strictEqual(local.art.local, true);
  const t = ex.toText(s);
  assert.ok(t.indexOf('插画：/images/art_sleep_01.jpg（内置插画）') >= 0);
  assert.ok(t.indexOf('插画：card-art-abc123.jpg（本机照片，不随导出迁移）') >= 0);
  assert.ok(t.indexOf('没有远程链接') >= 0);
  assert.ok(t.indexOf('wxfile://usr') < 0, '文本不应暴露本机目录');
});
check('历史记录没存 art 时按卡池反查到插画', () => {
  clearDB();
  DB['lc_days_index'] = ['2026-11-10'];
  DB['lc_day_2026-11-10'] = { date: '2026-11-10', v: 1, cards: [
    { id: 'eat_02', cardId: 'eat_02', name: '随便吃点', category: 'eat', gesture: 'up', drawnAt: '2026-11-10' }
  ] };
  const c = ex.build().days[0].cards[0];
  assert.strictEqual(c.art.path, '/images/art_eat_02.jpg');
});
check('可读视图里没有任何统计 / 天数 / 评分字段', () => {
  const s = ex.build();
  const view = JSON.stringify({ profile: s.profile, myCards: s.myCards, prefs: s.prefs, days: s.days });
  ['streak', 'total', 'count', 'score', 'rate', 'progress', '连续', '完成率', '天数'].forEach(k => {
    assert.ok(view.indexOf(k) < 0, '可读视图不应含 ' + k);
  });
});
check('完整备份：所有 lc_ 键和原始记录字段都在 JSON 里', () => {
  seed();
  const s = ex.build();
  const json = ex.toJson(s);
  ['lc_profile', 'lc_my_cards', 'lc_days_index', 'lc_day_2026-11-10', 'lc_state', 'lc_swipes']
    .forEach(k => assert.ok(Object.prototype.hasOwnProperty.call(s.rawStorage, k), '缺少键 ' + k));
  assert.ok(json.indexOf('_rid') >= 0, '原始记录字段应保留');
  assert.ok(json.indexOf('weight') >= 0, '卡池权重等原始字段应保留');
  assert.strictEqual(s.rawStorage['lc_day_2026-11-10'].cards[0].gesture, 'up');
  assert.ok(json.indexOf('本机图片/') >= 0, '本机路径应归一化而不是丢掉');
  const t = ex.toText(s);
  assert.ok(t.indexOf('— 本机还有这些 —') >= 0);
  assert.ok(t.indexOf('完整备份') >= 0);
});
check('引导页全部字段都导出（含早期遗留的性别 / 星座 / 年龄段）', () => {
  clearDB();
  DB['lc_profile'] = { done: true, now: 'resting', pace: 'slow', companion: 'sometimes',
    gender: 'female', zodiac: '狮子', age: '30+' };
  const s = ex.build();
  const t = ex.toText(s);
  assert.strictEqual(s.profile.fields.length, 7);
  assert.ok(t.indexOf('性别：女') >= 0);
  assert.ok(t.indexOf('星座：狮子') >= 0);
  assert.ok(t.indexOf('年龄段：30+') >= 0);
  assert.ok(ex.toJson(s).indexOf('狮子') >= 0);
});
check('文本里没有催促 / 评价类词', () => {
  const t = ex.toText(ex.build());
  ['加油', '坚持', '自律', '高效', '进度', '完成率', '连续签到'].forEach(k => {
    assert.ok(t.indexOf(k) < 0, '文本不应含 ' + k);
  });
});

section('E｜异常数据兜底');
seed();
check('索引丢失时按 lc_day_ 前缀枚举捞回', () => {
  delete DB['lc_days_index'];
  const s = ex.build();
  assert.deepStrictEqual(s.days.map(d => d.date), ['2026-11-10', '2026-11-11', '2026-11-12']);
});
check('脏数据（非数组 / 缺字段 / 非法日期）不崩', () => {
  clearDB();
  DB['lc_days_index'] = ['2026-11-10', 'bad-date'];
  DB['lc_day_2026-11-10'] = { date: '2026-11-10', cards: [null, 'oops', { name: '只有名字' }] };
  DB['lc_my_cards'] = 'not an object';
  DB['lc_profile'] = 'not an object';
  DB['lc_tasks'] = { selected: 'not an array' };
  const s = ex.build();
  assert.strictEqual(s.days.length, 1);
  assert.strictEqual(s.days[0].cards.length, 1);
  assert.strictEqual(s.days[0].cards[0].gestureLabel, '还在');
  assert.strictEqual(s.profile.done, false);
  assert.deepStrictEqual(s.prefs, []);
  assert.ok(ex.toText(s).indexOf('只有名字') >= 0);
});
check('storage 全抛错时仍返回空快照', () => {
  global.wx.getStorageSync = () => { throw new Error('boom'); };
  global.wx.getStorageInfoSync = () => { throw new Error('boom'); };
  const s = ex.build();
  assert.deepStrictEqual(s.days, []);
  global.wx.getStorageSync = k => Object.prototype.hasOwnProperty.call(DB, k) ? clone(DB[k]) : '';
  global.wx.getStorageInfoSync = () => ({ keys: Object.keys(DB) });
});

section('F｜文件落盘与通道降级');
seed();
check('写文件：路径在前缀目录、内容含可读文本与 JSON', (done) => {
  Object.keys(FILES).forEach(k => delete FILES[k]);
  const s = ex.build();
  ex.writeFile(ex.toFile(s), (err, p) => {
    assert.ok(!err, '不应报错');
    assert.ok(p.indexOf('wxfile://usr/liubai-export-') === 0, p);
    assert.ok(/\.txt$/.test(p));
    assert.ok(FILES[p].indexOf('大橘卡片 · 我点过的') >= 0);
    assert.ok(FILES[p].indexOf('----- 结构化数据（JSON）-----') >= 0 || FILES[p].indexOf('结构化数据（JSON）') >= 0);
    assert.doesNotThrow(() => JSON.parse(FILES[p].split('结构化数据（JSON）-----\n')[1]));
  });
});
check('只清理自己的旧导出，不碰自定义卡背景图', () => {
  Object.keys(FILES).forEach(k => delete FILES[k]);
  REMOVED.length = 0;
  FILES['wxfile://usr/liubai-export-old.txt'] = 'old';
  FILES['wxfile://usr/card-art-abc.jpg'] = 'photo';
  ex.writeFile('new content', () => {});
  assert.ok(REMOVED.indexOf('wxfile://usr/liubai-export-old.txt') >= 0);
  assert.ok(REMOVED.indexOf('wxfile://usr/card-art-abc.jpg') < 0);
  assert.ok(FILES['wxfile://usr/card-art-abc.jpg'] === 'photo');
});
check('没有文件系统时回调 err，不抛错', () => {
  noFs = true;
  let got = null;
  assert.doesNotThrow(() => ex.writeFile('x', (e) => { got = e; }));
  assert.ok(got instanceof Error);
  noFs = false;
});
check('剪贴板可用 / 不可用都能安全调用', () => {
  clipboard = '';
  ex.copy('一段文字', () => {});
  assert.strictEqual(clipboard, '一段文字');
  noClipboard = true;
  let got = null;
  assert.doesNotThrow(() => ex.copy('x', (e) => { got = e; }));
  assert.ok(got instanceof Error);
  noClipboard = false;
});
check('文件名带中文标题与时间戳', () => {
  assert.ok(/^大橘卡片-我点过的-\d{8}-\d{4}\.txt$/.test(ex.fileName()), ex.fileName());
});

console.log('\n----------------------------------------');
console.log('PASS ' + PASS + ' / FAIL ' + FAIL);
process.exit(FAIL ? 1 : 0);
