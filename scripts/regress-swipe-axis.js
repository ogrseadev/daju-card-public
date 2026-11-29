#!/usr/bin/env node
/* 回归脚本：首页浮层「左右滑有时不生效」两处根因
   跑法：node scripts/regress-swipe-axis.js
   纯 Node mock 微信小程序环境（wx / Page / require），不启动开发者工具。

   与 scripts/regress-focus-flip.js 的区别：那个脚本的 gesture() 直接把
   _touch.axis 预设成 'x'/'y'，绕过了 onTouchMove 的方向判定；本脚本走
   真实时序 onTouchStart → onTouchMove(多帧) → onTouchEnd，钉住：

   A. 方向判定的「决断」规则
      横滑起手常带几像素垂直位移。旧逻辑在首个越过 AXIS_LOCK(12px) 的帧就
      把 axis 锁成 y，之后 70px 的横滑按「垂直」判定，dist=|dy|=15 < 55 →
      安静弹回、零提示 ⇒ 用户感知为「左右滑有时不生效」。
      新逻辑：主轴 ≥ AXIS_DECIDE(28) 且 ≥ 副轴 1.4 倍才算决断，决断前每帧
      可改判；touchend 时若从未决断，按最终位移主轴判。
   B. 换牌次数用尽（每天 MAX_SWAPS=3）：store.swapCard 返回 null 时 _swap
      静默弹回，不 toast 不 hint ⇒ 第 4 次之后整天都是「没反应」。
*/

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const INDEX_JS = path.join(ROOT, 'life-cards/pages/index/index.js');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
    if (cond) { pass++; console.log('  PASS ' + name); }
    else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
}

function loadConfig(opts) {
    opts = opts || {};
    let config = null;
    const toasts = [];
    const store = {
        canSwipe: () => true,
        markCard: () => {},
        getSwipesLeft: () => 3,
        getSwapsLeft: () => (opts.swapsLeft === undefined ? 3 : opts.swapsLeft),
        checkCombo: () => null,
        alignRecords: () => {},
        drawToday: () => [],
        getProfile: () => ({}),
        getTodaySwiped: () => [],
        // null = 换牌次数用尽 / 没有可换的卡
        swapCard: (id) => (opts.noSwap
            ? null
            : { id: id + '-new', name: '新卡', front: '新说法', back: '背', category: 'extra' }),
        // 右滑 = 回到上一张（目录里没历史时返回 null）
        undoSwap: (id) => (opts.noUndo
            ? null
            : { id: id + '-back', name: '上一张卡', front: '上一张', back: '背', category: 'extra' })
    };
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
    const sandbox = {
        require: (p) => (Object.prototype.hasOwnProperty.call(stubs, p) ? stubs[p] : {}),
        Page: (cfg) => { config = cfg; },
        getApp: () => ({ globalData: {} }),
        wx: {
            getStorageSync: () => '',
            setStorageSync: () => {},
            getWindowInfo: () => ({ windowWidth: 390, pixelRatio: 3 }),
            getSystemInfoSync: () => ({ windowWidth: 390, pixelRatio: 3 }),
            showToast: (o) => toasts.push(o && o.title),
            createSelectorQuery: () => ({ select: () => ({ boundingClientRect: () => ({ exec: () => {} }) }) })
        },
        console, Date, Math, JSON, Object, Array, String, Number, Boolean,
        setTimeout, clearTimeout, setInterval, clearInterval
    };
    vm.runInNewContext(fs.readFileSync(INDEX_JS, 'utf8'), sandbox, { filename: INDEX_JS });
    config.__toasts = toasts;
    config.__store = store;
    return config;
}

const cfg = loadConfig();
ok('index.js 能在 mock 环境中载入且注册 Page', !!cfg && typeof cfg.onTouchMove === 'function');

