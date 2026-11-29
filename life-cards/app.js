const blind = require('./utils/blind.js');
const custom = require('./utils/custom.js');

App({
    globalData: {
        appName: '大橘卡片',
    },
    onLaunch() {
        // 首次进入放回默认卡；已放过就不再动，用户删光了也不会自己长回来
        try {
            custom.seedDefaults(false);
        } catch (e) {
            // 放不进去也不影响启动
        }
        // 本地存储容量预警：写入失败通常是撞到单 key 1MB / 总量上限，提前提示用户清理（P2）
        try {
            if (typeof wx.getStorageInfoSync === 'function') {
                const info = wx.getStorageInfoSync();
                if (info && typeof info.limitSize === 'number' && info.limitSize > 0) {
                    if (info.currentSize / info.limitSize > 0.85) {
                        wx.showToast({ title: '本地记录快满了，清理后可重新进入', icon: 'none' });
                    }
                }
            }
        } catch (e) {
            // 读不到容量信息也不影响启动
        }
    },
    onHide() {
        // 小程序真正切后台时才让飘来的卡安静离开；切 tab 不触发，保证任务页 C 区能展示盲盒（P1）
        blind.markAway();
    }
});
