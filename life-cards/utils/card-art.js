// 自定义卡背景图：从手机相册选一张，按「首页卡片实际显示比例」裁好，落到本机文件系统。
// 全程只在本机倒手：不上传、不公开、不写进代码包、不申请额外权限。
//
// 口径修正（2026-11-12，用户报「按工程卡图比例裁好，放到首页会失真」）：
//   首页卡片 .card-slot 是 678×470rpx（750 设计宽 - 左右各 36），比例 1.4426，是横卡；
//   工程内置卡图是 750×1125（2:3 竖图）。旧版也把用户照片落成 2:3，
//   首页用 aspectFill 等比放大到宽 678（高 1017）后只显示中间 470，上下各切 27% ——
//   等比是等比，没被压扁，但构图只剩一条横带，照片有主体所以看着像「失真」。
//   内置插画下三分之一留白，这么裁不明显，才一直没暴露。
//
//   现在改为按首页卡片比例落盘 750×520（1.4423，误差 0.017%），
//   aspectFill 几乎不再二次裁切，照片完整铺满、不变形。浮层卡片与
//   「今天划过的」缩略图（约 210×150）比例也都在 1.4 附近，一并受益。
//   首页 WXML / WXSS 一行都不用改，art 字段与数据链路也完全不动。
//
// 为什么仍要两刀：微信 wx.cropImage（基础库 2.26.0+）只认
// 16:9 / 9:16 / 4:3 / 3:4 / 5:4 / 4:5 / 1:1，没有 1.4426 这种自定义比例。
// 借 4:3（官方支持的横框，与首页观感最接近）让用户自己拖取景框，
// 再用 canvas 居中补裁掉上下各约 3.8%，得到 750×520。
// 低版本 / 取消裁剪 / canvas 不可用时，逐级降级，最后仍能落一张图（显示层 aspectFill 兜底）。
//
// 注意：本轮之前已保存的自定义卡仍是 2:3 旧图，重新「换一张」即可按新口径裁好；
// 不对旧数据做静默改写，也不删旧文件（历史划卡记录可能仍在引用）。

var OUT_W = 750;
var OUT_H = 520;

var FILE_PREFIX = 'card-art-';

// 纯函数：在 W×H 的图里取一块居中的 OUT_W:OUT_H 区域。供 mock 断言直接校验。
// 4:3 的 1200×900 → sw=1200 / sh≈831.9 / sx=0 / sy≈34（上下各裁约 3.8%，宽度不动）。
function centerCropBox(W, H) {
    W = Number(W) || 0;
    H = Number(H) || 0;
    if (W <= 0 || H <= 0) return null;
    var sw, sh;
    if (W / H > OUT_W / OUT_H) {
        sh = H;
        sw = H * OUT_W / OUT_H;
    } else {
        sw = W;
        sh = W * OUT_H / OUT_W;
    }
    return { sx: (W - sw) / 2, sy: (H - sh) / 2, sw: sw, sh: sh };
}

// 相册选图。取消 / 拒绝授权一律当成「没选」，不弹任何催促。
function pickSource(cb) {
    if (typeof wx.chooseMedia === 'function') {
        wx.chooseMedia({
            count: 1,
            mediaType: ['image'],
            sourceType: ['album'],
            sizeType: ['compressed'], // 输出只要 750×520，压过的图够用，也避免超大原图撑爆内存
            success: function (res) {
                var f = res && res.tempFiles && res.tempFiles[0];
                cb(null, (f && f.tempFilePath) || '');
            },
            fail: function () { cb(null, ''); }
        });
    } else if (typeof wx.chooseImage === 'function') {
        wx.chooseImage({
            count: 1,
            sourceType: ['album'],
            sizeType: ['compressed'],
            success: function (res) { cb(null, (res.tempFilePaths || [])[0] || ''); },
            fail: function () { cb(null, ''); }
        });
    } else {
        cb(new Error('no image picker'), '');
    }
}

// 原生裁剪界面（4:3 横框）。低版本或用户取消时原样回传，后面照样会补裁成卡片比例。
function crop43(src, cb) {
    if (!src || typeof wx.cropImage !== 'function') { cb(src); return; }
    wx.cropImage({
        src: src,
        cropScale: '4:3',
        success: function (res) { cb((res && res.tempFilePath) || src); },
        fail: function () { cb(src); }
    });
}

