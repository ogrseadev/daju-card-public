// 页面唯一数据入口。所有 storage 读写包 try/catch，异常时返回安全默认值，绝不抛错。
// 注意：lastVisitAt / absentDays 只用于发牌权重，不对外展示任何天数。

var CARDS_MODULE = require('../data/cards.js');
var deck = require('./deck.js');
var profile = require('./profile.js');
var custom = require('./custom.js');
var dayStore = require('./day-store.js'); // 历史记录按天归档的唯一真源

var CARDS = CARDS_MODULE.CARDS;

// userCards 已不再是运行时真源：只由 day-store 在旧数据搬家时读一次，
// 本文件此后只通过 dayStore.all() / replaceAll() 读写历史记录。
var KEYS = {
  userCards: 'lc_user_cards',
  state: 'lc_state',
  today: 'lc_today',
  swaps: 'lc_swaps',
  swipes: 'lc_swipes',
};

var VALID_GESTURES = ['up', 'down', 'hold'];
var TIERS = ['daily', 'weekly', 'monthly'];
var POOL_BY_TIER = { daily: 'daily', weekly: 'weekly', monthly: 'monthly' };
// 兑换专属卡池：只从兑换来，不进日常牌堆，也不参与旧卡回访。
var EXCHANGE_POOLS = { daily: true, weekly: true, monthly: true };

// 回响卡出现概率：今天之前划过的卡小概率回来（规则 6 / SPEC-P0-03），不是每次都来
var REVISIT_CHANCE = 0.4;

// 每条 user_cards 记录的唯一标识，用于精准撤销（避免同名卡撤错，P3）
var _ridSeq = 0;
function nextRid() {
  _ridSeq += 1;
  return 'r' + _ridSeq.toString(36) + '_' + Date.now().toString(36);
}

/* ---------------- 基础工具 ---------------- */

function todayStr() {
  var d = new Date();
  var y = d.getFullYear();
  var m = ('0' + (d.getMonth() + 1)).slice(-2);
  var day = ('0' + d.getDate()).slice(-2);
  return y + '-' + m + '-' + day;
}

function parseDay(s) {
  var p = String(s || '').split('-');
  return Date.UTC(Number(p[0]) || 1970, (Number(p[1]) || 1) - 1, Number(p[2]) || 1);
}

function daysBetween(from, to) {
  var diff = Math.round((parseDay(to) - parseDay(from)) / 86400000);
  return diff > 0 ? diff : 0;
}

function copyObj(src) {
  var out = {};
  if (!src || typeof src !== 'object') return out;
  for (var k in src) {
    if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = src[k];
  }
  return out;
}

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

/* ---------------- 内部读取 ---------------- */

// 全历史扁平视图来自按天归档层，语义与旧的 lc_user_cards 数组完全一致。
// 所以本文件 20 余处调用（发牌权重 / 兑换 / 卡册 / 划卡）一行都不用改：
// 拿到的仍是扁平数组，改完照旧整份写回，归档层负责拆桶与增量落盘。
function getUserCards() {
  try {
    return dayStore.all();
  } catch (e) {
    return [];
  }
}

function saveUserCards(list) {
  try {
    return dayStore.replaceAll(list);
  } catch (e) {
    return false;
  }
}

function getState() {
  var v = safeGet(KEYS.state, {});
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  return v;
}

function saveState(st) {
  return safeSet(KEYS.state, st);
}

function findCard(cardId) {
  for (var i = 0; i < CARDS.length; i++) {
    if (CARDS[i].id === cardId) return CARDS[i];
  }
  return null;
}

// 定稿规则「类型错开」的类别来源：今天「我设的」自定义卡覆盖了哪些类别。
// 只取类别、不取卡片内容；读取异常时返回空集合 = 不做限制，保证发牌永远可用。
function excludedCategories() {
  try {
    var mine = custom.activeCards();
    var seen = {};
    var out = [];
    for (var i = 0; i < mine.length; i++) {
      var cat = mine[i] && mine[i].category;
      if (cat && cat !== 'extra' && !seen[cat]) {
        seen[cat] = true;
        out.push(cat);
      }
    }
    return out;
  } catch (e) {
    return [];
  }
}

/* ---------------- 今日牌面与「我加的卡」对齐 ---------------- */

