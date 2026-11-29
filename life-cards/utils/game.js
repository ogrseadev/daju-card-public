// 大橘卡片 · 碰一碰（A+B 玩法）：两张卡碰一下，生成一句没见过的话，慢慢攒成「今天的一句话」。
// A = 卡有脾气，碰在一起会发生没预料到的事；B = 今天被写成一句话（记忆碎片，不是分数）。
// 不计数、不评价、不提醒、不消耗、不公开：同一对可反复碰，每次冒出来的话可能不同。

var CARDS_MODULE = require('../data/cards.js');
var CARDS = CARDS_MODULE.CARDS;

// 每张卡的「碎片」= 它的一句话素材；「脾气」tone = 决定它跟别的卡怎么接。
// frag 写半句口语，碰在一起读起来像自己碎碎念，不像卡片说明。
var FRAG = {
  sleep_01: { frag: '把闹钟关了', tone: '静' },
  sleep_02: { frag: '把夜里留给自己', tone: '静' },
  sleep_03: { frag: '醒了又躺了回去', tone: '静' },
  sleep_04: { frag: '下午眯了一会儿', tone: '静' },
  sleep_05: { frag: '在床上赖了好久', tone: '静' },

  eat_01: { frag: '坐下来好好吃了一顿', tone: '暖' },
  eat_02: { frag: '凑合吃了一口', tone: '暖' },
  eat_03: { frag: '给自己弄了点吃的', tone: '暖' },
  eat_04: { frag: '今天没碰灶台', tone: '暖' },
  eat_05: { frag: '想吃那个就吃了', tone: '暖' },

  move_01: { frag: '下楼走了一圈', tone: '动' },
  move_02: { frag: '出去跑了一阵', tone: '动' },
  move_03: { frag: '伸了个长长的懒腰', tone: '动' },
  move_04: { frag: '出门往哪边晃了晃', tone: '动' },
  move_05: { frag: '身体今天动过了', tone: '动' },

  work_01: { frag: '只看了一眼招聘软件', tone: '沉' },
  work_02: { frag: '改了一个字就停了', tone: '沉' },
  work_03: { frag: '那条消息已读没回', tone: '沉' },
  work_04: { frag: '只想了一件自己想做的事', tone: '沉' },
  work_05: { frag: '随便翻了两页书', tone: '沉' },

  people_01: { frag: '刷到不想刷为止', tone: '野' },
  people_02: { frag: '打了一局游戏', tone: '野' },
  people_03: { frag: '给谁发了句没头没尾的话', tone: '野' },
  people_04: { frag: '跟喜欢的人多待了一会儿', tone: '野' },
  people_05: { frag: '陪家里人坐着没说话', tone: '野' },

  daily_01: { frag: '今天没跟谁解释', tone: '静' },
  daily_02: { frag: '信了一次运气，没算什么', tone: '动' },
  daily_03: { frag: '当了一天好人，什么都没证明', tone: '静' },
  weekly_01: { frag: '跟一个不认识的人说了句话', tone: '野' },
  weekly_02: { frag: '试了一件没做过的小事', tone: '静' },
  weekly_03: { frag: '想了一下突然有钱的样子', tone: '暖' },
  monthly_01: { frag: '想了一件很远的事', tone: '静' },
  monthly_02: { frag: '今天的福报，是什么都不干', tone: '沉' },
  monthly_03: { frag: '留了张卡给以后的日子', tone: '静' }
};

// 脾气相接：按两张卡的 tone 决定连接词；同对可随机换一条，让每次碰出的话不一样。
var CONNECT = {
  '静|静': ['，也', '，就', '，干脆'],
  '静|动': ['，然后', '，接着'],
  '静|暖': ['，还', '，顺手'],
  '静|沉': ['，只是', '，不过'],
  '静|野': ['，却', '，偏'],
  '动|动': ['，又', '，接着'],
  '动|暖': ['，结果', '，正好'],
  '动|沉': ['，偏又', '，还是'],
  '动|野': ['，索性', '，干脆'],
  '暖|暖': ['，还', '，也'],
  '暖|沉': ['，意外地', '，却'],
  '暖|野': ['，忽然', '，偏'],
  '沉|沉': ['，也只是', '，仍'],
  '沉|野': ['，却', '，偏'],
  '野|野': ['，也', '，索性']
};

function todayStr() {
  var d = new Date();
  var y = d.getFullYear();
  var m = ('0' + (d.getMonth() + 1)).slice(-2);
  var day = ('0' + d.getDate()).slice(-2);
  return y + '-' + m + '-' + day;
}

function safeGet(key, fb) {
  try {
    var v = wx.getStorageSync(key);
    return (v === '' || v == null) ? fb : v;
  } catch (e) {
    return fb;
  }
}

function safeSet(key, v) {
  try {
    wx.setStorageSync(key, v);
    return true;
  } catch (e) {
    return false;
  }
}

var KEY = 'lc_game';

// 今天的牌面优先；没翻过今天就退而用「攒下的卡」，保证这页随时能玩。
function getHand() {
  var t = safeGet('lc_today', null);
  var board = (t && t.date && Array.isArray(t.cards)) ? t.cards.slice() : [];
  if (board.length) return board.map(norm);
  var recs = safeGet('lc_user_cards', []);
  if (!Array.isArray(recs) || !recs.length) return [];
  var seen = {};
  var out = [];
  for (var i = 0; i < recs.length; i++) {
    var r = recs[i];
    if (!r || !r.cardId || seen[r.cardId]) continue;
    seen[r.cardId] = true;
    out.push(norm({ id: r.cardId, name: r.name, art: r.art, category: r.category }));
  }
  return out;
}

function norm(c) {
  return { id: c.id, name: c.name || '', art: c.art || '', category: c.category || 'extra' };
}

function connectives(aTone, bTone) {
  var v = CONNECT[aTone + '|' + bTone] || CONNECT[bTone + '|' + aTone];
  return v || ['，'];
}

// 两张卡碰一下：A 的碎片 + 连接词 + B 的碎片，合成一句没见过的话。
function react(aId, bId) {
  if (!aId || !bId || aId === bId) return null;
  var a = FRAG[aId];
  var b = FRAG[bId];
  if (!a || !b) return null;
  var vs = connectives(a.tone, b.tone);
  var conn = vs[Math.floor(Math.random() * vs.length)];
  return a.frag + conn + b.frag;
}

function load() {
  var d = todayStr();
  var g = safeGet(KEY, null);
  if (g && g.date === d && Array.isArray(g.clauses)) return g;
  return { date: d, clauses: [] };
}

function save(g) {
  safeSet(KEY, g);
}

function sentenceOf(g) {
  if (!g || !g.clauses || !g.clauses.length) return '';
  return g.clauses.map(function (c) { return c.text; }).join('，') + '。';
}

module.exports = {
  FRAG: FRAG,
  getHand: getHand,
  react: react,
  load: load,
  save: save,
  sentenceOf: sentenceOf
};
