// 按天归档：历史卡片记录的唯一真源，全部只存本机。
//
// 键结构：
//   lc_days_index        ["2026-11-10", ...]  有记录的日子，升序
//   lc_day_<YYYY-MM-DD>  { date, v, cards[] }  那天的全部卡片（划过的 + 没划的）
//   lc_days_schema       1                    结构版本，用于旧数据一次性搬家
//
// 归日规则：按 drawnAt（发牌日）归桶。swipedAt 只记「划卡当天」供兑换累计，
// 重新划卡时记录不换桶，历史不被改写。gesture 为 null 表示那天没动过，同样是记录。
//
// 兼容缝：store.js 的 getUserCards / saveUserCards 仍拿扁平数组、仍整份写回，
// 本模块负责拆桶、增量落盘和索引维护，因此上层 20 余处调用一行都不用改。
// 设计说明见仓库根《本地存储-按天归档设计.md》。

var INDEX_KEY = 'lc_days_index';
var PREFIX = 'lc_day_';
var LEGACY_KEY = 'lc_user_cards';
var SCHEMA_KEY = 'lc_days_schema';
var SCHEMA = 1;

// 进程内缓存：冷启动读一次全量，之后 all() 不再反复读 storage。
var _cache = null;
// 上一次写入失败的日期桶，下次 replaceAll 强制重试，避免静默丢数据。
var _pending = {};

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

function safeSet(key, value) {
  try {
    wx.setStorageSync(key, value);
    return true;
  } catch (e) {
    return false;
  }
}

function safeRemove(key) {
  try {
    wx.removeStorageSync(key);
    return true;
  } catch (e) {
    return false;
  }
}

// 纯数据对象的深拷贝；异常时退回原值，绝不打断调用方
function copy(v) {
  if (v === null || typeof v !== 'object') return v;
  try {
    return JSON.parse(JSON.stringify(v));
  } catch (e) {
    return v;
  }
}

function todayStr() {
  var d = new Date();
  return d.getFullYear() + '-' +
    ('0' + (d.getMonth() + 1)).slice(-2) + '-' +
    ('0' + d.getDate()).slice(-2);
}

function pad2(n) {
  var s = String(n);
  return s.length < 2 ? '0' + s : s;
}

function validDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
}

function dayKey(date) {
  return PREFIX + date;
}

// 缺 _rid 的旧记录按「日期 + 序号 + 卡 id」生成一个稳定标识。
// 必须可重现：重复迁移、冷启动、整份写回时都要得到同一个值，否则去重和覆盖率校验会把同一条当新记录。
function stableRid(date, seq, rec) {
  var base = String(rec && (rec.cardId || rec.id || rec.name || ''));
  return 'm_' + String(date).replace(/-/g, '') + '_' + seq + '_' + base;
}

// 老记录可能缺 drawnAt / _rid / cardId，统一补齐；不让脏数据进桶
function normalizeRecord(r, fallbackDate, seq) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  var rec = copy(r);
  var d = validDate(rec.drawnAt) ? rec.drawnAt :
    (validDate(rec.swipedAt) ? rec.swipedAt : fallbackDate);
  if (!validDate(d)) d = todayStr();
  rec.drawnAt = d;
  if (!rec._rid) rec._rid = stableRid(d, seq, rec);
  if (!rec.cardId && rec.id) rec.cardId = rec.id;
  if (!rec.id && rec.cardId) rec.id = rec.cardId;
  return rec;
}

function uniqSorted(list) {
  var seen = {};
  var out = [];
  for (var i = 0; i < list.length; i++) {
    if (!validDate(list[i]) || seen[list[i]]) continue;
    seen[list[i]] = true;
    out.push(list[i]);
  }
  out.sort();
  return out;
}