// 用户加的卡永远排在最前：首页第一屏就能看见，不用往下翻。
// 新发牌 / 命中当日缓存 / 任务页同步，三条路径共用这一套顺序，避免时前时后。
// 旧的自定义卡（已取消勾选或已移除）不再保留；其余卡按原顺序跟上，按 id 去重。
function boardWithMine(cards) {
  var src = Array.isArray(cards) ? cards : [];
  var mine = custom.activeCards();
  var board = [];
  var seen = {};
  var i;
  for (i = 0; i < mine.length; i++) {
    if (!mine[i] || seen[mine[i].id]) continue;
    seen[mine[i].id] = true;
    board.push(copyObj(mine[i]));
  }
  for (i = 0; i < src.length; i++) {
    var c = src[i];
    if (!c || c.custom || seen[c.id]) continue;
    seen[c.id] = true;
    board.push(copyObj(c));
  }
  var changed = board.length !== src.length;
  if (!changed) {
    for (i = 0; i < board.length; i++) {
      if (board[i].id !== src[i].id) { changed = true; break; }
    }
  }
  return { cards: board, changed: changed };
}

// 牌面里新增的卡补一条「未划」记录，否则划卡时 markCard / 相册都找不到它。
// 已划过的记录一律保留且不再重复补记录（首页会按今天的划卡记录把它设为 gone）。
// 不再选中的自定义卡，清掉它未划的那条。无变化时不写 storage。
function alignRecords(board) {
  var today = todayStr();
  var active = custom.activeCards();
  var activeIds = {};
  var i;
  for (i = 0; i < active.length; i++) activeIds[active[i].id] = true;

  var boardIds = {};
  for (i = 0; i < board.length; i++) {
    if (board[i]) boardIds[board[i].id] = true;
  }

  var recs = getUserCards();
  var kept = [];
  var seenToday = {};
  var dirty = false;
  for (i = 0; i < recs.length; i++) {
    var r = recs[i];
    if (!r) continue;
    if (r.custom && !activeIds[r.cardId] && !r.gesture) { dirty = true; continue; }
    // 「我加的」卡顶替了同 id 的随机卡时，不留下重复的未划记录
    if (!r.custom && !r.gesture && activeIds[r.cardId] && r.drawnAt === today) {
      dirty = true;
      continue;
    }
    if (r.drawnAt === today && boardIds[r.cardId]) seenToday[r.cardId] = true;
    kept.push(r);
  }
  for (i = 0; i < board.length; i++) {
    var c = board[i];
    if (!c || seenToday[c.id]) continue;
    kept.push(makeRecord(c));
    seenToday[c.id] = true;
    dirty = true;
  }
  if (dirty) saveUserCards(kept);
}

// 一条 user_cards 记录 = 完整卡字段 + 抽取/手势元数据
function makeRecord(card, extra) {
  var rec = {
    id: card.id,
    cardId: card.id,
    category: card.category,
    name: card.name,
    front: card.front,
    back: card.back,
    weight: card.weight,
    pool: card.pool,
    drawnAt: todayStr(),
    swipedAt: null, // 划卡当天；兑换按「有上划的日子」累计，旧记录为空时回退 drawnAt
    gesture: null,
    exchanged: false,
    revisitCount: 0,
    fromExchange: false,
    _rid: nextRid()
  };
  if (card.revisited) rec.revisited = true;
  if (card.custom) rec.custom = true;
  if (card.source) rec.source = card.source;
  // 自定义卡的背景图不在内置卡池里，划过后按 cardId 补不到，必须随记录一路带走：
  // 首页「今天划过的」/ 任务页「今天的决定」/ 抽屉相册与日历都读这里。
  if (card.art) rec.art = card.art;
  if (extra) {
    for (var k in extra) {
      if (Object.prototype.hasOwnProperty.call(extra, k)) rec[k] = extra[k];
    }
  }
  return rec;
}

/* ---------------- 对外方法 ---------------- */

