const store = require('../../utils/store.js');
const motion = require('../../utils/motion.js');
const blind = require('../../utils/blind.js');
const almanac = require('../../utils/almanac.js');
const burst = require('../../utils/burst.js');
const CARDS = require('../../data/cards.js').CARDS;

const THRESHOLD_Y = 55;
const THRESHOLD_X = 42;
const AXIS_LOCK = 12;
// 方向判定从「首次越过 12px 就定死」改成「主轴够长且明显压过副轴才算决断」。
// 真机上横滑起手常带几像素垂直位移：在 12px 处锁成 y 之后，整条 70px 的横滑
// 会被当成垂直滑、按 55px（THRESHOLD_Y）判定位移不足 → 安静弹回，
// 用户看到的就是「左右滑有时不生效」（scripts/regress-swipe-axis.js 钉住这条）。
const AXIS_DECIDE = 28;   // 主轴位移达到这个值才允许「决断」
const AXIS_RATIO = 1.4;   // 且主轴至少是副轴的 1.4 倍，避免斜着划时误判
// 真机上「点一下」常带几像素微位移，tap 因此不生成；16px 远小于最小滑动阈值 42px，
// 所以用它兜底判定「点空白」不会改变任何一次有效滑动的结果。
const TAP_SLOP = 16;
const OFFSET_STYLE = 'opacity:1;transform:translateX(36rpx) rotate(-2deg);';
// 五种翻面走法各自的动画时长（与 flip-variants.wxss 对齐）。浮层翻完再飞出，
// 这个数字直接决定「翻牌看得见」的那一拍有多长，所以必须逐个写准。
const FLIP_MS = { classic: 460, lift: 480, tilt: 500, swing: 500, soft: 520 };

const BADGE = {
    sleep: 'b-sleep',
    eat: 'b-eat',
    move: 'b-move',
    work: 'b-work',
    people: 'b-people',
    extra: 'b-extra'
};

