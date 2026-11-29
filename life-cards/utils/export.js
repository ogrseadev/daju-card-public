// 大橘卡片 · 「我点过的」本地导出
//
// 只做一件事：把本机已有的点选记录整理成一份人能读、机器也能读的文本。
// 数据全部来自 wx.getStorageSync，不联网、不上传、不申请权限、不调用任何用户信息接口。
// 文件写在本机 USER_DATA_PATH，由用户自己决定要不要转发给自己的微信会话。
// 微信官方文档：wx.shareFileMessage 基础库 2.16.1 起支持、仅在点击行为时调用，
// filePath 必须是本地路径或临时路径，fileName 可自定义；低版本由页面降级成复制。
//
// 导出范围（对应「恢复首次体验」会清掉的那些东西）：
//   1. 按天归档的卡片记录  lc_days_index / lc_day_<YYYY-MM-DD>
//      —— 那天发到手里的每张卡、当天选的状态（做了 / 今天不做 / 先放着 / 还在）
//   2. 我加的卡            lc_my_cards  —— 卡面文字 + 哪些被点选进了牌面
//   3. 引导时选的          lc_profile   —— now / pace / companion
//   4. 生活碎片里点过的    lc_tasks     —— 当天有效的两项偏好
//
// 图片关联：卡面插画是打包在小程序内的 /images/art_*.jpg，**没有远程图片链接**；
// 历史记录早期没存 art，按 cardId 从 data/cards.js 补齐（与 store.getTodaySwiped 同一口径）。
// 自定义卡背景图是本机照片，只导文件名、不带本机目录，换台设备也不会误当成有效链接。
// 完整备份：JSON 段另附「本机全部 lc_ 键」的原始快照 —— 每张卡的原始字段、引导页全部选项、
// 我加的卡、发牌状态、兑换游标、盲盒与各种开关，一个不落；只把本机图片目录前缀归一化。
// 刻意不计算：天数、连续、完成率、合计、比较 —— 导出只是把记录按日期摊开，不做任何评价。

var DAY_INDEX = 'lc_days_index';
var DAY_PREFIX = 'lc_day_';
var FILE_PREFIX = 'liubai-export-';
var VERSION = 1;

var GESTURE = { up: '做了', down: '今天不做', hold: '先放着' };
var CATEGORY = { sleep: '睡', eat: '吃', move: '动', work: '事', people: '人间', extra: '别的' };
var NOW = { looking: '无产阶级者', resting: '躺着', learning: '忙自己的事情', none: '不想说' };
var PACE = { slow: '过得很慢', fast: '一天很快就没了', unsure: '说不清', none: '不想说' };
var GENDER = { male: '男', female: '女', unknown: '不想说' };
var PREF = { move: '动一动', people: '见个人' };
var WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

// cardId → 内置插画路径；历史记录缺 art 时靠它把图和卡对上
var CARD_MODULE = require('../data/cards.js');
var CARD_LIST = CARD_MODULE.CARDS || CARD_MODULE;
var ART_BY_ID = {};
for (var ai = 0; ai < CARD_LIST.length; ai++) {
  if (CARD_LIST[ai] && CARD_LIST[ai].id && CARD_LIST[ai].art) {
    ART_BY_ID[CARD_LIST[ai].id] = CARD_LIST[ai].art;
  }
}

// 返回 { path, source, local }，供文本与 JSON 共用：
//   /images/...          内置插画，路径直接对得上工程里那张图
//   本机 USER_DATA_PATH 图片  本机照片，只留文件名，不暴露目录
function artRef(raw, cardId) {
  var p = oneLine(raw, 300);
  if (!p) p = ART_BY_ID[str(cardId)] || '';
  if (!p) return { path: '', source: '', local: false };
  if (p.indexOf('/images/') === 0) return { path: p, source: '内置插画', local: false };
  return { path: p.split('/').pop(), source: '本机照片', local: true };
}