function drawToday() {
  var today = todayStr();
  var cached = safeGet(KEYS.today, null);
  var hasBoard = !!(cached && cached.date === today &&
                    Array.isArray(cached.cards) && cached.cards.length > 0);

  if (!hasBoard) {
    var savedState = getState();
    var absent = savedState.lastVisitAt ? daysBetween(savedState.lastVisitAt, today) : 0;
    var drawState = copyObj(savedState);
    drawState.lastVisitAt = today;
    drawState.absentDays = absent;
    // 类型错开：把「我设的」类别交给 deck 排除，随机牌只从剩余类别来
    drawState.excludeCats = excludedCategories();

    // 回响卡（SPEC-P0-03）：今天之前曾上划过的卡，小概率回来，视觉变旧
    var historyUp = getUserCards().filter(function (r) {
      // 兑换卡是自动收进「做过」的，不算用户划过的日子，不该被回访机制放回牌面。
      return r && r.gesture === 'up' && r.drawnAt !== today &&
        !r.fromExchange && !EXCHANGE_POOLS[r.pool];
    });
    if (historyUp.length && Math.random() < REVISIT_CHANCE) {
      var rp = historyUp[Math.floor(Math.random() * historyUp.length)];
      if (findCard(CARDS, rp.cardId)) drawState.revisitCardId = rp.cardId;
    }

    var batch = deck.weightedDraw(CARDS, getUserCards(), drawState);
    if (!Array.isArray(batch)) batch = [];

    saveState(drawState);
    safeSet(KEYS.today, { date: today, cards: batch });
    cached = { date: today, cards: batch };
  }

  // 无论新发牌还是命中当日缓存，都把「我加的卡」对齐到牌面最前面。
  // 缓存短路曾让任务页新增的卡漏在牌面外，这里统一兜住。
  var merged = boardWithMine(cached.cards);
  if (merged.changed || !hasBoard) {
    safeSet(KEYS.today, { date: today, cards: merged.cards });
  }
  alignRecords(merged.cards); // 今日新发的牌落入 user_cards，等待点选 / 划卡

  var result = [];
  for (var k = 0; k < merged.cards.length; k++) result.push(copyObj(merged.cards[k]));
  return result;
}

function markCard(cardId, gesture) {
  if (!cardId) return;
  var valid = false;
  for (var i = 0; i < VALID_GESTURES.length; i++) {
    if (VALID_GESTURES[i] === gesture) { valid = true; break; }
  }
  if (!valid) return;

  var nowDay = todayStr();
  var recs = getUserCards();
  var target = -1;   // 优先改「未划」的那条
  var fallback = -1; // 否则改最新一条
  for (var j = 0; j < recs.length; j++) {
    if (recs[j] && recs[j].cardId === cardId) {
      fallback = j;
      if (recs[j].gesture === null || recs[j].gesture === undefined) target = j;
    }
  }
  if (target < 0) target = fallback;

  var before = (target >= 0 && recs[target]) ? recs[target].gesture : null;
  if (target < 0) {
    var card = findCard(cardId);
    if (!card) return;
    recs.push(makeRecord(card, { gesture: gesture, swipedAt: nowDay }));
  } else {
    recs[target].gesture = gesture;
    recs[target].swipedAt = nowDay; // 重新划卡时以这次的日期归日
  }
  saveUserCards(recs);
  adjustSwipeCount(before, gesture);
}

function undoCard(cardId) {
  if (!cardId) return;
  var recs = getUserCards();
  var target = -1;
  for (var i = 0; i < recs.length; i++) {
    if (recs[i] && recs[i].cardId === cardId && recs[i].gesture) target = i;
  }
  if (target < 0) return;
  var before = recs[target].gesture;
  recs[target].gesture = null; // 撤销后不再算作「有上划」；exchanged 等标记保留
  recs[target].swipedAt = null;
  saveUserCards(recs);
  adjustSwipeCount(before, null);
}

function getDesk() {
  var recs = getUserCards();
  var out = [];
  for (var i = 0; i < recs.length; i++) {
    if (recs[i] && recs[i].gesture === 'up') out.push(copyObj(recs[i]));
  }
  return out;
}

function getAlbum() {
  var recs = getUserCards();
  var album = { up: [], hold: [], down: [] };
  for (var i = 0; i < recs.length; i++) {
    var r = recs[i];
    if (!r) continue;
    if (r.gesture === 'up' || r.gesture === 'hold' || r.gesture === 'down') {
      album[r.gesture].push(copyObj(r));
    }
  }
  return album;
}

/* ---------------- 日历回看（按天归档层直接读单日桶） ---------------- */

// 返回 { 'YYYY-MM-DD': 当天卡片数 }，只用于日历上一个极淡的小圆点。
// 现在只读日期索引，不再遍历全部历史记录。
function getMonthMarks(year, month) {
  try {
    return dayStore.monthMarks(year, month);
  } catch (e) {
    return {};
  }
}

// 某一天的全部卡片：划过的和没划的都在（全量回看数据，按天归档层不做过滤）。
// 抽屉日历下面已改读 getDaySummary(date).swiped：没划过的卡不再占位、不再画成半透明，
// 所以不要用本函数的返回值直接渲染那排缩略图；它留给按天归档 / 导出等全量读取。
function getDayCards(date) {
  try {
    return dayStore.dayCards(date);
  } catch (e) {
    return [];
  }
}

