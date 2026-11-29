#!/usr/bin/env node
// 大橘卡片 · 抽屉日历「只放真正划过的卡」回归
// 用法：node scripts/regress-mine-daypanel.js
//
// 纯 Node + 内存 storage mock，不需要微信开发者工具。
// 覆盖：今天一张没划 → 整块日期面板不渲染（没有缩略图、没有半透明阴影占位、
//       没有「这天没留下卡片」空态）；划过才出现；撤销后立刻消失；
//       翻到别的日期同样按「那天有没有划过」判断；WXML/WXSS 绑定没被改回去。

'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const MINE = path.join(ROOT, 'life-cards/pages/mine/mine.js');
const WXML = path.join(ROOT, 'life-cards/pages/mine/mine.wxml');
const WXSS = path.join(ROOT, 'life-cards/pages/mine/mine.wxss');
const STORE = path.join(ROOT, 'life-cards/utils/store.js');
const TODAY = '2026-11-13';

/* ---------------- 固定时钟：2026-11-13 ---------------- */
const RealDate = global.Date;
let fakeMs = new RealDate(2026, 10, 13, 10, 0, 0).getTime();
function FakeDate() {
    if (arguments.length === 0) return new RealDate(fakeMs);
    const a = Array.prototype.slice.call(arguments);
    return new (Function.prototype.bind.apply(RealDate, [null].concat(a)))();
}
FakeDate.prototype = RealDate.prototype;
FakeDate.now = function () { return fakeMs; };
FakeDate.UTC = RealDate.UTC;
FakeDate.parse = RealDate.parse;
global.Date = FakeDate;

/* ---------------- wx / Page mock ---------------- */
const DB = {};
const clone = v => (v && typeof v === 'object') ? JSON.parse(JSON.stringify(v)) : v;
global.wx = {
    getStorageSync: k => Object.prototype.hasOwnProperty.call(DB, k) ? clone(DB[k]) : '',
    setStorageSync: (k, v) => { DB[k] = clone(v); },
    removeStorageSync: k => { delete DB[k]; },
    getStorageInfoSync: () => ({ keys: Object.keys(DB), currentSize: 1, limitSize: 10240 }),
    showToast() {},
    showModal() {},
    showActionSheet() {},
    redirectTo() {},
    getFileSystemManager: () => ({}),
};
global.getApp = () => ({ globalData: {} });

let pageDef = null;
global.Page = d => { pageDef = d; };

function freshModules() {
    Object.keys(require.cache).forEach(k => {
        if (k.indexOf(path.join(ROOT, 'life-cards')) === 0) delete require.cache[k];
    });
    const store = require(STORE);
    pageDef = null;
    require(MINE);
    return { store, def: pageDef };
}

function makePage(def) {
    const p = Object.create(def);
    p.data = JSON.parse(JSON.stringify(def.data));
    p.setData = patch => { Object.keys(patch).forEach(k => { p.data[k] = patch[k]; }); };
    return p;
}

// 每次都重建页面实例，等价于切 tab 回来重新 onShow
function enter(def) {
    const p = makePage(def);
    p.onLoad();
    p.onShow();
    return p;
}

let PASS = 0, FAIL = 0;
function ok(cond, label) {
    if (cond) { PASS++; console.log('  PASS ' + label); }
    else { FAIL++; console.log('  FAIL ' + label); }
}
function eq(actual, expect, label) {
    ok(actual === expect, label + '（期望 ' + JSON.stringify(expect) + '，实得 ' + JSON.stringify(actual) + '）');
}

