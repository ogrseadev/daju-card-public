#!/usr/bin/env node
/* 回归脚本：生活碎片页「点一下重置」= 把今天划过的这张收回来
   要求两件事都对：① 当天次数退回去（能再划）② 回首页那张卡重新出现、能划
   跑法：node scripts/regress-reset-swipe.js

   反馈原文：「在生活碎片这个页上，我点重置，就是点某个今天决定的重置之后，
   相当于我可以重置次数嘛，然后发现目前不可以…点选某张卡片，然后相当于是重置的，
   然后次数肯定是可以减一的，然后发现回到那个今天的首页还是不太行。」

   两处缺陷：
   A. store.undoCardByRid() 只把手势清空，没调 adjustSwipeCount() ⇒ 次数只进不出。
      任务页 onTapCard 走的正是这条（记录都带 _rid），所以「重置」永远不退次数。
   B. index._syncBoard() 只处理「新加的卡 / 撤销勾选的自定义卡」，
      对「记录已撤销」的现有卡不动 ⇒ 首页那张还停在 locked / gone，划不动、也看不见。
      并且 onShow 不刷新 swipesLeft，首页「还能划 X 次」跟着停在旧数字。
*/

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const LC = path.join(ROOT, 'life-cards');
const INDEX_JS = path.join(LC, 'pages/index/index.js');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
    if (cond) { pass++; console.log('  PASS ' + name); }
    else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ---------------- 内存版 wx.storage ---------------- */
const mem = {};
global.wx = {
    getStorageSync: (k) => (Object.prototype.hasOwnProperty.call(mem, k) ? JSON.parse(JSON.stringify(mem[k])) : ''),
    setStorageSync: (k, v) => { mem[k] = JSON.parse(JSON.stringify(v)); },
    removeStorageSync: (k) => { delete mem[k]; },
    getWindowInfo: () => ({ windowWidth: 390, pixelRatio: 3 }),
    getSystemInfoSync: () => ({ windowWidth: 390, pixelRatio: 3 }),
    showToast: () => {}
};
function resetStorage() {
    Object.keys(mem).forEach((k) => delete mem[k]);
    // day-store 有一层内存缓存：光清 storage 不清缓存，下一段用例会读到上一段
    // 的记录（同一张卡两条、_rid 对不上），断言就假红了
    try { dayStore._resetCache(); } catch (e) { /* 无缓存实现时忽略 */ }
}

const store = require(path.join(LC, 'utils/store.js'));
const dayStore = require(path.join(LC, 'utils/day-store.js'));
const today = () => {
    const d = new Date();
    const p = (n) => (n < 10 ? '0' + n : '' + n);
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
};

