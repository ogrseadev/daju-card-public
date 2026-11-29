#!/usr/bin/env node
/* 回归脚本：浮层里「左右滑」两个方向语义完全等价 → 一直左滑之后反过来右滑，换不回来
   跑法：node scripts/regress-swap-undo.js
   纯 Node 跑：数据层直接用真的 utils/store.js（wx storage 用内存版），
   手势层用真的 pages/index/index.js（walk onTouchStart → 多帧 onTouchMove → onTouchEnd）。

   钉住的缺陷（反馈原文：「一直左滑滑到最后一张图片，我才想把它划过来…滑不动了」）：
   onTouchEnd 的横滑分支旧代码是 `this._swap(t.i)`，**不看 dx 正负**，
   左滑和右滑都调同一个 store.swapCard → 右滑只是再随机换一张，
   而每天换牌只有 3 次，用尽后左右两边一起变成「没反应」。
   现在：左滑 = 换一张新的（耗次数）；右滑 = 回到刚换掉的那张（不耗次数，用尽也能退）。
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

/* ---------------- 内存版 wx.storage（真 store 依赖它） ---------------- */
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
}
function rawSwaps() {
    const v = global.wx.getStorageSync('lc_swaps');
    return v && typeof v === 'object' ? v : {};
}

const store = require(path.join(LC, 'utils/store.js'));
const dayStore = require(path.join(LC, 'utils/day-store.js'));

/* ============ 第一层：store.swapCard / store.undoSwap 的数据一致性 ============ */
console.log('\n[1] 数据层：换牌历史栈与 undoSwap');
resetStorage();
const board = store.drawToday();
ok('今日牌面发出来了', board.length > 0, 'length=' + board.length);
ok('新的一天换牌次数 = 3', store.getSwapsLeft() === 3, 'left=' + store.getSwapsLeft());

const orig = board[0];
const swapped = store.swapCard(orig.id);
ok('左滑换牌返回了新卡', !!swapped && swapped.id !== orig.id);
ok('换牌后次数 -1', store.getSwapsLeft() === 2);
ok('换牌历史记了一条', (rawSwaps().prev || []).length === 1);
ok('历史里存的是整张旧卡（不是只存 id）',
    !!rawSwaps().prev[0].from && rawSwaps().prev[0].from.id === orig.id && !!rawSwaps().prev[0].from.name);
ok('牌面里已经换成新卡', store.drawToday().some((c) => c.id === swapped.id));
ok('牌面里不再有旧卡', !store.drawToday().some((c) => c.id === orig.id));

const restored = store.undoSwap(swapped.id);
ok('右滑回退拿到了上一张', !!restored && restored.id === orig.id);
ok('回退不退次数（仍是 2）', store.getSwapsLeft() === 2);
ok('牌面恢复成旧卡', store.drawToday().some((c) => c.id === orig.id));
ok('牌面里不再有那张换来的卡', !store.drawToday().some((c) => c.id === swapped.id));
ok('历史被弹出', (rawSwaps().prev || []).length === 0);
{
    const recs = dayStore.all();
    ok('记录表里补回了旧卡（再次兑换/回看不会找不到）', recs.some((r) => r && r.cardId === orig.id));
    ok('记录表里没有留下换来的空卡记录',
        !recs.some((r) => r && r.cardId === swapped.id && !r.gesture));
}
ok('没有历史时回退返回 null（不瞎改牌面）', store.undoSwap(orig.id) === null);

// 跨天自动归零
mem.lc_swaps = { date: '2026-01-01', used: 3, prev: [{ to: 'x', idx: 0, from: { id: 'y' } }] };
ok('跨天后次数归零', store.getSwapsLeft() === 3, 'left=' + store.getSwapsLeft());
ok('跨天后历史清空（不拿昨天的卡来退）', store.undoSwap('x') === null);

// 已经划走的卡不能倒着改历史
resetStorage();
store.drawToday();
const a0 = store.drawToday()[0];
const a1 = store.swapCard(a0.id);
store.markCard(a1.id, 'up');
ok('卡已划走（不在牌面）时回退返回 null', store.undoSwap(a1.id) === null);

