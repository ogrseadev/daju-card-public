// 大橘卡片 · 首页日历「宜 / 不宜」固定单行回归
//
// 用法：node scripts/regress-almanac-nowrap.js   （在仓库根目录跑）
//
// 2026-11-12 反馈：「宜和不宜这两组信息不要换行，有时长度过长会换行，
//   比如切到非今天、『不宜』行右侧多出『回到今天』按钮时」。
// 根因：.al-tags 是 flex-wrap:wrap；flex 子项默认 min-width:auto 不会收缩，
//   第二个胶囊就被挤到第二行。
//
// 这一条脚本要守住两件事：
//   1) 样式层：不许回到 wrap，必须有 min-width:0 + ellipsis 兜底；
//   2) 内容层：不许靠「删字 / 少渲染一条」来假装不换行 —— 每天仍是
//      2 条宜 + 2 条不宜，且与工程排期逐字一致。
// 沿用上轮复盘的硬规矩：B 段用 DOM stub 真跑浏览器原型、读渲染文字。

'use strict';
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const almanac = require(path.join(ROOT, 'life-cards/utils/almanac.js'));
const plan = require(path.join(ROOT, 'life-cards/utils/almanac-plan.js'));

const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const wxss = read('life-cards/pages/index/index.wxss');
const solarWxss = read('life-cards/pages/index/solar-term.wxss');
const wxml = read('life-cards/pages/index/index.wxml');
const html = read('scripts/fixtures/almanac-prototype.html');

function rule(css, selector) {
    const m = css.match(new RegExp('(?:^|\\n)\\s*' + selector.replace('.', '\\.') + '\\s*\\{([^}]*)\\}', 'm'));
    return m ? m[1] : '';
}
const has = (body, decl) => body.replace(/\s+/g, ' ').indexOf(decl) >= 0;

let pass = 0, fail = 0;
function check(name, fn) {
    try { fn(); console.log('  PASS  ' + name); pass++; }
    catch (e) { console.log('  FAIL  ' + name + ' → ' + e.message); fail++; }
}

// ---------------------------------------------------------------- A 段
console.log('\n=== A 段 · 工程样式约束（禁止折行）===');

const tagsBox = rule(wxss, '.al-tags');
const tagPill = rule(wxss, '.al-tag');

check('工程 .al-tags：flex-wrap:nowrap（不是 wrap）', () => {
    assert.ok(tagsBox, '找不到 .al-tags 规则');
    assert.ok(has(tagsBox, 'flex-wrap: nowrap'), '未设 nowrap');
    assert.ok(!has(tagsBox, 'flex-wrap: wrap'), '仍允许 wrap');
});

check('工程 .al-tags：min-width:0 + overflow:hidden（允许收缩、裁掉溢出）', () => {
    assert.ok(has(tagsBox, 'min-width: 0'), '缺 min-width:0，flex 子项不会收缩');
    assert.ok(has(tagsBox, 'overflow: hidden'), '缺 overflow:hidden');
    assert.ok(has(tagsBox, 'flex: 1'), '未占满剩余宽度');
});

check('工程 .al-tag：nowrap + ellipsis + min-width:0 + 可收缩', () => {
    assert.ok(tagPill, '找不到 .al-tag 规则');
    assert.ok(has(tagPill, 'white-space: nowrap'), '未设 white-space:nowrap');
    assert.ok(has(tagPill, 'text-overflow: ellipsis'), '未设省略号');
    assert.ok(has(tagPill, 'min-width: 0'), '缺 min-width:0，ellipsis 不生效');
    assert.ok(has(tagPill, 'overflow: hidden'), '缺 overflow:hidden');
    assert.ok(has(tagPill, 'flex: 0 1 auto'), '胶囊不可收缩');
});

check('工程 .al-tag：去掉折行用的 margin-bottom（两行高度恒定）', () => {
    const m = tagPill.match(/margin\s*:\s*([^;]+);/);
    assert.ok(m, '找不到 margin 声明');
    assert.ok(!/6rpx/.test(m[1]), '仍留着折行间距 6rpx：' + m[1]);
});

