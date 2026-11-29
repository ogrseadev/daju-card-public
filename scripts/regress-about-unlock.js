#!/usr/bin/env node
// 大橘卡片 · 抽屉页「无隐藏入口」守卫回归（node scripts/regress-about-unlock.js）
// 抽屉页不提供隐藏入口与隐藏功能区块，避免与平台「功能可见性」要求冲突。
// 本脚本反向断言：源码与预览页里不再有这些入口痕迹。
// 如日后恢复该区块，需同步把本脚本换回正向断言版。

var fs = require('fs');
var path = require('path');
var ROOT = path.join(__dirname, '..');

var pass = 0, fail = 0;
function ok(cond, label) {
    if (cond) { pass++; console.log('  PASS ' + label); }
    else { fail++; console.log('  FAIL ' + label); }
}

function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

try {
    console.log('[1] 小程序抽屉页：整格与隐藏入口已撤掉');
    var wxml = read('life-cards/pages/mine/mine.wxml');
    ok(wxml.indexOf('bindtap="onSecretTap"') < 0, '根层不再绑 onSecretTap');
    ok(wxml.indexOf('wx:if="{{showAbout}}"') < 0, '「关于我」整格不再由 showAbout 控制');
    ok(wxml.indexOf('关于我') < 0, '抽屉页无「关于我」文字');
    ok(wxml.indexOf('恢复首次体验') < 0 && wxml.indexOf('导出我点过的') < 0 && wxml.indexOf('重看引导') < 0,
        '三个子功能入口（重看引导 / 恢复首次体验 / 导出）均已撤掉');

    console.log('[2] 小程序 mine.js：状态与方法已清理');
    var js = read('life-cards/pages/mine/mine.js');
    ['showAbout', 'aboutUnlocked', 'ABOUT_TAP_WINDOW', 'ABOUT_TAP_TIMES',
     'onSecretTap', 'onEditProfile', 'onResetProfile', 'onExport', 'readProfileText'
    ].forEach(function (token) {
        ok(js.indexOf(token) < 0, 'mine.js 无残留：' + token);
    });
    ok(js.indexOf("require('../../utils/export.js')") < 0, 'mine.js 不再引用导出模块');

    console.log('[3] 浏览器预览页：同口径撤掉');
    var preview = read('liubai-preview.html');
    ok(preview.indexOf('id="aboutBlock"') < 0, '预览页 aboutBlock 已移除');
    ok(preview.indexOf('btnExport') < 0 && preview.indexOf('btnReset') < 0 && preview.indexOf('btnGuide') < 0,
        '预览页三个按钮已移除');
    ok(preview.indexOf('exportChoices') < 0, '预览页导出逻辑已移除');

    console.log('[4] 抽屉仍有正常内容（没有误删整页）');
    ok(wxml.indexOf('兑换') >= 0 && wxml.indexOf('日历') >= 0, '兑换 / 日历等主体区块仍在');
    ok(wxml.indexOf('bottom-nav') >= 0, '底部导航仍在');
} catch (e) {
    fail++;
    console.log('  FAIL 读取源码异常：' + e.message);
}

console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
