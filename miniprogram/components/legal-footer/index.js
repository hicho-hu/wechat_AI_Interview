const { operator } = require("../../data/legal.js");
Component({
  data: { operator, year: new Date().getFullYear() },
  methods: {
    policy(e) {
      wx.navigateTo({
        url: "/pages/policy/index?type=" + e.currentTarget.dataset.type,
      });
    },
  },
});
