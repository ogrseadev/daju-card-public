#!/usr/bin/env node
/**
 * 回归脚本：日兑 / 周兑 / 月兑出现的那张卡，兑换即自动划入「做过」的队列
 *
 * 跑法：node scripts/regress-exchange-auto-done.js
 *
 * 用户口径（2026-11-12）：「出现一张卡，然后让它自动划入到用户的收藏队列、
 * 已做的队列里，不要再去做其他处理」。
 * 旧行为：doExchange 写一条 gesture:null 的记录并把卡并入 lc_today 待划牌面，
 * 用户还得回首页再划一次；兑换卡还可能被回响机制重新放回牌面。
 *
 * 本脚本用真的 utils/store.js / utils/deck.js / utils/day-store.js，
 * wx.storage 与时钟都在内存里模拟，不需要微信开发者工具。
 */

'use strict';

const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const LC = path.join(ROOT, 'life-cards');

/* ---------------- 可控时钟：固定 2026-11-12 ---------------- */

const RealDate = global.Date;
let fakeMs = new RealDate(2026, 10, 12, 10, 0, 0).getTime();
function FakeDate() {
    if (arguments.length === 0) return new RealDate(fakeMs);
    const args = Array.prototype.slice.call(arguments);
    return new (Function.prototype.bind.apply(RealDate, [null].concat(args)))();
}
FakeDate.prototype = RealDate.prototype;
FakeDate.now = () => fakeMs;
FakeDate.UTC = RealDate.UTC;
FakeDate.parse = RealDate.parse;
global.Date = FakeDate;

const TODAY = '2026-11-12';
const YESTERDAY = '2026-11-11';
const EXCHANGE_POOLS = { daily: true, weekly: true, monthly: true };

/* ---------------- wx 本地存储 mock ---------------- */

const mem = {};
const clone = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);
global.wx = {
    getStorageSync: (k) => (Object.prototype.hasOwnProperty.call(mem, k) ? clone(mem[k]) : ''),
    setStorageSync: (k, v) => { mem[k] = clone(v); },
    removeStorageSync: (k) => { delete mem[k]; },
    getStorageInfoSync: () => ({ keys: Object.keys(mem), currentSize: 1, limitSize: 10240 }),
    showToast: () => {},
    getWindowInfo: () => ({ windowWidth: 390, pixelRatio: 3 }),
    getSystemInfoSync: () => ({ windowWidth: 390, pixelRatio: 3 })
};

const store = require(path.join(LC, 'utils/store.js'));
const deck = require(path.join(LC, 'utils/deck.js'));
const dayStore = require(path.join(LC, 'utils/day-store.js'));
const CARDS = require(path.join(LC, 'data/cards.js')).CARDS;
const BASE = CARDS.filter((c) => c.pool === 'base');
const REAL_RANDOM = Math.random;

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
    if (cond) { pass++; console.log('  PASS ' + name); }
    else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
}
function section(t) { console.log('\n' + t); }

function reset() {
    Object.keys(mem).forEach((k) => delete mem[k]);
    dayStore._resetCache();
    Math.random = () => 0.99; // 默认不让回响卡随机掺和进来
}
function dateBefore(n) {
    const d = new RealDate(2026, 10, 12 - n, 10, 0, 0);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
        String(d.getDate()).padStart(2, '0');
}
function rec(card, date, extra) {
    const r = {
        id: card.id,
        cardId: card.id,
        name: card.name,
        front: card.front,
        back: card.back,
        category: card.category,
        pool: card.pool,
        weight: card.weight,
        art: card.art || '',
        drawnAt: date,
        swipedAt: date,
        gesture: 'up',
        fromExchange: false,
        _rid: 'seed_' + date + '_' + card.id
    };
    return Object.assign(r, extra || {});
}
function writeRecs(list) { dayStore.replaceAll(list); }
function allRecs() { return dayStore.all(); }
function boardRaw() { return global.wx.getStorageSync('lc_today'); }
function swipesRaw() { return global.wx.getStorageSync('lc_swipes'); }
function rewardRecs() { return allRecs().filter((r) => r && EXCHANGE_POOLS[r.pool]); }
function isExchangeCard(c) { return !!(c && EXCHANGE_POOLS[c.pool]); }

// 20 个「有上划」的日子 + 今天凑够 3 张 → 三档资格同时成立
function seedQualified() {
    const list = [];
    for (let n = 19; n >= 0; n--) {
        list.push(rec(BASE[n % BASE.length], dateBefore(n)));
    }
    list.push(rec(BASE[1], TODAY, { _rid: 'seed_today_2' }));
    list.push(rec(BASE[2], TODAY, { _rid: 'seed_today_3' }));
    writeRecs(list);
    return list;
}

