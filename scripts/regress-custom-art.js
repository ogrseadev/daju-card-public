#!/usr/bin/env node
// 大橘卡片 · 自定义卡背景图回归（node scripts/regress-custom-art.js）
// 纯 mock，不需要微信开发者工具：覆盖裁剪数学（按首页卡片比例）、完整图片链路、降级路径、
// 以及 art 从「自己写一张」一路透传到今天划过 / 今天决定 / 相册 / 日历。
//
// 2026-11-12 口径修正：落盘从 750×1125（2:3）改为 750×520（首页卡片 678:470 ≈ 1.4426），
// 原生裁剪从 3:4 竖框改为 4:3 横框。改的是「裁成什么比例」，不是数据链路，
// 因此 [3] 里 art 透传的断言一条未动。

var path = require('path');
var ROOT = path.join(__dirname, '..', 'life-cards');

/* ---------------- 最小 wx mock ---------------- */
var mem = {};
var fsSaved = {};
var hooks = {};

function wxMock() {
    return {
        env: { USER_DATA_PATH: 'wxfile://usr' },
        getStorageSync: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : ''; },
        setStorageSync: function (k, v) { mem[k] = JSON.parse(JSON.stringify(v)); },
        removeStorageSync: function (k) { delete mem[k]; },
        getStorageInfoSync: function () { return { keys: Object.keys(mem) }; },
        chooseMedia: function (o) { hooks.chooseMedia(o); },
        chooseImage: function (o) { hooks.chooseImage(o); },
        cropImage: function (o) { hooks.cropImage(o); },
        getImageInfo: function (o) { hooks.getImageInfo(o); },
        canvasToTempFilePath: function (o) { hooks.canvasToTempFilePath(o); },
        getFileSystemManager: function () {
            return {
                saveFile: function (o) { hooks.saveFile(o); },
                removeSavedFileSync: function (p) { delete fsSaved[p]; },
                unlinkSync: function (p) { delete fsSaved[p]; }
            };
        }
    };
}
global.wx = wxMock();

var cardArt = require(path.join(ROOT, 'utils/card-art.js'));
var custom = require(path.join(ROOT, 'utils/custom.js'));
var store = require(path.join(ROOT, 'utils/store.js'));

/* ---------------- 断言器 ---------------- */
var pass = 0, fail = 0;
function ok(cond, label) {
    if (cond) { pass++; console.log('  PASS ' + label); }
    else { fail++; console.log('  FAIL ' + label); }
}
function near(a, b) { return Math.abs(a - b) < 0.001; }

/* ---------------- [1] 裁剪数学 ---------------- */
var FACE_RATIO = 750 / 520;   // 落盘比例 1.4423
var CARD_RATIO = 678 / 470;   // 首页 .card-slot 实际比例 1.4426
console.log('[1] centerCropBox 按首页卡片比例居中裁切');
[
    { W: 1200, H: 900, sw: 1200, sh: 832, sx: 0, sy: 34, note: '官方 4:3 裁片：上下各裁 34，宽度不动' },
    { W: 1600, H: 1200, sw: 1600, sh: 1109.3333, sx: 0, sy: 45.3333, note: '原图 4:3 兜底' },
    { W: 4032, H: 2268, sw: 3271.1538, sh: 2268, sx: 380.4231, sy: 0, note: '更宽的 16:9 横图：左右大裁' },
    { W: 750, H: 520, sw: 750, sh: 520, sx: 0, sy: 0, note: '已是卡片比例：不裁' },
    { W: 600, H: 1200, sw: 600, sh: 416, sx: 0, sy: 392, note: '极窄竖图：上下大裁' }
].forEach(function (t) {
    var b = cardArt.centerCropBox(t.W, t.H);
    var good = b && near(b.sw, t.sw) && near(b.sh, t.sh) && near(b.sx, t.sx) && near(b.sy, t.sy) &&
        near(b.sw / b.sh, FACE_RATIO);
    ok(good, t.note + ' ' + t.W + '×' + t.H);
});
ok(cardArt.centerCropBox(0, 0) === null, '尺寸为 0 返回 null（不崩溃）');
ok(cardArt.OUT_W === 750 && cardArt.OUT_H === 520, '输出规格 750×520（不再是 2:3 的 750×1125）');
ok(Math.abs(FACE_RATIO / CARD_RATIO - 1) < 0.001, '落盘比例与首页卡片比例误差 < 0.1%（aspectFill 几乎不再二次裁切）');
ok(CARD_RATIO > 1, '首页卡片是横卡，裁剪口径不能再按内置插画的竖版 2:3');