// 抽屉回看分组：划过的 / 没划的 / 按手势分好的三组。
// 只是把那天的记录分开放，不计数评价、不比较、不展示天数。
function getDaySummary(date) {
  try {
    return dayStore.daySummary(date);
  } catch (e) {
    return {
      date: String(date || ''), all: [], swiped: [], untouched: [],
      byGesture: { up: [], down: [], hold: [] }
    };
  }
}

// 今天的划卡汇总：只取当天、已划过的记录，供首页底部缩略卡展示。
// 纯读取、不写任何字段；不统计数量、不排序评价，只按记录顺序给一张张小图。
function getTodaySwiped() {
  try {
    var today = todayStr();
    var recs = getUserCards();
    var out = [];
    for (var i = 0; i < recs.length; i++) {
      var r = recs[i];
      if (!r || r.drawnAt !== today || !r.gesture) continue;
      var c = copyObj(r);
      // makeRecord 早期未存 art，这里按 cardId 从卡池补一次，缩略图才能显示插画
      if (!c.art) {
        for (var j = 0; j < CARDS.length; j++) {
          if (CARDS[j].id === c.cardId && CARDS[j].art) { c.art = CARDS[j].art; break; }
        }
      }
      out.push(c);
    }
    return out;
  } catch (e) {
    return [];
  }
}

// 任务页「今天的状态」：只取今天、已划过的卡，带状态标签与唯一 _rid 供精准重置（撤销）。
// 与 getAlbum（全历史混合）不同，这里严格按今天筛选，避免把很久以前划过的卡误当成「今天的」。
function getTodayAlbum() {
  try {
    var today = todayStr();
    var groups = [
      { key: 'up', label: '做了' },
      { key: 'hold', label: '先放着' },
      { key: 'down', label: '今天不做' }
    ];
    var recs = getUserCards();
    var out = [];
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g];
      for (var i = 0; i < recs.length; i++) {
        var r = recs[i];
        if (!r || r.drawnAt !== today || r.gesture !== group.key) continue;
        var c = copyObj(r);
        if (!c.art) {
          for (var j = 0; j < CARDS.length; j++) {
            if (CARDS[j].id === c.cardId && CARDS[j].art) { c.art = CARDS[j].art; break; }
          }
        }
        out.push({
          key: group.key + '-' + (c._rid || c.id),
          id: c.id,
          rid: c._rid,
          name: c.name || '',
          status: group.label,
          art: c.art || '',
          category: c.category || 'extra',
          leaving: false
        });
      }
    }
    return out;
  } catch (e) {
    return [];
  }
}

// 任务页里加/删/勾选卡片后，立即把「今天选中的卡」同步进牌面。
// 已划过的记录一律保留，只清理「未划且不再选中」的自定义卡。
// 冷启动先落在生活碎片页（今天还没发过牌）时，也先把今天的牌发好，
// 否则 syncTaskCards 会直接返回 false，回首页前牌面里一张「我加的卡」都没有。
function syncTaskCards() {
  try {
    var today = todayStr();
    var cached = safeGet(KEYS.today, null);
    if (!cached || cached.date !== today || !Array.isArray(cached.cards)) {
      drawToday(); // 内部同样会把「我加的卡」对齐到牌面最前
      return true;
    }
    var merged = boardWithMine(cached.cards);
    safeSet(KEYS.today, { date: today, cards: merged.cards });
    alignRecords(merged.cards);
    return true;
  } catch (e) {
    return false;
  }
}

function exchangeStatus() {
  var st = copyObj(getState());
  st.today = todayStr(); // 仅供 deck 判定「当天」，不写入 state
  var recs = getUserCards();
  return {
    daily: deck.exchangeCheck(recs, st, 'daily'),
    weekly: deck.exchangeCheck(recs, st, 'weekly'),
    monthly: deck.exchangeCheck(recs, st, 'monthly')
  };
}