function artLine(art, indent) {
  if (!art || !art.path) return '';
  return indent + '插画：' + art.path + '（' + art.source +
    (art.local ? '，不随导出迁移' : '') + '）';
}

/* ---------------- 基础工具 ---------------- */

function safeGet(key, fallback) {
  try {
    var v = wx.getStorageSync(key);
    if (v === '' || v === null || v === undefined) return fallback;
    return v;
  } catch (e) {
    return fallback;
  }
}

function pad2(n) {
  var s = String(n);
  return s.length < 2 ? '0' + s : s;
}

function str(v) {
  return (v === null || v === undefined) ? '' : String(v);
}

// 自定义卡是用户随手敲的一句话，可能带换行；压成单行，免得破坏纯文本结构
function oneLine(v, max) {
  var s = str(v).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (max && s.length > max) s = s.slice(0, max) + '…';
  return s;
}

function dateOf(d) {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function timeOf(d) {
  return dateOf(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function fileTag(d) {
  return dateOf(d).replace(/-/g, '') + '-' + pad2(d.getHours()) + pad2(d.getMinutes());
}

function validDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(str(s));
}

function weekdayOf(date) {
  var p = str(date).split('-');
  if (p.length < 3) return '';
  var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  return WEEK[(d.getDay() + 6) % 7] || '';
}

function gestureLabel(g) {
  return g ? (GESTURE[g] || '还在') : '还在';
}

function categoryLabel(c) {
  return CATEGORY[c] || '别的';
}

// 索引万一写失败过，按前缀枚举把散落的单日桶捞回来（与 day-store.discoverDates 同口径）
function discoverDates() {
  try {
    if (typeof wx.getStorageInfoSync !== 'function') return [];
    var info = wx.getStorageInfoSync();
    if (!info || !Array.isArray(info.keys)) return [];
    var out = [];
    for (var i = 0; i < info.keys.length; i++) {
      var k = String(info.keys[i]);
      if (k.indexOf(DAY_PREFIX) === 0 && validDate(k.slice(DAY_PREFIX.length))) {
        out.push(k.slice(DAY_PREFIX.length));
      }
    }
    return out;
  } catch (e) {
    return [];
  }
}

function sortedDates() {
  var raw = safeGet(DAY_INDEX, []);
  var list = (Array.isArray(raw) ? raw.slice() : []).concat(discoverDates());
  var seen = {};
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var d = str(list[i]);
    if (!validDate(d) || seen[d]) continue;
    seen[d] = true;
    out.push(d);
  }
  out.sort();
  return out;
}

/* ---------------- 组装快照 ---------------- */

function readCard(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  return {
    id: oneLine(r.cardId || r.id, 80),
    name: oneLine(r.name, 40),
    category: oneLine(r.category, 20),
    categoryLabel: categoryLabel(r.category),
    front: oneLine(r.front, 120),
    back: oneLine(r.back, 120),
    gesture: r.gesture || null,
    gestureLabel: gestureLabel(r.gesture),
    drawnAt: validDate(r.drawnAt) ? r.drawnAt : '',
    swipedAt: validDate(r.swipedAt) ? r.swipedAt : '',
    fromExchange: !!r.fromExchange,
    revisited: !!r.revisited,
    exchanged: !!r.exchanged,
    revisitCount: Number(r.revisitCount) || 0,
    pool: oneLine(r.pool, 30),
    rid: oneLine(r._rid, 80),
    art: artRef(r.art, r.cardId || r.id)
  };
}

function readDays() {
  var dates = sortedDates();
  var out = [];
  for (var i = 0; i < dates.length; i++) {
    var bucket = safeGet(DAY_PREFIX + dates[i], null);
    var list = (bucket && Array.isArray(bucket.cards)) ? bucket.cards : [];
    var cards = [];
    for (var j = 0; j < list.length; j++) {
      var c = readCard(list[j]);
      if (c) cards.push(c);
    }
    if (cards.length) out.push({ date: dates[i], weekday: weekdayOf(dates[i]), cards: cards });
  }
  return out;
}

function readMyCards() {
  var v = safeGet('lc_my_cards', null);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { cards: [] };
  var list = Array.isArray(v.cards) ? v.cards : [];
  var active = Array.isArray(v.active) ? v.active : [];
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var c = list[i];
    if (!c || typeof c !== 'object') continue;
    out.push({
      id: oneLine(c.id, 80),
      name: oneLine(c.name, 40),
      front: oneLine(c.front, 120),
      back: oneLine(c.back, 120),
      categoryLabel: categoryLabel(c.category),
      custom: !!c.custom,
      active: active.indexOf(c.id) >= 0,
      art: artRef(c.art, c.id)
    });
  }
  return { cards: out };
}

