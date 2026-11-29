#!/usr/bin/env node
/* 回归脚本：划走一张之后浮层不再消失 —— 浮层留在原地接下一张，牌面划完才收起
   跑法：node scripts/regress-focus-chain.js
   数据层用真的 utils/store.js（wx storage 内存版），手势层用真的 pages/index/index.js
   走真实时序 onTouchStart → 多帧 onTouchMove → onTouchEnd。

   反馈原文：「点击，然后滑动之后的交互…是不是可以在浮层上去解决。就是不要滑完之后浮层消失」。
   旧行为：onTouchEnd 的竖滑分支先 onFocusExit() 再 _commit() ⇒ 划一张浮层就没了，
   想连划必须再点一次卡片。现在：旧卡当场从浮层里滑出去，焦点交给下一张；
   没有下一张才收起浮层。
   额外钉住两件容易翻车的事：
     A. 手势抢跑：上一张刚划走、焦点还没挪过去时，第一下必须落到下一张上（不能被丢掉）。
     B. 次数用尽：浮层不收起、卡片复位、给提示，而不是把浮层关掉或留下半悬空的卡。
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
// 翻面走法存根固定返回 'flip-in'（真实 motion 不在这里测）。
// resetStorage 顺手把「首次划卡翻面慢一倍」的引导标记置上：这条引导会让翻面时长 ×2，
// 本脚本只测「翻完→飞出→交接」的时序，不能让它把等待时间抖成两倍。
function resetStorage() {
    Object.keys(mem).forEach((k) => delete mem[k]);
    mem.lc_first_swipe = true;
}

const store = require(path.join(LC, 'utils/store.js'));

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
    const toasts = [];
    const sandbox = {
        require: (p) => (Object.prototype.hasOwnProperty.call(stubs, p) ? stubs[p] : {}),
        Page: (c) => { cfg = c; },
        getApp: () => ({ globalData: {} }),
        wx: {
            getStorageSync: global.wx.getStorageSync,
            setStorageSync: global.wx.setStorageSync,
            getWindowInfo: global.wx.getWindowInfo,
            getSystemInfoSync: global.wx.getSystemInfoSync,
            showToast: (o) => toasts.push(o && o.title)
        },
        console, Date, Math, JSON, Object, Array, String, Number, Boolean,
        setTimeout, clearTimeout, setInterval, clearInterval
    };
    vm.runInNewContext(fs.readFileSync(INDEX_JS, 'utf8'), sandbox, { filename: INDEX_JS });
    cfg.__toasts = toasts;
    return cfg;
}

/* 连击奖励卡由 store.checkCombo() 随机加进来（第 3 张同向之后），
   会让「牌面划完 = 3 张」这类断言不稳；确定性用例把它钉成 null，
   连击真实发生的场景单独放在 [G] 里验不变量。 */
const storeNoCombo = Object.assign({}, store, { checkCombo: () => null });
const page = loadPage(storeNoCombo);
ok('index.js 载入并注册 Page', !!page && typeof page._focusNext === 'function');

