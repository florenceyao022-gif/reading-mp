/**
 * 未放置 config.js 时的默认配置（与仓库根目录 config.miniprogram.example.js 一致）。
 * 避免打包多余 config.example.js，减轻「无依赖文件」质检误报。
 */
const DEFAULT_MP_CONFIG = {
  useCloudTts: false,
  cloudEnvId: "",
  cloudTtsToken: "",
  apiBase: "",
  accessToken: "",
  volcSpeaker: "zh_male_tiancaitongsheng_uranus_bigtts",
};

let userConfig;
try {
  userConfig = require("./config.js");
} catch (_) {
  userConfig = DEFAULT_MP_CONFIG;
}

const fontZcoolSubsetBase64 = require("./utils/fontZcoolSubsetBase64.js");

/**
 * 站酷快乐体：使用 base64 Data URL 加载，避免模拟器/真机上对包内 ttf 的 fs.copyFile、readFile 限制。
 * 源文件仍为 fonts/zcool-kuaile-400-subset.ttf，构建脚本见仓库说明或用 Node 重新生成 utils/fontZcoolSubsetBase64.js。
 */
function loadZcoolKuaiLeSubset() {
  const source = `url("data:font/ttf;charset=utf-8;base64,${fontZcoolSubsetBase64}")`;

  function tryLoad(scopes, label) {
    wx.loadFontFace({
      family: "ZCOOL KuaiLe Subset",
      global: true,
      source,
      scopes,
      desc: {
        style: "normal",
        weight: 400,
      },
      success() {
        console.log("[reading-mp] 站酷快乐体已加载 ·", label);
      },
      fail(err) {
        if (label === "webview+native") {
          tryLoad(["webview"], "webview");
        } else {
          console.warn("[reading-mp] loadFontFace 失败，将使用系统字体", err);
        }
      },
    });
  }

  tryLoad(["webview", "native"], "webview+native");
}

/** 包内 static/fonts（勿放根目录 fonts/：project 已 ignore） */
function loadPackFontFace({ family, path: fontPath, label, weight = 400 }) {
  const source = `url("${fontPath}")`;

  function tryLoad(scopes, scopeLabel) {
    wx.loadFontFace({
      family,
      global: true,
      source,
      scopes,
      desc: {
        style: "normal",
        weight,
      },
      success() {
        console.log("[reading-mp]", label, "已加载 ·", scopeLabel);
      },
      fail(err) {
        if (scopeLabel === "webview+native") {
          tryLoad(["webview"], "webview");
        } else {
          console.warn("[reading-mp]", label, "loadFontFace 失败，将使用系统字体", err);
        }
      },
    });
  }

  tryLoad(["webview", "native"], "webview+native");
}

App({
  globalData: {
    /** 历史记录页选好日期后回到首页时切换那一天 */
    jumpDateKey: "",
    useCloudTts: !!userConfig.useCloudTts,
    cloudEnvId: String(userConfig.cloudEnvId || "").trim(),
    cloudTtsToken: String(userConfig.cloudTtsToken || "").trim(),
    apiBase: String(userConfig.apiBase || "").replace(/\/$/, ""),
    accessToken: String(userConfig.accessToken || "").trim(),
    volcSpeaker: String(userConfig.volcSpeaker || "").trim() || "zh_male_tiancaitongsheng_uranus_bigtts",
  },
  onLaunch() {
    setTimeout(() => {
      loadZcoolKuaiLeSubset();
      loadPackFontFace({
        family: "LXGW WenKai Lite",
        path: "/static/fonts/LXGWWenKaiLite-Regular.ttf",
        label: "霞鹜文楷 Lite（正文）",
      });
      loadPackFontFace({
        family: "Alibaba PuHuiTi 2.0",
        path: "/static/fonts/AlibabaPuHuiTi-2-55-Subset.ttf",
        label: "阿里巴巴普惠体（按钮/导航，子集）",
      });
    }, 0);

    const useCloud = this.globalData.useCloudTts;
    const env = this.globalData.cloudEnvId;
    const envLooksPlaceholder =
      !env ||
      /^your-env-id$/i.test(env) ||
      /^your-/i.test(env) ||
      env.includes("xxx");

    if (useCloud && !envLooksPlaceholder) {
      wx.cloud.init({
        env,
        traceUser: true,
      });
    } else if (useCloud && envLooksPlaceholder) {
      console.warn(
        "[reading-mp] 已跳过 wx.cloud.init：请在 config.js 填写真实 cloudEnvId；占位符会导致开发者工具 timeout",
      );
    }

    if (
      !useCloud &&
      (!this.globalData.apiBase || this.globalData.apiBase.includes("your-server"))
    ) {
      console.warn("[reading-mp] 未开启云 TTS 时，请在 config.js 配置 apiBase；或使用云 TTS 并填写 cloudEnvId");
    }
  },
});
