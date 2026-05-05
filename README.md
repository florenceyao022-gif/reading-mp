# 朗读打卡 · 微信小程序原生版

与仓库 H5 主流程对齐：照片、录音识字（**微信同声传译插件**）、保存课文、**豆包 TTS 跟读**、打卡、日历。

> 本目录为**对外分享用导出**：不含聊天记录、`config.js`、私有调试配置等。请在微信开发者工具里将 **详情 → 基本信息 → AppID** 填为你的小程序 AppID（或测试号）。

## 方案 A：云开发 TTS（推荐，无需自有 HTTPS 域名）

朗读走 **云函数 `tts`**，在腾讯云侧访问火山豆包；**VOLC_API_KEY 只写在云函数环境变量**，不经过你家 `IP:端口` 网页。

### 1. 开通云开发

1. 用微信开发者工具打开**本目录**（含 `app.json`、`project.config.json`）
2. 菜单 **云开发** → 开通 → 记下 **环境 ID**（`cloudEnvId`）

### 2. 配置小程序 `config.js`

在本目录执行：

```bash
cp config.miniprogram.example.js config.js
```

若模板与 `config.js` 不在同级，手动复制并改名为 `config.js`，字段与 `app.js` 内 `DEFAULT_MP_CONFIG` 一致。

在 `config.js` 中设置：

- `useCloudTts: true`
- `cloudEnvId: "你的环境ID"`
- `cloudTtsToken`: 可选，与云函数里 `READING_TTS_TOKEN` 一致（见下）

### 3. 安装云函数依赖并上传

在本目录执行（安装云函数依赖）：

```bash
npm install --prefix cloudfunctions/tts
```

在开发者工具中：右键 **`cloudfunctions/tts`** → **上传并部署：云端安装依赖**。

### 4. 云函数环境变量（控制台）

打开 **云开发控制台 → 云函数 → tts → 版本与配置 → 环境变量**，至少配置：

| 变量 | 说明 |
|------|------|
| `VOLC_API_KEY` | 火山「快捷接入」里的 x-api-key（必填） |
| `VOLC_TTS_RESOURCE_ID` | 可选，默认 `seed-tts-2.0` |
| `VOLC_TTS_URL` | 可选，默认豆包单向流地址 |
| `VOLC_VOICE_TYPE` | 可选，默认与小程序 `volcSpeaker` 一致 |
| `READING_TTS_TOKEN` | 可选；若填写，小程序 `config.cloudTtsToken` 须一致 |

**运行环境**：请选择 **Node.js 18**（云函数内使用原生 `fetch`）。

**超时**：TTS 较慢时，在云函数配置里把超时改为 **60 秒** 左右。

### 5. 其它

- **同声传译插件**：小程序后台添加插件 `wx069ba97219f66d99`，`app.json` 里版本与后台一致。
- **素材**：本导出已含 `static/assets`；若你从完整仓库维护，可用其中的同步脚本更新配图。

---

## 方案 B：自建 HTTPS（`apiBase`）

若已有域名 + HTTPS 反代到 `server.js`，可在 `config.js` 设 `useCloudTts: false`，并填写 `apiBase`、`accessToken`；在微信后台配置 **request 合法域名**。

---

## 与 H5 的差异

| 能力 | H5 | 原生版 |
|------|----|--------|
| 录音转字 | Web Speech API | 同声传译插件 |
| 朗读 | 请求自家 `/api/tts` | **云函数 `tts`** 或 **HTTPS apiBase** |
| 存储 | localStorage | `wx.setStorageSync` |

---

## 后续可做

- 课文与打卡数据上云（按 openid 同步多端）
- 跟读判分、登录与白名单