function newInst(cfg) {
    const inst = Object.assign({}, cfg);
    const today = store.drawToday();
    inst.data = {
        focusIndex: 0,
        focus: null,
        focusStyle: '',
        focusHint: '',
        focusHintText: '',
        cards: today.map((c) => inst._buildCard(c, { visible: true })),
        swipesLeft: store.getSwipesLeft(),
        summaryAutoplay: true,
        showOnboard: false,
        blindModal: { show: false }
    };
    inst.data.focus = inst._focusOf(inst.data.cards[0]);
    inst.data.focusStyle = inst._restStyle();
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
function gesture(inst, moves, zone) {
    const x0 = 200;
    const y0 = 200;
    inst.onTouchStart({ touches: [{ clientX: x0, clientY: y0 }], target: { dataset: { zone: zone || '' } } });
    for (let i = 0; i < moves.length; i++) {
        inst.onTouchMove({ touches: [{ clientX: x0 + moves[i][0], clientY: y0 + moves[i][1] }] });
    }
    const last = moves[moves.length - 1];
    inst.onTouchEnd({ changedTouches: [{ clientX: x0 + last[0], clientY: y0 + last[1] }] });
}
const UP = [[0, -30], [0, -60], [0, -90]];
const DOWN = [[0, 30], [0, 60], [0, 90]];

(async function () {
    console.log('\n[A] 上滑划走一张：浮层不消失，焦点自己接到下一张');
    resetStorage();
    const inst = newInst(page);
    const total = inst.data.cards.length;
    ok('牌面有多张可划（默认 3 张）', total >= 2, 'total=' + total);
    {
        const focusBefore = inst.data.focusIndex;
        gesture(inst, UP);
        await sleep(60);
        ok('划走一张后浮层仍然开着', inst.data.focusIndex >= 0, 'focusIndex=' + inst.data.focusIndex);
        ok('被划走的那张锁住了（不会再被当焦点）', inst.data.cards[focusBefore].locked === true);
        // 2026-11-12：翻面搬到浮层上（以前做在浮层下面那张列表卡上，被遮罩盖着看不见）
        ok('浮层这张当场开始翻面（focusFlipClass 已挂到浮层卡上）',
            /^flip-/.test(String(inst.data.focusFlipClass)) && inst.data.focusFlipped === true,
            'class=' + inst.data.focusFlipClass + ' flipped=' + inst.data.focusFlipped);
        ok('翻面这一拍还没飞出去（翻完才飞）',
            String(inst.data.focusStyle).indexOf('opacity:0') !== 0,
            'focusStyle=' + inst.data.focusStyle);
        await sleep(560);
        ok('翻完才飞出浮层（这时才是透明度 0 的位移态）',
            String(inst.data.focusStyle).indexOf('opacity:0') === 0,
            'focusStyle=' + inst.data.focusStyle);
        await sleep(420);
        ok('焦点自己接到了下一张', inst.data.focusIndex === 1, 'focusIndex=' + inst.data.focusIndex);
        ok('新焦点是正面朝上的（翻面状态清干净了）',
            inst.data.focusFlipped === false && inst.data.focusFlipClass === '',
            'flipped=' + inst.data.focusFlipped + ' class=' + inst.data.focusFlipClass);
        ok('浮层显示的卡面与焦点卡一致',
            inst.data.focus && inst.data.focus.name === inst.data.cards[1].name,
            'focus=' + (inst.data.focus && inst.data.focus.name) + ' / card=' + inst.data.cards[1].name);
        ok('划走的记录真的写进去了', store.getDesk().length === 1, 'up 记录=' + store.getDesk().length);
    }

    console.log('\n[B] 下滑划走一张：同样接下一张，被划走那张不会变成新焦点');
    {
        const idxBefore = inst.data.focusIndex;
        gesture(inst, DOWN);
        await sleep(60);
        ok('下滑后浮层仍然开着', inst.data.focusIndex >= 0);
        ok('下滑同样在浮层上翻面（不看方向、都翻）',
            /^flip-/.test(String(inst.data.focusFlipClass)));
        await sleep(1000);
        ok('焦点挪到了下一张，且不是刚划走的那张',
            inst.data.focusIndex >= 0 && inst.data.focusIndex !== idxBefore,
            '前=' + idxBefore + ' 后=' + inst.data.focusIndex);
        await sleep(320);
        ok('刚划走的那张已标记 gone（下滑 = 收起这张）', inst.data.cards[idxBefore].gone === true,
            'gone=' + inst.data.cards[idxBefore].gone);
    }

    console.log('\n[C] 一直划到最后一张：牌面划完才收起浮层');
    {
        let guard = 0;
        while (inst.data.focusIndex >= 0 && guard < 6) {
            gesture(inst, UP);
            await sleep(1100); // 翻面(~500) + 飞出 + 交接，见 _commit 的 FLIP_MS
            guard++;
        }
        ok('牌面划完后浮层收起', inst.data.focusIndex === -1, 'focusIndex=' + inst.data.focusIndex);
        ok('所有卡都已划走', inst.data.cards.every((c) => c.locked || c.gone),
            'state=' + inst.data.cards.map((c) => (c.gone ? 'gone' : (c.locked ? 'locked' : 'open'))).join(','));
    }
    clearTimers(inst);

    console.log('\n[D] 手势抢跑：上一张刚飞出去就接着划，第二下不能被丢掉');
    resetStorage();
    const fast = newInst(page);
    {
        gesture(fast, UP);
        await sleep(40); // 焦点还没被 _focusNext 挪到下一张
        gesture(fast, UP);
        await sleep(420);
        ok('连着两下都快划也在第二张上生效（不是只划走一张）',
            fast.data.cards[0].locked === true && fast.data.cards[1].locked === true,
            'locked=' + fast.data.cards.map((c) => !!c.locked).join(','));
        ok('两下之后浮层还开着（还有第三张）', fast.data.focusIndex >= 0, 'focusIndex=' + fast.data.focusIndex);
        ok('第二下没有落到已被划走的第一张上', fast.data.focusIndex !== 0);
    }
    clearTimers(fast);

    console.log('\n[E] 次数用尽：浮层不收起、卡片复位、给一句提示');
    resetStorage();
    const blocked = Object.assign({}, store, { canSwipe: () => false, checkCombo: () => null });
    const cfgBlocked = loadPage(blocked);
    const lim = newInst(cfgBlocked);
    {
        const toasts0 = cfgBlocked.__toasts.length;
        gesture(lim, UP);
        await sleep(80);
        ok('次数用尽时浮层不收起（不用重新点卡片）', lim.data.focusIndex === 0, 'focusIndex=' + lim.data.focusIndex);
        ok('卡片复位到原样（不半悬空）', lim.data.focusStyle === lim._restStyle(), 'focusStyle=' + lim.data.focusStyle);
        ok('这张没有被锁住，还能继续划下方', lim.data.cards[0].locked !== true);
        ok('给了提示（不静默）', cfgBlocked.__toasts.length === toasts0 + 1,
            'toast=' + JSON.stringify(cfgBlocked.__toasts));
    }
    clearTimers(lim);

    console.log('\n[F] 关闭浮层的既有方式没被破坏');
    resetStorage();
    const mask = newInst(page);
    {
        gesture(mask, [[5, 3]], 'mask'); // 点空白遮罩（位移远小于阈值）
        await sleep(60);
        ok('点空白遮罩仍然收起浮层', mask.data.focusIndex === -1, 'focusIndex=' + mask.data.focusIndex);
    }
    clearTimers(mask);

    console.log('\n[G] 连击奖励卡 / 「多了一张」弹框机制已下线（2026-11-12 用户要求）');
    resetStorage();
    let comboCalled = 0;
    // 故意给一个「能发奖励卡」的 checkCombo：页面如果还在调它，这里就会被点到
    const storeSpy = Object.assign({}, store, {
        checkCombo: () => {
            comboCalled++;
            return { id: 'bonus_1', name: '奖励卡', front: '奖', back: '背', category: 'extra', motion: 'standard' };
        }
    });
    const cfgSpy = loadPage(storeSpy);
    const gb = newInst(cfgSpy);
    {
        const before = gb.data.cards.length;
        let guard = 0;
        while (gb.data.focusIndex >= 0 && guard < 8) {
            gesture(gb, UP);
            await sleep(1100);
            guard++;
        }
        await sleep(600);
        ok('划卡不再调用连击奖励（checkCombo 一次都没被点到）', comboCalled === 0, '调用=' + comboCalled);
        ok('牌面卡数没有凭空多出来（不再白送一张）', gb.data.cards.length === before,
            '前=' + before + ' 后=' + gb.data.cards.length);
        ok('页面已经没有「多了一张」浮框的状态', gb.data.showCombo === undefined
            && gb.data.comboLeaving === undefined && gb.data.comboCard === undefined);
        ok('弹框回调也一并下线了', typeof gb.onComboClose === 'undefined'
            && typeof gb._closeCombo === 'undefined');
        ok('整轮划完浮层照常收起，没有死焦点',
            gb.data.focusIndex === -1
            || (!!gb.data.cards[gb.data.focusIndex] && !gb.data.cards[gb.data.focusIndex].gone),
            'focusIndex=' + gb.data.focusIndex);
    }
    clearTimers(gb);

    console.log('\n=== 汇总：' + pass + ' PASS / ' + fail + ' FAIL ===');
    process.exit(fail ? 1 : 0);
})();