function sameArray(a, b) {
  if (a.length !== b.length) return false;
  for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameCards(a, b) {
  if (a.length !== b.length) return false;
  for (var i = 0; i < a.length; i++) {
    try {
      if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return false;
    } catch (e) {
      return false;
    }
  }
  return true;
}

// 索引万一写失败，仍能从 storage 的键列表里把按天桶找回来
function discoverDates() {
  try {
    if (typeof wx.getStorageInfoSync !== 'function') return [];
    var info = wx.getStorageInfoSync();
    if (!info || !Array.isArray(info.keys)) return [];
    var out = [];
    for (var i = 0; i < info.keys.length; i++) {
      var k = String(info.keys[i]);
      if (k.indexOf(PREFIX) === 0 && validDate(k.slice(PREFIX.length))) {
        out.push(k.slice(PREFIX.length));
      }
    }
    return out;
  } catch (e) {
    return [];
  }
}

/* ---------------- 旧数据一次性搬家 ---------------- */

// 幂等：任何一步失败都保留 lc_user_cards，下次启动重试；重复迁移按 _rid 去重。
function migrateOnce() {
  if (Number(safeGet(SCHEMA_KEY, 0)) === SCHEMA) {
    // 上次已搬完，只是删旧键没成功
    if (safeGet(LEGACY_KEY, null) !== null) safeRemove(LEGACY_KEY);
    return;
  }

  var legacy = safeGet(LEGACY_KEY, null);
  var rawIdx = safeGet(INDEX_KEY, []);
  var idx = Array.isArray(rawIdx) ? rawIdx.slice() : [];
  idx = idx.concat(discoverDates());

  if (!Array.isArray(legacy) || legacy.length === 0) {
    // 新装用户：直接落版本号
    if (!safeSet(SCHEMA_KEY, SCHEMA)) return;
    safeRemove(LEGACY_KEY);
    return;
  }

  var days = {};
  var seen = {};
  var i, j, d;

  // 先把已经存在的按天桶读进来，避免重复启动时覆盖掉新数据
  var dates = uniqSorted(idx);
  for (i = 0; i < dates.length; i++) {
    d = dates[i];
    var bucket = safeGet(dayKey(d), null);
    var cards = (bucket && Array.isArray(bucket.cards)) ? bucket.cards : [];
    days[d] = { date: d, v: SCHEMA, cards: [] };
    for (j = 0; j < cards.length; j++) {
      var nr = normalizeRecord(cards[j], d, j);
      if (nr && !seen[nr._rid]) {
        seen[nr._rid] = true;
        days[d].cards.push(nr);
      }
    }
  }

  // 旧扁平数组只归一化一次；后面分桶和覆盖率校验都复用这份结果
  var legacyRecs = [];
  for (i = 0; i < legacy.length; i++) {
    var lr = normalizeRecord(legacy[i], todayStr(), i);
    if (lr) legacyRecs.push(lr);
  }
  // 再按 drawnAt 分桶；同时记下必须覆盖到的 _rid 集合
  var want = {};
  for (i = 0; i < legacyRecs.length; i++) {
    var rec = legacyRecs[i];
    want[rec._rid] = true;
    d = rec.drawnAt;
    if (!days[d]) days[d] = { date: d, v: SCHEMA, cards: [] };
    if (seen[rec._rid]) continue;
    seen[rec._rid] = true;
    days[d].cards.push(rec);
  }

  // 覆盖率校验：旧数组里每一条都得能在新桶里找到（按 _rid，重复 id 只算一次）
  for (var rid in want) {
    if (Object.prototype.hasOwnProperty.call(want, rid) && !seen[rid]) return;
  }

  var finalDates = uniqSorted(Object.keys(days));
  var ok = true;
  for (i = 0; i < finalDates.length; i++) {
    d = finalDates[i];
    if (!safeSet(dayKey(d), days[d])) ok = false;
  }
  if (!ok || !safeSet(INDEX_KEY, finalDates) || !safeSet(SCHEMA_KEY, SCHEMA)) return;
  safeRemove(LEGACY_KEY);
}

/* ---------------- 缓存装载 ---------------- */

function load() {
  if (_cache) return _cache;
  migrateOnce();

  var raw = safeGet(INDEX_KEY, []);
  var dates = uniqSorted((Array.isArray(raw) ? raw : []).concat(discoverDates()));
  var days = {};
  var flat = [];
  for (var i = 0; i < dates.length; i++) {
    var d = dates[i];
    var bucket = safeGet(dayKey(d), null);
    var cards = (bucket && Array.isArray(bucket.cards)) ? bucket.cards : [];
    var norm = [];
    for (var j = 0; j < cards.length; j++) {
      var r = normalizeRecord(cards[j], d, j);
      if (r) norm.push(r);
    }
    days[d] = { date: d, v: SCHEMA, cards: norm };
    for (j = 0; j < norm.length; j++) flat.push(norm[j]);
  }
  _cache = { index: dates, days: days, flat: flat };
  return _cache;
}

/* ---------------- 对外方法 ---------------- */

// 全历史扁平视图：发牌权重、兑换累计、卡册都靠它，语义与旧 lc_user_cards 完全一致
function all() {
  var c = load();
  var out = [];
  for (var i = 0; i < c.flat.length; i++) out.push(copy(c.flat[i]));
  return out;
}

// 整份写回：按 drawnAt 重新分桶 → 与缓存 diff → 只写变化的那几天
function replaceAll(list) {
  var c = load();
  var src = Array.isArray(list) ? list : [];
  var grouped = {};
  var i, d;
  for (i = 0; i < src.length; i++) {
    var rec = normalizeRecord(src[i], todayStr(), i);
    if (!rec) continue;
    d = rec.drawnAt;
    if (!grouped[d]) grouped[d] = [];
    grouped[d].push(rec);
  }

  var newDates = uniqSorted(Object.keys(grouped));
  var allDates = uniqSorted(c.index.concat(newDates));
  var newDays = {};
  for (i = 0; i < newDates.length; i++) {
    d = newDates[i];
    newDays[d] = { date: d, v: SCHEMA, cards: grouped[d] };
  }

  var stillPending = {};
  for (i = 0; i < allDates.length; i++) {
    d = allDates[i];
    var oldCards = c.days[d] ? c.days[d].cards : [];
    var newCards = newDays[d] ? newDays[d].cards : [];
    if (sameCards(oldCards, newCards) && !_pending[d] && !stillPending[d]) continue;
    var written = newDays[d] ? safeSet(dayKey(d), newDays[d]) : safeRemove(dayKey(d));
    if (!written) stillPending[d] = true;
  }
  _pending = stillPending;

  if (!sameArray(c.index, newDates)) safeSet(INDEX_KEY, newDates);

  var flat = [];
  for (i = 0; i < newDates.length; i++) {
    var arr = newDays[newDates[i]].cards;
    for (var j = 0; j < arr.length; j++) flat.push(arr[j]);
  }
  _cache = { index: newDates, days: newDays, flat: flat };
  return Object.keys(_pending).length === 0;
}

// 单日对象（副本），读一个 key
function day(date) {
  if (!validDate(date)) return { date: String(date || ''), v: SCHEMA, cards: [] };
  var c = load();
  return c.days[date] ? copy(c.days[date]) : { date: date, v: SCHEMA, cards: [] };
}

// 那天全部卡片：划过的和没划的都在
function dayCards(date) {
  return day(date).cards;
}

// 月历圆点：只读索引，不再遍历全部历史记录
function monthMarks(year, month) {
  try {
    var prefix = Number(year) + '-' + pad2(Number(month));
    var c = load();
    var out = {};
    for (var i = 0; i < c.index.length; i++) {
      var d = c.index[i];
      if (String(d).slice(0, 7) === prefix && c.days[d]) {
        out[d] = c.days[d].cards.length;
      }
    }
    return out;
  } catch (e) {
    return {};
  }
}

// 抽屉回看：把那天分成「划过的」和「没划的」，不做任何数量评价
function daySummary(date) {
  var cards = dayCards(date);
  var out = {
    date: String(date || ''),
    all: [],
    swiped: [],
    untouched: [],
    byGesture: { up: [], down: [], hold: [] }
  };
  for (var i = 0; i < cards.length; i++) {
    var c = copy(cards[i]);
    out.all.push(c);
    if (c.gesture === 'up' || c.gesture === 'down' || c.gesture === 'hold') {
      out.swiped.push(c);
      out.byGesture[c.gesture].push(c);
    } else {
      out.untouched.push(c);
    }
  }
  return out;
}

// 恢复首次体验：清掉全部按天键和索引；前缀枚举不可用也能靠索引兜底
function clearDays() {
  var keys = [];
  try {
    if (typeof wx.getStorageInfoSync === 'function') {
      var info = wx.getStorageInfoSync();
      if (info && Array.isArray(info.keys)) keys = info.keys.slice();
    }
  } catch (e) {
    keys = [];
  }
  // 直接读索引，不经过 load()：避免清空之后 migrateOnce 又把版本号写回来。
  // 索引已被别处先删、或 getStorageInfoSync 不可用时，退回内存缓存里的日期清单。
  var raw = safeGet(INDEX_KEY, []);
  var dates = Array.isArray(raw) ? raw : [];
  if (dates.length === 0 && _cache && Array.isArray(_cache.index)) {
    dates = _cache.index.slice();
  }
  var i;
  for (i = 0; i < dates.length; i++) {
    var k = dayKey(dates[i]);
    if (keys.indexOf(k) < 0) keys.push(k);
  }
  for (i = 0; i < keys.length; i++) {
    if (String(keys[i]).indexOf(PREFIX) === 0) safeRemove(keys[i]);
  }
  safeRemove(INDEX_KEY);
  safeRemove(SCHEMA_KEY);
  safeRemove(LEGACY_KEY);
  _cache = null;
  _pending = {};
}

// 仅供回归脚本模拟冷启动；运行时不要调用
function _resetCache() {
  _cache = null;
  _pending = {};
}

module.exports = {
  INDEX_KEY: INDEX_KEY,
  PREFIX: PREFIX,
  LEGACY_KEY: LEGACY_KEY,
  SCHEMA_KEY: SCHEMA_KEY,
  SCHEMA: SCHEMA,
  all: all,
  replaceAll: replaceAll,
  day: day,
  dayCards: dayCards,
  monthMarks: monthMarks,
  daySummary: daySummary,
  clearDays: clearDays,
  _resetCache: _resetCache
};
