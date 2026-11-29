#!/usr/bin/env node
/* 回归脚本：首页浮层「点空白收起」+ 划卡「翻面走法随机」
   跑法：node scripts/regress-focus-flip.js
   纯 Node mock 微信小程序环境（wx / Page / require），不启动开发者工具。

   背景：2026-11-12 修「点空白浮层不收起」时，收起判定加在 onTouchEnd 的
   「没划到位」分支里。这里把四向手势逐条钉住，确保兜底判定没有吃掉任何
   一次有效滑动，也没有让「点卡片」误收起浮层。 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const INDEX_JS = path.join(ROOT, 'life-cards/pages/index/index.js');
const MOTION_JS = path.join(ROOT, 'life-cards/utils/motion.js');
const motion = require(MOTION_JS);

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
    if (cond) { pass++; console.log('  PASS ' + name); }
    else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
}

/* ---------- 载入 Page 配置对象 ---------- */
function loadConfig() {
    let config = null;
    const store = {
        canSwipe: () => true,
        markCard: () => {},
        getSwipesLeft: () => 3,
        checkCombo: () => null,
        alignRecords: () => {},
        drawToday: () => [],
        getProfile: () => ({})
    };
    const stubs = {
        '../../utils/store.js': store,
        '../../utils/motion.js': motion,
        '../../utils/blind.js': {},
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
            getSystemInfoSync: () => ({ windowWidth: 375, pixelRatio: 2 }),
            createSelectorQuery: () => ({ select: () => ({ boundingClientRect: () => ({ exec: () => {} }) }) })
        },
        console, Date, Math, JSON, Object, Array, String, Number, Boolean,
        setTimeout, clearTimeout, setInterval, clearInterval
    };
    vm.runInNewContext(fs.readFileSync(INDEX_JS, 'utf8'), sandbox, { filename: INDEX_JS });
    return config;
}

const cfg = loadConfig();
ok('index.js 能在 mock 环境中载入且注册 Page', !!cfg && typeof cfg.onTouchEnd === 'function');

/* ---------- 构造可观测的 Page 实例 ---------- */
function newInst() {
    const inst = Object.assign({}, cfg);
    inst.data = {
        focusIndex: 0,
        focus: { name: '测试卡', art: '', front: '', category: 'extra' },
        cards: [{ id: 'c1', name: '测试卡', locked: false, gone: false, motion: 'standard', style: '' }],
        focusStyle: '', focusHint: '', focusHintText: '',
        swipesLeft: 3
    };
    inst._log = [];
    inst._swapToken = 0;
    inst._swapping = false;
    inst.setData = function (patch) {
        Object.keys(patch).forEach((k) => {
            const m = k.match(/^cards\[(\d+)\]\.(.+)$/);
            if (m) {
                if (!this.data.cards[+m[1]]) this.data.cards[+m[1]] = {};
                this.data.cards[+m[1]][m[2]] = patch[k];
            } else {
                this.data[k] = patch[k];
            }
        });
    };
    inst._restStyle = () => '';
    inst._offsetAwareStyle = () => '';
    inst._clearHint = () => inst._log.push('clearHint');
    inst._swap = () => inst._log.push('swap');
    inst._commit = (i, g) => inst._log.push('commit:' + g);
    inst._applyTop = () => {};
    inst._refreshSummary = () => {};
    const origExit = inst.onFocusExit;
    inst.onFocusExit = function () { inst._log.push('exit'); return origExit.call(inst); };
    return inst;
}

/* 模拟一次手指：起点 zone（mask=空白遮罩 / ''=卡片），位移 dx/dy，
   axis 模拟 onTouchMove 已经判出的方向。 */
function gesture(inst, zone, dx, dy, axis) {
    inst.onTouchStart({
        touches: [{ clientX: 100, clientY: 100 }],
        target: { dataset: zone ? { zone: zone } : {} }
    });
    if (axis && inst._touch) inst._touch.axis = axis;
    inst.onTouchEnd({ changedTouches: [{ clientX: 100 + dx, clientY: 100 + dy }] });
    return inst._log.slice();
}

console.log('\n[1] 点空白收起（本轮修复）');
{
    const a = newInst();
    gesture(a, 'mask', 0, 0);
    ok('点空白（零位移）收起浮层', a.data.focusIndex === -1 && a._log.includes('exit'), JSON.stringify(a._log));
}
{
    const a = newInst();
    gesture(a, 'mask', 9, 3);
    ok('真机轻点带 9px 微位移（tap 不派发）仍收起', a.data.focusIndex === -1 && a._log.includes('exit'), JSON.stringify(a._log));
}
{
    const a = newInst();
    gesture(a, 'mask', -7, -6);
    ok('反方向微位移同样收起', a.data.focusIndex === -1);
}

