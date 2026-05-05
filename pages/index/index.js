const { loadRecords, saveRecords, getRecord } = require("../../utils/storage");
const {
  dateKey,
  parseDateKey,
  extractLessonParts,
  hasReadableLines,
} = require("../../utils/lesson");
const { fetchTtsFile, playFile, wxFailReason } = require("../../utils/tts");
const { buildHistoryItems } = require("../../utils/historyList");

const WEEK_NAMES = ["日", "一", "二", "三", "四", "五", "六"];

/** 逐句跟读：播完一句后留给用户跟读的倒计时（秒） */
const FOLLOW_READ_SECONDS = 3;

function dateOnly(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** 含 d 的那一周，周一 00:00（本地时区） */
function mondayOfWeekContaining(d) {
  const x = dateOnly(d);
  const dow = x.getDay();
  const delta = dow === 0 ? -6 : 1 - dow;
  x.setDate(x.getDate() + delta);
  return x;
}

Page({
  innerAudio: null,
  _reco: null,
  _ttsGen: 0,
  _timer: null,
  _stopIntent: null,
  dictLineBuffer: [],
  records: {},
  selectedDate: "",
  lessonSaved: false,
  canCheckin: false,
  currentLineIdx: -1,

  data: {
    /** 本周打卡墙；历史区仅展示 3 条（且去掉与本周重复的日期） */
    weekWallItems: [],
    historyPreview: [],
    historyMoreCount: 0,
    /** 任意一天有存档即可打开独立历史页 */
    historyShowFullBtn: false,
    /** 有存档但去掉本周后暂无条目（只在上方本周里） */
    historyWeekDedupOnly: false,
    weekWallEmpty: false,
    lessonText: "",
    /** 有可用正文时才高亮「保存」按钮 */
    lessonHasText: false,
    lessonLocked: false,
    imageData: "",
    bodyLines: [],
    currentLine: -1,
    readStatusText: "",
    checkinStatusText: "",
    checkinTone: "warn",
    dictationStatus: "",
    dictationTone: "info",
    saveHint: "录音或打字后保存",
    checkinDisabled: true,
    rewardVisible: false,
    rewardVisualText: "",
    rewardText: "",
    daySummaryDate: "",
    dayStarCount: 0,
    dayStarsDisplay: "",
    daySummaryShow: false,
    recoSupported: true,
    dictationSessionActive: false,
    recoActive: false,
    dingDisabled: true,
    startDictationDisabled: false,
    finishDictationDisabled: true,
    editLessonDisabled: false,
    readLineDisabled: true,
    stopReadDisabled: true,
  },

  onLoad() {
    this.innerAudio = wx.createInnerAudioContext();
    this.innerAudio.obeyMuteSwitch = true;
    this.records = loadRecords();
    const now = new Date();
    this.selectedDate = dateKey(now);
    this.initReco();
    this.syncFromRecord();
  },

  onShow() {
    this.records = loadRecords();
    const app = getApp();
    const key = app.globalData.jumpDateKey;
    if (key) {
      app.globalData.jumpDateKey = "";
      if (key !== this.selectedDate) {
        this.selectedDate = key;
        this.currentLineIdx = -1;
        this._ttsGen += 1;
        this.clearFollowTimer();
        if (this.innerAudio) this.innerAudio.stop();
        this.syncFromRecord();
      } else {
        this.refreshWall();
      }
      return;
    }
    this.refreshWall();
  },

  goHistoryPage() {
    wx.navigateTo({
      url: "/pages/history/history",
      fail: (err) => {
        const raw = (err && err.errMsg) || "无法打开";
        wx.showToast({
          title: raw.replace(/^navigateTo:fail\s*/, "").slice(0, 40),
          icon: "none",
          duration: 2800,
        });
      },
    });
  },

  onUnload() {
    if (this.innerAudio) {
      this.innerAudio.stop();
      this.innerAudio.destroy();
      this.innerAudio = null;
    }
    this.clearFollowTimer();
  },

  initReco() {
    try {
      const plugin = requirePlugin("WechatSI");
      this._reco = plugin.getRecordRecognitionManager();
      this._reco.onStart = () => {
        this.setData({ recoActive: true });
        this.applyDictationUi();
      };
      this._reco.onStop = (res) => this.onRecoStop(res);
      this._reco.onError = (err) => {
        this.setData({
          recoActive: false,
          dictationSessionActive: false,
          dictationStatus: (err && err.msg) || "语音识别出错",
          dictationTone: "warn",
        });
        this.dictLineBuffer = [];
        this._stopIntent = null;
        this.applyDictationUi();
      };
      this.setData({ recoSupported: true });
    } catch (_) {
      this._reco = null;
      this.setData({
        recoSupported: false,
        dictationStatus: "当前账号不可用语音插件，请直接在下方输入框打字录入课文。",
        dictationTone: "warn",
      });
      this.applyDictationUi();
    }
  },

  onRecoStop(res) {
    this.setData({ recoActive: false });
    const intent = this._stopIntent;
    this._stopIntent = null;
    const piece = String((res && res.result) || "").trim();

    if (intent === "next") {
      if (piece) this.dictLineBuffer.push(piece);
      const text = this.dictLineBuffer.length ? `${this.dictLineBuffer.join("\n")}\n` : "";
      this.setData({
        lessonText: text,
        lessonHasText: !!String(text).trim(),
        dictationStatus: `第${this.dictLineBuffer.length}句已记下，请念下一句`,
        dictationTone: "ok",
      });
      if (this.data.dictationSessionActive && this._reco) {
        try {
          this._reco.start({ duration: 60000, lang: "zh_CN" });
        } catch (_) {}
      }
      this.applyDictationUi();
      return;
    }

    if (intent === "finish" || intent === null) {
      this.setData({ dictationSessionActive: false });
      if (piece) this.dictLineBuffer.push(piece);
      const lines = [...this.dictLineBuffer];
      this.dictLineBuffer = [];
      if (lines.length) {
        const text = lines.join("\n");
        const rec = getRecord(this.records, this.selectedDate);
        rec.text = text;
        saveRecords(this.records);
        this.lessonSaved = false;
        this.canCheckin = false;
        this.setData({
          lessonText: text,
          lessonHasText: true,
          lessonLocked: false,
          dictationStatus: "转好了，检查后请点保存",
          dictationTone: "ok",
        });
      } else {
        this.setData({
          dictationStatus: "没听清内容，可打字输入后再保存",
          dictationTone: "warn",
        });
      }
      this.refreshBodyLines();
      this.applyCheckinUi();
      this.applyReadButtons();
      this.applyDictationUi();
      if (lines.length) this.refreshWall();
    }
  },

  syncFromRecord() {
    const rec = getRecord(this.records, this.selectedDate);
    const hasText = !!String(rec.text || "").trim();
    this.lessonSaved = hasText;
    this.canCheckin = false;
    this.currentLineIdx = -1;
    this.setData({
      lessonText: rec.text || "",
      lessonHasText: hasText,
      imageData: rec.imageData || "",
      lessonLocked: hasText,
      saveHint: hasText ? "修改后请再保存" : "录音或打字后保存",
      readStatusText: "",
    });
    this.refreshBodyLines();
    this.applyCheckinUi();
    this.applyReadButtons();
    this.refreshDaySummary();
    this.refreshWall();
  },

  refreshBodyLines() {
    const rec = getRecord(this.records, this.selectedDate);
    const { bodyLines } = extractLessonParts(rec.text || "");
    this.setData({ bodyLines, currentLine: this.currentLineIdx });
  },

  /** 本周打卡墙 + 历史记录（替代整月月历） */
  refreshWall() {
    const now = new Date();
    const todayKey = dateKey(now);
    const todayStart = dateOnly(now);
    const weekStart = mondayOfWeekContaining(now);
    const items = [];
    for (let t = new Date(weekStart); t.getTime() <= todayStart.getTime(); t.setDate(t.getDate() + 1)) {
      const key = dateKey(t);
      const rec = getRecord(this.records, key);
      const hasImg = !!(rec.imageData && String(rec.imageData).length > 40);
      const hasTxt = hasReadableLines(rec.text || "");
      const done = !!rec.completed;
      const active = hasImg || hasTxt || done || (rec.stars || 0) > 0;
      const isToday = key === todayKey;
      if (!active && !isToday) continue;
      const wd = WEEK_NAMES[t.getDay()];
      const line1 = `周${wd} ${t.getMonth() + 1}/${t.getDate()}`;
      const nStar = Math.min(rec.stars || 0, 6);
      const starsText = nStar > 0 ? Array(nStar).fill("⭐").join("") : "";
      /** 无照片时用空白星「☆」表示待点亮；今日未完成偏大，其它日期略小 */
      let placeholderStar = "";
      if (!hasImg && isToday && !hasTxt && !done) placeholderStar = "large";
      else if (!hasImg) placeholderStar = "muted";
      items.push({
        key,
        line1,
        imageData: hasImg ? rec.imageData : "",
        starsText,
        placeholderStar,
        selected: key === this.selectedDate,
      });
    }
    const fullHistoryAll = buildHistoryItems(this.records, { max: 80 });
    const weekKeys = new Set(items.map((x) => x.key));
    /** 与「本周」卡片同一天不在下方重复出现 */
    const fullHistory = fullHistoryAll.filter((row) => !weekKeys.has(row.key));
    const historyPreview = fullHistory.slice(0, 3);
    const historyMoreCount = Math.max(0, fullHistory.length - 3);
    this.setData({
      weekWallItems: items,
      historyPreview,
      historyMoreCount,
      historyShowFullBtn: fullHistoryAll.length > 0,
      historyWeekDedupOnly: fullHistoryAll.length > 0 && fullHistory.length === 0,
      weekWallEmpty: items.length === 0,
    });
  },

  refreshDaySummary() {
    const dt = parseDateKey(this.selectedDate);
    const rec = getRecord(this.records, this.selectedDate);
    const n = Math.min(rec.stars || 0, 6);
    const dateStr = `${dt.getMonth() + 1}/${dt.getDate()}`;
    this.setData({
      daySummaryDate: dateStr,
      dayStarCount: n,
      dayStarsDisplay: n > 0 ? Array(n).fill("⭐").join("") : "",
      daySummaryShow: true,
    });
  },

  applyDictationUi() {
    const session = this.data.dictationSessionActive;
    const reco = this.data.recoActive;
    const noReco = !this.data.recoSupported;
    this.setData({
      startDictationDisabled: noReco || session,
      finishDictationDisabled: noReco || !session,
      dingDisabled: noReco || !session || !reco,
      editLessonDisabled: session,
    });
  },

  applyCheckinUi() {
    const rec = getRecord(this.records, this.selectedDate);
    const completed = !!rec.completed;
    let text = "";
    let tone = "warn";
    if (completed) {
      text = "今日已打卡 ✓";
      tone = "success";
    } else if (this.canCheckin) {
      text = "可以点打卡了";
      tone = "success";
    } else if (!this.lessonSaved || !hasReadableLines(rec.text)) {
      text = "请先去上面保存课文";
      tone = "warn";
    } else {
      text = "打卡暂不可用：请先完成第3步逐行跟读";
      tone = "warn";
    }
    this.setData({
      checkinStatusText: text,
      checkinTone: tone,
      checkinDisabled: !this.canCheckin || completed,
    });
  },

  applyReadButtons() {
    const rec = getRecord(this.records, this.selectedDate);
    const canRead = this.lessonSaved && hasReadableLines(rec.text);
    this.setData({
      readLineDisabled: !canRead,
      stopReadDisabled: !canRead,
    });
  },

  streakEndingAt(keyStr) {
    const end = parseDateKey(keyStr);
    const hasDone = (d) => !!getRecord(this.records, dateKey(d)).completed;
    if (!hasDone(end)) return 0;
    let count = 1;
    const cursor = new Date(end);
    while (true) {
      cursor.setDate(cursor.getDate() - 1);
      if (hasDone(cursor)) count += 1;
      else break;
    }
    return count;
  },

  clearFollowTimer() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  },

  noop() {},

  onPickDay(e) {
    const key = e.currentTarget.dataset.key;
    if (!key || key.startsWith("pad")) return;
    this.selectedDate = key;
    this.currentLineIdx = -1;
    this._ttsGen += 1;
    this.clearFollowTimer();
    if (this.innerAudio) this.innerAudio.stop();
    this.syncFromRecord();
  },

  onChooseImage() {
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (res) => {
        const p = res.tempFiles[0].tempFilePath;
        const fs = wx.getFileSystemManager();
        fs.readFile({
          filePath: p,
          encoding: "base64",
          success: (r) => {
            const dataUrl = `data:image/jpeg;base64,${r.data}`;
            const rec = getRecord(this.records, this.selectedDate);
            rec.imageData = dataUrl;
            saveRecords(this.records);
            this.setData({ imageData: dataUrl });
            this.refreshWall();
          },
        });
      },
    });
  },

  onClearToday() {
    wx.showModal({
      title: "确认清空",
      content: "清空今天的图片和课文？",
      success: (r) => {
        if (!r.confirm) return;
        const rec = getRecord(this.records, this.selectedDate);
        rec.imageData = "";
        rec.text = "";
        rec.completed = false;
        rec.stars = 0;
        saveRecords(this.records);
        this.lessonSaved = false;
        this.canCheckin = false;
        this.dictLineBuffer = [];
        this.setData({ dictationSessionActive: false });
        if (this._reco && this.data.recoActive) {
          try {
            this._reco.stop();
          } catch (_) {}
        }
        this.syncFromRecord();
        this.applyDictationUi();
      },
    });
  },

  onStartReco() {
    if (!this.data.recoSupported) {
      wx.showToast({ title: "请在下框打字输入课文", icon: "none" });
      return;
    }
    if (this.data.dictationSessionActive) return;
    const rec = getRecord(this.records, this.selectedDate);
    rec.text = "";
    saveRecords(this.records);
    this.dictLineBuffer = [];
    this.lessonSaved = false;
    this.canCheckin = false;
    this.setData({
      lessonText: "",
      lessonHasText: false,
      lessonLocked: false,
      dictationSessionActive: true,
      dictationStatus: "请大声念第一句，念完点「下一句」",
      dictationTone: "info",
    });
    this.refreshBodyLines();
    this.applyCheckinUi();
    try {
      this._reco.start({ duration: 60000, lang: "zh_CN" });
    } catch (e) {
      this.setData({
        dictationSessionActive: false,
        dictationStatus: "无法开始录音，请检查插件与授权",
        dictationTone: "warn",
      });
    }
    this.applyDictationUi();
  },

  onDingNext() {
    if (!this.data.dictationSessionActive || !this.data.recoActive) return;
    this._stopIntent = "next";
    try {
      this._reco.stop();
    } catch (_) {}
  },

  onFinishReco() {
    if (!this.data.dictationSessionActive) return;
    if (!this.data.recoActive) {
      const lines = [...this.dictLineBuffer];
      this.dictLineBuffer = [];
      this.setData({ dictationSessionActive: false });
      if (lines.length) {
        const text = lines.join("\n");
        const rec = getRecord(this.records, this.selectedDate);
        rec.text = text;
        saveRecords(this.records);
        this.lessonSaved = false;
        this.canCheckin = false;
        this.setData({
          lessonText: text,
          lessonHasText: true,
          lessonLocked: false,
          dictationStatus: "已合并录音结果，请保存",
          dictationTone: "ok",
        });
        this.refreshBodyLines();
        this.applyCheckinUi();
        this.applyReadButtons();
        this.refreshWall();
      }
      this.applyDictationUi();
      return;
    }
    this._stopIntent = "finish";
    try {
      this._reco.stop();
    } catch (_) {}
  },

  onClearLesson() {
    wx.showModal({
      title: "确认清空",
      content: "清空当前课文文字？",
      success: (r) => {
        if (!r.confirm) return;
        const rec = getRecord(this.records, this.selectedDate);
        rec.text = "";
        rec.completed = false;
        rec.stars = 0;
        saveRecords(this.records);
        this.lessonSaved = false;
        this.canCheckin = false;
        this.setData({ lessonText: "", lessonHasText: false, lessonLocked: false });
        this.refreshBodyLines();
        this.applyCheckinUi();
        this.applyReadButtons();
        this.refreshWall();
      },
    });
  },

  onLessonInput(e) {
    const v = e.detail.value || "";
    this.setData({ lessonText: v, lessonHasText: !!String(v).trim() });
    getRecord(this.records, this.selectedDate).text = v;
    saveRecords(this.records);
    this.lessonSaved = false;
    this.canCheckin = false;
    this.refreshBodyLines();
    this.applyCheckinUi();
    this.applyReadButtons();
    if (this._wallInputTimer) clearTimeout(this._wallInputTimer);
    this._wallInputTimer = setTimeout(() => this.refreshWall(), 350);
  },

  onEditLesson() {
    if (this.data.dictationSessionActive) return;
    this.lessonSaved = false;
    this.canCheckin = false;
    this.setData({ lessonLocked: false, saveHint: "改完请保存" });
    this.applyCheckinUi();
  },

  onSaveLesson() {
    const text = String(this.data.lessonText || "").trim();
    if (!text) {
      wx.showToast({ title: "请先输入或录音", icon: "none" });
      return;
    }
    const rec = getRecord(this.records, this.selectedDate);
    rec.text = text;
    saveRecords(this.records);
    this.lessonSaved = true;
    this.canCheckin = false;
    this.setData({
      lessonLocked: true,
      lessonHasText: true,
      saveHint: "已保存 ✓",
      readStatusText: "",
    });
    this.refreshBodyLines();
    this.applyCheckinUi();
    this.applyReadButtons();
    this.refreshWall();
  },

  async speakLine(text) {
    if (!this.innerAudio) {
      this.innerAudio = wx.createInnerAudioContext();
      this.innerAudio.obeyMuteSwitch = true;
    }
    const app = getApp();
    if (!app.globalData.useCloudTts) {
      const apiBase = app.globalData.apiBase;
      if (!apiBase || apiBase.includes("your-server")) {
        wx.showToast({ title: "请配置 apiBase 或开启 useCloudTts", icon: "none" });
        return "err";
      }
    }
    const genStart = this._ttsGen;
    try {
      const path = await fetchTtsFile(text, app.globalData.volcSpeaker);
      if (this._ttsGen !== genStart) return "aborted";
      await playFile(this.innerAudio, path);
      if (this._ttsGen !== genStart) return "aborted";
      return "ok";
    } catch (e) {
      const detail = wxFailReason(e, "朗读失败");
      console.error("[reading-mp] speakLine fail", e);
      const title =
        detail.length > 36 ? `${detail.slice(0, 34)}…` : detail;
      wx.showToast({ title, icon: "none", duration: 3500 });
      return "err";
    }
  },

  onStopRead() {
    this._ttsGen += 1;
    this.clearFollowTimer();
    if (this.innerAudio) this.innerAudio.stop();
    this.currentLineIdx = -1;
    this.refreshBodyLines();
    this.setData({ readStatusText: "" });
    this.applyCheckinUi();
  },

  async onReadLineByLine() {
    if (!this.lessonSaved) return;
    const rec = getRecord(this.records, this.selectedDate);
    const { bodyLines } = extractLessonParts(rec.text || "");
    if (!bodyLines.length) return;
    this._ttsGen += 1;
    const genStart = this._ttsGen;
    this.clearFollowTimer();
    this.canCheckin = false;
    this.applyCheckinUi();
    this.setData({ readStatusText: "正在准备朗读，请稍候…" });
    let idx = 0;
    const run = async () => {
      if (this._ttsGen !== genStart) return;
      if (idx >= bodyLines.length) {
        this.currentLineIdx = -1;
        this.refreshBodyLines();
        this.canCheckin = true;
        this.applyCheckinUi();
        this.setData({ readStatusText: "" });
        return;
      }
      this.currentLineIdx = idx;
      this.refreshBodyLines();
      this.setData({ readStatusText: `第${idx + 1}句 · 正在合成语音…` });
      const speak = await this.speakLine(bodyLines[idx]);
      if (this._ttsGen !== genStart) return;
      if (speak !== "ok") return;
      let sec = FOLLOW_READ_SECONDS;
      this.setData({ readStatusText: `第${idx + 1}句 · 跟读 ${sec}s` });
      await new Promise((resolve) => {
        this._timer = setInterval(() => {
          sec -= 1;
          this.setData({ readStatusText: `第${idx + 1}句 · 跟读 ${sec}s` });
          if (sec <= 0) {
            this.clearFollowTimer();
            resolve();
          }
        }, 1000);
      });
      if (this._ttsGen !== genStart) return;
      idx += 1;
      await run();
    };
    await run();
  },

  async onLineTap(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    if (!this.lessonSaved || Number.isNaN(idx)) return;
    const rec = getRecord(this.records, this.selectedDate);
    const { bodyLines } = extractLessonParts(rec.text || "");
    if (!bodyLines[idx]) return;
    this._ttsGen += 1;
    const genStart = this._ttsGen;
    this.clearFollowTimer();
    this.currentLineIdx = idx;
    this.refreshBodyLines();
    this.setData({ readStatusText: `第${idx + 1}句 · 正在合成语音…` });
    await this.speakLine(bodyLines[idx]);
    if (this._ttsGen !== genStart) return;
    let sec = FOLLOW_READ_SECONDS;
    this.setData({ readStatusText: `第${idx + 1}句 · 跟读 ${sec}s` });
    await new Promise((resolve) => {
      this._timer = setInterval(() => {
        sec -= 1;
        this.setData({ readStatusText: `第${idx + 1}句 · 跟读 ${sec}s` });
        if (sec <= 0) {
          this.clearFollowTimer();
          resolve();
        }
      }, 1000);
    });
    if (this._ttsGen === genStart) this.setData({ readStatusText: "" });
  },

  onCheckin() {
    if (!this.canCheckin) return;
    const rec = getRecord(this.records, this.selectedDate);
    if (rec.completed) return;
    rec.completed = true;
    rec.stars = 1;
    this.canCheckin = false;
    saveRecords(this.records);
    this.refreshWall();
    this.refreshDaySummary();
    this.applyCheckinUi();
    const streak = this.streakEndingAt(this.selectedDate);
    let visual = "🌳 🍎";
    let msg = "+1 ⭐ 小苹果～";
    if (streak >= 7) {
      visual = "🌳 🍎 😺";
      msg = `连续 ${streak} 天！超棒！`;
    } else if (streak >= 3) {
      msg = `连续 ${streak} 天！`;
    }
    this.setData({ rewardVisible: true, rewardVisualText: visual, rewardText: msg });
  },

  onCloseReward() {
    this.setData({ rewardVisible: false });
  },
});
