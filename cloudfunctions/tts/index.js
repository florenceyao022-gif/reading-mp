/**
 * 云函数：朗读豆包 TTS（与仓库 server.js 同源逻辑）
 * 环境变量（云开发控制台 → 云函数 → tts → 配置）：
 *   VOLC_API_KEY（必填）
 *   VOLC_TTS_RESOURCE_ID（可选，默认 seed-tts-2.0）
 *   VOLC_TTS_URL（可选）
 *   VOLC_VOICE_TYPE（可选，默认天才童声）
 *   VOLC_TTS_ADDITIONS（可选 JSON 字符串）
 *   READING_TTS_TOKEN（可选，与小程序 config.cloudTtsToken 一致，防滥用）
 *   TTS_UPSTREAM_TIMEOUT_MS（可选，调豆包 HTTP 等待上限；默认见 DEFAULT_TTS_TIMEOUT_MS）
 *
 * 微信云函数部分运行时无全局 fetch，使用 undici 与 Node 18 原生 fetch 行为一致。
 */
const { fetch } = require("undici");
const cloud = require("wx-server-sdk");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const DEFAULT_TTS_URL = "https://openspeech.bytedance.com/api/v3/tts/unidirectional";
const DEFAULT_RESOURCE_ID = "seed-tts-2.0";
/** 单次请求豆包上游的最长等待（毫秒）；长课文可调大或通过环境变量覆盖 */
const DEFAULT_TTS_TIMEOUT_MS = 60000;
const DEFAULT_ADDITIONS = JSON.stringify({
  disable_markdown_filter: true,
  enable_language_detector: true,
  enable_latex_tn: true,
  disable_default_bit_rate: true,
  max_length_to_filter_parenthesis: 0,
  cache_config: { text_type: 1, use_cache: true },
});

function buildAudioParams() {
  const audio_params = { format: "mp3", sample_rate: 24000 };
  const sr = process.env.VOLC_V3_SPEECH_RATE;
  if (sr !== undefined && String(sr).trim() !== "") audio_params.speech_rate = Number(sr);
  const lr = process.env.VOLC_V3_LOUDNESS_RATE;
  if (lr !== undefined && String(lr).trim() !== "") audio_params.loudness_rate = Number(lr);
  const emotion = process.env.VOLC_V3_EMOTION;
  if (emotion && String(emotion).trim() !== "") {
    audio_params.emotion = emotion.trim();
    const scale = process.env.VOLC_V3_EMOTION_SCALE;
    if (scale !== undefined && String(scale).trim() !== "") audio_params.emotion_scale = Number(scale);
  }
  return audio_params;
}

async function collectSseAudio(upstream) {
  const reader = upstream.body && upstream.body.getReader ? upstream.body.getReader() : null;
  if (!reader) return { ok: false, error: "TTS 响应无法流式读取" };
  const decoder = new TextDecoder();
  let lineBuf = "";
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    lineBuf += decoder.decode(value, { stream: true });
    for (;;) {
      const nl = lineBuf.indexOf("\n");
      if (nl < 0) break;
      const line = lineBuf.slice(0, nl).trim();
      lineBuf = lineBuf.slice(nl + 1);
      if (!line || line.startsWith("event:")) continue;
      if (!line.startsWith("data:")) continue;
      const raw = line.slice(5).trim();
      let obj;
      try {
        obj = JSON.parse(raw);
      } catch {
        continue;
      }
      const code = obj.code;
      if (code === 20000000 || code === "20000000") continue;
      if (code !== undefined && code !== 0 && code !== "0") {
        return { ok: false, error: obj.message || `TTS code ${code}`, detail: obj };
      }
      const b64 = obj.data;
      if (b64 && typeof b64 === "string") {
        try {
          chunks.push(Buffer.from(b64, "base64"));
        } catch {
          return { ok: false, error: "TTS 音频片段解析失败" };
        }
      }
    }
  }
  const tail = lineBuf.trim();
  if (tail.startsWith("data:")) {
    try {
      const obj = JSON.parse(tail.slice(5).trim());
      const b64 = obj.data;
      if (b64 && typeof b64 === "string") chunks.push(Buffer.from(b64, "base64"));
    } catch (_) {}
  }
  if (!chunks.length) return { ok: false, error: "TTS（SSE）未返回音频数据" };
  return { ok: true, audio: Buffer.concat(chunks) };
}

function isSuccessTtsCode(c) {
  return c === undefined || c === 0 || c === 20000000 || c === "20000000" || c === "0";
}

function tryParseNdjsonTtsBody(text) {
  const lines = String(text || "").split(/\r?\n/);
  const chunks = [];
  for (const line of lines) {
    const trim = line.trim();
    if (!trim.startsWith("{")) continue;
    let obj;
    try {
      obj = JSON.parse(trim);
    } catch {
      if (chunks.length) break;
      return null;
    }
    const c = obj.code;
    if (!isSuccessTtsCode(c)) return { ok: false, error: obj.message || String(c), detail: obj };
    const b64 = obj.data || obj.audio || (obj.result && obj.result.data);
    if (b64 && typeof b64 === "string" && b64.length) {
      try {
        chunks.push(Buffer.from(b64, "base64"));
      } catch {
        return { ok: false, error: "TTS 音频片段解析失败" };
      }
    }
  }
  if (!chunks.length) return null;
  return { ok: true, audio: Buffer.concat(chunks) };
}

