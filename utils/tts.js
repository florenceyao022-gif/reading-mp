/** 与云函数 synthesizeDoubao 中文本上限（2000）对齐，避免客户端截断过短 */
const DOUBAO_CAP = 2000;

/** 微信 API 失败常为 { errMsg }，Error 为 .message；统一成可读文案 */
function wxFailReason(e, fallback) {
  if (!e) return fallback || "未知错误";
  if (typeof e === "string") return e;
  const m = e.message || e.errMsg || e.reason;
  return (typeof m === "string" && m.trim()) ? m.trim() : fallback || "未知错误";
}

function fetchTtsViaCloud(text, speaker, cloudTtsToken) {
  return new Promise((resolve, reject) => {
    wx.cloud.callFunction({
      name: "tts",
      data: {
        text: String(text || "").slice(0, DOUBAO_CAP),
        speaker: speaker || "zh_male_tiancaitongsheng_uranus_bigtts",
        accessToken: cloudTtsToken || "",
      },
      success(res) {
        const r = res.result;
        if (!r || r.ok === false) {
          reject(new Error((r && r.error) || "云函数失败"));
          return;
        }
        if (!r.audioBase64) {
          reject(new Error("无音频数据"));
          return;
        }
        try {
          const fs = wx.getFileSystemManager();
          const buf = wx.base64ToArrayBuffer(r.audioBase64);
          const path = `${wx.env.USER_DATA_PATH}/tts_${Date.now()}.mp3`;
          fs.writeFile({
            filePath: path,
            data: buf,
            success: () => resolve(path),
            fail: (e) => reject(new Error(wxFailReason(e, "写入临时音频失败"))),
          });
        } catch (e) {
          reject(e instanceof Error ? e : new Error(wxFailReason(e, "处理音频数据失败")));
        }
      },
      fail: (e) => reject(new Error(wxFailReason(e, "云函数调用失败"))),
    });
  });
}

function fetchTtsViaHttp(apiBase, accessToken, text, speaker) {
  const url = `${apiBase}/api/tts`;
  const headers = { "Content-Type": "application/json" };
  if (accessToken) headers["X-Reading-Access-Token"] = accessToken;
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: "POST",
      header: headers,
      /** TTS 合成可能较慢；默认过短易与连接中断混淆 */
      timeout: 120000,
      data: {
        text: String(text || "").slice(0, DOUBAO_CAP),
        speaker: speaker || "zh_male_tiancaitongsheng_uranus_bigtts",
      },
      responseType: "arraybuffer",
      success(res) {
        if (res.statusCode === 401) {
          reject(new Error("需要访问口令或未授权"));
          return;
        }
        if (res.statusCode !== 200) {
          let msg = `HTTP ${res.statusCode}`;
          try {
            const td = new TextDecoder();
            const txt = td.decode(new Uint8Array(res.data));
            const j = JSON.parse(txt);
            if (j.error) msg = j.error;
          } catch (_) {}
          reject(new Error(msg));
          return;
        }
        const fs = wx.getFileSystemManager();
        const path = `${wx.env.USER_DATA_PATH}/tts_${Date.now()}.mp3`;
        fs.writeFile({
          filePath: path,
          data: res.data,
          success: () => resolve(path),
          fail: (e) => reject(new Error(wxFailReason(e, "写入临时音频失败"))),
        });
      },
      fail: (e) => reject(new Error(wxFailReason(e, "网络失败"))),
    });
  });
}

/**
 * 根据 config：云函数 或 HTTPS 自建 apiBase
 */
function fetchTtsFile(text, speaker) {
  const app = getApp();
  const gd = (app && app.globalData) || {};
  if (gd.useCloudTts) {
    return fetchTtsViaCloud(text, speaker, gd.cloudTtsToken);
  }
  return fetchTtsViaHttp(gd.apiBase || "", gd.accessToken || "", text, speaker);
}

/**
 * 使用页面上的 InnerAudioContext 播放，结束时 resolve。
 * 真机（尤其 iOS）在上一曲 stop 后立即改 src 并 play，易出现 operateAudio:fail audioInstance is null；
 * 应在 onCanplay 后再 play，并留超时兜底。
 */
function playFile(innerAudio, filePath) {
  return new Promise((resolve, reject) => {
    if (!innerAudio) {
      reject(new Error("音频上下文未初始化"));
      return;
    }

    let settled = false;
    let played = false;

    const cleanup = () => {
      if (typeof innerAudio.offEnded === "function") innerAudio.offEnded(onEnd);
      if (typeof innerAudio.offError === "function") innerAudio.offError(onErr);
      if (canplayHooked && typeof innerAudio.offCanplay === "function") {
        innerAudio.offCanplay(onCanplay);
      }
    };

    const finish = (fn) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };

    const onEnd = () => finish(() => resolve());
    const onErr = (err) =>
      finish(() => reject(new Error(wxFailReason(err, "播放失败"))));

    const tryPlay = () => {
      if (played || settled) return;
      played = true;
      try {
        innerAudio.play();
      } catch (e) {
        finish(() => reject(new Error(wxFailReason(e, "播放失败"))));
      }
    };

    const onCanplay = () => tryPlay();

    let canplayHooked = false;
    if (innerAudio.src) {
      try {
        innerAudio.stop();
      } catch (_) {}
    }

    innerAudio.onEnded(onEnd);
    innerAudio.onError(onErr);
    if (typeof innerAudio.onCanplay === "function") {
      innerAudio.onCanplay(onCanplay);
      canplayHooked = true;
    }

    innerAudio.src = filePath;

    if (canplayHooked) {
      setTimeout(() => {
        if (!played && !settled) tryPlay();
      }, 400);
    } else {
      setTimeout(() => tryPlay(), 80);
    }
  });
}

module.exports = { fetchTtsFile, playFile, DOUBAO_CAP, wxFailReason };