// 引导页可能存过不同版本的字段（早期还有 gender / zodiac / age），
// 不做白名单：有啥列啥，认得的翻成中文，不认得的原样带标签列出。
function readProfile() {
  var p = safeGet('lc_profile', null);
  if (!p || typeof p !== 'object' || Array.isArray(p)) {
    return { done: false, fields: [], now: '', nowLabel: '', pace: '', paceLabel: '', companion: '' };
  }
  var LABEL = {
    done: '是否填过', now: '现在', pace: '节奏', companion: '身边',
    gender: '性别', zodiac: '星座', age: '年龄段'
  };
  var MAP = { now: NOW, pace: PACE, gender: GENDER };
  var fields = [];
  for (var k in p) {
    if (!Object.prototype.hasOwnProperty.call(p, k)) continue;
    var raw = p[k];
    var text = (MAP[k] && MAP[k][raw]) ? MAP[k][raw] : oneLine(raw, 40);
    if (raw === true) text = '是';
    if (raw === false) text = '否';
    if (!text) text = '没填';
    fields.push({ key: k, label: LABEL[k] || k, value: oneLine(raw, 40), text: text });
  }
  return {
    done: !!p.done,
    now: oneLine(p.now, 40),
    nowLabel: NOW[p.now] || oneLine(p.now, 40) || '没选',
    pace: oneLine(p.pace, 40),
    paceLabel: PACE[p.pace] || oneLine(p.pace, 40) || '没选',
    companion: oneLine(p.companion, 40),
    fields: fields
  };
}

function readPrefs() {
  var v = safeGet('lc_tasks', null);
  var ids = (v && Array.isArray(v.selected)) ? v.selected : [];
  var out = [];
  for (var i = 0; i < ids.length; i++) {
    out.push({ id: oneLine(ids[i], 40), label: PREF[ids[i]] || oneLine(ids[i], 40) });
  }
  return out;
}

/* ---------------- 完整本机快照 ---------------- */

