// 牌堆逻辑层：发牌权重会读取本地画像（优先用 state.profile 注入以便独立测试）。
// 画像只参与发牌，绝不对外返回或展示任何画像数据。
// 契约：
//   cards     -> CARDS 数组
//   userCards -> 用户卡记录数组，每条至少含 { cardId, drawnAt, swipedAt?, gesture, exchanged }
//   state     -> { lastVisitAt, absentDays, exchangeCursor, revisitCardId, today, profile?, excludeCats? }
//   excludeCats -> 定稿规则「类型错开」：今天「我设的」自定义卡类别集合，随机发牌须避开。

var profile = require('./profile.js');

var POOL_BY_TIER = { daily: 'daily', weekly: 'weekly', monthly: 'monthly' };
// 门槛：日兑 = 当天上划的张数；周 / 月兑 = 上次兑换后「有上划的不同日子」数。
// 2026-11-10 约定：不再按上划卡张数累计，改为按日子累计，且不必连续。
var NEED_BY_TIER = { daily: 3, weekly: 5, monthly: 20 };
var DEFAULT_DRAW_COUNT = 3;

function todayStr() {
  var d = new Date();
  var y = d.getFullYear();
  var m = ('0' + (d.getMonth() + 1)).slice(-2);
  var day = ('0' + d.getDate()).slice(-2);
  return y + '-' + m + '-' + day;
}

// ES5 安全的浅拷贝，避免依赖 Object.assign / 改动 CARDS 原对象
function copyObj(src) {
  var out = {};
  if (!src || typeof src !== 'object') return out;
  for (var k in src) {
    if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = src[k];
  }
  return out;
}

function findCard(cards, id) {
  for (var i = 0; i < cards.length; i++) {
    if (cards[i] && cards[i].id === id) return cards[i];
  }
  return null;
}

// 定稿规则「类型错开」：随机发牌只从「没被我设过」的类别里抽。
// 你设的是你想做的，来的是生活给的 —— 这是产品灵魂，零成本、不改任何 UI。
// 边界回退：5 类全被设满 → 剩余池为空 → 静默回退全池发牌，不发任何提示。
// excludeCats 由 store 注入（来自 custom.activeCards()），保留 state 入参便于独立测试。
function basePool(cards, excludeCats) {
  var all = [];
  for (var i = 0; i < cards.length; i++) {
    if (cards[i] && cards[i].pool === 'base') all.push(cards[i]);
  }
  if (!Array.isArray(excludeCats) || excludeCats.length === 0) {
    return { list: all, fellBack: false };
  }
  var rest = [];
  for (var j = 0; j < all.length; j++) {
    if (excludeCats.indexOf(all[j].category) < 0) rest.push(all[j]);
  }
  if (rest.length === 0) return { list: all, fellBack: true };
  return { list: rest, fellBack: false };
}

// 统计某张卡的历史：出现过几次、是否上划过、是否被划过（任意手势）
function historyOf(userCards, cardId) {
  var appeared = 0;
  var everUp = false;
  var everSwiped = false;
  for (var i = 0; i < userCards.length; i++) {
    var r = userCards[i];
    if (!r || r.cardId !== cardId) continue;
    appeared++;
    var g = r.gesture;
    if (g === 'up' || g === 'down' || g === 'hold') everSwiped = true;
    if (g === 'up') everUp = true;
  }
  return { appeared: appeared, everUp: everUp, everSwiped: everSwiped };
}

// 有效权重：历史上划过 +2；长期出现但从未被划则衰减，最低 1
function effectiveWeights(base, userCards) {
  var map = {};
  for (var i = 0; i < base.length; i++) {
    var c = base[i];
    var w = typeof c.weight === 'number' ? c.weight : 1;
    var h = historyOf(userCards, c.id);
    if (h.everUp) {
      w += 2;
    } else if (h.appeared > 0 && !h.everSwiped) {
      w = w - h.appeared;
    }
    if (w < 1) w = 1;
    map[c.id] = w;
  }
  return map;
}

function weightOf(weights, c) {
  var w = weights[c.id];
  if (typeof w !== 'number' || w < 1) return 1;
  return w;
}

// 按权重随机取一张，返回池内下标
function weightedIndex(pool, weights) {
  var total = 0;
  var i;
  for (i = 0; i < pool.length; i++) total += weightOf(weights, pool[i]);
  var r = Math.random() * total;
  for (i = 0; i < pool.length; i++) {
    r -= weightOf(weights, pool[i]);
    if (r <= 0) return i;
  }
  return pool.length - 1;
}