/* ============ [1] 三档兑换：出现即已做，牌面与次数都不动 ============ */
section('[1] 三档兑换：兑换即自动收进「做过」，不做别的处理');
reset();
seedQualified();
Math.random = () => 0.99;
const boardBefore = store.drawToday();
const boardIdsBefore = boardBefore.map((c) => c.id).join(',');
const swipesBefore = JSON.stringify(swipesRaw());
const recsSnapshot = allRecs().map((r) => ({ rid: r._rid, gesture: r.gesture, from: r.fromExchange }));
const recsBefore = recsSnapshot.length;
const leftBefore = store.getSwipesLeft();
const status0 = store.exchangeStatus();
ok('三档资格都成立（20 天上划 / 当天 3 张）',
    status0.daily.ok && status0.weekly.ok && status0.monthly.ok,
    JSON.stringify(status0));

const rewards = {};
['daily', 'weekly', 'monthly'].forEach((tier) => {
    const reward = store.doExchange(tier);
    rewards[tier] = reward;
    ok(tier + ' 兑到了对应池的卡', !!reward && reward.pool === tier,
        reward ? reward.pool : 'null');
    ok(tier + ' 再兑同一档返回 null（每轮 1 次）', store.doExchange(tier) === null);
});

const newRecs = rewardRecs();
ok('三档各留下 1 条兑换卡记录，共 3 条', newRecs.length === 3, 'count=' + newRecs.length);
ok('全部直接记为「做了」（gesture=up）', newRecs.every((r) => r.gesture === 'up'));
ok('全部带 fromExchange 标记', newRecs.every((r) => r.fromExchange === true));
ok('全部归到兑换当天，swipedAt / drawnAt 都是今天',
    newRecs.every((r) => r.swipedAt === TODAY && r.drawnAt === TODAY));
{
    const after = allRecs();
    const intact = recsSnapshot.every((s) => {
        const r = after.filter((x) => x._rid === s.rid)[0];
        return r && r.gesture === s.gesture && r.fromExchange === s.from;
    });
    ok('历史卡片记录一条都没被消耗或改写', intact,
        'before=' + recsBefore + ' after=' + after.length);
    ok('兑换只新增 3 条记录，没有别的写入', after.length === recsBefore + 3,
        'before=' + recsBefore + ' after=' + after.length);
}

const boardAfter = boardRaw();
ok('今日待划牌面一字未改（兑换卡不并进去）',
    boardAfter && boardAfter.cards.map((c) => c.id).join(',') === boardIdsBefore,
    boardAfter ? boardAfter.cards.map((c) => c.id).join(',') : 'no board');
ok('牌面里没有任何兑换专属卡', !boardAfter.cards.some(isExchangeCard));
ok('不占当天划卡额度（lc_swipes 完全没动）', JSON.stringify(swipesRaw()) === swipesBefore);
ok('「今天还能划 X 次」不变', store.getSwipesLeft() === leftBefore);
ok('兑换后三档都回到等待态',
    !store.exchangeStatus().daily.ok && !store.exchangeStatus().weekly.ok &&
    !store.exchangeStatus().monthly.ok);
ok('无效档位返回 null，不写任何数据', store.doExchange('yearly') === null &&
    allRecs().length === recsBefore + 3);

/* ============ [2] 已做队列：四处读得到这张卡 ============ */
section('[2] 兑换卡出现在「已做 / 收藏」的各个队列里');
const todaySwiped = store.getTodaySwiped();
const todayAlbum = store.getTodayAlbum();
const dayCards = store.getDayCards(TODAY);
const desk = store.getDesk();
const albumUp = store.getAlbum().up;
const names = Object.keys(rewards).map((t) => rewards[t] && rewards[t].id);
ok('首页「今天划过的」含三张兑换卡',
    names.every((id) => todaySwiped.some((c) => c.cardId === id && c.gesture === 'up')));
ok('任务页「今天的决定」显示状态=做了',
    names.every((id) => todayAlbum.some((c) => c.id === id && c.status === '做了')));
ok('抽屉日历当天回看得到这三张卡',
    names.every((id) => dayCards.some((c) => c.cardId === id && c.gesture === 'up')));
ok('桌面沉淀 getDesk 收得到', names.every((id) => desk.some((c) => c.cardId === id)));
ok('卡册 getAlbum().up 收得到', names.every((id) => albumUp.some((c) => c.cardId === id)));
ok('日历当天有小圆点（按天归档索引已写入）',
    !!store.getMonthMarks(2026, 11)[TODAY]);