// 兑换专属卡不进待划牌面：清掉旧版本留在 lc_today 里的兑换卡，
// 并把旧版本留下的「未划」兑换记录收编成已做（沿用原归日，不伪造滑动时间）。
// 只在真的兑到卡时跑一次；返回值表示 recs 是否被改过，由调用方统一落盘。
function settleExchangeCards(recs) {
  var changed = false;
  var i;
  for (i = 0; i < recs.length; i++) {
    var r = recs[i];
    if (!r || !r.fromExchange || r.gesture) continue;
    r.gesture = 'up';
    r.swipedAt = r.swipedAt || r.drawnAt || todayStr();
    changed = true;
  }
  var cache = safeGet(KEYS.today, null);
  if (cache && cache.date === todayStr() && Array.isArray(cache.cards)) {
    var kept = [];
    for (i = 0; i < cache.cards.length; i++) {
      var c = cache.cards[i];
      if (c && EXCHANGE_POOLS[c.pool]) continue; // 兑换池卡不该躺在待划牌面里
      kept.push(c);
    }
    if (kept.length !== cache.cards.length) {
      safeSet(KEYS.today, { date: cache.date, cards: kept });
    }
  }
  return changed;
}

// 2026-11-12 约定：日兑 / 周兑 / 月兑出现的那张卡，兑换即自动划入「做过」的队列。
// 不再并入今日牌面、不再等用户再划一次、不占当天 5 次划卡额度、不做别的交互。
// 揭晓浮层只是把抽到的卡给人看一眼，关掉就完事。
function doExchange(tier) {
  var valid = false;
  for (var i = 0; i < TIERS.length; i++) {
    if (TIERS[i] === tier) { valid = true; break; }
  }
  if (!valid) return null;

  var today = todayStr();
  var st = copyObj(getState());
  st.today = today;
  var recs = getUserCards();

  var check = deck.exchangeCheck(recs, st, tier);
  if (!check.ok) return null;

  var reward = deck.pickExchangeReward(CARDS, tier);
  if (!reward) return null;

  // 新规则不消耗卡片：资格按「上次兑换日之后有上划的日子」判定，
  // 兑换只把游标推到今天，历史卡片记录一个都不改写（不过期、不清零）。

  // 旧口径的遗留数据就地归位；与新记录一起整份写回，避免二次覆盖。
  settleExchangeCards(recs);

  // 奖励卡直接记为「做了」：桌面沉淀 / 相册 / 今天划过的 / 抽屉日历都读这里。
  // fromExchange 同时让 deck 不把它算作用户上划，兑换卡不会给自己攒下一轮资格。
  recs.push(makeRecord(reward, {
    gesture: 'up',
    swipedAt: today,
    pool: POOL_BY_TIER[tier],
    drawnAt: today,
    fromExchange: true
  }));
  saveUserCards(recs);

  // 不写 KEYS.today：兑换卡不是待划的牌，出现即已收好。

  // cursor = 本档上次兑换日，下一轮从它之后重新累计；不做日历倒计时、不提醒
  var cursor = copyObj(st.exchangeCursor);
  cursor[tier] = today;
  var nextState = copyObj(st);
  delete nextState.today;
  nextState.exchangeCursor = cursor;
  saveState(nextState);

  return copyObj(reward);
}

/* ---------------- 画像（转发 profile.js，纯净本地存储） ---------------- */

function getProfile() {
  try {
    return profile.getProfile();
  } catch (e) {
    return copyObj(profile.DEFAULT_PROFILE);
  }
}

function saveProfile(p) {
  try {
    profile.saveProfile(p);
  } catch (e) {
    // 本地写入失败也保持静默
  }
}

function skipProfile() {
  try {
    profile.skipProfile();
  } catch (e) {
    // 保持静默
  }
}

/* ---------------- 划卡次数（做=up / 不做=down，各每天最多 5 次） ---------------- */

var MAX_SWIPES_PER = 5;

// 跨天自动归零：日期不符即视为全新的一天
function readSwipes(today) {
  var v = safeGet(KEYS.swipes, null);
  if (v && typeof v === 'object' && !Array.isArray(v) &&
      v.date === today && typeof v.up === 'number' && typeof v.down === 'number') {
    return { date: today, up: v.up, down: v.down };
  }
  return { date: today, up: 0, down: 0 };
}

// before/after 取值：'up' | 'down' | 'hold' | null；仅 up/down 参与计数
function adjustSwipeCount(before, after) {
  if (before === after) return;
  var today = todayStr();
  var s = readSwipes(today);
  if (before === 'up') s.up = Math.max(0, s.up - 1);
  else if (before === 'down') s.down = Math.max(0, s.down - 1);
  if (after === 'up') s.up = Math.min(MAX_SWIPES_PER, s.up + 1);
  else if (after === 'down') s.down = Math.min(MAX_SWIPES_PER, s.down + 1);
  safeSet(KEYS.swipes, s);
}

