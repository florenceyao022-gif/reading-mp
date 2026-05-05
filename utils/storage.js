const STORAGE_KEY = "tongtong-reading-v2";

function loadRecords() {
  try {
    const raw = wx.getStorageSync(STORAGE_KEY);
    if (!raw || !raw.records) return {};
    return raw.records;
  } catch (_) {
    return {};
  }
}

function saveRecords(records) {
  wx.setStorageSync(STORAGE_KEY, { records });
}

function getRecord(records, key) {
  if (!records[key]) {
    records[key] = { text: "", imageData: "", stars: 0, completed: false };
  }
  return records[key];
}

module.exports = { STORAGE_KEY, loadRecords, saveRecords, getRecord };
