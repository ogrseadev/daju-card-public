const store = require('../../utils/store.js');
const tasks = require('../../utils/tasks.js');
const custom = require('../../utils/custom.js');
const blind = require('../../utils/blind.js');
const cardArt = require('../../utils/card-art.js');

// 状态文字 → 角标图（矢量 SVG，冷色调）
const STATUS_BADGE = {
    '做了': '/images/badge-done.svg',
    '今天不做': '/images/badge-skip.svg',
    '先放着': '/images/badge-hold.svg'
};

Page({
    data: {
        active: 'task',
        myCards: [],
        hasMyCards: false,
        hasBlindCard: false,
        todayCards: [],
        showHint: false,
        showPicker: false,
        pickerTab: 'pool',
        poolCards: [],
        draftName: '',
        draftText: '',
        draftArt: '',
        canSave: false,
        pickerTip: ''
    },

    onLoad() {
        this._timers = [];
    },

    onShow() {
        this.refresh();
    },

    onUnload() {
        for (let i = 0; i < this._timers.length; i++) {
            clearTimeout(this._timers[i]);
        }
        this._timers = [];
    },

    refresh() {
        const mine = custom.list();
        // 只取今天划过的卡，供「今天的决定」区块展示与重置（不混入历史卡）
        const todayCards = (store.getTodayAlbum() || []).map(function (c) {
            return Object.assign({}, c, { badge: STATUS_BADGE[c.status] || '/images/badge-pending.svg' });
        });
        this.setData({
            myCards: mine,
            hasMyCards: mine.length > 0,
            hasBlindCard: !!blind.current(),
            todayCards: todayCards,
            showHint: todayCards.length > 0,
            poolCards: custom.poolWithState()
        });
    },

    // B 区：点一下 = 让牌堆多来点这一类；再点收回。只影响下一次发牌，不重抽当日牌面
    onToggleOption(e) {
        const id = e.currentTarget.dataset.id;
        tasks.toggle(id);
        this.refresh();
    },

    // 点一下 = 加入 / 移出今天的牌面，首页立刻能看到
    onToggleMy(e) {
        const id = e.currentTarget.dataset.id;
        custom.toggle(id);
        store.syncTaskCards();
        this.refresh();
    },

    // 从任务清单移除（长按卡片触发）；已划过的卡记录保留，不会被清掉
    onRemoveMy(e) {
        const id = e.currentTarget.dataset.id;
        const that = this;
        wx.showModal({
            title: '移除这张卡',
            content: '从「我加的卡」里删掉，已划过的记录不会丢。',
            confirmText: '移除',
            confirmColor: '#166BC0',
            success(res) {
                if (res.confirm) {
                    custom.remove(id);
                    store.syncTaskCards();
                    that.refresh();
                }
            }
        });
    },

    onOpenPicker() {
        this.setData({
            showPicker: true,
            pickerTab: 'pool',
            poolCards: custom.poolWithState(),
            draftName: '',
            draftText: '',
            draftArt: '',
            canSave: false,
            pickerTip: ''
        });
    },

    onClosePicker() {
        // 关掉浮层 = 这张草稿作废，删掉还没写进卡片的图，不留孤儿文件
        if (this.data.draftArt) cardArt.discard(this.data.draftArt);
        this.setData({ showPicker: false, draftArt: '', pickerTip: '' });
    },

    onPickerNoop() {},

    onPickerTab(e) {
        this.setData({ pickerTab: e.currentTarget.dataset.tab, pickerTip: '' });
    },

    // 从开发者提供的内置卡池里挑，可连续添加
    onPickBuiltin(e) {
        const id = e.currentTarget.dataset.id;
        custom.addBuiltin(id);
        store.syncTaskCards();
        this.refresh();
    },

    onDraftName(e) {
        const v = e.detail.value || '';
        this.setData({ draftName: v, canSave: v.replace(/^\s+|\s+$/g, '').length > 0, pickerTip: '' });
    },

    onDraftText(e) {
        this.setData({ draftText: e.detail.value || '' });
    },

    // 选一张背景图：相册 → 3:4 原生裁剪 → 补裁 750×1125 → 落盘本机。
    // 用户取消 / 拒绝授权时什么都不做；落盘失败给一句中性提示，不打断写卡。
    onPickArt() {
        const that = this;
        const previous = this.data.draftArt;
        wx.createSelectorQuery().select('#artCropCanvas')
            .fields({ node: true, size: true })
            .exec(function (res) {
                const node = res && res[0] && res[0].node;
                cardArt.make(node, function (err, path) {
                    if (err) {
                        that.setData({ pickerTip: '这张图先放一放' });
                        return;
                    }
                    if (!path) return; // 没选 / 取消，保留原来的草稿
                    if (previous && previous !== path) cardArt.discard(previous);
                    that.setData({ draftArt: path, pickerTip: '' });
                });
            });
    },

    onClearArt() {
        if (this.data.draftArt) cardArt.discard(this.data.draftArt);
        this.setData({ draftArt: '', pickerTip: '' });
    },

    onSaveCustom() {
        const name = String(this.data.draftName || '').replace(/^\s+|\s+$/g, '');
        if (!name) {
            this.setData({ pickerTip: '先给它起个名字' });
            return;
        }
        const made = custom.addCustom(name, this.data.draftText, 'extra', this.data.draftArt);
        if (!made) {
            this.setData({ pickerTip: '再试一次' });
            return;
        }
        // 保存成功后这张图已被卡片引用，不能再当草稿删掉
        store.syncTaskCards();
        this.setData({
            showPicker: false,
            draftName: '',
            draftText: '',
            draftArt: '',
            canSave: false,
            pickerTip: ''
        });
        this.refresh();
    },

    onBlindTap() {
        wx.redirectTo({ url: '/pages/index/index' });
    },

    onTapCard(e) {
        const index = e.currentTarget.dataset.index;
        const card = this.data.todayCards[index];
        if (!card || card.leaving) return;
        const patch = {};
        patch['todayCards[' + index + '].leaving'] = true;
        this.setData(patch);
        const that = this;
        const rid = card.rid;
        const id = setTimeout(function () {
            if (rid) store.undoCardByRid(rid);
            else store.undoCard(card.id); // 旧记录无 _rid 时兜底
            that.refresh();
        }, 280);
        this._timers.push(id);
    },

    onNav(e) {
        wx.redirectTo({ url: e.currentTarget.dataset.path });
    }
});