async function parseTtsResponse(upstream) {
  const ct = (upstream.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("event-stream") || ct.includes("text/event-stream")) {
    return collectSseAudio(upstream);
  }
  const buf = Buffer.from(await upstream.arrayBuffer());
  const utf8 = buf.toString("utf8");
  const nd = tryParseNdjsonTtsBody(utf8);
  if (nd) {
    if (!nd.ok) return nd;
    if (nd.audio && nd.audio.length >= 16) return { ok: true, audio: nd.audio };
  }
  try {
    const json = JSON.parse(utf8);
    const c = json.code;
    if (c !== undefined && !isSuccessTtsCode(c)) {
      return { ok: false, error: json.message || String(c), detail: json };
    }
    const b64 = json.data || json.audio || (json.result && json.result.data);
    if (b64 && typeof b64 === "string") {
      return { ok: true, audio: Buffer.from(b64, "base64") };
    }
    return { ok: false, error: "响应 JSON 中无音频 data", detail: json };
  } catch {
    if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return { ok: true, audio: buf };
    if (buf.length >= 3 && buf.toString("ascii", 0, 3) === "ID3") return { ok: true, audio: buf };
    return { ok: false, error: "无法解析 TTS 响应体", detail: buf.slice(0, 240).toString("utf8") };
  }
}

function classifyFetchFailure(err) {
  const raw = (err && (err.cause?.message || err.message)) || String(err || "");
  const msg = raw.toLowerCase();
  if (err && err.name === "AbortError") return { hint: "上游请求超时" };
  if (msg.includes("enotfound") || msg.includes("getaddrinfo")) return { hint: "DNS 解析失败" };
  if (msg.includes("econnrefused") || msg.includes("ehostunreach")) return { hint: "网络不可达" };
  if (msg.includes("certificate") || msg.includes("tls")) return { hint: "TLS 握手失败" };
  return { hint: "上游连接失败" };
}

async function synthesizeDoubao(text, speaker) {
  const apiKey = process.env.VOLC_API_KEY;
  if (!apiKey || !String(apiKey).trim()) {
    return { ok: false, error: "云函数未配置 VOLC_API_KEY" };
  }
  const url = (process.env.VOLC_TTS_URL || DEFAULT_TTS_URL).trim();
  const resourceId = (process.env.VOLC_TTS_RESOURCE_ID || DEFAULT_RESOURCE_ID).trim();
  const additions =
    process.env.VOLC_TTS_ADDITIONS && String(process.env.VOLC_TTS_ADDITIONS).trim()
      ? process.env.VOLC_TTS_ADDITIONS.trim()
      : DEFAULT_ADDITIONS;
  const payload = {
    user: {
      uid:
        (process.env.VOLC_TTS_USER_UID && String(process.env.VOLC_TTS_USER_UID).trim()) ||
        "reading-cloud",
    },
    req_params: {
      text: text.slice(0, 2000),
      speaker,
      additions,
      audio_params: buildAudioParams(),
    },
  };
  const timeoutMs = Number(process.env.TTS_UPSTREAM_TIMEOUT_MS || DEFAULT_TTS_TIMEOUT_MS);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  let upstream;
  try {
    upstream = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Api-Key": apiKey.trim(),
        "X-Api-Resource-Id": resourceId,
        Connection: "keep-alive",
      },
      body: JSON.stringify(payload),
      signal: ac.signal,
    });
  } catch (e) {
    const c = classifyFetchFailure(e);
    return {
      ok: false,
      error: c.hint,
      detail: (e && (e.cause?.message || e.message)) || String(e || ""),
    };
  } finally {
    clearTimeout(timer);
  }
  if (!upstream.ok) {
    const t = await upstream.text();
    return { ok: false, error: `TTS HTTP ${upstream.status}`, detail: t.slice(0, 500) };
  }
  return parseTtsResponse(upstream);
}

exports.main = async (event) => {
  const token = String(process.env.READING_TTS_TOKEN || "").trim();
  if (token && String(event.accessToken || "").trim() !== token) {
    return { ok: false, error: "unauthorized" };
  }
  const text = String((event && event.text) || "").trim();
  if (!text) return { ok: false, error: "missing text" };
  const speaker = String(
    (event && event.speaker) ||
      process.env.VOLC_VOICE_TYPE ||
      "zh_male_tiancaitongsheng_uranus_bigtts",
  ).trim();
  const result = await synthesizeDoubao(text, speaker);
  if (!result.ok) {
    return { ok: false, error: result.error || "TTS 失败", detail: result.detail };
  }
  if (!result.audio || result.audio.length < 16) {
    return { ok: false, error: "TTS 音频为空" };
  }
  return {
    ok: true,
    audioBase64: result.audio.toString("base64"),
    contentType: "audio/mpeg",
  };
};
