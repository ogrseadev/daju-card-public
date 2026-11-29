const store = require('../../utils/store.js');
const burst = require('../../utils/burst.js');
const CARDS = require('../../data/cards.js').CARDS || require('../../data/cards.js');
const solarTerm = require('../../utils/solar-term.js');

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];
const STATE = {
    up: { text: '做了', cls: 'st-up' },
    down: { text: '今天不做', cls: 'st-down' },
    hold: { text: '先放着', cls: 'st-hold' }
};

// 状态 → 角标图（矢量 SVG，冷色调；与首页 .badge 同一套视觉语言）
const STATUS_BADGE = {
    up: '/images/badge-done.svg',
    down: '/images/badge-skip.svg',
    hold: '/images/badge-hold.svg',
    none: '/images/badge-pending.svg'
};
const BOOT = new Date();

function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
}

function dateStr(y, m, d) {
    return y + '-' + pad2(m) + '-' + pad2(d);
}

function readTiers() {
    const status = store.exchangeStatus() || {};
    const daily = status.daily || {};
    const weekly = status.weekly || {};
    const monthly = status.monthly || {};
    return [
        buildTier('daily', '日兑', daily, '当天做了 3 张 · 每天 1 次'),
        buildTier('weekly', '周兑', weekly, '5 个有做过的日子 · 不必连着'),
        buildTier('monthly', '月兑', monthly, '20 个有做过的日子 · 不必连着'),
    ];
}

// 平静的等待文案：不倒计时、不催促、不评价。reason 由 deck.exchangeCheck 给出。
function buildTier(key, label, s, rule) {
    let wait = '还没攒够，不急';
    if (s.reason === 'cooldown') {
        wait = key === 'daily' ? '今天已经换过，不急' : '最近换过了，不急';
    }
    return { key: key, label: label, ok: s.ok === true, reason: s.reason, rule: rule, wait: wait };
}

// 固定 6 行 x 7 列，周一开头；空格子不参与点选
function buildCells(year, month, selected, marks, today) {
    const first = new Date(year, month - 1, 1);
    const offset = (first.getDay() + 6) % 7;
    const total = new Date(year, month, 0).getDate();
    const cells = [];
    for (let i = 0; i < offset; i++) {
        cells.push({ key: 'e' + i, day: '', date: '', empty: true, marked: false, selected: false, isToday: false, term: '' });
    }
    for (let d = 1; d <= total; d++) {
        const ds = dateStr(year, month, d);
        cells.push({
            key: ds,
            day: d,
            date: ds,
            empty: false,
            marked: !!marks[ds],
            selected: ds === selected,
            isToday: ds === today,
            term: solarTerm.dayName(ds)
        });
    }
    while (cells.length < 42) {
        const n = cells.length;
        cells.push({ key: 't' + n, day: '', date: '', empty: true, marked: false, selected: false, isToday: false, term: '' });
    }
    return cells;
}

function normalizeDay(list) {
    return (list || []).map(function (card, index) {
        const s = STATE[card.gesture] || { text: '还在', cls: 'st-none' };
        const badge = STATUS_BADGE[card.gesture] || STATUS_BADGE.none;
        // 记录未存 art，按 cardId 从卡池补一次，缩略图才能显示插画
        let art = card.art || '';
        if (!art && card.cardId) {
            for (let i = 0; i < CARDS.length; i++) {
                if (CARDS[i].id === card.cardId && CARDS[i].art) { art = CARDS[i].art; break; }
            }
        }
        return {
            key: String(card.id || index) + '-' + index,
            name: card.name || '',
            text: card.front || card.back || '',
            art: art,
            category: card.category || 'extra',
            badge: badge,
            revisit: !!card.revisited,
            state: s.text,
            stateClass: s.cls,
        };
    });
}

// 抽屉日历下面只放「真正划过的」卡：上滑（做了）/ 下滑（今天不做）/ 长按（先放着）
// 都算划过。当天发过但一次没动过的卡不进这个列表，也不留半透明「阴影」占位。
// 一张划过的都没有时 hasDayCards=false，整块日期面板不渲染，连空态文字都不给。
function swipedDayCards(date) {
    const summary = store.getDaySummary(date) || {};
    return normalizeDay(summary.swiped || []);
}

function weekdayOf(date) {
    const p = String(date || '').split('-');
    if (p.length < 3) return '';
    const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    return WEEK[(d.getDay() + 6) % 7]; // WEEK 周一开头：日→6，一→0 …
}

