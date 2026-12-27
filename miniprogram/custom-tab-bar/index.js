Component({
  data: {
    selected: 0,
    items: [
      { path: "/pages/home/index", label: "练习", icon: "home" },
      { path: "/pages/library/index", label: "真题实操", icon: "file" },
      { path: "/pages/history/index", label: "记录", icon: "chart" },
      { path: "/pages/profile/index", label: "我的", icon: "user" },
    ],
  },
  methods: {
    switchTab(e) {
      const index = Number(e.currentTarget.dataset.index);
      wx.switchTab({ url: this.data.items[index].path });
    },
  },
});
