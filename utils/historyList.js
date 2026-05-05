/**
 * 从历史打卡数据中生成用于列表的行（首页预览与「历史记录」页共用）
 */
const { parseDateKey, hasReadableLines } = require("./lesson");

const WEEK_NAMES = ["日", "一", "二", "三", "四", "五", "六"];

function meaningfulDay(records, key) {
  const r = records[key];
  if (!r) return false;
  return (
    (r.imageData && String(r.imageData).length > 40) ||
    hasReadableLines(r.text || "") ||
    !!r.completed
  );
}

/**
 * @param {Record<string, object>} records
 * @param {{ max?: number }} options 默认不截断；首页可用 max:80
 */
function buildHistoryItems(records, options = {}) {
  const max = options.max !== undefined ? options.max : Infinity;
  let keys = Object.keys(records || {})
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .filter((k) => meaningfulDay(records, k))
    .sort()
    .reverse();
  if (Number.isFinite(max)) keys = keys.slice(0, max);
  return keys.map((key) => {
    const dt = parseDateKey(key);
    const r = records[key];
    const wd = WEEK_NAMES[dt.getDay()];
    const thumb = r.imageData && String(r.imageData).length > 40 ? r.imageData : "";
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const day = String(dt.getDate()).padStart(2, "0");
    return {
      key,
      dateLine: `${y}-${m}-${day} 周${wd}`,
      thumb,
      checked: !!r.completed,
    };
  });
}

module.exports = { buildHistoryItems, meaningfulDay, WEEK_NAMES };