/* ---------------- [2] 完整链路（异步） ---------------- */
var drawn = null;
var exportArgs = null;
function makeCanvas() {
    var c = {
        width: 0, height: 0,
        getContext: function () {
            return {
                clearRect: function () {},
                drawImage: function () { drawn = Array.prototype.slice.call(arguments); }
            };
        },
        createImage: function () {
            var im = {};
            Object.defineProperty(im, 'src', {
                set: function (v) { im._src = v; setTimeout(function () { if (im.onload) im.onload(); }, 0); },
                get: function () { return im._src; }
            });
            return im;
        }
    };
    return c;
}
function installHappyHooks(opts) {
    hooks.chooseMedia = function (o) {
        o.success({ tempFiles: [{ tempFilePath: 'tmp://photo.jpg' }] });
    };
    hooks.chooseImage = function (o) { o.success({ tempFilePaths: ['tmp://photo.jpg'] }); };
    hooks.cropImage = function (o) {
        if (opts.noCropApi) { o.fail(); return; }
        ok(o.cropScale === '4:3', '调用原生裁剪时传的是 4:3 横框');
        o.success({ tempFilePath: 'tmp://crop43.jpg' });
    };
    hooks.getImageInfo = function (o) { o.success({ width: 1200, height: 900 }); };
    hooks.canvasToTempFilePath = function (o) {
        exportArgs = o;
        o.success({ tempFilePath: 'tmp://finalFace.jpg' });
    };
    hooks.saveFile = function (o) {
        var expectTmp = opts.noCanvas ? 'tmp://crop43.jpg' : 'tmp://finalFace.jpg';
        ok(o.tempFilePath === expectTmp, 'saveFile 收到的是最后一次产出的临时文件');
        ok(o.filePath.indexOf('wxfile://usr/card-art-') === 0, '落盘路径在 USER_DATA_PATH 且带 card-art- 前缀');
        fsSaved[o.filePath] = 1;
        o.success({ savedFilePath: o.filePath });
    };
}

function runCase(name, opts, canvas, expect, done) {
    drawn = null; exportArgs = null;
    installHappyHooks(opts);
    if (opts.noCropApi) delete global.wx.cropImage;
    else if (!global.wx.cropImage) global.wx.cropImage = function (o) { hooks.cropImage(o); };
    if (opts.cancelPick) hooks.chooseMedia = function (o) { o.fail(); };
    if (opts.saveFail) hooks.saveFile = function (o) { o.fail(); };
    cardArt.make(canvas, function (err, out) {
        console.log('[' + name + ']');
        expect(err, out);
        done();
    });
}

var cases = [
    function (next) {
        runCase('2 正常路径', {}, makeCanvas(), function (err, out) {
            ok(!err && !!out, '拿到永久路径');
            ok(out && out.indexOf('.jpg') > 0, '输出 jpg');
            ok(drawn && near(drawn[1], 0) && near(drawn[2], 34) && near(drawn[3], 1200) && near(drawn[4], 832),
                'drawImage 源区域 sx=0 / sy=34 / sw=1200 / sh=832');
            ok(drawn && drawn[7] === 750 && drawn[8] === 520, 'drawImage 目标 750×520');
            ok(exportArgs && exportArgs.width === 750 && exportArgs.height === 520 &&
                exportArgs.destWidth === 750 && exportArgs.destHeight === 520 && exportArgs.fileType === 'jpg',
                '导出参数固定 750×520 jpg');
            ok(drawn && near(drawn[3] / drawn[4], FACE_RATIO), '源区域与目标比例一致（等比缩放，不会压扁）');
        }, next);
    },
    function (next) {
        runCase('3 低版本无 cropImage', { noCropApi: true }, makeCanvas(), function (err, out) {
            ok(!err && !!out, '跳过原生裁剪后仍落盘成功');
            ok(drawn && near(drawn[2], 34), '补裁照常按卡片比例执行');
        }, next);
    },
    function (next) {
        runCase('4 无 canvas 节点', { noCanvas: true }, null, function (err, out) {
            ok(!err && !!out, 'canvas 不可用时降级为原图落盘，功能不中断');
            ok(drawn === null && exportArgs === null, '没有走 canvas 导出');
        }, next);
    },
    function (next) {
        runCase('5 用户取消选图', { cancelPick: true }, makeCanvas(), function (err, out) {
            ok(!err && out === '', '取消 = 空路径、无报错、无催促');
        }, next);
    },
    function (next) {
        runCase('6 落盘失败', { saveFail: true }, makeCanvas(), function (err, out) {
            ok(!!err && out === '', '落盘失败不写入会失效的临时路径');
        }, next);
    }
];