/* ============ [3] 兑换卡不给自己攒下一轮资格 ============ */
section('[3] 自动入账的卡不算用户上划，不给下一轮兑换垫日子');
reset();
writeRecs([
    rec(BASE[0], TODAY, { _rid: 't1' }),
    rec(BASE[1], TODAY, { _rid: 't2' }),
    rec(CARDS.find((c) => c.id === 'daily_01'), TODAY,
        { fromExchange: true, _rid: 'auto1' })
]);
ok('当天 2 张真实上划 + 1 张兑换自动入账 → 日兑仍不可兑',
    store.exchangeStatus().daily.ok === false,
    JSON.stringify(store.exchangeStatus().daily));

reset();
const autoOnly = [];
for (let n = 1; n <= 6; n++) {
    autoOnly.push(rec(CARDS.find((c) => c.id === 'daily_0' + (n % 3 + 1)), dateBefore(n),
        { fromExchange: true, _rid: 'auto_day_' + n }));
}
writeRecs(autoOnly);
ok('只有 6 个日子的兑换自动入账记录 → 周兑不可兑',
    store.exchangeStatus().weekly.ok === false,
    JSON.stringify(store.exchangeStatus().weekly));
ok('同理月兑不可兑', store.exchangeStatus().monthly.ok === false);
ok('deck.exchangeCheck 直接判定也排除 fromExchange',
    deck.exchangeCheck(autoOnly, { today: TODAY }, 'weekly').ok === false);

/* ============ [4] 旧口径遗留数据：一次性收编，摘出待划牌面 ============ */
section('[4] 旧版本留下的「未划兑换卡」就地归位');
reset();
seedQualified();
Math.random = () => 0.99;
const legacyCard = CARDS.find((c) => c.id === 'daily_01');
writeRecs(allRecs().concat([
    rec(legacyCard, YESTERDAY,
        { gesture: null, swipedAt: null, fromExchange: true, _rid: 'legacy_1' })
]));
const boardWithLegacy = store.drawToday();
global.wx.setStorageSync('lc_today', {
    date: TODAY,
    cards: boardWithLegacy.concat([Object.assign({}, legacyCard)])
});
ok('前置：旧牌面里确实躺着一张兑换卡',
    boardRaw().cards.some((c) => c.id === 'daily_01'));

const r4 = store.doExchange('daily');
ok('这次兑换成功', !!r4);
const legacy = allRecs().find((r) => r._rid === 'legacy_1');
ok('遗留记录收编为「做了」', !!legacy && legacy.gesture === 'up');
ok('归日沿用原发牌日，不伪造滑动时间',
    !!legacy && legacy.swipedAt === YESTERDAY && legacy.drawnAt === YESTERDAY);
ok('牌面里不再有那张兑换卡', !boardRaw().cards.some((c) => c.id === 'daily_01'));
ok('牌面里其它卡一张不少', boardRaw().cards.length >= boardWithLegacy.length);
ok('本次新兑的卡也直接是「做了」',
    rewardRecs().filter((r) => r._rid !== 'legacy_1').every((r) => r.gesture === 'up'));

/* ============ [5] 回响机制不会把兑换卡放回牌面 ============ */
section('[5] 旧卡回访不再捞兑换卡');
reset();
Math.random = () => 0; // 强制命中回访分支（0 < 0.4），旧代码必把历史 up 卡塞回牌面
writeRecs([
    rec(CARDS.find((c) => c.id === 'weekly_01'), YESTERDAY,
        { fromExchange: true, _rid: 'hist_exchange' }),
    rec(BASE[3], YESTERDAY, { _rid: 'hist_base' })
]);
global.wx.setStorageSync('lc_state', { lastVisitAt: YESTERDAY, absentDays: 1 });
let cleanBoards = 0;
for (let i = 0; i < 8; i++) {
    global.wx.removeStorageSync('lc_today');
    const b = store.drawToday();
    if (!b.some(isExchangeCard)) cleanBoards++;
}
ok('连续 8 次发牌，牌面都没出现兑换专属卡', cleanBoards === 8,
    'clean=' + cleanBoards);
Math.random = REAL_RANDOM;

/* ============ [6] 源码契约：兑换路径不写今日牌面、不调划卡计数 ============ */
section('[6] 兑换路径静态守护');
const src = fs.readFileSync(path.join(LC, 'utils/store.js'), 'utf8');
const fn = src.slice(src.indexOf('function doExchange('), src.indexOf('/* ---------------- 画像'));
ok('doExchange 里不再往 lc_today 写卡', fn.indexOf('safeSet(KEYS.today') < 0);
ok('doExchange 里不再调用划卡次数', fn.indexOf('adjustSwipeCount') < 0);
ok('新记录直接以 gesture: up 落库', fn.indexOf("gesture: 'up'") >= 0);
ok('揭晓浮层仍在（关掉就完事，不新增交互）',
    fs.readFileSync(path.join(LC, 'pages/mine/mine.wxml'), 'utf8').indexOf('onCloseExchange') >= 0);

console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail === 0 ? 0 : 1);