// 该方向（做/不做）当天是否还能划
function canSwipe(gesture) {
  var today = todayStr();
  var s = readSwipes(today);
  if (gesture === 'up') return s.up < MAX_SWIPES_PER;
  if (gesture === 'down') return s.down < MAX_SWIPES_PER;
  return false; // hold 不限制、也不计入
}

// 首页文案：今天还能划 X 次（做剩余 + 不做剩余）
function getSwipesLeft() {
  try {
    var today = todayStr();
    var s = readSwipes(today);
    var left = Math.max(0, MAX_SWIPES_PER - s.up) + Math.max(0, MAX_SWIPES_PER - s.down);
    return left;
  } catch (e) {
    return 0;
  }
}

/* ---------------- 换牌（每天最多 3 次） ---------------- */

var MAX_SWAPS = 3;

// 跨天自动归零：日期不符即视为全新的一天
function readSwaps(today) {
  var v = safeGet(KEYS.swaps, null);
  if (v && typeof v === 'object' && !Array.isArray(v) &&
      v.date === today && typeof v.used === 'number') {
    // prev 是「换牌历史栈」：右滑回上一张靠它。旧数据没有 prev 就当作空栈。
    return { date: today, used: v.used, prev: Array.isArray(v.prev) ? v.prev : [] };
  }
  return { date: today, used: 0, prev: [] };
}

function getSwapsLeft() {
  try {
    var today = todayStr();
    var left = MAX_SWAPS - readSwaps(today).used;
    if (left < 0) left = 0;
    if (left > MAX_SWAPS) left = MAX_SWAPS;
    return left;
  } catch (e) {
    return 0;
  }
}

// 从 deck.weightedDraw 抽一张不在今天牌面中的新卡；极端情况下兜底随机取 base 卡
function drawReplacementCard(exclude) {
  // 左右滑换牌也遵守「类型错开」，与当天发牌同一套规则
  var excluded = excludedCategories();
  var drawState = { excludeCats: excluded };
  var tries = 0;
  while (tries < 12) {
    var batch = deck.weightedDraw(CARDS, getUserCards(), drawState);
    if (Array.isArray(batch)) {
      for (var i = 0; i < batch.length; i++) {
        if (batch[i] && !exclude[batch[i].id]) return copyObj(batch[i]);
      }
    }
    tries++;
  }
  var candidates = [];
  for (var j = 0; j < CARDS.length; j++) {
    if (CARDS[j] && CARDS[j].pool === 'base' && !exclude[CARDS[j].id]) candidates.push(CARDS[j]);
  }
  // 兜底候选同样先按类别错开；全被排除时静默回退全池（不发任何提示）
  var rest = [];
  for (var k = 0; k < candidates.length; k++) {
    if (excluded.indexOf(candidates[k].category) < 0) rest.push(candidates[k]);
  }
  if (rest.length > 0) candidates = rest;
  if (candidates.length === 0) return null;
  return copyObj(candidates[Math.floor(Math.random() * candidates.length)]);
}

function swapCard(cardId) {
  try {
    if (!cardId) return null;
    var today = todayStr();
    var swaps = readSwaps(today);
    if (swaps.used >= MAX_SWAPS) return null;

    var cached = safeGet(KEYS.today, null);
    if (!cached || cached.date !== today || !Array.isArray(cached.cards) || cached.cards.length === 0) return null;

    var cards = cached.cards;
    var idx = -1;
    var exclude = {};
    for (var i = 0; i < cards.length; i++) {
      if (cards[i]) {
        exclude[cards[i].id] = true;
        if (idx < 0 && cards[i].id === cardId) idx = i;
      }
    }
    if (idx < 0) return null; // 该卡不在今天牌面中

    var newCard = drawReplacementCard(exclude);
    if (!newCard) return null;

    var newCards = [];
    for (var j = 0; j < cards.length; j++) {
      newCards.push(j === idx ? newCard : cards[j]);
    }

    // 更新今日牌面缓存
    safeSet(KEYS.today, { date: today, cards: newCards });
    // 记一笔可回退的历史（连模板整张存下来）：右滑「回到上一张」要能原样换回来，
    // 光存 id 不够 —— 被换掉的可能是「我设的」自定义卡，findCard 在 CARDS 里找不到它。
    var hist = swaps.prev.concat([{ to: newCard.id, idx: idx, from: copyObj(cards[idx]) }]);
    if (hist.length > 30) hist = hist.slice(hist.length - 30);
    safeSet(KEYS.swaps, { date: today, used: swaps.used + 1, prev: hist });

    // 同步 user_cards：丢掉旧卡「未划」的那条记录，给新卡补一条。
    // 否则换牌后新卡没有记录，后续 markCard / getAlbum 都找不到它（左右滑换不动的根因）。
    var recs = getUserCards();
    var kept = [];
    for (var m = 0; m < recs.length; m++) {
      var r = recs[m];
      if (r && r.cardId === cardId && (r.gesture === null || r.gesture === undefined)) continue;
      kept.push(r);
    }
    kept.push(makeRecord(newCard));
    saveUserCards(kept);

    return copyObj(newCard);
  } catch (e) {
    return null;
  }
}

