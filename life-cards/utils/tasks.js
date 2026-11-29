// SPEC-TASK-02 任务偏好
// 语义：选择 = 给牌堆的偏好，不是给自己派活。
// A 区三项常驻、不参与权重；B 区两项可点选，只影响下一次发牌，不重抽当日牌面。
// date 仅用于跨天重置，前端任何位置不展示。

var KEY = 'lc_tasks';

var BASE = [
    { id: 'sleep', label: '睡觉', note: '睡到自然醒' },
    { id: 'eat', label: '吃饭', note: '好好吃一顿' },
    { id: 'rest', label: '休息', note: '什么都不做也行' }
];

var OPTIONAL = [
    { id: 'move', label: '动一动', note: '下楼走一圈' },
    { id: 'people', label: '见个人', note: '说句话就好' }
];

function todayStr() {
    var d = new Date();
    var m = ('0' + (d.getMonth() + 1)).slice(-2);
    var day = ('0' + d.getDate()).slice(-2);
    return d.getFullYear() + '-' + m + '-' + day;
}

function read() {
    try {
        var v = wx.getStorageSync(KEY);
        if (v && v.date === todayStr() && Array.isArray(v.selected)) {
            return { date: v.date, selected: v.selected.slice() };
        }
    } catch (e) {
        // 读不到按默认处理
    }
    return { date: todayStr(), selected: [] };
}

function write(selected) {
    try {
        wx.setStorageSync(KEY, { date: todayStr(), selected: selected, origin: 'user' });
    } catch (e) {
        // 写失败不影响本次展示
    }
}

function getPrefs() {
    return read().selected;
}

function toggle(id) {
    var allowed = false;
    for (var i = 0; i < OPTIONAL.length; i++) {
        if (OPTIONAL[i].id === id) allowed = true;
    }
    if (!allowed) return getPrefs();
    var ids = read().selected;
    var at = ids.indexOf(id);
    if (at >= 0) ids.splice(at, 1);
    else ids.push(id);
    write(ids);
    return ids;
}

function baseCards() {
    return BASE.map(function (o) {
        return { id: o.id, label: o.label, note: o.note, selected: true, fixed: true };
    });
}

function optionCards(selected) {
    return OPTIONAL.map(function (o) {
        return {
            id: o.id,
            label: o.label,
            note: o.note,
            selected: selected.indexOf(o.id) >= 0,
            fixed: false
        };
    });
}

module.exports = {
    BASE: BASE,
    OPTIONAL: OPTIONAL,
    getPrefs: getPrefs,
    toggle: toggle,
    baseCards: baseCards,
    optionCards: optionCards
};
