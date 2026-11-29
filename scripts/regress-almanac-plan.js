// 大橘卡片 · 首页日历「宜 / 不宜」六个月排期回归
//
// 用法：node scripts/regress-almanac-plan.js   （在仓库根目录跑）
//
// 为什么要分两段：2026-11-12 反馈复盘得出的硬规矩 —— 只跑数据层断言就报完成，
// 会漏掉「用户点日历实际看到什么」。所以 A 段查数据层，B 段用 DOM stub 真跑浏览器原型
// 的 script、读渲染后的 innerHTML，验证「切一天屏幕上真的变了」。
//
// 验收口径（2026-11-12 定稿）：
//   · 宜 100 条 + 不宜 100 条，温馨 / 自嘲 / 搞笑混编
//   · 任意连续 7 天：宜、不宜各自零重复
//   · 任意连续 14 天：重复率 <= 30%（实现做到 0%）
//   · 从 2026-11-12 起 offset -7..+183 共 191 天排满静态表
//   · 第 184 天（六个月之后）起走按星期几固定的 7 天循环

'use strict';
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const almanac = require(path.join(ROOT, 'life-cards/utils/almanac.js'));
const plan = require(path.join(ROOT, 'life-cards/utils/almanac-plan.js'));

let pass = 0, fail = 0;
function check(name, fn) {
    try { fn(); console.log('  PASS  ' + name); pass++; }
    catch (e) { console.log('  FAIL  ' + name + ' → ' + e.message); fail++; }
}
function pad(n) { return String(n).padStart(2, '0'); }
function isoOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function shiftIso(iso, n) {
    const p = iso.split('-');
    const d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    d.setUTCDate(d.getUTCDate() + n);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
}
const BANNED = ['加油', '坚持', '会好起来的', '振作', '自律', '高效', '进度', '目标'];
const URGE = ['应该', '必须', '记得', '别忘', '务必', '抓紧', '一定要'];
const MEDICAL = ['预防', '治疗', '功效', '补肾', '祛湿', '驱寒', '免疫', '药', '疾病', '症状', '养生'];
const ALL_BLOCKED = BANNED.concat(URGE, MEDICAL);

console.log('\n=== A 段 · 数据层 ===');

check('宜 100 条 / 不宜 100 条', () => {
    assert.strictEqual(almanac.YI.length, 100);
    assert.strictEqual(almanac.BU.length, 100);
});

check('200 条全部唯一，且宜与不宜不交叉', () => {
    const all = almanac.YI.concat(almanac.BU);
    assert.strictEqual(new Set(all).size, 200);
    assert.strictEqual(new Set(almanac.YI.concat(almanac.BU)).size, almanac.YI.length + almanac.BU.length);
});

check('零禁词 / 零催促词 / 零医疗宣称', () => {
    const all = almanac.YI.concat(almanac.BU);
    const hits = ALL_BLOCKED.filter(w => all.some(t => t.indexOf(w) >= 0));
    assert.deepStrictEqual(hits, []);
});

check('排期表覆盖 offset -7..+183 共 191 天，每行 4 个合法索引', () => {
    assert.strictEqual(plan.MIN_OFFSET, -7);
    assert.strictEqual(plan.MAX_OFFSET, 183);
    assert.strictEqual(plan.PLAN.length, 191);
    plan.PLAN.forEach((r, i) => {
        assert.strictEqual(r.length, 4, '第 ' + i + ' 行不是 4 个索引');
        r.forEach(x => assert.ok(Number.isInteger(x) && x >= 0 && x < 100, '索引越界 ' + x));
        assert.notStrictEqual(r[0], r[1], '第 ' + i + ' 天宜自己重复');
        assert.notStrictEqual(r[2], r[3], '第 ' + i + ' 天不宜自己重复');
    });
});