// 只归一化本机图片目录前缀，其余值一字不改。备份的意义就是不挑字段。
function normalizeValue(v) {
  if (typeof v === 'string') {
    return v.replace(/wxfile:\/\/usr\//g, '本机图片/').replace(/http:\/\/tmp\//g, '本机图片/');
  }
  if (Array.isArray(v)) {
    var arr = [];
    for (var i = 0; i < v.length; i++) arr.push(normalizeValue(v[i]));
    return arr;
  }
  if (v && typeof v === 'object') {
    var o = {};
    for (var k in v) {
      if (Object.prototype.hasOwnProperty.call(v, k)) o[k] = normalizeValue(v[k]);
    }
    return o;
  }
  return v;
}

function readRawStorage() {
  var keys = [];
  try {
    if (typeof wx.getStorageInfoSync === 'function') {
      var info = wx.getStorageInfoSync();
      if (info && Array.isArray(info.keys)) keys = info.keys.slice();
    }
  } catch (e) { keys = []; }
  var fallback = ['lc_profile', 'lc_state', 'lc_today', 'lc_swaps', 'lc_swipes', 'lc_combo',
    'lc_tasks', 'lc_blind', 'lc_my_cards', 'lc_open_onboard', 'lc_first_swipe',
    'lc_deck_opened', 'lc_days_index', 'lc_days_schema'];
  for (var f = 0; f < fallback.length; f++) {
    if (keys.indexOf(fallback[f]) < 0) keys.push(fallback[f]);
  }
  var dates = sortedDates();
  for (var d = 0; d < dates.length; d++) {
    if (keys.indexOf(DAY_PREFIX + dates[d]) < 0) keys.push(DAY_PREFIX + dates[d]);
  }
  var out = {};
  for (var i = 0; i < keys.length; i++) {
    var k = String(keys[i]);
    if (k.indexOf('lc_') !== 0) continue;
    var v = safeGet(k, null);
    if (v === null || v === '') continue;
    out[k] = normalizeValue(v);
  }
  return out;
}

function build() {
  return {
    app: '大橘卡片',
    kind: '我点过的',
    v: VERSION,
    exportedAt: timeOf(new Date()),
    profile: readProfile(),
    myCards: readMyCards(),
    prefs: readPrefs(),
    days: readDays(),
    rawStorage: readRawStorage()
  };
}

/* ---------------- 输出格式 ---------------- */

function toText(s) {
  var L = [];
  L.push('大橘卡片 · 我点过的');
  L.push('导出时间：' + s.exportedAt);
  L.push('全部来自这台手机，没有上传过。');
  L.push('插画都是打包在小程序里的本地图，没有远程链接；自己加的背景图只记文件名。');
  L.push('文件末尾的结构化数据里另有本机全部记录的完整备份。');

  L.push('');
  L.push('— 引导时选的 —');
  if (s.profile.done) {
    var pf = s.profile.fields || [];
    if (!pf.length) {
      L.push('现在：' + s.profile.nowLabel);
      L.push('节奏：' + s.profile.paceLabel);
      L.push('身边：' + (s.profile.companion || '没选'));
    } else {
      for (var pi = 0; pi < pf.length; pi++) L.push(pf[pi].label + '：' + pf[pi].text);
    }
  } else {
    L.push('还没填');
  }

  L.push('');
  L.push('— 我加的卡 —');
  if (!s.myCards.cards.length) {
    L.push('还没有加过卡');
  } else {
    for (var i = 0; i < s.myCards.cards.length; i++) {
      var c = s.myCards.cards[i];
      L.push('· ' + c.name + '（' + c.categoryLabel + '）｜' +
        (c.active ? '放进了牌面' : '收着') + (c.custom ? '｜自己写的' : ''));
      if (c.front) L.push('  ' + c.front);
      if (c.back) L.push('  ' + c.back);
      var mineArt = artLine(c.art, '  ');
      if (mineArt) L.push(mineArt);
    }
  }

  L.push('');
  L.push('— 生活碎片里点过的 —');
  if (!s.prefs.length) L.push('没有点过');
  else {
    var labels = [];
    for (var k = 0; k < s.prefs.length; k++) labels.push(s.prefs[k].label);
    L.push(labels.join(' · '));
  }

  L.push('');
  L.push('— 本机还有这些 —');
  var rawKeys = Object.keys(s.rawStorage || {});
  var shownKeys = [];
  for (var rk = 0; rk < rawKeys.length; rk++) {
    if (rawKeys[rk] === 'lc_days_index' || rawKeys[rk].indexOf('lc_day_') === 0) continue;
    shownKeys.push(rawKeys[rk]);
  }
  shownKeys.sort();
  L.push(shownKeys.length ? shownKeys.join('、') : '没有别的记录');
  L.push('按天记录、每张卡的原始字段和上面这些键的完整内容，都在文件末尾的结构化数据里。');

  L.push('');
  L.push('— 按天记下的 —');
  if (!s.days.length) {
    L.push('还没有留下卡片');
  } else {
    for (var d = 0; d < s.days.length; d++) {
      var day = s.days[d];
      L.push('');
      L.push(day.date + (day.weekday ? ' ' + day.weekday : ''));
      for (var j = 0; j < day.cards.length; j++) {
        var card = day.cards[j];
        var extra = [];
        if (card.fromExchange) extra.push('换来的');
        if (card.revisited) extra.push('回来过');
        L.push('  · ' + card.name + '（' + card.categoryLabel + '）｜' + card.gestureLabel +
          (extra.length ? '｜' + extra.join('、') : ''));
        if (card.front) L.push('    ' + card.front);
        if (card.back) L.push('    ' + card.back);
        var dayArt = artLine(card.art, '    ');
        if (dayArt) L.push(dayArt);
        if (card.swipedAt && card.swipedAt !== day.date) L.push('    选择在 ' + card.swipedAt);
      }
    }
  }

  L.push('');
  L.push('— 完 —');
  return L.join('\n');
}

function toJson(s) {
  return JSON.stringify(s, null, 2);
}

// 一个文件两头用：前半给人读，后半是结构化数据，便于以后存档或做导入
function toFile(s) {
  return toText(s) + '\n\n----- 结构化数据（JSON）-----\n' + toJson(s) + '\n';
}

function fileName() {
  return '大橘卡片-我点过的-' + fileTag(new Date()) + '.txt';
}

/* ---------------- 落地通道 ---------------- */

// 只清理本模块自己生成的旧导出文件，绝不碰自定义卡背景图等同目录其他文件
function cleanup(fs, root) {
  try {
    if (typeof fs.readdirSync !== 'function') return;
    var names = fs.readdirSync(root) || [];
    for (var i = 0; i < names.length; i++) {
      var n = String(names[i]);
      if (n.indexOf(root + '/') === 0) n = n.slice(root.length + 1);
      if (n.indexOf(FILE_PREFIX) !== 0) continue;
      try {
        if (typeof fs.unlinkSync === 'function') fs.unlinkSync(root + '/' + n);
      } catch (e) { /* 单个删不掉不影响本次导出 */ }
    }
  } catch (e) { /* 读不到目录就跳过清理 */ }
}

function writeFile(content, cb) {
  var fs = (typeof wx.getFileSystemManager === 'function') ? wx.getFileSystemManager() : null;
  var root = wx.env && wx.env.USER_DATA_PATH;
  if (!fs || !root) { cb(new Error('no file system'), ''); return; }
  var name = FILE_PREFIX + fileTag(new Date()) + '.txt';
  var path = root + '/' + name;
  cleanup(fs, root);
  try {
    if (typeof fs.writeFileSync === 'function') {
      fs.writeFileSync(path, content, 'utf8');
    } else if (typeof fs.writeFile === 'function') {
      fs.writeFile({
        filePath: path, data: content, encoding: 'utf8',
        success: function () { cb(null, path); },
        fail: function () { cb(new Error('write failed'), ''); }
      });
      return;
    } else {
      cb(new Error('no write api'), '');
      return;
    }
    cb(null, path);
  } catch (e) {
    cb(e, '');
  }
}

// 能力不可用 / 文件分享失败时统一降级：至少把文字交到用户手上
function copy(text, cb) {
  if (typeof wx.setClipboardData !== 'function') {
    if (cb) cb(new Error('no clipboard'));
    return;
  }
  wx.setClipboardData({
    data: text,
    success: function () { if (cb) cb(null); },
    fail: function (e) { if (cb) cb(e || new Error('copy failed')); }
  });
}

module.exports = {
  VERSION: VERSION,
  FILE_PREFIX: FILE_PREFIX,
  build: build,
  toText: toText,
  toJson: toJson,
  toFile: toFile,
  fileName: fileName,
  writeFile: writeFile,
  copy: copy
};
