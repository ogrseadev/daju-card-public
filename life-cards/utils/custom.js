// 任务页自定义卡片：从内置卡池挑 / 自己写一张。
// 全部只存本机，不上传、不公开发布；选中的卡会进入今天的牌面。
var BUILTIN = require('../data/cards.js').CARDS;

var KEY = 'lc_my_cards';

// 注：曾在 2026-11-10 加入「最多 5 张」静默上限，导致第 6 张起清单里看得到、
// 首页牌面却不显示，且无任何提示。用户明确要求「不大改、现有的不要动」，
// 故已回滚为原有行为：加多少进多少。规则里的「5」待配套 UI 提示后再议。

var CATEGORY_OPTIONS = [
    { key: 'sleep', label: '睡' },
    { key: 'eat', label: '吃' },
    { key: 'move', label: '动' },
    { key: 'work', label: '事' },
    { key: 'people', label: '人间' },
    { key: 'extra', label: '别的' }
];

// 首次进入 / 恢复首次体验时放回的默认卡：三张一定在，另外两张从卡池里随机。
// 它们与「我加的卡」里的普通卡完全一样，可以取消勾选，也可以长按移除。
var DEFAULT_CARDS = [
    { id: 'default_sleep', name: '睡觉', front: '今天可以睡到自然醒', back: '醒来的时间，不用向谁报备', category: 'sleep' },
    { id: 'default_eat', name: '吃饭', front: '今天有一顿，坐下来好好吃', back: '这一顿没有别的任务', category: 'eat' },
    { id: 'default_rest', name: '休息', front: '什么都不做也行', back: '空着也是一天', category: 'extra' }
];

function uid() {
    return 'my_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 10000).toString(36);
}

function read() {
    try {
        var v = wx.getStorageSync(KEY);
        if (v && typeof v === 'object' && !Array.isArray(v) &&
            Array.isArray(v.cards) && Array.isArray(v.active)) {
            return { cards: v.cards, active: v.active };
        }
    } catch (e) {
        // 读不到按空清单处理
    }
    return { cards: [], active: [] };
}

function write(data) {
    try {
        // seeded 标记「已经放过默认卡」。任何一次写入都算已初始化，
        // 这样用户把默认卡全部删光后重启也不会自己长回来。
        wx.setStorageSync(KEY, {
            cards: data.cards || [],
            active: data.active || [],
            seeded: true
        });
        return true;
    } catch (e) {
        return false;
    }
}

function isSeeded() {
    try {
        var v = wx.getStorageSync(KEY);
        return !!(v && typeof v === 'object' && !Array.isArray(v) && v.seeded);
    } catch (e) {
        return false;
    }
}

function copy(src) {
    var out = {};
    for (var k in src) {
        if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = src[k];
    }
    return out;
}

// 开发者提供的内置卡池（25 张基础卡），供任务页挑选
function builtinPool() {
    var out = [];
    for (var i = 0; i < BUILTIN.length; i++) {
        var c = BUILTIN[i];
        if (c && c.pool === 'base') {
            out.push({
                id: c.id,
                name: c.name,
                front: c.front,
                back: c.back,
                category: c.category || 'extra',
                weight: c.weight || 2,
                pool: 'base'
            });
        }
    }
    return out;
}

function has(id) {
    var data = read();
    for (var i = 0; i < data.cards.length; i++) {
        if (data.cards[i] && data.cards[i].id === id) return true;
    }
    return false;
}

function addBuiltin(cardId) {
    var pool = builtinPool();
    var src = null;
    for (var i = 0; i < pool.length; i++) {
        if (pool[i].id === cardId) { src = pool[i]; break; }
    }
    if (!src || has(cardId)) return false;

    var item = copy(src);
    item.source = 'builtin';
    item.custom = true;
    var data = read();
    data.cards.push(item);
    data.active.push(item.id); // 加进来默认今天就放进牌面
    write(data);
    return true;
}

// art 是选填的第 4 个参数：本机 USER_DATA_PATH 下的永久图片路径（见 utils/card-art.js）。
// 不传 / 为空时保持原有行为，渲染层按类别兜底图。
function addCustom(name, front, category, art) {
    var n = String(name || '').replace(/^\s+|\s+$/g, '');
    if (!n) return null;
    var txt = String(front || '').replace(/^\s+|\s+$/g, '');
    var item = {
        id: uid(),
        name: n.slice(0, 12),
        front: txt.slice(0, 40) || '今天可以看看它',
        back: '划掉就好',
        category: category || 'extra',
        weight: 2,
        pool: 'base',
        source: 'custom',
        custom: true
    };
    if (typeof art === 'string' && art && art.length < 512) item.art = art;
    var data = read();
    data.cards.push(item);
    data.active.push(item.id);
    write(data);
    return item;
}