check('固定一周 WEEK_FIXED 7 天、一周内 14 条宜 / 14 条不宜互异', () => {
    assert.strictEqual(plan.WEEK_FIXED.length, 7);
    const y = plan.WEEK_FIXED.flatMap(r => [r[0], r[1]]);
    const b = plan.WEEK_FIXED.flatMap(r => [r[2], r[3]]);
    assert.strictEqual(new Set(y).size, 14);
    assert.strictEqual(new Set(b).size, 14);
});

check('任意连续 7 天窗口：宜 / 不宜各自零重复（全 191 天滑动）', () => {
    for (let off = plan.MIN_OFFSET; off + 7 <= plan.MAX_OFFSET + 1; off++) {
        const y = [], b = [];
        for (let k = 0; k < 7; k++) {
            const a = almanac.forDate(shiftIso(plan.ANCHOR, off + k));
            y.push(...a.yi.map(t => t.text));
            b.push(...a.bu.map(t => t.text));
        }
        assert.strictEqual(new Set(y).size, 14, 'offset ' + off + ' 起 7 天宜重复');
        assert.strictEqual(new Set(b).size, 14, 'offset ' + off + ' 起 7 天不宜重复');
    }
});

check('任意连续 14 天窗口：重复率 <= 30%（实测 0%，全 191 天滑动）', () => {
    let worst = 0;
    for (let off = plan.MIN_OFFSET; off + 14 <= plan.MAX_OFFSET + 1; off++) {
        const y = [], b = [];
        for (let k = 0; k < 14; k++) {
            const a = almanac.forDate(shiftIso(plan.ANCHOR, off + k));
            y.push(...a.yi.map(t => t.text));
            b.push(...a.bu.map(t => t.text));
        }
        const dup = (y.length - new Set(y).size) + (b.length - new Set(b).size);
        worst = Math.max(worst, dup / (y.length + b.length));
        assert.ok(dup / (y.length + b.length) <= 0.30, 'offset ' + off + ' 起 14 天超 30%');
    }
    assert.strictEqual(worst, 0, '本实现应做到零重复');
});

check('100 条词条被均匀使用（每条 3~4 次），没有冷门条目', () => {
    const cy = new Array(100).fill(0), cb = new Array(100).fill(0);
    plan.PLAN.forEach(r => { cy[r[0]]++; cy[r[1]]++; cb[r[2]]++; cb[r[3]]++; });
    assert.ok(Math.min(...cy) >= 3 && Math.max(...cy) <= 4, '宜使用次数不均');
    assert.ok(Math.min(...cb) >= 3 && Math.max(...cb) <= 4, '不宜使用次数不均');
    assert.strictEqual(cy.filter(x => x === 0).length, 0);
    assert.strictEqual(cb.filter(x => x === 0).length, 0);
});

check('同一天宜 / 不宜不撞题材（共享 2 字组合 >= 2 视为撞题）', () => {
    const bg = t => { const s = new Set(); for (let i = 0; i < t.length - 1; i++) s.add(t.slice(i, i + 2)); return s; };
    let clash = 0;
    for (let off = plan.MIN_OFFSET; off <= plan.MAX_OFFSET; off++) {
        const a = almanac.forDate(shiftIso(plan.ANCHOR, off));
        const y = new Set([...bg(a.yi[0].text), ...bg(a.yi[1].text)]);
        if (a.bu.some(x => [...bg(x.text)].filter(g => y.has(g)).length >= 2)) clash++;
    }
    assert.strictEqual(clash, 0, '有 ' + clash + ' 天撞题材');
});

check('forOffset(0/30/91/183/-7) 与 forDate(iso) 取到同一组词', () => {
    [0, 30, 91, 183, -7].forEach(off => {
        const a = almanac.forOffset(off);
        const m = a.solarText.match(/(\d+) 年 (\d+) 月 (\d+) 日/);
        const iso = m[1] + '-' + pad(+m[2]) + '-' + pad(+m[3]);
        const b = almanac.forDate(iso);
        assert.deepStrictEqual(a.yi.map(x => x.text), b.yi.map(x => x.text), 'offset ' + off + ' 宜不一致');
        assert.deepStrictEqual(a.bu.map(x => x.text), b.bu.map(x => x.text), 'offset ' + off + ' 不宜不一致');
    });
});