(async function () {
    console.log('\n[1] 数据层：重置一张 = 手势清空 + 当天次数退回去');

/* 划走第一张（上划），记下这次记录的 _rid */
resetStorage();
const board = store.drawToday();
ok('今日牌面已发好', board.length >= 2, 'board=' + board.length);
const first = board[0];
const beforeUsed = store.getSwipesLeft();
store.markCard(first.id, 'up');
const rec = store.getTodayAlbum().filter((c) => c.status === '做了')[0];
ok('上划后这张被记成「做了」', !!rec, 'album=' + JSON.stringify(store.getTodayAlbum().map((c) => c.status)));
ok('上划用掉一次做（总剩余 -1）', store.getSwipesLeft() === beforeUsed - 1,
    'before=' + beforeUsed + ' after=' + store.getSwipesLeft());
ok('记录带 _rid（任务页重置要用它精确定位）', !!rec.rid, 'rid=' + (rec && rec.rid));

/* 任务页 onTapCard 走的路径 */
store.undoCardByRid(rec.rid);
ok('重置后这张不再算「做了」', store.getTodayAlbum().every((c) => c.name !== rec.name),
    'album=' + JSON.stringify(store.getTodayAlbum().map((c) => c.name)));
ok('重置后次数退回来了', store.getSwipesLeft() === beforeUsed,
    '期望=' + beforeUsed + ' 实际=' + store.getSwipesLeft());
ok('重置后这张重新算「没划过」（可再划）', store.todayMarkedMap()[first.id] === undefined,
    'map=' + JSON.stringify(store.todayMarkedMap()));

/* 划满再用尽：重置必须真的把一个方向的额度还回来，让 canSwipe 重新成立 */
resetStorage();
store.drawToday();
const b2 = store.drawToday();
store.markCard(b2[0].id, 'up');
store.markCard(b2[1].id, 'up');
const sw = JSON.parse(JSON.stringify(mem['lc_swipes']));
mem['lc_swipes'] = { date: today(), up: 5, down: 0 };   // 手工置成「上划已满」
ok('上划划满时 canSwipe(up) 为 false', store.canSwipe('up') === false);
const ridToUndo = store.getTodayAlbum().filter((c) => c.status === '做了')[0].rid;
store.undoCardByRid(ridToUndo);
ok('重置一张之后 canSwipe(up) 重新为 true（次数真的退回来了）',
    store.canSwipe('up') === true, 'swipes=' + JSON.stringify(mem['lc_swipes']));
ok('退回的是 1 次（5 → 4），不是清零', JSON.parse(JSON.stringify(mem['lc_swipes'])).up === 4,
    'up=' + JSON.parse(JSON.stringify(mem['lc_swipes'])).up);
mem['lc_swipes'] = sw;

/* 旧记录没有 _rid 时的兜底路径也要退次数 */
resetStorage();
store.drawToday();
const b3 = store.drawToday();
store.markCard(b3[0].id, 'down');
const leftBefore = store.getSwipesLeft();
store.undoCard(b3[0].id);
ok('兜底 undoCard 同样退回次数', store.getSwipesLeft() === leftBefore + 1,
    'before=' + leftBefore + ' after=' + store.getSwipesLeft());

console.log('\n[2] 首页层：重置完回首页，那张卡要重新出现、能划');

/* ---------------- 载入真 index.js ---------------- */
function loadPage(storeImpl) {
    const stubs = {
        '../../utils/store.js': storeImpl,
        '../../utils/motion.js': {
            of: () => 'standard',
            pickFlip: () => 'flip-in',
            timing: () => ({ out: 300, hold: 420, in: 260 }),
            FLIP_VARIANTS: ['a']
        },
        '../../utils/blind.js': { roll: () => null, markJoined: () => {} },
        '../../utils/almanac.js': { forOffset: () => ({}) },
        '../../utils/burst.js': { off: () => ({}) },
        '../../data/cards.js': { CARDS: [] }
    };
    let cfg = null;
    const sandbox = {
        require: (p) => (Object.prototype.hasOwnProperty.call(stubs, p) ? stubs[p] : {}),
        Page: (c) => { cfg = c; },
        getApp: () => ({ globalData: {} }),
        wx: {
            getStorageSync: global.wx.getStorageSync,
            setStorageSync: global.wx.setStorageSync,
            getWindowInfo: global.wx.getWindowInfo,
            getSystemInfoSync: global.wx.getSystemInfoSync,
            showToast: () => {}
        },
        console, Date, Math, JSON, Object, Array, String, Number, Boolean,
        setTimeout, clearTimeout, setInterval, clearInterval
    };
    vm.runInNewContext(fs.readFileSync(INDEX_JS, 'utf8'), sandbox, { filename: INDEX_JS });
    return cfg;
}
const page = loadPage(store);

function newInst(cfg) {
    const inst = Object.assign({}, cfg);
    const list = store.drawToday();
    inst.data = {
        cards: list.map((c) => inst._buildCard(c, { visible: true })),
        swipesLeft: store.getSwipesLeft(),
        phase: 'dealt',
        allDone: false,
        focusIndex: -1,
        focus: null,
        focusStyle: '',
        focusHint: '',
        focusHintText: '',
        showOnboard: false,
        blindModal: { show: false },
        todaySummary: [],
        hasTodaySummary: false,
        showSummaryCarousel: false,
        summaryAutoplay: true
    };
    inst._timers = [];
    inst._touch = null;
    inst._ratio = 750 / 390;
    inst._lastFlip = null;
    inst.setData = function (patch) {
        Object.keys(patch).forEach((k) => {
            const whole = k.match(/^cards\[(\d+)\]$/);
            if (whole) { this.data.cards[+whole[1]] = patch[k]; return; }
            const m = k.match(/^cards\[(\d+)\]\.(.+)$/);
            if (m) {
                if (!this.data.cards[+m[1]]) this.data.cards[+m[1]] = {};
                this.data.cards[+m[1]][m[2]] = patch[k];
            } else {
                this.data[k] = patch[k];
            }
        });
    };
    inst._later = function (fn, ms) {
        const id = setTimeout(fn, ms);
        this._timers.push(id);
        return id;
    };
    return inst;
}
function clearTimers(inst) {
    (inst._timers || []).forEach((id) => clearTimeout(id));
    inst._timers = [];
}

resetStorage();
store.drawToday();
const inst = newInst(page);
{
    const idx = 0;
    const cid = inst.data.cards[idx].id;
    const left0 = inst.data.swipesLeft;

    // 在首页把这张上划（等价于 _commit 的效果），再让它 gone（等价于 _fadeOut 到位）
    store.markCard(cid, 'up');
    inst.data.cards[idx].locked = true;
    inst.data.cards[idx].flipped = true;
    inst.data.cards[idx].gone = true;
    inst.data.cards[idx].style = 'opacity:0;transform:translateY(-900rpx) rotate(-8deg);';
    inst.data.allDone = inst.data.cards.every((c) => c.gone);
    ok('划走后这张是锁定 / 已收起的', inst.data.cards[idx].locked && inst.data.cards[idx].gone);

    // 用户去任务页「点一下重置」
    const rid = store.getTodayAlbum().filter((c) => c.status === '做了')[0].rid;
    store.undoCardByRid(rid);
    ok('重置后数据层已经没有这张的手势', store.todayMarkedMap()[cid] === undefined,
        'map=' + JSON.stringify(store.todayMarkedMap()));

    // 回首页：onShow
    const changed = inst._syncBoard();
    ok('_syncBoard 认出「这张被重置了」并做了修正（返回 true）', changed === true);
    ok('首页这张解锁了，可以再划', inst.data.cards[idx].locked === false,
        'locked=' + inst.data.cards[idx].locked);
    ok('首页这张重新出现在牌面里（不再 gone）', inst.data.cards[idx].gone === false,
        'gone=' + inst.data.cards[idx].gone);
    ok('翻过来的卡面转回正面（不是留一张背朝上的卡）',
        inst.data.cards[idx].flipped === false
        && inst.data.cards[idx].style.indexOf('opacity:0') < 0,
        'flipped=' + inst.data.cards[idx].flipped + ' style=' + inst.data.cards[idx].style);
    ok('「今天都划完了」状态撤销（有卡就不会挂着全划完）', inst.data.allDone === false,
        'allDone=' + inst.data.allDone);
    inst.onShow();
    await sleep(10);
    ok('回首页时「还能划 X 次」跟着更新（退回一次）',
        typeof inst.data.swipesLeft === 'number' && inst.data.swipesLeft === left0,
        'before=' + left0 + ' after=' + inst.data.swipesLeft);
    ok('复位后的卡能重新被划（手势落到它身上）',
        inst._firstLiveCard() >= 0 && !inst.data.cards[inst._firstLiveCard()].locked);
}
clearTimers(inst);

console.log('\n[3] 没有重置时不做多余动作（别把正常划好的卡又翻回来）');
{
    resetStorage();
    store.drawToday();
    const inst2 = newInst(page);
    store.markCard(inst2.data.cards[0].id, 'up');
    inst2.data.cards[0].locked = true;
    inst2.data.cards[0].gone = true;
    ok('没撤销时 _syncBoard 不会把划走的卡复活', inst2._syncBoard() === false
        && inst2.data.cards[0].gone === true);
    clearTimers(inst2);
}

    console.log('\n=== 汇总：' + pass + ' PASS / ' + fail + ' FAIL ===');
    process.exit(fail ? 1 : 0);
})();