// 是否为今天：直接对真实日期判断，不依赖页面实例变量，避免时机问题
function isTodayDate(date) {
    const now = new Date();
    return date === dateStr(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

// 日期面板标题：X月X日 周X；今天额外带（今天）
function dayTitleOf(date) {
    const p = String(date || '').split('-');
    if (p.length < 3) return '';
    const wd = weekdayOf(date);
    let title = Number(p[1]) + '月' + Number(p[2]) + '日';
    if (wd) title += ' 周' + wd;
    if (isTodayDate(date)) title += '（今天）';
    return title;
}

Page({
    data: {
        active: 'mine',
        weekNames: WEEK,
        calYear: BOOT.getFullYear(),
        calMonth: BOOT.getMonth() + 1,
        calTitle: '',
        calCells: [],
        calSelected: '',
        todayActive: false,
        dayTitle: '',
        dayTerm: null,
        dayCards: [],
        // 有「真正划过的」卡才渲染日期面板；没划过的一律不占位
        hasDayCards: false,
        tiers: [
            { key: 'daily', label: '日兑', ok: false, rule: '当天做了 3 张 · 每天 1 次' },
            { key: 'weekly', label: '周兑', ok: false, rule: '5 个有做过的日子 · 不必连着' },
            { key: 'monthly', label: '月兑', ok: false, rule: '20 个有做过的日子 · 不必连着' },
        ],
        exchangeModal: { show: false, card: { name: '', front: '', back: '' } },
        burst: burst.off(),
    },

    onLoad() {
        this._burstTimer = null;
    },

    onUnload() {
        if (this._burstTimer) clearTimeout(this._burstTimer);
    },

    onShow() {
        const now = new Date();
        const y = now.getFullYear();
        const m = now.getMonth() + 1;
        const today = dateStr(y, m, now.getDate());
        this._today = today;
        this.setData({
            tiers: readTiers(),
            exchangeModal: { show: false, card: { name: '', front: '', back: '' } },
            burst: burst.off(),
            calYear: y,
            calMonth: m,
            calTitle: y + '年' + m + '月',
            calSelected: today,
        });
        this._renderCalendar(y, m, today);
    },

    _renderCalendar(year, month, selected) {
        const marks = store.getMonthMarks(year, month) || {};
        const cells = buildCells(year, month, selected, marks, this._today || '');
        // 只取这天真正划过的卡；没划过的不占位，一张都没有时整块面板不渲染
        const list = swipedDayCards(selected);
        this.setData({
            calCells: cells,
            dayTitle: dayTitleOf(selected),
            dayTerm: solarTerm.forDate(selected),
            dayCards: list,
            hasDayCards: list.length > 0,
            todayActive: selected === (this._today || ''),
        });
    },

    // 切月默认落在 1 号；兑换区是累计总账，不随选中日变化
    _shiftMonth(delta) {
        let y = this.data.calYear;
        let m = this.data.calMonth + delta;
        if (m < 1) { m = 12; y -= 1; }
        if (m > 12) { m = 1; y += 1; }
        const sel = dateStr(y, m, 1);
        this.setData({
            calYear: y,
            calMonth: m,
            calTitle: y + '年' + m + '月',
            calSelected: sel,
        });
        this._renderCalendar(y, m, sel);
    },

    onCalPrev() {
        this._shiftMonth(-1);
    },

    onCalNext() {
        this._shiftMonth(1);
    },

    onCalPick(e) {
        const date = e.currentTarget.dataset.date;
        if (!date || date === this.data.calSelected) return;
        const cells = this.data.calCells.map(function (c) {
            return Object.assign({}, c, { selected: c.date === date });
        });
        const list = swipedDayCards(date);
        this.setData({
            calCells: cells,
            calSelected: date,
            dayTitle: dayTitleOf(date),
            dayTerm: solarTerm.forDate(date),
            dayCards: list,
            hasDayCards: list.length > 0,
            todayActive: date === (this._today || ''),
        });
    },

    // 回到今天：跳回当前月并选中今天；若已在今天则无动作
    onBackToday() {
        if (this.data.todayActive) return;
        const now = new Date();
        const y = now.getFullYear();
        const m = now.getMonth() + 1;
        const today = dateStr(y, m, now.getDate());
        this._today = today;
        this.setData({
            calYear: y,
            calMonth: m,
            calTitle: y + '年' + m + '月',
            calSelected: today,
        });
        this._renderCalendar(y, m, today);
    },

    onExchange(e) {
        const tier = e.currentTarget.dataset.tier;
        const reward = store.doExchange(tier);
        if (!reward) return;
        this.setData({
            tiers: readTiers(),
            exchangeModal: {
                show: true,
                card: {
                    name: reward.name || '',
                    front: reward.front || '',
                    back: reward.back || '',
                },
            },
            burst: burst.make(),
        });
        if (this._burstTimer) clearTimeout(this._burstTimer);
        this._burstTimer = setTimeout(() => {
            this.setData({ burst: burst.off() });
            this._burstTimer = null;
        }, 1400);
    },

    onCloseExchange() {
        this.setData({ 'exchangeModal.show': false });
    },

    noop() {},

    onNav(e) {
        wx.redirectTo({ url: e.currentTarget.dataset.path });
    },
});