check('工程 WXML：胶囊是 <view>（不是 <text>），ellipsis 在 WebView 才稳', () => {
    assert.strictEqual((wxml.match(/<view class="al-tag[^"]*" wx:for=/g) || []).length, 2, '宜/不宜胶囊数不是 2');
    assert.strictEqual((wxml.match(/<text class="al-tag/g) || []).length, 0, '胶囊被改回 text');
});

check('工程 WXML：两行结构未变，「回到今天」仍只在不宜行右侧', () => {
    assert.strictEqual((wxml.match(/class="al-row"/g) || []).length, 2);
    assert.strictEqual((wxml.match(/class="al-tags"/g) || []).length, 2);
    assert.strictEqual((wxml.match(/class="al-back"/g) || []).length, 1);
    const bu = wxml.indexOf('al-key-bu');
    const back = wxml.indexOf('class="al-back"');
    assert.ok(bu >= 0 && back > bu, '回到今天不在不宜行');
});

check('工程 solar-term.wxss：按钮高优先级规则不挤压折行', () => {
    assert.ok(/flex-shrink:\s*0/.test(solarWxss), '按钮可被压缩');
    assert.ok(/margin-top:\s*0/.test(solarWxss), '按钮仍带折行后的下移');
});

// ---------------------------------------------------------------- B 段
console.log('\n=== B 段 · 原型样式 + DOM stub 真跑（内容不许被删）===');

check('原型 CSS 与工程同口径：nowrap / min-width:0 / ellipsis', () => {
    const protoTags = rule(html, '.al-tags');
    const protoPill = rule(html, '.al-tag');
    assert.ok(protoTags && protoPill, '原型找不到对应规则');
    assert.ok(/flex-wrap:\s*nowrap/.test(protoTags) && !/flex-wrap:\s*wrap/.test(protoTags), '原型仍允许 wrap');
    assert.ok(/min-width:\s*0/.test(protoTags), '原型容器缺 min-width:0');
    assert.ok(/white-space:\s*nowrap/.test(protoPill) && /text-overflow:\s*ellipsis/.test(protoPill), '原型缺省略号');
    assert.ok(/min-width:\s*0/.test(protoPill), '原型胶囊缺 min-width:0');
});

const m = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(m, '原型里找不到 script');
const script = m[1];

const RealDate = Date;
class MockDate extends RealDate {
    constructor(...a) {
        if (a.length === 0) super(2026, 10, 12, 12, 0, 0);
        else super(...a);
    }
    static now() { return new RealDate(2026, 10, 12, 12, 0, 0).getTime(); }
}
function makeEl() {
    return {
        _html: '', _text: '', className: '', value: '', style: {},
        get innerHTML() { return this._html; },
        set innerHTML(v) { this._html = String(v); },
        get textContent() { return this._text; },
        set textContent(v) { this._text = String(v); },
        addEventListener() {}, querySelectorAll() { return []; }, getAttribute() { return ''; }
    };
}
const els = {};
const document = { getElementById(id) { return els[id] || (els[id] = makeEl()); } };
const sandbox = { document, Date: MockDate, Intl, console, Math, JSON, Set, Array, Object, String, Number, RegExp };
vm.createContext(sandbox);

check('原型 script 完整执行，最长的一天入口已接上', () => {
    vm.runInContext(script, sandbox, { timeout: 10000 });
    assert.strictEqual(typeof sandbox.worstDay, 'function', '最长的一天入口未定义');
    assert.ok(els.alYi.innerHTML.indexOf('al-tag') >= 0, 'alYi 未渲染');
});

function tags(el) {
    return [...el.innerHTML.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map(x => x[1]);
}
function renderDay(iso) {
    sandbox.current = iso;
    sandbox.renderAll();
    return { yi: tags(els.alYi), bu: tags(els.alBu) };
}
function shiftIso(iso, n) {
    const d = new RealDate(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
}

check('逐日 191 天：屏幕上仍是 2 条宜 + 2 条不宜，且与工程排期逐字一致', () => {
    for (let off = plan.MIN_OFFSET; off <= plan.MAX_OFFSET; off++) {
        const iso = shiftIso(plan.ANCHOR, off);
        const v = renderDay(iso);
        const a = almanac.forDate(iso);
        assert.strictEqual(v.yi.length, 2, iso + ' 宜少渲染');
        assert.strictEqual(v.bu.length, 2, iso + ' 不宜少渲染');
        assert.deepStrictEqual(v.yi, a.yi.map(x => x.text), iso + ' 宜被截断或改写');
        assert.deepStrictEqual(v.bu, a.bu.map(x => x.text), iso + ' 不宜被截断或改写');
    }
});

check('切到非今天时「回到今天」出现，但不宜行仍是完整两条', () => {
    const iso = shiftIso(plan.ANCHOR, 1);
    const v = renderDay(iso);
    assert.notStrictEqual(els.alBack.style.display, 'none', '按钮没出现');
    assert.strictEqual(v.bu.length, 2, '按钮出现后不宜被删成一条');
    assert.deepStrictEqual(v.bu, almanac.forDate(iso).bu.map(x => x.text));
});

check('「最长的一天」跳到 191 天里总字数最大的那天，且内容完整', () => {
    const worst = sandbox.worstDay();
    let best = -1, bestIso = '';
    for (let off = plan.MIN_OFFSET; off <= plan.MAX_OFFSET; off++) {
        const iso = shiftIso(plan.ANCHOR, off);
        const a = almanac.forDate(iso);
        const n = (a.yi.map(x => x.text).join('') + a.bu.map(x => x.text).join('')).length;
        if (n > best) { best = n; bestIso = iso; }
    }
    assert.strictEqual(worst, bestIso, '最长的一天算错：' + worst + ' vs ' + bestIso);
    const v = renderDay(worst);
    assert.strictEqual(v.yi.length, 2);
    assert.strictEqual(v.bu.length, 2);
    console.log('         最坏日 ' + worst + '（合计 ' + best + ' 字）');
    console.log('         宜   ' + v.yi.join(' / '));
    console.log('         不宜 ' + v.bu.join(' / '));
});

// ---------------------------------------------------------------- C 段
console.log('\n=== C 段 · 为什么必须省略号（最坏宽度估算，仅作说明）===');

check('数据层文案完整：200 条词条无一被截断', () => {
    const banned = ['加油', '坚持', '会好起来的', '振作', '自律', '高效', '进度', '目标'];
    assert.strictEqual(almanac.YI.length, 100);
    assert.strictEqual(almanac.BU.length, 100);
    const all = [...almanac.YI, ...almanac.BU];
    assert.strictEqual(new Set(all).size, 200, '词条有重复');
    assert.ok(all.every(t => typeof t === 'string' && t.length >= 4 && t.length <= 20), '词条长度异常');
    assert.strictEqual(all.filter(t => banned.some(w => t.indexOf(w) >= 0)).length, 0, '命中禁词');
});

check('最坏组合确实超出单行可用宽度 → ellipsis 是必要兜底', () => {
    // 估算：汉字按 1 字宽，其他按 0.55；rpx 按 21rpx 字号换算
    const w = s => [...s].reduce((a, c) => a + (/[一-龥]/.test(c) ? 1 : 0.55), 0);
    let worst = null;
    for (let off = plan.MIN_OFFSET; off <= plan.MAX_OFFSET; off++) {
        const iso = shiftIso(plan.ANCHOR, off);
        const a = almanac.forDate(iso);
        const bu = a.bu.map(x => x.text);
        const need = bu.reduce((s, t) => s + w(t) * 21 + 36 + 10, 0); // 每胶囊左右 padding + 右 margin
        const avail = 654 - 64 - 139; // 卡片内容宽 - 「不宜」标签 - 「回到今天」胶囊（含 padding/边框）
        if (!worst || need - avail > worst.gap) worst = { iso, bu, need, avail, gap: need - avail };
    }
    assert.ok(worst.gap > 0, '最坏组合并未溢出，说明估算口径有误');
    assert.ok(has(tagPill, 'text-overflow: ellipsis'), '溢出但没有省略号兜底');
    console.log('         最紧一天 ' + worst.iso + '：不宜需 ' + Math.round(worst.need) +
                'rpx / 可用约 ' + worst.avail + 'rpx，超出约 ' + Math.round(worst.gap) + 'rpx');
    console.log('         ' + worst.bu.join(' / '));
});

console.log('\n=== 汇总：' + pass + ' PASS / ' + fail + ' FAIL ===\n');
process.exit(fail ? 1 : 0);
