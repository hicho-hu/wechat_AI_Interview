const config = require("./config/index.js");
App({
  globalData: { config, networkConnected: true },
  onLaunch() {
    wx.onNetworkStatusChange(({ isConnected }) => {
      this.globalData.networkConnected = isConnected;
    });
  },
});