// canvas 2d 居中补裁，导出 750×520 jpg。node 由页面上的隐藏 canvas 提供。
// 任何一步失败都回传输入图，绝不因此打断写卡。
function recropFace(src, canvas, cb) {
    var usable = canvas && typeof canvas.getContext === 'function' &&
        typeof canvas.createImage === 'function' && typeof wx.getImageInfo === 'function';
    if (!src || !usable) { cb(src); return; }

    wx.getImageInfo({
        src: src,
        success: function (info) {
            var box = centerCropBox(info.width, info.height);
            if (!box) { cb(src); return; }
            var img = canvas.createImage();
            img.onload = function () {
                try {
                    canvas.width = OUT_W;
                    canvas.height = OUT_H;
                    var ctx = canvas.getContext('2d');
                    ctx.clearRect(0, 0, OUT_W, OUT_H);
                    ctx.drawImage(img, box.sx, box.sy, box.sw, box.sh, 0, 0, OUT_W, OUT_H);
                } catch (e) {
                    cb(src);
                    return;
                }
                // 留一帧给画布提交，避免个别机型导出空白
                setTimeout(function () {
                    wx.canvasToTempFilePath({
                        canvas: canvas,
                        x: 0, y: 0,
                        width: OUT_W, height: OUT_H,
                        destWidth: OUT_W, destHeight: OUT_H,
                        fileType: 'jpg', quality: 0.82,
                        success: function (r) { cb((r && r.tempFilePath) || src); },
                        fail: function () { cb(src); }
                    });
                }, 30);
            };
            img.onerror = function () { cb(src); };
            img.src = src;
        },
        fail: function () { cb(src); }
    });
}

// 临时文件 → USER_DATA_PATH 永久文件。saveFile 会「移动」临时文件，顺序不能反。
// 落盘失败宁可不存这张图，也不把会失效的临时路径写进卡片。
function persist(src, cb) {
    if (!src) { cb(null, ''); return; }
    var fs = (typeof wx.getFileSystemManager === 'function') ? wx.getFileSystemManager() : null;
    var root = wx.env && wx.env.USER_DATA_PATH;
    if (!fs || !root || typeof fs.saveFile !== 'function') {
        cb(new Error('no file system'), '');
        return;
    }
    var name = root + '/' + FILE_PREFIX + Date.now().toString(36) + '-' +
        Math.floor(Math.random() * 1000000).toString(36) + '.jpg';
    fs.saveFile({
        tempFilePath: src,
        filePath: name,
        success: function (r) { cb(null, (r && r.savedFilePath) || name); },
        fail: function () { cb(new Error('save file failed'), ''); }
    });
}

// 只清理「还没写进卡片」的草稿图：换一张 / 不用图 / 关掉浮层时调用。
// 已保存的卡与已划过的记录可能还在引用同一个文件，移除卡片时不删图。
function discard(path) {
    if (!path || typeof path !== 'string') return;
    var root = wx.env && wx.env.USER_DATA_PATH;
    if (!root || path.indexOf(root + '/' + FILE_PREFIX) !== 0) return;
    try {
        var fs = (typeof wx.getFileSystemManager === 'function') ? wx.getFileSystemManager() : null;
        if (!fs) return;
        if (typeof fs.removeSavedFileSync === 'function') fs.removeSavedFileSync(path);
        else if (typeof fs.unlinkSync === 'function') fs.unlinkSync(path);
    } catch (e) {
        // 删不掉就留着，不影响任何功能
    }
}

// 整条链：页面只调这一个方法。cb(err, savedPath)
// err=null 且 path='' 表示用户没选 / 取消；err 有值表示落盘失败。
function make(canvas, cb) {
    pickSource(function (err, src) {
        if (err || !src) { cb(err || null, ''); return; }
        crop43(src, function (cropped) {
            recropFace(cropped, canvas, function (finalSrc) {
                persist(finalSrc, cb);
            });
        });
    });
}

module.exports = {
    OUT_W: OUT_W,
    OUT_H: OUT_H,
    centerCropBox: centerCropBox,
    discard: discard,
    make: make
};