function newInst(config) {
    const inst = Object.assign({}, config);
    inst.data = {
        focusIndex: 0,
        focus: { name: '测试卡', art: '', front: '', category: 'extra' },
        cards: [{ id: 'c1', name: '测试卡', front: 'x', locked: false, gone: false, motion: 'standard', style: '' }],
        focusStyle: '', focusHint: '', focusHintText: '',
        swipesLeft: 3, summaryAutoplay: true
    };
    inst._log = [];
    inst._touch = null;
    inst._pageScrolling = false;
    inst._swapToken = 0;
    inst._swapping = false;
    inst._timers = [];
    inst._ratio = 750 / 390;
    inst._lastFlip = null;
    inst.setData = function (patch) {
        Object.keys(patch).forEach((k) => {
            const whole = k.match(/^cards\[(\d+)\]$/);
            if (whole) {
                this.data.cards[+whole[1]] = patch[k];
                return;
            }
            const m = k.match(/^cards\[(\d+)\]\.(.+)$/);
            if (m) {
                if (!this.data.cards[+m[1]]) this.data.cards[+m[1]] = {};
                this.data.cards[+m[1]][m[2]] = patch[k];
            } else {
                this.data[k] = patch[k];
            }
        });
    };
    inst._applyTop = () => {};
    inst._refreshSummary = () => {};
    // 真实 _later（浮层换牌动画依赖它），但测试结束统一清掉，避免拖住进程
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

/* 真实时序：起点 → N 帧 move → end。moves 为 [[dx,dy], ...] */
function realGesture(inst, moves) {
    const x0 = 100;
    const y0 = 100;
    inst._log = [];
    inst.onTouchStart({ touches: [{ clientX: x0, clientY: y0 }], target: { dataset: {} } });
    for (let i = 0; i < moves.length; i++) {
        inst.onTouchMove({ touches: [{ clientX: x0 + moves[i][0], clientY: y0 + moves[i][1] }] });
    }
    const last = moves.length ? moves[moves.length - 1] : [0, 0];
    inst.onTouchEnd({ changedTouches: [{ clientX: x0 + last[0], clientY: y0 + last[1] }] });
    return inst._log.slice();
}

function swapped(inst) {
    return inst.data.cards[0].id === 'c1-new';
}
/* 右滑 = 回到上一张（2026-11-12 起左右滑语义不同，断言要分开看） */
function backed(inst) {
    return inst.data.cards[0].id === 'c1-back';
}
function committed(inst) {
    const l = inst._log || [];
    return l.filter((x) => String(x).indexOf('commit:') === 0);
}

/* _commit 用真实实现会写 store / 跑动画，这里只记录语义，避免依赖过多 */
function stubCommit(inst) {
    inst._commit = (i, g) => inst._log.push('commit:' + g);
    inst.onFocusExit = function () { inst._log.push('exit'); this.data.focusIndex = -1; };
}

console.log('\n[A] 横滑起手带垂直位移（旧逻辑被锁成 y 后整条手势作废）');
{
    const a = newInst(cfg);
    stubCommit(a);
    realGesture(a, [[8, 13], [30, 20], [70, 15]]);
    ok('横滑 70px（右滑）回到上一张', backed(a), '实际 ' + JSON.stringify(a._log) + ' axis=' + (a._touch && a._touch.axis));
    clearTimers(a);
}
{
    const a = newInst(cfg);
    stubCommit(a);
    realGesture(a, [[-8, 13], [-30, 20], [-70, 15]]);
    ok('反向横滑 70px（左滑）换一张', swapped(a), JSON.stringify(a._log));
    clearTimers(a);
}
{
    const a = newInst(cfg);
    stubCommit(a);
    realGesture(a, [[13, 3], [70, 10]]);
    ok('对照：起手就水平的横滑（右滑）照常回到上一张', backed(a), JSON.stringify(a._log));
    clearTimers(a);
}
{
    // 想上滑「做了」，起手偏水平 → 旧逻辑锁成 x，90px 的上滑被当成换牌/弹回
    const a = newInst(cfg);
    stubCommit(a);
    realGesture(a, [[13, -8], [20, -40], [20, -90]]);
    ok('起手偏水平的上滑 90px 仍判为「做了」', committed(a).indexOf('commit:up') >= 0, JSON.stringify(a._log));
    clearTimers(a);
}
{
    const a = newInst(cfg);
    stubCommit(a);
    realGesture(a, [[20, -13], [30, -40], [20, -90]]);
    ok('起手偏水平的上滑（副轴一度领先）仍判为「做了」', committed(a).indexOf('commit:up') >= 0, JSON.stringify(a._log));
    clearTimers(a);
}
{
    const a = newInst(cfg);
    stubCommit(a);
    realGesture(a, [[10, 40], [40, 90]]);
    ok('明显下划 90px 判为「今天不做」', committed(a).indexOf('commit:down') >= 0, JSON.stringify(a._log));
    clearTimers(a);
}

console.log('\n[B] 方向判定：决断前可改判、决断后不再乱改');
{
    const a = newInst(cfg);
    a.onTouchStart({ touches: [{ clientX: 0, clientY: 0 }], target: { dataset: {} } });
    a.onTouchMove({ touches: [{ clientX: 8, clientY: 13 }] });
    const early = a._touch.axis;
    ok('位移 15px 时只是临时方向，未决断', early === 'y' && !a._touch.axisFrozen);
    a.onTouchMove({ touches: [{ clientX: 30, clientY: 20 }] });
    ok('位移变大后改判为 x 并决断', a._touch.axis === 'x' && a._touch.axisFrozen === true);
    a.onTouchMove({ touches: [{ clientX: 34, clientY: 46 }] });
    ok('决断后不再被后续抖动改判', a._touch.axis === 'x', 'axis=' + a._touch.axis);
    a._touch = null;
}

console.log('\n[C] 短横滑（门槛以下）按设计弹回');
{
    const a = newInst(cfg);
    stubCommit(a);
    realGesture(a, [[13, 3], [30, 6]]);
    ok('30px 不换牌', !swapped(a), JSON.stringify(a._log));
    ok('弹回并把浮层卡片样式复位（不留半路状态）', a.data.focusStyle === a._restStyle(),
        'focusStyle=' + a.data.focusStyle);
    ok('弹回时清掉方向提示', a.data.focusHint === '' && a.data.focusHintText === '');
    clearTimers(a);
}

console.log('\n[D] 换牌次数用尽 / 没有可换的卡时的反馈');
{
    const cfgNoSwap = loadConfig({ noSwap: true, swapsLeft: 0 });
    const a = newInst(cfgNoSwap);
    stubCommit(a);
    realGesture(a, [[-13, 3], [-70, 10]]);
    ok('换牌失败时卡片回到原位（不半悬空）', a.data.focusStyle === a._restStyle());
    ok('换牌次数用尽时给出可见提示，不再静默',
        a.data.focusHint === 'swap' && a.data.focusHintText === '今天换卡用完啦',
        'hint=' + a.data.focusHint + ' / ' + a.data.focusHintText);
    ok('提示走卡片上已有提示位，不弹窗（不打搅）', cfgNoSwap.__toasts.length === 0,
        'toast=' + JSON.stringify(cfgNoSwap.__toasts));

    /* 另起一个实例，保留定时器，验证 1.8s 后提示自己收掉 */
    const b = newInst(cfgNoSwap);
    stubCommit(b);
    realGesture(b, [[-13, 3], [-70, 10]]);
    setTimeout(() => {
        ok('提示 1.8s 后自动收起（不挂在浮层上）', b.data.focusHint === '' && b.data.focusHintText === '',
            'hint=' + b.data.focusHint + ' / ' + b.data.focusHintText);
    }, 1900);

    clearTimers(a);
}

console.log('\n[E] 源码级：不再有「首次越过 12px 就永久锁轴」的写法');
{
    const src = fs.readFileSync(INDEX_JS, 'utf8');
    ok('onTouchMove 有决断/改判逻辑（axisFrozen + AXIS_DECIDE）',
        src.indexOf('axisFrozen') >= 0 && src.indexOf('AXIS_DECIDE') >= 0);
    ok('touchend 在未决断时按最终位移主轴判',
        /!\s*t\.axis\s*\|\|\s*!\s*t\.axisFrozen/.test(src));
}

/* 等 [D] 那条 1.8s 的提示收起断言跑完再汇总（整脚本约 2s） */
setTimeout(() => {
    console.log('\n结果：' + pass + ' PASS / ' + fail + ' FAIL');
    process.exit(fail === 0 ? 0 : 1);
}, 2050);