// 右滑 = 回到刚换掉的那张（撤销上一次换牌）。
// 不消耗、也不退还当日换牌次数：换出去的次数算「已经换了」，往回看是免费的，
// 所以次数用尽之后右滑依然能一路退回去，不会整天「滑不动」。
// 没有可退的历史时返回 null（页面据此说一句「已经是第一张啦」，不写记录）。
function undoSwap(cardId) {
  try {
    if (!cardId) return null;
    var today = todayStr();
    var swaps = readSwaps(today);
    var hist = swaps.prev;
    if (!hist.length) return null;

    var hit = -1;
    for (var i = hist.length - 1; i >= 0; i--) {
      if (hist[i] && hist[i].to === cardId) { hit = i; break; }
    }
    if (hit < 0) return null;

    var entry = hist[hit];
    var oldCard = entry && entry.from;
    if (!oldCard || !oldCard.id || oldCard.id === cardId) return null;

    // 这张已经划走了（上滑 / 下滑 / 先放着）→ 不能再把牌面往回改，
    // 否则等于把一张处理过的卡复活回今日牌面。
    var recsNow = getUserCards();
    for (var q = 0; q < recsNow.length; q++) {
      var rq = recsNow[q];
      if (rq && rq.cardId === cardId && rq.gesture) return null;
    }

    var cached = safeGet(KEYS.today, null);
    if (!cached || cached.date !== today || !Array.isArray(cached.cards) || cached.cards.length === 0) return null;

    var idx = -1;
    for (var k = 0; k < cached.cards.length; k++) {
      if (cached.cards[k] && cached.cards[k].id === cardId) { idx = k; break; }
    }
    if (idx < 0) return null; // 这张已被划走 / 已不在牌面，不能倒着改历史

    var newCards = [];
    for (var j = 0; j < cached.cards.length; j++) {
      newCards.push(j === idx ? copyObj(oldCard) : cached.cards[j]);
    }
    safeSet(KEYS.today, { date: today, cards: newCards });
    safeSet(KEYS.swaps, {
      date: today,
      used: swaps.used,
      prev: hist.slice(0, hit).concat(hist.slice(hit + 1))
    });

    // user_cards 跟着倒回去：删掉这张换来的卡（未划的那条），补回被换掉的旧卡
    var recs = getUserCards();
    var kept = [];
    for (var m = 0; m < recs.length; m++) {
      var r = recs[m];
      if (r && r.cardId === cardId && (r.gesture === null || r.gesture === undefined)) continue;
      kept.push(r);
    }
    var hasOld = false;
    for (var n = 0; n < kept.length; n++) {
      if (kept[n] && kept[n].cardId === oldCard.id) { hasOld = true; break; }
    }
    if (!hasOld) kept.push(makeRecord(oldCard));
    saveUserCards(kept);

    return copyObj(oldCard);
  } catch (e) {
    return null;
  }
}

/* 凑套隐藏卡（checkCombo / 「多了一张」）已于 2026-11-12 随连击奖励机制下线：
   发牌不再随机多赠一张，页面也不再出现底部提示弹框。盲盒「抽来的卡」独立于牌面
   （见 joinBlindCard），不受影响。 */

// SPEC-BLIND-01：揭晓后的盲盒卡并入今日牌面，之后与普通卡同手势。
// 不写「获得时间」、不进收藏统计、不计完成率、不消耗换牌次数。
function joinBlindCard(card) {
  try {
    if (!card || !card.id) return false;
    var today = todayStr();
    var cached = safeGet(KEYS.today, null);
    if (!cached || cached.date !== today || !Array.isArray(cached.cards)) return false;
    var next = cached.cards.slice();
    for (var i = 0; i < next.length; i++) {
      if (next[i] && next[i].id === card.id) return false; // 已在牌面，避免重复
    }
    next.push(copyObj(card));
    safeSet(KEYS.today, { date: today, cards: next });
    var recs = getUserCards();
    recs.push(makeRecord(card));
    saveUserCards(recs);
    return true;
  } catch (e) {
    return false;
  }
}