check('未来 183 天每天都有 2 条宜 + 2 条不宜，且都在排期表里', () => {
    for (let off = 0; off <= 183; off++) {
        const iso = shiftIso(plan.ANCHOR, off);
        const a = almanac.forDate(iso);
        assert.strictEqual(a.yi.length, 2);
        assert.strictEqual(a.bu.length, 2);
        assert.ok(a.yi.every(x => x.text), 'offset ' + off + ' 宜为空');
        assert.ok(a.bu.every(x => x.text), 'offset ' + off + ' 不宜为空');
        assert.strictEqual(plan.resolve(iso).mode, 'plan', 'offset ' + off + ' 未走排期表');
    }
});

check('六个月之后（+184 起）走固定一周，且隔 7 天完全相同', () => {
    const base = shiftIso(plan.ANCHOR, 184);
    for (let k = 0; k < 14; k++) {
        const iso = shiftIso(base, k);
        const r = plan.resolve(iso);
        assert.strictEqual(r.mode, 'week', iso + ' 未走 fixed week');
        const a = almanac.forDate(iso);
        const b = almanac.forDate(shiftIso(iso, 7));
        assert.deepStrictEqual(a.yi.map(x => x.text), b.yi.map(x => x.text), iso + ' 固定周不稳定');
        assert.deepStrictEqual(a.bu.map(x => x.text), b.bu.map(x => x.text), iso + ' 固定周不稳定');
    }
});

check('forOffset 边界：canPrev/canNext 仍按 -7 / +183 收敛', () => {
    assert.strictEqual(almanac.forOffset(-7).canPrev, false);
    assert.strictEqual(almanac.forOffset(-6).canPrev, true);
    assert.strictEqual(almanac.forOffset(183).canNext, false);
    assert.strictEqual(almanac.forOffset(182).canNext, true);
});

// ---------------------------------------------------------------- B 段
console.log('\n=== B 段 · 端到端可见（DOM stub 真跑原型 script）===');