function runSeq(i) {
    if (i >= cases.length) { dataChain(); return; }
    cases[i](function () { runSeq(i + 1); });
}

/* ---------------- [3] 数据链路：art 一路透传（口径修正未动这一层） ---------------- */
function dataChain() {
    console.log('[3] 数据链路 art 透传');
    var ART = 'wxfile://usr/card-art-test.jpg';

    var made = custom.addCustom('窗边坐一会儿', '看看云', 'extra', ART);
    ok(!!made && made.art === ART, 'addCustom 第 4 参写入 art');
    ok(made.name === '窗边坐一会儿' && made.front === '看看云', '名字与一句话保持原有语义');
    ok(made.custom === true && made.source === 'custom', '自定义卡标记不变');

    var noArt = custom.addCustom('没配图的卡', '', 'sleep');
    ok(!!noArt && !noArt.art, '不传 art 时不写字段，渲染层按类别兜底');

    var list = custom.list();
    ok(list.some(function (c) { return c.id === made.id && c.art === ART; }), 'custom.list()（我加的卡网格）带 art');
    var active = custom.activeCards();
    ok(active[0] && active[0].art === ART, 'custom.activeCards()（今日牌面）带 art');

    // 只走公开接口，不读内部存储键：存储层无论扁平还是按天归档都成立
    var d = new Date();
    var ds = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    store.syncTaskCards();
    var pending = store.getDayCards(ds).filter(function (r) { return r.cardId === made.id; })[0];
    ok(!!pending && !pending.gesture, 'syncTaskCards 为自定义卡补了未划记录');
    ok(pending && pending.art === ART, 'makeRecord 把 art 写进记录（日历/相册的根）');

    store.markCard(made.id, 'up');
    var today = store.getTodayAlbum();
    var td = today.filter(function (c) { return c.id === made.id; })[0];
    ok(!!td && td.art === ART, 'getTodayAlbum()（任务页「今天的决定」）带 art');

    var swiped = store.getTodaySwiped();
    ok(swiped.some(function (c) { return c.cardId === made.id && c.art === ART; }),
        'getTodaySwiped()（首页「今天划过的」）带 art');

    ok(store.getDayCards(ds).some(function (c) { return c.cardId === made.id && c.art === ART; }),
        'getDayCards()（抽屉日历某一天）带 art');
    ok(store.getAlbum().up.some(function (c) { return c.cardId === made.id && c.art === ART; }),
        'getAlbum()（抽屉相册全历史）带 art');
    ok(store.getDesk().some(function (c) { return c.cardId === made.id && c.art === ART; }),
        'getDesk()（桌面）带 art');

    // discard 只认「USER_DATA_PATH / card-art-」前缀：不误删工程内置图，只清草稿图
    fsSaved['/images/cat-extra.jpg'] = 1;
    cardArt.discard('/images/cat-extra.jpg');
    ok(fsSaved['/images/cat-extra.jpg'] === 1, 'discard 不碰工程内置图');
    fsSaved['wxfile://usr/card-art-draft.jpg'] = 1;
    cardArt.discard('wxfile://usr/card-art-draft.jpg');
    ok(!fsSaved['wxfile://usr/card-art-draft.jpg'], '换图 / 不用图时清掉未保存的草稿图');

    custom.remove(made.id);
    ok(!custom.list().some(function (c) { return c.id === made.id; }), '移除卡片后「我加的卡」里没有了');
    ok(store.getAlbum().up.some(function (r) { return r.cardId === made.id && r.art === ART; }),
        '已划过的记录保留，不受移除卡片影响（不删图）');

    console.log('\n结果：' + pass + ' PASS / ' + fail + ' FAIL');
    process.exit(fail ? 1 : 0);
}

runSeq(0);