// 记住「今天已经翻开过牌堆」：从任务页加完卡切回首页时直接看到牌堆，
// 不必每次重新点一次封面（底部导航用 redirectTo，会重建页面把 phase 冲回 cover）。
// 只存日期字符串，跨天自动恢复封面；不展示任何数字或进度。
const DECK_OPEN_KEY = 'lc_deck_opened';
function todayKey() {
    const d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
function deckOpenedToday() {
    try {
        return wx.getStorageSync(DECK_OPEN_KEY) === todayKey();
    } catch (e) {
        return false;
    }
}
function markDeckOpened() {
    try {
        wx.setStorageSync(DECK_OPEN_KEY, todayKey());
    } catch (e) {
        // 写失败不影响本次展示
    }
}

// 今天划过的卡 → 底部缩略汇总。三态只做记号，不评价、不统计数量。
const SUMMARY_STATE = {
    up: { text: '做了', cls: 'sum-up' },
    down: { text: '今天不做', cls: 'sum-down' },
    hold: { text: '先放着', cls: 'sum-hold' }
};
// 状态 → 角标图（矢量 SVG，冷色调）
const SUMMARY_BADGE = {
    up: '/images/badge-done.svg',
    down: '/images/badge-skip.svg',
    hold: '/images/badge-hold.svg',
    none: '/images/badge-pending.svg'
};
function readTodaySummary() {
    const list = store.getTodaySwiped() || [];
    return list.map(function (c, i) {
        const s = SUMMARY_STATE[c.gesture] || { text: '划过', cls: 'sum-none' };
        const badge = SUMMARY_BADGE[c.gesture] || SUMMARY_BADGE.none;
        return {
            key: String(c._rid || c.id || i) + '-' + i,
            name: c.name || '',
            art: c.art || '',
            category: c.category || 'extra',
            state: s.text,
            stateClass: s.cls,
            badge: badge,
            revisit: !!c.revisited
        };
    });
}

const STEPS = [
    {
        field: 'gender',
        question: '你的性别',
        options: [
            { key: 'male', label: '男' },
            { key: 'female', label: '女' },
            { key: 'unknown', label: '不想说' }
        ]
    },
    {
        field: 'now',
        question: '最近主要是在',
        options: [
            { key: 'looking', label: '无产阶级者' },
            { key: 'resting', label: '躺着' },
            { key: 'learning', label: '忙自己的事情' },
            { key: 'none', label: '不想说' }
        ]
    },
    {
        field: 'pace',
        question: '最近的日子',
        options: [
            { key: 'slow', label: '过得很慢' },
            { key: 'fast', label: '一天很快就没了' },
            { key: 'unsure', label: '说不清' },
            { key: 'none', label: '不想说' }
        ]
    }
];

Page({
    data: {
        active: 'today',
        phase: 'cover',
        coverOpening: false,
        cards: [],
        focusIndex: -1,
        focus: null,
        focusStyle: '',
        // 浮层自己的翻面状态：划走时在浮层这张卡上翻到背面（不再是浮层下面的列表卡在翻）
        focusFlipped: false,
        focusFlipClass: '',
        focusFlipStyle: '',
        focusHint: '',
        focusHintText: '',
        allDone: false,
        swipesLeft: 10,
        todaySummary: [],
        hasTodaySummary: false,
        showSummaryCarousel: false,
        summaryAutoplay: true,
        blindCard: null,
        blindState: 'idle',
        blindModal: { show: false, card: null },
        showOnboard: false,
        obStep: 0,
        obField: 'gender',
        obQuestion: '',
        obOptions: [],
        obLayout: 'ob-row',
        obNextLabel: '继续',
        obProfile: { now: 'none', pace: 'none', gender: 'unknown' },
        almanac: almanac.forOffset(0),
        alOffset: 0,
        burst: burst.off()
    },

    onLoad() {
        let ratio = 2;
        try {
            // getWindowInfo 为 getSystemInfoSync 的推荐替代（基础库 ≥2.20.1）；旧接口已废弃，做兜底
            const info = (typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync());
            if (info && info.windowWidth) ratio = 750 / info.windowWidth;
        } catch (e) {
            ratio = 2;
        }
        this._ratio = ratio;
        this._touch = null;
        this._timers = [];
        this._scrollAt = 0;
        this._scrollTop = 0;
        this._pageScrolling = false;
        this._lastGestureAt = 0;

        let forceOpen = false;
        try {
            forceOpen = !!wx.getStorageSync('lc_open_onboard');
            if (forceOpen) wx.setStorageSync('lc_open_onboard', false);
        } catch (e) {
            forceOpen = false;
        }

        const profile = store.getProfile() || {};
        const obProfile = {
            now: profile.now || 'none',
            pace: profile.pace || 'none',
            gender: profile.gender || 'unknown'
        };

        const drawn = store.drawToday() || [];
        const marked = store.todayMarkedMap(); // 今天已划过的卡重建后保持 gone（P0-1）
        // 今天翻开过封面，或牌面里有「我加的卡」→ 直接展开牌堆并让卡片可见，
        // 不再用封面挡住用户刚加的东西（也避免卡片停在 opacity:0 看不见）。
        // 默认卡不算「用户自己加的」，否则首次进入 / 恢复后会直接跳过封面
        const opened = deckOpenedToday() || drawn.some((c) => c && c.custom && c.source !== 'default');
        const cards = drawn.map((c) => this._buildCard(c, { gone: !!marked[c.id], visible: opened }));

        // 每次冷启动判定一次；同日已判定过不会重复抬高命中率
        const rolled = blind.roll(CARDS);

        const summary = readTodaySummary();
        this.setData({
            cards: cards,
            phase: opened ? 'dealt' : 'cover',
            allDone: cards.length === 0,
            swipesLeft: store.getSwipesLeft(),
            todaySummary: summary,
            hasTodaySummary: summary.length > 0,
            showSummaryCarousel: summary.length >= 5,
            showOnboard: !profile.done || forceOpen,
            obProfile: obProfile,
            blindCard: rolled || null,
            blindState: rolled ? 'rest' : 'idle',
            almanac: almanac.forOffset(0),
            alOffset: 0
        });
        this._applyTop();
        this._setObStep(0, obProfile);
    },

    // 从后台回到前台时刷新日期信息与底部划卡汇总（任务页撤销划卡后回来也能同步）
    onShow() {
        // 从别的页面回来时，浮层不该还挂着
        if (this.data.focusIndex >= 0) this.onFocusExit();
        if (this.data.alOffset === 0) {
            this.setData({ almanac: almanac.forOffset(0) });
        }
        // 「今天划过的」轮播是按住暂停 / 松手恢复，touchend 被弹窗或切后台打断时
        // 会一直停在静止态；回到页面一律恢复，不另加提示。
        if (!this.data.summaryAutoplay) {
            this.setData({ summaryAutoplay: true });
        }
        this._syncBoard(); // 任务页加/删卡后，首页没被重建时也要立刻看到
        this._refreshSummary();
        // 在任务页「点一下重置」收回了一张：次数退回来了，首页这行数字要跟着变
        this.setData({ swipesLeft: store.getSwipesLeft() });
    },

    // 「我加的卡」任何情况下都要出现在首页：页面没重建、或当天牌堆已划完
    // （allDone 会整块隐藏 deck）时，把牌面补齐并展开。已划过的卡保持 gone，
    // 正在进行的手势不受影响。
    _syncBoard() {
        if (!this.data.cards) return false;
        const board = store.drawToday() || []; // 幂等：内部已与「我加的卡」对齐
        const marked = store.todayMarkedMap();
        const prev = this.data.cards || [];
        const prevIds = {};
        for (let i = 0; i < prev.length; i++) prevIds[prev[i].id] = true;

        const boardIds = {};
        const added = [];
        for (let j = 0; j < board.length; j++) {
            const c = board[j];
            if (!c) continue;
            boardIds[c.id] = true;
            if (!prevIds[c.id]) added.push(c);
        }
        // 取消勾选 / 移除的「我加的卡」从牌面撤掉
        const removed = prev.some((c) => c.mine && !boardIds[c.id]);
        // 任务页点「重置」收回一张卡：记录里已经没有手势了，但首页这张卡
        // 还停在 locked / gone 上（换页不重建牌面）。不跟回来的话，
        // 用户重置完回首页，看到的还是那张划过的卡、也划不动。
        const needRevive = prev.some((c) => !marked[c.id] && (c.locked || c.gone));
        if (!added.length && !removed && !needRevive) return false;

        let cards = removed
            ? prev.filter((c) => !(c.mine && !boardIds[c.id]))
            : prev.slice();

        // 已撤销的卡复位成「没划过的样子」：解锁、回到正面、样式归原位
        if (needRevive) {
            cards = cards.map((c) => {
                if (marked[c.id] || !(c.locked || c.gone)) return c;
                return Object.assign({}, c, {
                    locked: false,
                    gone: false,
                    flipped: false,
                    flipClass: '',
                    flipStyle: '',
                    note: '',
                    hint: '',
                    hintText: '',
                    style: c.motion === 'offset' ? OFFSET_STYLE : this._restStyle()
                });
            });
        }

        // 原本停在封面时，展开后所有卡片都要有可见样式，别留在透明态
        if (this.data.phase === 'cover') {
            cards = cards.map((c) => {
                if (!c.style || c.style.indexOf('opacity:0;') !== 0) return c;
                return Object.assign({}, c, {
                    style: c.motion === 'offset' ? OFFSET_STYLE : this._restStyle()
                });
            });
        }
        for (let m = 0; m < added.length; m++) {
            const fresh = this._buildCard(added[m], { gone: !!marked[added[m].id], visible: true });
            if (added[m].custom) {
                let at = 0;
                while (at < cards.length && cards[at].mine) at++;
                cards.splice(at, 0, fresh);
            } else {
                cards.push(fresh);
            }
        }

        this.setData({
            cards: cards,
            // 有新卡才掀开封面；单纯收回一张卡不该把封面替用户点开
            phase: added.length ? 'dealt' : this.data.phase,
            allDone: !cards.some((c) => !c.gone)
        });
        this._applyTop();
        return true;
    },

    _refreshSummary() {
        const summary = readTodaySummary();
        this.setData({
            todaySummary: summary,
            hasTodaySummary: summary.length > 0,
            showSummaryCarousel: summary.length >= 5
        });
    },

    onAlPrev() {
        if (!this.data.almanac.canPrev) return;
        const off = this.data.alOffset - 1;
        this.setData({ alOffset: off, almanac: almanac.forOffset(off) });
    },

    onAlNext() {
        if (!this.data.almanac.canNext) return;
        const off = this.data.alOffset + 1;
        this.setData({ alOffset: off, almanac: almanac.forOffset(off) });
    },

    onAlToday() {
        this.setData({ alOffset: 0, almanac: almanac.forOffset(0) });
    },

    // 页面一旦真的滚动，立刻作废当前手势：宁可不划，也绝不误划
    onPageScroll(e) {
        this._scrollAt = Date.now();
        this._scrollTop = e && typeof e.scrollTop === 'number' ? e.scrollTop : 0;
        // 浮层里页面已被锁住；进入浮层前的惯性滚动尾巴不能作废正在划的手势
        if (this.data.focusIndex >= 0) return;
        this._pageScrolling = true;
        const t = this._touch;
        if (!t) return;
        this._touch = null;
        const c = this.data.cards[t.i];
        if (!c || c.gone) return;
        this._clearHint(t.i);
    },

    // E-09：页面销毁时清理所有定时器，页面反复进出不残留
    onUnload() {
        // 盲盒的「安静离开」改由 app.onHide 在切后台时处理，这里不 markAway——
        // 否则从首页切到任务页（redirectTo 触发 onUnload）会清掉盲盒，导致任务页 C 区看不到它（P1）
        for (let i = 0; i < this._timers.length; i++) {
            clearTimeout(this._timers[i]);
        }
        this._timers = [];
    },

    _later(fn, ms) {
        const id = setTimeout(fn, ms);
        this._timers.push(id);
        return id;
    },

    _buildCard(c, opts) {
        opts = opts || {};
        const m = motion.of(c.id);
        return {
            id: c.id,
            name: c.name,
            front: c.front,
            back: c.back,
            category: c.category || 'extra',
            art: c.art || '',
            badge: BADGE[c.category] || 'b-extra',
            motion: m,
            cardBack: c.back,
            flipStyle: '',
            flipClass: '',
            worn: !!c.revisited,
            revisited: !!c.revisited,
            mine: !!c.custom,
            flipped: false,
            isTop: false,
            gone: !!opts.gone,
            locked: false,
            hint: '',
            hintText: '',
            note: '',
            // onLoad 直接展开时不走 _reveal 动画，必须给可见样式，否则卡片停在透明态
            style: opts.visible
                ? (m === 'offset' ? OFFSET_STYLE : this._restStyle())
                : 'opacity:0;transform:translateY(60rpx);'
        };
    },

    _restStyle() {
        return 'opacity:1;transform:translate(0rpx,0rpx) rotate(0deg);';
    },

    _reveal(i) {
        const patch = {};
        patch['cards[' + i + '].style'] = this._offsetAwareStyle(i);
        this.setData(patch);
    },

    _offsetAwareStyle(i) {
        const c = this.data.cards[i];
        return c && c.motion === 'offset' ? OFFSET_STYLE : this._restStyle();
    },

    // isTop 现在只作视觉标记（淡蓝描边 = 接下来的一张）。
    // 每张卡都能由底部可抓的边直接划，不再只有顶层接管手势。
    _applyTop() {
        const cards = this.data.cards;
        let top = -1;
        for (let i = 0; i < cards.length; i++) {
            if (!cards[i].gone && !cards[i].locked) { top = i; break; }
        }
        const patch = {};
        for (let j = 0; j < cards.length; j++) {
            const wanted = j === top;
            if (cards[j].isTop !== wanted) patch['cards[' + j + '].isTop'] = wanted;
        }
        if (Object.keys(patch).length) this.setData(patch);
    },

    /* 浮层连续划卡用的两个小工具：
       以前「划走一张 = 浮层收起」，要连着划就得点一下卡片、再点一下卡片；
       现在划走一张后浮层留在原地，靠这两个函数把焦点交给下一张。 */

    // 下一张可划的卡（没划走、没被锁住）；没有则 -1
    _firstLiveCard() {
        const cards = this.data.cards;
        for (let i = 0; i < cards.length; i++) {
            if (cards[i] && !cards[i].gone && !cards[i].locked) return i;
        }
        return -1;
    },

    // 把浮层焦点挪到第 next 张：instant=true 直接归位（手势抢跑时用），否则走一段进入动画
    _focusOn(next, instant) {
        const c = this.data.cards[next];
        if (!c) return false;
        const token = (this._swapToken || 0) + 1;
        this._swapToken = token; // 让还在路上的换牌 / 上一张的动画回调失效
        this.setData(Object.assign({
            focusIndex: next,
            focus: this._focusOf(c),
            focusStyle: instant
                ? this._restStyle()
                : 'opacity:0;transform:translateY(40rpx);transition:none;',
            focusHint: '',
            focusHintText: ''
        }, this._flipReset()));
        if (instant) return true;
        this._later(() => {
            if (token !== this._swapToken || this.data.focusIndex !== next) return;
            this.setData({
                focusStyle: 'opacity:1;transform:translate(0rpx,0rpx) rotate(0deg);transition:transform 320ms ease-out,opacity 320ms ease-out;'
            });
        }, 30);
        return true;
    },

    // 上一张已飞出去：把焦点交给下一张；牌面划完了才真的收起浮层
    _focusNext(fromIndex) {
        if (this.data.focusIndex !== fromIndex) return; // 浮层已关 / 焦点已被手势抢走
        const next = this._firstLiveCard();
        if (next < 0) {
            this.onFocusExit();
            return;
        }
        this._focusOn(next);
    },

    _clearHint(i) {
        if (this.data.focusIndex === i) {
            this.setData({
                focusStyle: this._restStyle(),
                focusHint: '',
                focusHintText: ''
            });
            return;
        }
        const patch = {};
        patch['cards[' + i + '].hint'] = '';
        patch['cards[' + i + '].hintText'] = '';
        patch['cards[' + i + '].style'] = this._offsetAwareStyle(i);
        this.setData(patch);
    },

    onFlipDeck() {
        if (this.data.phase !== 'cover' || this.data.coverOpening) return;
        markDeckOpened(); // 今天翻开过，之后切回首页直接展开
        this.setData({ coverOpening: true });
        this._later(() => {
            this.setData({ phase: 'dealt', coverOpening: false });
            this.data.cards.forEach((_, i) => {
                this._later(() => this._reveal(i), i * 120);
            });
        }, 380);
    },

    // 浮层里展示的卡面字段（换牌时同步刷新浮层内容，不收起浮层）
    _focusOf(c) {
        return {
            name: c.name,
            front: c.front,
            art: c.art,
            category: c.category,
            badge: c.badge,
            note: c.note,
            mine: c.mine,
            revisited: c.revisited,
            worn: c.worn,
            cardBack: c.cardBack || c.back // 卡背文案：翻面后显示的就是这一句
        };
    },

    // 浮层翻回正面：换卡 / 收浮层 / 新焦点时都要清，否则下一张一上来就是背面上
    _flipReset() {
        return {
            focusFlipped: false,
            focusFlipClass: '',
            focusFlipStyle: ''
        };
    },

    // 点一下卡片 → 浮起。列表态完全不接管 touchmove，页面照常原生滚动；
    // 只有浮层出现后才拦手势，上/下/左/右都归这一张卡，不用猜按在哪。
    onFocusCard(e) {
        if (this.data.showOnboard || this.data.blindModal.show) return;
        const i = e.currentTarget.dataset.index;
        const c = this.data.cards[i];
        if (!c || c.gone || c.locked) return;
        this._touch = null;
        this._pageScrolling = false;
        this.setData(Object.assign({
            focusIndex: i,
            focus: this._focusOf(c),
            focusStyle: this._restStyle(),
            focusHint: '',
            focusHintText: ''
        }, this._flipReset()));
    },

    onFocusExit() {
        if (this.data.focusIndex < 0) return;
        this._touch = null;
        this._pageScrolling = false;
        // 让还在路上的换牌动画回调失效，别在浮层收起后又改回状态
        this._swapToken = (this._swapToken || 0) + 1;
        this._swapping = false;
        this.setData(Object.assign({
            focusIndex: -1,
            focus: null,
            focusStyle: '',
            focusHint: '',
            focusHintText: ''
        }, this._flipReset()));
    },

    onTouchStart(e) {
        // 手势现在绑在整层浮层上（不是居中的卡片），手指落在浮层任意位置都能划。
        // 卡序号直接取浮层状态，不再依赖事件目标的 dataset —— 落点在哪都不影响判定。
        let i = this.data.focusIndex;
        // 浮层之外一律不接管：列表态把上滑完整留给页面滚动，不猜位置、不等时长
        if (i < 0) {
            this._touch = null;
            return;
        }
        let c = this.data.cards[i];
        // 上一张刚被划走、浮层还开着的那一小段时间里，第一下就落到下一张上：
        // 连划第二节不能被丢掉（否则用户又要等动画跑完再划）。
        if (!c || c.locked || c.gone) {
            const live = this._firstLiveCard();
            if (live < 0) {
                this._touch = null;
                this.onFocusExit();
                return;
            }
            this._focusOn(live, true);
            i = live;
            c = this.data.cards[i];
        }
        if (!c || c.locked || c.gone) {
            this._touch = null;
            return;
        }
        this._pageScrolling = false;
        const p = e.touches[0];
        // e.target 是手指真正按下的那一层，用来区分「点空白遮罩」和「点卡片」。
        // 只用于收起判定，四向手势仍然由整层接管、与落点无关。
        const ds = (e.target && e.target.dataset) || {};
        this._touch = {
            i: i, startX: p.clientX, startY: p.clientY,
            dx: 0, dy: 0, axis: null, zone: ds.zone || ''
        };
    },

    onTouchMove(e) {
        const t = this._touch;
        if (!t || this._pageScrolling) return;
        const c = this.data.cards[t.i];
        if (!c || c.locked || c.gone) return;
        const p = e.touches[0];
        const dx = p.clientX - t.startX;
        const dy = p.clientY - t.startY;
        t.dx = dx;
        t.dy = dy;
        const ax = Math.abs(dx);
        const ay = Math.abs(dy);
        const main = Math.max(ax, ay);
        const other = Math.min(ax, ay);
        // 决断前每帧都可以改判：早期那一帧的 dx/dy 比例不代表整条手势的意图。
        if (!t.axisFrozen) {
            t.axis = main > AXIS_LOCK ? (ax >= ay ? 'x' : 'y') : null;
            if (main >= AXIS_DECIDE && main >= other * AXIS_RATIO) t.axisFrozen = true;
        }
        const x = Math.round(dx * this._ratio);
        const y = Math.round(dy * this._ratio);
        const rot = Math.max(-12, Math.min(12, dx * 0.06));
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const op = Math.max(0.55, 1 - dist / 900);
        let hint = '';
        let hintText = '';
        if (t.axis === 'x' && Math.abs(dx) > 22) {
            // 两个方向不再是同一件事：左滑换一张新的，右滑回到刚换掉的那张
            hint = 'swap';
            hintText = dx < 0 ? '换一张' : '回到上一张';
        } else if (t.axis === 'y' && Math.abs(dy) > 22) {
            hint = dy < 0 ? 'up' : 'down';
            hintText = dy < 0 ? '做了' : '今天不做';
        }
        this.setData({
            focusStyle: 'transition:none;opacity:' + op.toFixed(2) + ';transform:translate(' + x + 'rpx,' + y + 'rpx) rotate(' + rot.toFixed(1) + 'deg);',
            focusHint: hint,
            focusHintText: hintText
        });
    },

    onTouchEnd(e) {
        if (this._pageScrolling) {
            this._touch = null;
            this._pageScrolling = false;
            return;
        }
        const t = this._touch;
        this._touch = null;
        if (!t) return;
        const p = e.changedTouches && e.changedTouches[0];
        if (p) {
            t.dx = p.clientX - t.startX;
            t.dy = p.clientY - t.startY;
        }
        // 点空白收起的兜底：浮层整层用 catchtouchstart/catchtouchmove 接管了手势，
        // 真机上轻点常带几像素位移，tap 因此不派发，只挂 bindtap 会收不起浮层。
        // 仅当「起点是空白遮罩 + 总位移远小于最小滑动阈值 42px」时补一次收起；
        // 空白区域起手的左右换牌 / 上下划走位移都 >= 42px，仍走原来的手势分支。
        if (t.zone === 'mask'
            && Math.max(Math.abs(t.dx), Math.abs(t.dy)) < TAP_SLOP) {
            this.onFocusExit();
            return;
        }
        const c = this.data.cards[t.i];
        if (!c || c.locked || c.gone) return;
        // 手势中途没「决断」过 → 按最终位移的主轴判，绝不沿用早期的临时锁定
        if (!t.axis || !t.axisFrozen) {
            t.axis = Math.abs(t.dx) >= Math.abs(t.dy) ? 'x' : 'y';
        }
        const horizontal = t.axis === 'x';
        const dist = horizontal ? Math.abs(t.dx) : Math.abs(t.dy);
        const need = horizontal ? THRESHOLD_X : THRESHOLD_Y;
        if (dist < need) {
            // 没划到位：卡片安静弹回，浮层留着，可以再试一次
            this._clearHint(t.i);
            return;
        }
        if (horizontal) {
            // 卡还在，浮层保持，只把卡面换掉：左滑 = 换一张新的，右滑 = 回到上一张
            this._swap(t.i, t.dx < 0 ? 'new' : 'back');
        } else {
            // 上/下滑是把这张卡划走，但浮层不再一划就消失：
            // 旧卡飞出的同时把焦点交给下一张（见 _commit 里的 _focusNext），
            // 牌面划完了才收起浮层。
            this._commit(t.i, t.dy < 0 ? 'up' : 'down');
        }
    },

    onTouchCancel() {
        this._pageScrolling = false;
        const t = this._touch;
        this._touch = null;
        if (!t) return;
        const c = this.data.cards[t.i];
        if (!c || c.locked || c.gone) return;
        this._clearHint(t.i);
    },

    onLongPress() {
        // 长按浮层任意位置都是「先放着」；空白遮罩单独挡掉 longpress，避免误划
        const i = this.data.focusIndex;
        if (i < 0) return;
        this.onFocusExit();
        this._commit(i, 'hold');
    },

    // SPEC-P0-01：按卡面语义替换「离场/翻面」这一段，三态语义与数据写入不变
    _commit(i, gesture) {
        const c = this.data.cards[i];
        if (!c || c.locked || c.gone) return;
        if ((gesture === 'up' || gesture === 'down') && !store.canSwipe(gesture)) {
            wx.showToast({
                title: gesture === 'up' ? '今天「做」已经划满啦' : '今天「不做」已经划满啦',
                icon: 'none'
            });
            // 次数用尽这次不写记录，但手势已经把卡片拖到了半路：onTouchMove 会把
            // style 改成带 transition:none 的位移态。这里必须复位，否则卡片就停在
            // 半空、还挂着「做了 / 今天不做」提示，看上去像整张卡卡死不动了。
            // style 去掉 transition:none 后会回落到 .card-slot 的 320ms 过渡，安静弹回。
            const back = {};
            back['cards[' + i + '].hint'] = '';
            back['cards[' + i + '].hintText'] = '';
            back['cards[' + i + '].style'] = this._offsetAwareStyle(i);
            // 浮层现在不随划动收起，手势把卡拖到了半路，浮层这张也要复位，
            // 否则它停在半空、看着像「整个浮层卡死了」。
            if (this.data.focusIndex === i) back.focusStyle = this._restStyle();
            // 触摸被提示打断时，轮播的 touchend 可能补不上，暂停态会一直留着。
            if (!this.data.summaryAutoplay) back.summaryAutoplay = true;
            this.setData(back);
            return;
        }
        this._touch = null;
        this._pageScrolling = false;
        this._lastGestureAt = Date.now();
        store.markCard(c.id, gesture);
        this._refreshSummary(); // 划一张，底部缩略汇总立刻多一张
        this.setData({ swipesLeft: store.getSwipesLeft() }); // 划卡次数实时刷新

        const t = motion.timing(c.id);
        const patch = {};
        // 翻面搬到浮层上（2026-11-12）：上/下划后，先在浮层这张卡上翻到背面
        // （卡背文案 + 「已划」印章），翻完再飞出，然后才把焦点交给下一张。
        // 旧版把翻面做在浮层下面那张列表卡上（flipped + flip-*），被全屏遮罩盖着，
        // 用户根本看不到 —— 「翻牌特效在浮层下面」就是这个原因。
        if (this.data.focusIndex === i && (gesture === 'up' || gesture === 'down')) {
            const variant = motion.pickFlip(this._lastFlip);
            this._lastFlip = variant;
            // 一次意外式引导：首次划卡翻面慢一倍（零文字），这条也跟到浮层上
            let first = false;
            try {
                first = !wx.getStorageSync('lc_first_swipe');
            } catch (e) {
                first = false;
            }
            const flipMs = Math.round((FLIP_MS[variant] || 500) * (first ? 2 : 1));
            const flip = {
                focusFlipped: true,
                focusFlipClass: 'flip-' + variant,
                focusFlipStyle: first ? 'animation-duration:' + flipMs + 'ms;' : ''
            };
            // other（背面换成另一张卡的卡名）：目前无卡指派，保留分支备用
            if (c.motion === 'other') {
                const others = CARDS.filter((x) => x.pool === 'base' && x.id !== c.id);
                const pick = others.length ? others[Math.floor(Math.random() * others.length)] : null;
                flip.focusCardBack = pick ? pick.name : c.back;
            }
            // 登月卡：留白 1 秒才浮出文案
            if (c.motion === 'blank') {
                flip.focusCardBack = '';
                this._later(() => {
                    if (this.data.focusIndex !== i) return;
                    this.setData({ 'focus.cardBack': c.back });
                }, 1000);
            }
            if (first) {
                try {
                    wx.setStorageSync('lc_first_swipe', true);
                } catch (e) {
                    // 标记写失败只影响下次再慢一次，不影响功能
                }
            }
            Object.assign(patch, flip);
            // 翻完才飞出去；牌面划完由 _focusNext 收起浮层
            this._later(() => {
                if (this.data.focusIndex !== i) return;
                this.setData({
                    focusStyle: 'opacity:0;transform:translateY('
                        + (gesture === 'up' ? -280 : 280) + 'rpx) rotate(' + (gesture === 'up' ? -6 : 6) + 'deg);'
                        + 'transition:transform ' + t.out + 'ms ease-out,opacity ' + t.out + 'ms ease-out;'
                });
            }, flipMs);
            this._later(() => this._focusNext(i), flipMs + Math.max(120, Math.round(t.out * 0.7)));
        }
        patch['cards[' + i + '].locked'] = true;
        patch['cards[' + i + '].hint'] = '';
        patch['cards[' + i + '].hintText'] = '';

        let leaveStyle;
        if (gesture === 'up') {
            if (c.motion === 'sink') leaveStyle = 'opacity:0;transform:translateY(240rpx) scale(0.94);';
            else if (c.motion === 'shrink') leaveStyle = 'opacity:0;transform:scale(0.6);';
            else if (c.motion === 'spread') leaveStyle = 'opacity:0;transform:scaleX(1.3);';
            else if (c.motion === 'bounce') leaveStyle = 'opacity:0;transform:translateY(-200rpx) rotate(-4deg);';
            else leaveStyle = 'opacity:0;transform:translateY(-900rpx) rotate(-8deg);';
        } else if (gesture === 'down') {
            leaveStyle = 'opacity:0;transform:translateY(700rpx) rotate(6deg);';
            patch['cards[' + i + '].note'] = '今天不做';
        } else {
            leaveStyle = 'opacity:0.35;transform:translateY(40rpx);';
            patch['cards[' + i + '].note'] = '先放着';
        }
        patch['cards[' + i + '].style'] = leaveStyle;

        // 免解释卡：其余卡短暂变淡，300ms 后复原
        if (c.motion === 'dim' && gesture === 'up') {
            for (let j = 0; j < this.data.cards.length; j++) {
                if (j !== i && !this.data.cards[j].gone) {
                    patch['cards[' + j + '].style'] = 'transition:opacity 200ms ease;opacity:0.3;transform:translate(0rpx,0rpx) rotate(0deg);';
                }
            }
            this._later(() => {
                const back = {};
                for (let j = 0; j < this.data.cards.length; j++) {
                    if (j !== i && !this.data.cards[j].gone) {
                        back['cards[' + j + '].style'] = this._offsetAwareStyle(j);
                    }
                }
                this.setData(back);
            }, 300);
        }

        this.setData(patch);
        // 这张锁住后，下一张自动顶上来接管手势
        this._applyTop();

        // 列表态那张卡不再翻面：翻面已经搬到浮层上（见上面 focusFlipped），
        // 这张被全屏遮罩盖着，翻也看不见；这里只负责安静收起并让出位置。
        this._later(() => this._fadeOut(i), t.out);
    },

    // 左右滑 = 卡面上换牌：卡还在，浮层不收起。
    // 两个方向语义不同（这才是「反过来滑」之前不生效的根因 —— 旧代码不看 dx 正负，
    // 左右都调同一个 swapCard，右滑只会再随机换一张，换牌次数用尽后两边都彻底没反应）：
    //   左滑 dir='new'  → 换一张新的，消耗当日换牌次数
    //   右滑 dir='back' → 回到刚换掉的那张，不耗次数、次数用尽也能用
    // 连续快速左右滑也每次都要生效：用递增 token 让旧动画回调失效，
    // 并立刻把列表同序号换成新卡，下一次才能基于「当前这张」继续换。
    _swap(i, dir) {
        const c = this.data.cards[i];
        if (!c || c.locked || c.gone) return;
        const back = dir === 'back';
        this._lastGestureAt = Date.now();
        const next = back
            ? (typeof store.undoSwap === 'function' ? store.undoSwap(c.id) : null)
            : store.swapCard(c.id);
        if (!next) {
            // 没换到：卡片安静弹回，浮层保持。
            // 「每天 3 次换牌」用尽时以前是彻底静默：toast 没有、hint 也没有，
            // 用户体感就是「左右滑有时不生效」。这里借浮层上已有的提示位说一句，
            // 不弹窗、不倒计时，第二天次数自动归零。
            // 右滑没历史可退时说清「已经是第一张啦」，不再和「次数用完」混成一片沉默。
            const exhausted = !back && typeof store.getSwapsLeft === 'function' && store.getSwapsLeft() <= 0;
            const note = exhausted ? '今天换卡用完啦' : (back ? '已经是第一张啦' : '');
            this.setData({
                focusStyle: this._restStyle(),
                focusHint: note ? 'swap' : '',
                focusHintText: note
            });
            if (note) {
                // 只清自己这一条，别把下一次划卡刚弹出来的方向提示提前掐掉
                this._later(() => {
                    if (this.data.focusIndex !== i || this.data.focusHintText !== note) return;
                    this.setData({ focusHint: '', focusHintText: '' });
                }, 1800);
            }
            return;
        }
        const fresh = this._buildCard(next, { visible: true });
        const token = (this._swapToken || 0) + 1;
        this._swapToken = token;
        this._swapping = true;
        const patch = {};
        patch['cards[' + i + ']'] = fresh;
        patch.focusHint = '';
        patch.focusHintText = '';
        patch.focusStyle = 'opacity:0;transform:translateX(' + (back ? 700 : -700) + 'rpx) rotate(' + (back ? 12 : -12) + 'deg);transition:transform 300ms ease-out,opacity 300ms ease-out;';
        this.setData(patch);
        this._applyTop();
        // 浮层里的卡面等旧卡飞出后再换，才不会看到新卡被送走
        this._later(() => {
            if (token !== this._swapToken || this.data.focusIndex !== i) return;
            this.setData({
                focus: this._focusOf(fresh),
                focusStyle: 'opacity:0;transform:translateX(' + (back ? -700 : 700) + 'rpx) rotate(' + (back ? -10 : 10) + 'deg);transition:none;'
            });
            // 下一帧归位，让新卡从右侧滑进来；浮层全程不消失
            this._later(() => {
                if (token !== this._swapToken || this.data.focusIndex !== i) return;
                this.setData({
                    focusStyle: 'opacity:1;transform:translate(0rpx,0rpx) rotate(0deg);transition:transform 320ms ease-out,opacity 320ms ease-out;'
                });
                this._swapping = false;
            }, 30);
        }, 320);
    },

    _fadeOut(i) {
        const patch = {};
        patch['cards[' + i + '].style'] = 'opacity:0;transform:translateY(-24rpx);';
        this.setData(patch);
        this._later(() => {
            const done = {};
            done['cards[' + i + '].gone'] = true;
            this.setData(done);
            this._applyTop();
            const left = this.data.cards.some((x) => !x.gone);
            if (!left) this.setData({ allDone: true });
        }, 300);
    },

    // SPEC-BLIND-01：点右下角盲盒入口 → 打开居中浮层揭晓（对齐「抽屉」页兑换揭晓体验）。
    // 不自动并入、无倒计时；点浮层遮罩或「收好」才 joinBlindCard 并入今日牌面。
    onBlindOpen() {
        if (!this.data.blindCard || this.data.blindState !== 'rest') return;
        this.setData({
            blindModal: { show: true, card: this.data.blindCard },
            blindState: 'reveal',
            burst: burst.make()
        });
        this._later(() => this.setData({ burst: burst.off() }), 1400);
    },

    // 收起盲盒浮层并把卡并入牌堆；遮罩与「收好」都走这里
    onBlindClose() {
        if (!this.data.blindModal.show) return;
        const card = this.data.blindModal.card;
        this.setData({ 'blindModal.show': false });
        if (card) {
            const joined = store.joinBlindCard(card);
            if (joined) {
                const fresh = this._buildCard(card);
                fresh.style = this._restStyle();
                const cards = this.data.cards.slice();
                cards.push(fresh);
                this.setData({ cards: cards, allDone: false });
                this._applyTop();
                blind.markJoined();
            }
        }
        this.setData({ blindState: 'joined', blindCard: null });
    },

    noop() {},

    // 手指按在轮播上 → 暂停自动滑动；松手/离开 → 恢复自动滑动（不催促、不弹提示）
    onSummaryTouchStart() {
        if (this.data.summaryAutoplay) this.setData({ summaryAutoplay: false });
    },

    onSummaryTouchEnd() {
        // 手移开时恢复自动轮播
        if (!this.data.summaryAutoplay) this.setData({ summaryAutoplay: true });
    },

    _setObStep(step, profile) {
        const conf = STEPS[step];
        if (!conf) return;
        const p = profile || this.data.obProfile;
        const options = conf.options.map((o) => ({
            key: o.key,
            label: o.label,
            picked: p[conf.field] === o.key
        }));
        const n = options.length;
        const layout = n <= 3 ? 'ob-row' : (n >= 10 ? 'ob-zodiac' : 'ob-grid');
        this.setData({
            obStep: step,
            obField: conf.field,
            obQuestion: conf.question,
            obOptions: options,
            obLayout: layout,
            obNextLabel: step === STEPS.length - 1 ? '就这样' : '继续',
            obProfile: p
        });
    },

    onObPick(e) {
        const field = e.currentTarget.dataset.field;
        const value = e.currentTarget.dataset.value;
        const p = Object.assign({}, this.data.obProfile);
        p[field] = value;
        const options = this.data.obOptions.map((o) => ({
            key: o.key,
            label: o.label,
            picked: o.key === value
        }));
        this.setData({ obProfile: p, obOptions: options });
    },

    onObNext() {
        const step = this.data.obStep;
        if (step < STEPS.length - 1) {
            this._setObStep(step + 1, this.data.obProfile);
        } else {
            this.onObFinish();
        }
    },

    onObFinish() {
        // 直接复用 onLoad 已发好的牌面，不再 remove + 重抽，避免当天记录翻倍 / 幽灵卡（P2）
        store.saveProfile(this.data.obProfile);
        markDeckOpened(); // 问卷走完也是已翻开的路径，一并记住
        this.setData({ showOnboard: false, phase: 'dealt', coverOpening: false });
        this._applyTop();
        this.data.cards.forEach((_, i) => this._later(() => this._reveal(i), i * 120));
    },

    onObSkip() {
        store.skipProfile();
        this.setData({ showOnboard: false });
    },

    onNav(e) {
        wx.redirectTo({ url: e.currentTarget.dataset.path });
    }
});
