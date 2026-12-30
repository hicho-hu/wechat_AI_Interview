const { showError } = require("./utils/errorToast.js");
const config = require("./config/index.js");
App({
  onError() { showError("操作遇到了问题，请重试；持续失败可通过问题反馈联系平台。"); },
  onUnhandledRejection() { showError("操作遇到了问题，请重试；持续失败可通过问题反馈联系平台。"); },
  globalData: { config, networkConnected: true },
  onShow(options) {
    require("./utils/sharing.js").enter(options?.query || {}).catch(() => {});
  },
  onLaunch() {
    wx.onNetworkStatusChange(({ isConnected }) => {
      this.globalData.networkConnected = isConnected;
      if (isConnected) require("./features/conversation/videoQueue.js").drain().catch(() => {});
    });
  },
});