/* ============ 第二层：浮层手势 —— 左滑换新 / 右滑回退 ============ */
console.log('\n[2] 手势层：左滑 = 换一张，右滑 = 回到上一张');

const stubs = {
    '../../utils/store.js': store,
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
let pageCfg = null;
{
    const sandbox = {
        require: (p) => (Object.prototype.hasOwnProperty.call(stubs, p) ? stubs[p] : {}),
        Page: (cfg) => { pageCfg = cfg; },
        getApp: () => ({ globalData: {} }),
        wx: global.wx,
        console, Date, Math, JSON, Object, Array, String, Number, Boolean,
        setTimeout, clearTimeout, setInterval, clearInterval
    };
    vm.runInNewContext(fs.readFileSync(INDEX_JS, 'utf8'), sandbox, { filename: INDEX_JS });
}
ok('index.js 载入并注册 Page', !!pageCfg && typeof pageCfg._swap === 'function');

function newInst() {
    const inst = Object.assign({}, pageCfg);
    const today = store.drawToday();
    inst.data = {
        focusIndex: 0,
        focus: null,
        focusStyle: '',
        focusHint: '',
        focusHintText: '',
        cards: today.map((c) => inst._buildCard(c, { visible: true })),
        swipesLeft: store.getSwipesLeft(),
        summaryAutoplay: true
    };
    inst.data.focus = inst._focusOf(inst.data.cards[0]);
    inst._touch = null;
    inst._pageScrolling = false;
    inst._swapToken = 0;
    inst._swapping = false;
    inst._timers = [];
    inst._ratio = 750 / 390;
    inst._lastFlip = null;
    inst._lastGestureAt = 0;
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
    inst._refreshSummary = () => {};
    return inst;
}
function clearTimers(inst) {
    (inst._timers || []).forEach((id) => clearTimeout(id));
    inst._timers = [];
}
/* 真实时序：起点 → N 帧 move → end。moves 为 [[dx,dy], ...] */
function gesture(inst, moves) {
    const x0 = 200;
    const y0 = 200;
    inst.onTouchStart({ touches: [{ clientX: x0, clientY: y0 }], target: { dataset: {} } });
    for (let i = 0; i < moves.length; i++) {
        inst.onTouchMove({ touches: [{ clientX: x0 + moves[i][0], clientY: y0 + moves[i][1] }] });
    }
    const last = moves[moves.length - 1];
    inst.onTouchEnd({ changedTouches: [{ clientX: x0 + last[0], clientY: y0 + last[1] }] });
}
const LEFT = [[-30, 0], [-60, 0], [-80, 0]];   // 左滑：换一张
const RIGHT = [[30, 0], [60, 0], [80, 0]];     // 右滑：回到上一张

(async function () {
    // ---- 左滑一次：卡面换掉、次数 -1、滑动中就提示「换一张」 ----
    resetStorage();
    const inst = newInst();
    const id0 = inst.data.cards[0].id;
    const left1 = store.getSwapsLeft();
    {
        const x0 = 200, y0 = 200;
        inst.onTouchStart({ touches: [{ clientX: x0, clientY: y0 }], target: { dataset: {} } });
        inst.onTouchMove({ touches: [{ clientX: x0 - 60, clientY: y0 }] });
    }
    ok('左滑过程中的提示是「换一张」', inst.data.focusHintText === '换一张', 'hint=' + inst.data.focusHintText);
    inst.onTouchEnd({ changedTouches: [{ clientX: 200 - 80, clientY: 200 }] });
    await sleep(420);
    ok('左滑后卡面换成了新卡', inst.data.cards[0].id !== id0, 'id=' + inst.data.cards[0].id);
    ok('左滑后次数 -1', store.getSwapsLeft() === left1 - 1);
    ok('浮层里显示的也是新卡（focus 同步）', inst.data.focus && inst.data.focus.name === inst.data.cards[0].name);
    const id1 = inst.data.cards[0].id;

    // ---- 右滑一次：回到上一张，次数不退 ----
    {
        const x0 = 200, y0 = 200;
        inst.onTouchStart({ touches: [{ clientX: x0, clientY: y0 }], target: { dataset: {} } });
        inst.onTouchMove({ touches: [{ clientX: x0 + 60, clientY: y0 }] });
    }
    ok('右滑过程中的提示是「回到上一张」', inst.data.focusHintText === '回到上一张', 'hint=' + inst.data.focusHintText);
    inst.onTouchEnd({ changedTouches: [{ clientX: 200 + 80, clientY: 200 }] });
    await sleep(420);
    ok('右滑把上一张划回来了', inst.data.cards[0].id === id0, 'id=' + inst.data.cards[0].id + ' 期望=' + id0);
    ok('右滑不退次数（换出去的就是换了）', store.getSwapsLeft() === left1 - 1, 'left=' + store.getSwapsLeft());
    ok('右滑后浮层卡面也回到上一张', inst.data.focus && inst.data.focus.name === inst.data.cards[0].name);

    // ---- 一直左滑到次数用尽，再反过来右滑仍然能用（用户报的那条） ----
    let guard = 0;
    while (store.getSwapsLeft() > 0 && guard < 6) {
        gesture(inst, LEFT);
        await sleep(420);
        guard++;
    }
    ok('一直左滑能把当日次数滑到 0', store.getSwapsLeft() === 0, 'left=' + store.getSwapsLeft());
    const beforeExhaust = inst.data.cards[0].id;
    // 次数用尽后继续左滑：不换牌、但要说话
    gesture(inst, LEFT);
    await sleep(420);
    ok('次数用尽后再左滑不换卡', inst.data.cards[0].id === beforeExhaust);
    ok('次数用尽后再左滑有提示「今天换卡用完啦」',
        inst.data.focusHintText === '今天换卡用完啦', 'hint=' + inst.data.focusHintText);
    // 关键断言：次数用尽之后，右滑依然能把上一张划回来
    gesture(inst, RIGHT);
    await sleep(420);
    ok('次数用尽后右滑仍然生效（回到上一张）',
        inst.data.cards[0].id !== beforeExhaust,
        'id 没变 = ' + inst.data.cards[0].id);

    // ---- 一路右滑退到最早一张：说一句「已经是第一张啦」，不再彻底沉默 ----
    let backGuard = 0;
    while (backGuard < 8) {
        const now = inst.data.cards[0].id;
        gesture(inst, RIGHT);
        await sleep(420);
        if (inst.data.cards[0].id === now) break;
        backGuard++;
    }
    ok('一路右滑最终退回到最初那张', inst.data.cards[0].id === id0, 'id=' + inst.data.cards[0].id + ' 期望=' + id0);
    {
        const now = inst.data.cards[0].id;
        gesture(inst, RIGHT);
        await sleep(420);
        ok('再右滑（没有更早的卡）不换卡', inst.data.cards[0].id === now);
        ok('再右滑给的是「已经是第一张啦」，不是沉默',
            inst.data.focusHintText === '已经是第一张啦', 'hint=' + inst.data.focusHintText);
    }
    clearTimers(inst);

    // ---- 连续快速左滑（不等动画）也要每一次都生效 ----
    resetStorage();
    const fast = newInst();
    const fast0 = fast.data.cards[0].id;
    const seen = [fast0];
    for (let n = 0; n < 3; n++) {
        gesture(fast, LEFT);
        await sleep(70);
        seen.push(fast.data.cards[0].id);
    }
    await sleep(420);
    ok('连续快速左滑 3 次每次都换了卡',
        seen[0] !== seen[1] && seen[1] !== seen[2] && seen[2] !== seen[3],
        seen.join(' → '));
    ok('连续快速左滑 3 次次数正好扣 3', store.getSwapsLeft() === 0, 'left=' + store.getSwapsLeft());
    ok('连续快速左滑后浮层卡面与数据一致',
        fast.data.focus && fast.data.focus.name === fast.data.cards[0].name);
    clearTimers(fast);

    console.log('\n=== 汇总：' + pass + ' PASS / ' + fail + ' FAIL ===');
    process.exit(fail ? 1 : 0);
})();
