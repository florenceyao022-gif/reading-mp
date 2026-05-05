const { loadRecords } = require("../../utils/storage");
const { buildHistoryItems } = require("../../utils/historyList");

Page({
  data: {
    items: [],
  },

  onShow() {
    const records = loadRecords();
    this.setData({
      items: buildHistoryItems(records, { max: 200 }),
    });
  },

  onPick(e) {
    const key = e.currentTarget.dataset.key;
    if (!key) return;
    getApp().globalData.jumpDateKey = key;
    wx.navigateBack();
  },
});
