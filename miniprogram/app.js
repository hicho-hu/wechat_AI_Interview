const config = require("./config/index.js");
App({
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