console.log('\n[2] 不破坏既有四向手势（防回归）');
{
    const a = newInst();
    const log = gesture(a, '', 0, 0);
    ok('点卡片本身不收起浮层（弹回保留）', a.data.focusIndex === 0 && !log.includes('exit'), JSON.stringify(log));
}
{
    const a = newInst();
    const log = gesture(a, 'mask', 80, 0, 'x');
    ok('空白区起手左/右滑 → 换一张，浮层保持', log.includes('swap') && !log.includes('exit') && a.data.focusIndex === 0, JSON.stringify(log));
}
{
    const a = newInst();
    const log = gesture(a, 'mask', -80, 0, 'x');
    ok('空白区起手反向横滑 → 换一张，浮层保持', log.includes('swap') && !log.includes('exit'));
}
{
    const a = newInst();
    const log = gesture(a, 'mask', 0, -90, 'y');
    ok('空白区起手上滑 → 划走卡片，浮层不再一划就收起', log.includes('commit:up') && !log.includes('exit') && a.data.focusIndex >= 0, JSON.stringify(log));
}
{
    const a = newInst();
    const log = gesture(a, 'mask', 0, 90, 'y');
    ok('空白区起手下滑 → 今天不做，浮层同样保留', log.includes('commit:down') && !log.includes('exit') && a.data.focusIndex >= 0, JSON.stringify(log));
}
{
    const a = newInst();
    const log = gesture(a, 'mask', 20, 0);
    ok('空白区 20px 未达阈值的滑动 → 仍走弹回，不误收起', a.data.focusIndex === 0 && log.includes('clearHint') && !log.includes('exit'), JSON.stringify(log));
}
{
    const a = newInst();
    a.onTouchStart({ touches: [{ clientX: 100, clientY: 100 }], target: { dataset: { zone: 'mask' } } });
    a._touch = null; // 模拟 longpress 已先行收起
    let threw = false;
    try { a.onTouchEnd({ changedTouches: [{ clientX: 100, clientY: 100 }] }); } catch (e) { threw = true; }
    ok('长按空白后补发的 touchend 不报错、不重复收起', !threw && !a._log.includes('exit'));
}
{
    const a = newInst();
    a.data.cards[0].locked = true;
    let threw = false;
    try { gesture(a, 'mask', 0, 0); } catch (e) { threw = true; }
    ok('卡片已锁时点空白不抛异常', !threw);
}

console.log('\n[3] 翻面走法随机化');
{
    const all = motion.FLIP_VARIANTS;
    ok('变体池为 5 种且都有对应 class', Array.isArray(all) && all.length === 5, JSON.stringify(all));
    const seen = {};
    let prev = null;
    let adjacentSame = 0;
    let outOfRange = 0;
    for (let i = 0; i < 2000; i++) {
        const v = motion.pickFlip(prev);
        if (all.indexOf(v) < 0) outOfRange++;
        if (v === prev) adjacentSame++;
        seen[v] = (seen[v] || 0) + 1;
        prev = v;
    }
    ok('2000 次取值全部落在变体池内', outOfRange === 0);
    ok('连续两张翻面走法不重复', adjacentSame === 0, '重复 ' + adjacentSame + ' 次');
    ok('5 种走法都被抽到（随机而非固定）', Object.keys(seen).length === 5, JSON.stringify(seen));
}
{
    const src = fs.readFileSync(INDEX_JS, 'utf8');
    const wxml = fs.readFileSync(path.join(ROOT, 'life-cards/pages/index/index.wxml'), 'utf8');
    // 契约变了（2026-11-12）：翻面从「浮层下面那张列表卡」搬到浮层自己身上。
    // 原因：列表卡被全屏遮罩盖着，翻面用户根本看不见。
    ok('_commit 翻面时调用 pickFlip 并写进浮层的 focusFlipClass',
        src.includes('motion.pickFlip(this._lastFlip)')
        && src.includes("focusFlipClass: 'flip-' + variant")
        && src.includes('focusFlipped: true'));
    ok('列表卡不再翻面（不再写 cards[i].flipClass / flipped）',
        !src.includes("back['cards[' + i + '].flipClass']")
        && !src.includes("back['cards[' + i + '].flipped'] = true;"));
    ok('首次慢一倍覆盖的是浮层的 animation-duration',
        src.includes("'animation-duration:' + flipMs + 'ms;'"));
    ok('WXML 浮层卡已绑定 focusFlipClass / focusFlipped',
        wxml.includes('{{focusFlipClass}}') && wxml.includes("focusFlipped ? 'is-flipped'"));
    ok('浮层卡有了卡背面（.card-face.card-back + 卡背文案 + 已划印章）',
        wxml.includes('card-face card-back')
        && wxml.includes('{{focus.cardBack}}')
        && /<view class="seal">已划<\/view>/.test(wxml));
    ok('_buildCard 仍有 flipClass 初值（列表态复位兼容）', src.includes("flipClass: '',"));
}
{
    const wxss = fs.readFileSync(path.join(ROOT, 'life-cards/pages/index/flip-variants.wxss'), 'utf8');
    const variants = motion.FLIP_VARIANTS;
    let allTerminalOk = true;
    variants.forEach((v) => {
        if (!wxss.includes('.card-inner.flip-' + v)) allTerminalOk = false;
        const re = new RegExp('@keyframes flip-' + v + '\\s*\\{([\\s\\S]*?)\\n\\}');
        const m = wxss.match(re);
        if (!m || !/100%\s*\{\s*transform:\s*rotateY\(180deg\);\s*\}/.test(m[1])) allTerminalOk = false;
    });
    ok('5 个 keyframes 终态都是 rotateY(180deg)（卡背文字不倒置）', allTerminalOk);
    ok('声明了 prefers-reduced-motion 降级', wxss.includes('prefers-reduced-motion: reduce'));
    const idxWxss = fs.readFileSync(path.join(ROOT, 'life-cards/pages/index/index.wxss'), 'utf8');
    ok('index.wxss 已 @import 独立动画文件', idxWxss.includes('@import "flip-variants.wxss";'));
}

console.log('\n结果: ' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