// 从 base 抽 count 张、卡 id 不重复，返回克隆对象
// 最后一张若会让整手牌只剩一个类别，则从其它类别里抽：
// 画像权重可能把牌面压成单一类别，而「凑套隐藏卡」要求覆盖 >= 2 类。
function drawDistinct(base, count, weights) {
  var remaining = base.slice();
  var out = [];
  while (out.length < count && remaining.length > 0) {
    var pool = remaining;
    if (out.length === count - 1 && out.length >= 1) {
      var firstCat = out[0].category;
      var allSame = true;
      for (var k = 0; k < out.length; k++) {
        if (out[k].category !== firstCat) { allSame = false; break; }
      }
      if (allSame) {
        var others = [];
        for (var m = 0; m < remaining.length; m++) {
          if (remaining[m].category !== firstCat) others.push(remaining[m]);
        }
        if (others.length > 0) pool = others;
      }
    }
    var picked = pool[weightedIndex(pool, weights)];
    out.push(copyObj(picked));
    var realIdx = remaining.indexOf(picked);
    if (realIdx >= 0) remaining.splice(realIdx, 1);
  }
  return out;
}

// 久未访问只发 1 张：先取有效权重最轻的一批，再优先「无压力」文案
var GENTLE_HINTS = ['什么都不', '随便', '凑合', '不用', '不必', '不想',
  '可以只', '不投', '不记', '不说话也行', '不用落地'];
function isGentle(c) {
  var front = c.front || '';
  for (var i = 0; i < GENTLE_HINTS.length; i++) {
    if (front.indexOf(GENTLE_HINTS[i]) >= 0) return true;
  }
  return false;
}
function pickGentleLightest(base, weights) {
  var min = Infinity;
  var i;
  for (i = 0; i < base.length; i++) {
    var w = weightOf(weights, base[i]);
    if (w < min) min = w;
  }
  var lightest = [];
  for (i = 0; i < base.length; i++) {
    if (weightOf(weights, base[i]) === min) lightest.push(base[i]);
  }
  for (i = 0; i < lightest.length; i++) {
    if (isGentle(lightest[i])) return copyObj(lightest[i]);
  }
  return copyObj(lightest[0]);
}

// 画像读取：优先用 state.profile（纯逻辑测试可注入），否则读本地画像。
// 读取失败回退到默认画像，绝不抛错。
function resolveProfile(st) {
  if (st.profile && typeof st.profile === 'object' && !Array.isArray(st.profile)) {
    return st.profile;
  }
  try {
    return profile.getProfile();
  } catch (e) {
    return copyObj(profile.DEFAULT_PROFILE);
  }
}

// 在「划过 +2 / 长期没划衰减」的基础上，按画像微调权重（下限 1）
function applyProfileWeights(base, weights, prof) {
  // SPEC-TASK-02：B 区选择只影响「下一次发牌」的类别权重，不重抽当日牌面。
  var prefs = [];
  try {
    prefs = require('./tasks.js').getPrefs();
  } catch (e) {
    prefs = [];
  }
  for (var i = 0; i < base.length; i++) {
    var c = base[i];
    var cat = c.category;
    var delta = 0;
    if (prefs.indexOf('move') >= 0 && cat === 'move') delta += 2;
    if (prefs.indexOf('people') >= 0 && cat === 'people') delta += 2;
    if (prof.companion === 'stay' && cat === 'people') delta += 2;
    if (prof.pace === 'slow' && (cat === 'sleep' || cat === 'eat')) delta += 1;
    if (prof.pace === 'fast' && (cat === 'move' || cat === 'work')) delta += 1;
    if (prof.now === 'looking' && cat === 'work') delta -= 1;
    if (delta !== 0) {
      var w = (typeof weights[c.id] === 'number' ? weights[c.id] : 1) + delta;
      if (w < 1) w = 1;
      weights[c.id] = w;
    }
  }
}

function weightedDraw(cards, userCards, state) {
  if (!Array.isArray(cards)) return [];
  var uc = Array.isArray(userCards) ? userCards : [];
  var st = state && typeof state === 'object' ? state : {};
  var prof = resolveProfile(st);

  // 类型错开：排除「我设的」类别；全被排除时 basePool 已静默回退全池
  var pool = basePool(cards, st.excludeCats);
  var base = pool.list;
  if (base.length === 0) return [];

  var weights = effectiveWeights(base, uc);
  applyProfileWeights(base, weights, prof);

  var absent = typeof st.absentDays === 'number' ? st.absentDays : 0;
  var count;
  var gentle = false;
  if (absent >= 3) {
    // 久未访问优先级最高：只发 1 张最轻的卡
    count = 1;
    gentle = true;
  } else if (prof.companion === 'alone') {
    // 独处：只发 1 张，优先挑 weight 最小、最无压力的卡
    count = 1;
    gentle = true;
  } else {
    // stay / sometimes(默认)：3 张
    count = DEFAULT_DRAW_COUNT;
  }

  var batch = gentle
    ? [pickGentleLightest(base, weights)]
    : drawDistinct(base, count, weights);

  // 旧卡回访：id 合法则替换掉其中一张，并附加 revisited 标记（页面据此只显示一行）
  var revisitId = st.revisitCardId;
  if (revisitId) {
    var revisitCard = findCard(cards, revisitId);
    // 回响卡也走「类型错开」：若它属于被排除的类别，就不替换进来（静默跳过）
    var excluded = Array.isArray(st.excludeCats) ? st.excludeCats : [];
    var revisitAllowed = !pool.fellBack
      ? excluded.indexOf(revisitCard && revisitCard.category) < 0
      : true;
    if (revisitCard && revisitAllowed) {
      batch = batch.filter(function (c) { return c.id !== revisitId; });
      var marked = copyObj(revisitCard);
      marked.revisited = true;
      if (batch.length >= count) {
        var slot = Math.floor(Math.random() * batch.length);
        batch[slot] = marked;
      } else {
        batch.push(marked);
      }
    }
  }
  return batch;
}

