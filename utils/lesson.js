function dateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseDateKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function extractLessonParts(rawText) {
  const lines = String(rawText || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  return { title: "", bodyLines: lines };
}

function hasReadableLines(text) {
  return extractLessonParts(text || "").bodyLines.length > 0;
}

function joinLessonLinesForDoubao(lines) {
  const parts = lines.map((s) => String(s || "").trim()).filter(Boolean);
  if (!parts.length) return "";
  const stripped = parts.map((s) => s.replace(/[。！？；，、：]+$/, "").trim()).filter(Boolean);
  if (!stripped.length) return "";
  return `${stripped.join("。")}。`;
}

module.exports = {
  dateKey,
  parseDateKey,
  extractLessonParts,
  hasReadableLines,
  joinLessonLinesForDoubao,
};