try {
    const { store, def } = freshModules();
    const board = store.drawToday();
    ok(Array.isArray(board) && board.length >= 3, '发牌至少 3 张');

    console.log('[1] 今天一张都没划过：整块不渲染');
    let p = enter(def);
    eq(p.data.calSelected, TODAY, '日历默认落在今天');
    ok(p.data.hasDayCards === false, 'hasDayCards=false → 日期面板整块不渲染');
    eq(p.data.dayCards.length, 0, '缩略图列表为空，一张半透明占位都不给');
    eq(store.getDayCards(TODAY).length, board.length, '当天桶里其实有牌（只是没划过）');

    console.log('[2] 上滑一张：只出现这一张');
    const recs0 = store.getDayCards(TODAY);
    store.markCard(recs0[0].cardId, 'up');
    p = enter(def);
    ok(p.data.hasDayCards === true, '有一张划过的 → 面板出现');
    eq(p.data.dayCards.length, 1, '缩略图只有 1 张，其余没划过的不占位');
    eq(p.data.dayCards[0].badge, '/images/badge-done.svg', '角标是「做了」');
    ok(p.data.dayCards[0].name === recs0[0].name, '卡名对应真正划过的那张');

    console.log('[3] 下滑 + 长按：三种手势都在，没划过的仍不出现');
    const recs1 = store.getDayCards(TODAY);
    store.markCard(recs1[1].cardId, 'down');
    store.markCard(recs1[2].cardId, 'hold');
    p = enter(def);
    eq(p.data.dayCards.length, 3, '3 张划过的都在');
    const badges = p.data.dayCards.map(c => c.badge).sort().join(',');
    ok(badges === ['/images/badge-done.svg', '/images/badge-hold.svg', '/images/badge-skip.svg'].sort().join(','),
        '角标分别是做了 / 今天不做 / 先放着');
    ok(p.data.dayCards.every(c => !('untouched' in c)), '不再产出 untouched 半透明标记');

    console.log('[4] 撤销一张：立刻从缩略图里消失');
    store.undoCard(recs1[0].cardId);
    p = enter(def);
    eq(p.data.dayCards.length, 2, '撤销后只剩 2 张');
    ok(p.data.hasDayCards === true, '面板仍在（还有划过的卡）');

    console.log('[5] 翻到别的日期：按那天有没有划过来判断');
    p.onCalPick({ currentTarget: { dataset: { date: '2026-11-10' } } });
    ok(p.data.hasDayCards === false, '没记录的日子：不渲染，也不给空态文字');
    eq(p.data.dayCards.length, 0, '没记录的日子：缩略图为空');
    p.onCalPick({ currentTarget: { dataset: { date: TODAY } } });
    ok(p.data.hasDayCards === true, '翻回今天：有划过的卡，面板回来');
    eq(p.data.dayCards.length, 2, '翻回今天：仍是 2 张');

    console.log('[6] 绑定没被改回去（源码层）');
    const wxml = fs.readFileSync(WXML, 'utf8');
    const wxss = fs.readFileSync(WXSS, 'utf8');
    const js = fs.readFileSync(MINE, 'utf8');
    ok(/<view wx:if="\{\{hasDayCards\}\}" class="day-panel">/.test(wxml),
        'day-panel 整块受 hasDayCards 控制');
    ok(wxml.indexOf('<scroll-view scroll-x class="summary-row"') >= 0,
        '缩略图行不再单独挂 wx:if（由外层整块控制）');
    ok(wxml.indexOf('这天没留下卡片') < 0, '空态提示文案已删除');
    ok(wxml.indexOf('is-untouched') < 0, 'WXML 半透明阴影 class 已删除');
    ok(wxss.indexOf('.day-empty') < 0, 'WXSS 空态样式已删除');
    ok(wxss.indexOf('is-untouched') < 0, 'WXSS 半透明阴影样式已删除');
    ok(js.indexOf('swipedDayCards') >= 0 && js.indexOf('store.getDayCards(') < 0,
        '页面改读 getDaySummary().swiped，不再读全量 getDayCards');
    const indexWxml = fs.readFileSync(path.join(ROOT, 'life-cards/pages/index/index.wxml'), 'utf8');
    ok(indexWxml.indexOf('wx:if="{{hasTodaySummary}}"') >= 0,
        '首页「今天划过的」条件渲染没被误删');

    console.log('\n结果：' + PASS + ' PASS / ' + FAIL + ' FAIL');
    process.exit(FAIL ? 1 : 0);
} catch (e) {
    console.error('回归脚本异常：', e && e.stack ? e.stack : e);
    process.exit(1);
}