// 兑换资格（2026-11-10 约定口径，与 card-rules.md「兑换规则」一致）
//   daily   : 当天上划 >= 3 张，且当天没兑过 → 每天 1 次
//   weekly  : 上次周兑之后，累计 5 个「有上划」的不同日子 → 兑 1 次，兑完重新攒
//   monthly : 上次月兑之后，累计 20 个「有上划」的不同日子 → 兑 1 次，兑完重新攒
// 只认 gesture === 'up'（做了）；不要求连续、不显示进度、不倒计时、不催促。
// 游标复用 state.exchangeCursor[tier]（'YYYY-MM-DD'），已在 store.doExchange 写入，这里只读。
// 历史记录没有 swipedAt 时回退 drawnAt（发牌日）归日：不追认、不伪造滑动时间。
// 兑换自动收进「做过」的卡带 fromExchange，不算用户上划：只进收藏，不给下一轮资格垫日子。
function dayOfRecord(r) {
  if (!r) return '';
  return r.swipedAt || r.drawnAt || '';
}

function isUserUp(r) {
  return !!r && r.gesture === 'up' && r.fromExchange !== true;
}

// 当天「做了」的张数
function todayUpCount(userCards, today) {
  var n = 0;
  for (var i = 0; i < userCards.length; i++) {
    var r = userCards[i];
    if (isUserUp(r) && dayOfRecord(r) === today) n++;
  }
  return n;
}

// sinceDate 之后（不含当日）到 today（含当日）之间，有多少个「有上划」的不同日子。
// 日期串为定长 'YYYY-MM-DD'，字典序即时间序，无需解析日期。
function activeDaysSince(userCards, sinceDate, today) {
  var seen = {};
  var from = sinceDate || '';
  for (var i = 0; i < userCards.length; i++) {
    var r = userCards[i];
    if (!isUserUp(r)) continue;
    var day = dayOfRecord(r);
    if (!day || day <= from || day > today) continue;
    seen[day] = true;
  }
  var n = 0;
  for (var k in seen) {
    if (Object.prototype.hasOwnProperty.call(seen, k)) n++;
  }
  return n;
}

function exchangeCheck(userCards, state, tier) {
  var need = NEED_BY_TIER[tier];
  if (typeof need !== 'number') return { ok: false, cost: 0, need: 0, reason: 'invalid' };

  var uc = Array.isArray(userCards) ? userCards : [];
  var st = state && typeof state === 'object' ? state : {};
  var today = st.today ? st.today : todayStr();
  var cursor = st.exchangeCursor || {};

  if (tier === 'daily') {
    // 同一自然日只能兑一次；且当天要攒够 3 张上划
    if (cursor.daily === today) {
      return { ok: false, cost: need, need: need, reason: 'cooldown' };
    }
    var ok = todayUpCount(uc, today) >= need;
    return { ok: ok, cost: need, need: need, reason: ok ? 'ok' : 'notEnough' };
  }

  // 周 / 月：以上次兑换日为游标重新累计，兑换当日不计入下一轮 → 天然「每轮 1 次」
  var days = activeDaysSince(uc, cursor[tier], today);
  var enough = days >= need;
  return { ok: enough, cost: need, need: need, reason: enough ? 'ok' : 'notEnough' };
}

function pickExchangeReward(cards, tier) {
  var pool = POOL_BY_TIER[tier];
  if (!pool || !Array.isArray(cards)) return null;
  var list = [];
  for (var i = 0; i < cards.length; i++) {
    if (cards[i] && cards[i].pool === pool) list.push(cards[i]);
  }
  if (list.length === 0) return null;
  return copyObj(list[Math.floor(Math.random() * list.length)]);
}

module.exports = {
  weightedDraw: weightedDraw,
  exchangeCheck: exchangeCheck,
  pickExchangeReward: pickExchangeReward
};