function remove(id) {
    var data = read();
    var cards = [];
    var active = [];
    for (var i = 0; i < data.cards.length; i++) {
        if (data.cards[i] && data.cards[i].id !== id) cards.push(data.cards[i]);
    }
    for (var j = 0; j < data.active.length; j++) {
        if (data.active[j] !== id) active.push(data.active[j]);
    }
    write({ cards: cards, active: active });
    return true;
}

function toggle(id) {
    var data = read();
    var at = data.active.indexOf(id);
    if (at >= 0) data.active.splice(at, 1);
    else data.active.push(id);
    write(data);
    return data.active;
}

// store 用：今天选中的完整 card 对象，会注入牌面
// 内置来源的卡补上专属底图，让首页牌面与「我加的卡」清单显示同一张图
function activeCards() {
    var data = read();
    var artById = {};
    for (var i = 0; i < BUILTIN.length; i++) {
        if (BUILTIN[i] && BUILTIN[i].id && BUILTIN[i].art) artById[BUILTIN[i].id] = BUILTIN[i].art;
    }
    var out = [];
    for (var j = 0; j < data.cards.length; j++) {
        if (data.cards[j] && data.active.indexOf(data.cards[j].id) >= 0) {
            var c = copy(data.cards[j]);
            if (!c.art) c.art = artById[c.id] || '';
            out.push(c);
        }
    }
    return out;
}

// 任务页展示用：带 active 标记；内置来源卡补上专属底图，与首页划过的同图
function list() {
    var data = read();
    var artById = {};
    for (var i = 0; i < BUILTIN.length; i++) {
        if (BUILTIN[i] && BUILTIN[i].id && BUILTIN[i].art) artById[BUILTIN[i].id] = BUILTIN[i].art;
    }
    var out = [];
    for (var j = 0; j < data.cards.length; j++) {
        var c = copy(data.cards[j]);
        c.active = data.active.indexOf(c.id) >= 0;
        if (!c.art) c.art = artById[c.id] || '';
        out.push(c);
    }
    return out;
}

// 选择层用：内置卡池带 added 标记
function poolWithState() {
    var data = read();
    var added = {};
    for (var i = 0; i < data.cards.length; i++) {
        if (data.cards[i]) added[data.cards[i].id] = true;
    }
    return builtinPool().map(function (c) {
        var o = copy(c);
        o.added = !!added[o.id];
        return o;
    });
}

// 放回默认卡。force = true 时忽略 seeded 标记，连随机的两张也重新抽（恢复首次体验用）。
function seedDefaults(force) {
    if (!force && isSeeded()) return false;
    // 老版本已经存过「我加的卡」：不往里塞东西，只补一个已初始化标记，
    // 免得升级后凭空多出五张卡；真要回到默认状态走「恢复首次体验」。
    if (!force) {
        var existing = read();
        if (existing.cards.length > 0) {
            write(existing);
            return false;
        }
    }

    var cards = [];
    for (var i = 0; i < DEFAULT_CARDS.length; i++) {
        var d = copy(DEFAULT_CARDS[i]);
        d.weight = 2;
        d.pool = 'base';
        d.source = 'default';
        d.custom = true;
        cards.push(d);
    }

    var artById = {};
    for (var k = 0; k < BUILTIN.length; k++) {
        if (BUILTIN[k] && BUILTIN[k].id && BUILTIN[k].art) artById[BUILTIN[k].id] = BUILTIN[k].art;
    }

    // 洗牌后取前两张，保证不重复；每次重放都是新的一次随机
    var pool = builtinPool();
    for (var s = pool.length - 1; s > 0; s--) {
        var j = Math.floor(Math.random() * (s + 1));
        var t = pool[s]; pool[s] = pool[j]; pool[j] = t;
    }
    for (var p = 0; p < pool.length && cards.length < 5; p++) {
        var pick = copy(pool[p]);
        pick.source = 'default';
        pick.custom = true;
        pick.art = artById[pick.id] || '';
        cards.push(pick);
    }

    var active = [];
    for (var a = 0; a < cards.length; a++) active.push(cards[a].id);
    write({ cards: cards, active: active });
    return true;
}

module.exports = {
    CATEGORY_OPTIONS: CATEGORY_OPTIONS,
    DEFAULT_CARDS: DEFAULT_CARDS,
    seedDefaults: seedDefaults,
    builtinPool: builtinPool,
    poolWithState: poolWithState,
    addBuiltin: addBuiltin,
    addCustom: addCustom,
    remove: remove,
    toggle: toggle,
    list: list,
    activeCards: activeCards
};