const html = fs.readFileSync(path.join(ROOT, 'scripts/fixtures/almanac-prototype.html'), 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(m, '原型里找不到 script');
const script = m[1];

const RealDate = Date;
class MockDate extends RealDate {
    constructor(...a) {
        if (a.length === 0) super(2026, 10, 12, 12, 0, 0);   // 锚点日中午，避免时区漂移
        else super(...a);
    }
    static now() { return new RealDate(2026, 10, 12, 12, 0, 0).getTime(); }
}

function makeEl() {
    return {
        _html: '', _text: '', className: '', value: '',
        style: {},
        get innerHTML() { return this._html; },
        set innerHTML(v) { this._html = String(v); },
        get textContent() { return this._text; },
        set textContent(v) { this._text = String(v); },
        addEventListener() {},
        querySelectorAll() { return []; },
        getAttribute() { return ''; }
    };
}
const els = {};
const document = { getElementById(id) { return els[id] || (els[id] = makeEl()); } };
const sandbox = {
    document, Date: MockDate, Intl, console,
    Math, JSON, Set, Array, Object, String, Number, RegExp
};
vm.createContext(sandbox);

check('原型 script 能在 DOM stub 里完整执行并完成首次 renderAll()', () => {
    vm.runInContext(script, sandbox, { timeout: 10000 });
    assert.ok(els.alYi && els.alYi.innerHTML.indexOf('al-tag') >= 0, 'alYi 未渲染');
    assert.ok(els.twoWeekTable && els.twoWeekTable.innerHTML.indexOf('<tr') >= 0, '两周面板未渲染');
});

function tags(el) {
    return [...el.innerHTML.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map(x => x[1]);
}
function renderDay(iso) {
    sandbox.current = iso;
    sandbox.renderAll();
    return { yi: tags(els.alYi), bu: tags(els.alBu), stat: els.twoWeekStat.textContent };
}

check('默认（今天 2026-11-12）渲染出的宜/不宜与工程 forDate 完全一致', () => {
    const a = almanac.forDate('2026-11-12');
    const v = renderDay('2026-11-12');
    assert.deepStrictEqual(v.yi, a.yi.map(x => x.text));
    assert.deepStrictEqual(v.bu, a.bu.map(x => x.text));
});

check('用户连点三天：屏幕上那一整组宜/不宜每天都换，且与前一天零交集', () => {
    const seen = [];
    ['2026-11-12', '2026-11-13', '2026-11-14'].forEach((iso, i) => {
        const v = renderDay(iso);
        assert.strictEqual(v.yi.length, 2);
        assert.strictEqual(v.bu.length, 2);
        seen.forEach(prev => {
            assert.strictEqual(v.yi.filter(x => prev.yi.indexOf(x) >= 0).length, 0, iso + ' 宜与前一天重复');
            assert.strictEqual(v.bu.filter(x => prev.bu.indexOf(x) >= 0).length, 0, iso + ' 不宜与前一天重复');
        });
        seen.push(v);
    });
    console.log('         今天 → ' + seen[0].yi.join(' / '));
    console.log('         次日 → ' + seen[1].yi.join(' / '));
    console.log('         三日 → ' + seen[2].yi.join(' / '));
});

check('原型「接下来两周」自检面板：14 行、重复率 0%、显示达标', () => {
    const v = renderDay('2026-11-12');
    assert.strictEqual((els.twoWeekTable.innerHTML.match(/<tr/g) || []).length, 14);
    assert.ok(v.stat.indexOf('0.0%') >= 0, '重复率不是 0.0%：' + v.stat);
    assert.ok(v.stat.indexOf('达标') >= 0, '未标达标：' + v.stat);
});

check('原型逐日 191 天与工程排期逐字一致（不是原型自己另算一套）', () => {
    for (let off = plan.MIN_OFFSET; off <= plan.MAX_OFFSET; off++) {
        const iso = shiftIso(plan.ANCHOR, off);
        const v = renderDay(iso);
        const a = almanac.forDate(iso);
        assert.deepStrictEqual(v.yi, a.yi.map(x => x.text), iso + ' 宜与工程不一致');
        assert.deepStrictEqual(v.bu, a.bu.map(x => x.text), iso + ' 不宜与工程不一致');
    }
});

check('原型跳到 +183（半年后）仍在排期表、内容非空', () => {
    const iso = shiftIso(plan.ANCHOR, 183);
    const v = renderDay(iso);
    assert.strictEqual(v.yi.length, 2);
    assert.strictEqual(v.bu.length, 2);
    assert.ok(v.yi.every(Boolean) && v.bu.every(Boolean));
    assert.strictEqual(plan.resolve(iso).mode, 'plan');
    console.log('         ' + iso + ' → 宜 ' + v.yi.join(' / '));
});

check('原型跳到「六个月之后」(+190)：走固定周，表格标注「固定周」', () => {
    const iso = shiftIso(plan.ANCHOR, 190);
    const v = renderDay(iso);
    assert.strictEqual(plan.resolve(iso).mode, 'week');
    assert.ok(els.twoWeekTable.innerHTML.indexOf('固定周') >= 0, '两周面板未标注固定周');
    const a = almanac.forDate(iso);
    assert.deepStrictEqual(v.yi, a.yi.map(x => x.text));
    console.log('         ' + iso + ' → 宜 ' + v.yi.join(' / ') + '（固定周）');
});

console.log('\n=== 汇总：' + pass + ' PASS / ' + fail + ' FAIL ===\n');
process.exit(fail ? 1 : 0);
