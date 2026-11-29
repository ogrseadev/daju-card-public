// 用户画像：纯净本地存储，不上传、不调用任何微信隐私接口。
// 所有读写包 try/catch，异常时返回安全默认值，绝不抛错。

var STORAGE_KEY = 'lc_profile';

// 仅保留发牌实际使用的字段（deck.applyProfileWeights 只用 now/pace/companion），
// 去掉 gender/zodiac/age：画像不参与发牌，且「星座 + 农历 + 宜忌」叠在一起易往命理/占卜类目靠。
var DEFAULT_PROFILE = {
  done: false,
  now: 'none',
  pace: 'none',
  companion: 'sometimes'
};

function copyObj(src) {
  var out = {};
  if (!src || typeof src !== 'object') return out;
  for (var k in src) {
    if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = src[k];
  }
  return out;
}

// 以默认值为底，叠加入参/已存字段
function merged(p) {
  var out = copyObj(DEFAULT_PROFILE);
  if (p && typeof p === 'object' && !Array.isArray(p)) {
    for (var k in p) {
      if (Object.prototype.hasOwnProperty.call(p, k)) out[k] = p[k];
    }
  }
  return out;
}

function getProfile() {
  try {
    var v = wx.getStorageSync(STORAGE_KEY);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return copyObj(DEFAULT_PROFILE);
    return merged(v);
  } catch (e) {
    return copyObj(DEFAULT_PROFILE);
  }
}

function saveProfile(p) {
  var next = merged(p);
  next.done = true; // 强制完成，避免重复弹问卷
  try {
    wx.setStorageSync(STORAGE_KEY, next);
  } catch (e) {
    // 本地写入失败也保持静默，不抛错
  }
}

function skipProfile() {
  var next = copyObj(DEFAULT_PROFILE);
  next.done = true; // 跳过同样算完成
  try {
    wx.setStorageSync(STORAGE_KEY, next);
  } catch (e) {
    // 保持静默
  }
}

module.exports = {
  getProfile: getProfile,
  saveProfile: saveProfile,
  skipProfile: skipProfile,
  DEFAULT_PROFILE: DEFAULT_PROFILE
};