// 今天已划过的卡（按 id 映射手势），供首页重建牌面时把已划卡设为 gone（P0-1）
function todayMarkedMap() {
  var today = todayStr();
  var recs = getUserCards();
  var map = {};
  for (var i = 0; i < recs.length; i++) {
    var r = recs[i];
    if (r && r.drawnAt === today && r.gesture) {
      if (!map[r.cardId]) map[r.cardId] = r.gesture;
    }
  }
  return map;
}

// 按记录唯一标识撤销手势，避免同名卡撤错（P3）
function undoCardByRid(rid) {
  if (!rid) return;
  var recs = getUserCards();
  var target = -1;
  for (var i = 0; i < recs.length; i++) {
    if (recs[i] && recs[i]._rid === rid && recs[i].gesture) { target = i; break; }
  }
  if (target < 0) return;
  var before = recs[target].gesture; // 撤销前是上划 / 下滑，要把当天那次次数退回来
  recs[target].gesture = null;
  recs[target].swipedAt = null;
  saveUserCards(recs);
  // 生活碎片页「点一下重置」走的就是这条：撤销 = 这张没划过，
  // 当天「做 / 不做」的次数也应该跟着减回去，否则次数只进不出、
  // 用户点完重置回首页还是划不动。与 undoCard 保持同一口径。
  adjustSwipeCount(before, null);
}

/* ---------------- 恢复首次体验 ---------------- */

// 清掉本应用留下的全部本地数据，再放回默认卡。
// 枚举 lc_ 前缀，将来新增存储键也不会漏；getStorageInfoSync 不可用时按已知键兜底。
var FALLBACK_KEYS = [
  'lc_profile', 'lc_open_onboard', 'lc_user_cards', 'lc_state', 'lc_today',
  'lc_swaps', 'lc_swipes', 'lc_tasks', 'lc_blind',
  'lc_deck_opened', 'lc_first_swipe', 'lc_my_cards',
  'lc_days_index', 'lc_days_schema'
];

function resetAll() {
  // 动态按天键 lc_day_<date> 列不进静态兜底表，先按日期索引把它们清掉；
  // 必须放在前缀清理之前，否则 lc_days_index 被删后就找不回这些键了。
  try { dayStore.clearDays(); } catch (e) { /* 清不掉也继续 */ }
  var keys = [];
  try {
    if (typeof wx.getStorageInfoSync === 'function') {
      var info = wx.getStorageInfoSync();
      if (info && Array.isArray(info.keys)) keys = info.keys.slice();
    }
  } catch (e) {
    keys = [];
  }
  for (var f = 0; f < FALLBACK_KEYS.length; f++) {
    if (keys.indexOf(FALLBACK_KEYS[f]) < 0) keys.push(FALLBACK_KEYS[f]);
  }
  for (var i = 0; i < keys.length; i++) {
    if (String(keys[i]).indexOf('lc_') !== 0) continue;
    try { wx.removeStorageSync(keys[i]); } catch (e) { /* 单个键清不掉也继续 */ }
  }
  try { dayStore._resetCache(); } catch (e) { /* 重置内存态，保持静默 */ }
  try { custom.seedDefaults(true); } catch (e) { /* 放回失败保持静默 */ }
}

module.exports = {
  drawToday: drawToday,
  resetAll: resetAll,
  markCard: markCard,
  undoCard: undoCard,
  getDesk: getDesk,
  getAlbum: getAlbum,
  exchangeStatus: exchangeStatus,
  doExchange: doExchange,
  getProfile: getProfile,
  saveProfile: saveProfile,
  skipProfile: skipProfile,
  swapCard: swapCard,
  undoSwap: undoSwap,
  getSwapsLeft: getSwapsLeft,
  getSwipesLeft: getSwipesLeft,
  canSwipe: canSwipe,
  joinBlindCard: joinBlindCard,
  getMonthMarks: getMonthMarks,
  getDayCards: getDayCards,
  getDaySummary: getDaySummary,
  getTodaySwiped: getTodaySwiped,
  getTodayAlbum: getTodayAlbum,
  syncTaskCards: syncTaskCards,
  todayMarkedMap: todayMarkedMap,
  undoCardByRid: undoCardByRid
};
