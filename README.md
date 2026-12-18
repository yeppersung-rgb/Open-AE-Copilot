# OpenAE Copilot

开源、免费、**免注册/免插件登录**的 Adobe After Effects（2025 ~ 2027+）AI 副驾驶与内置 MCP Server 扩展插件。
安装后直接登录你自己的 Claude / OpenAI / Google 账号，或填入自己的 API Key 即可使用。所有配置与聊天记录均保存在本地 `~/.openae-copilot/`，不经过任何第三方服务器。

---

## 核心特性

- **三大账号直连（免 API Key）**：
  - **Google Gemini 账号**：通过官方 Antigravity CLI（`agy`）浏览器授权登录（支持免费额度 / AI Pro / AI Ultra / Workspace）
  - **Claude 账号**：通过官方 Claude Code CLI（`claude`）浏览器授权登录（Claude Pro / Max 订阅）
  - **OpenAI / ChatGPT 账号**：通过官方 Codex CLI（`codex`）浏览器授权登录（ChatGPT Plus / Pro 订阅）
  - 支持在插件设置里**一键安装、一键浏览器登录、实时状态检测**与**多轮会话复用**
- **主流 API Key 全兼容**：
  - 支持 **OpenRouter**、**OpenAI**、**Anthropic (Claude)**、**Google Gemini API**，以及**自定义 OpenAI 兼容接口**（DeepSeek、硅基流动、OneAPI 中转站、本地 Ollama / LM Studio 等）
  - 聊天面板左下角和设置页均支持**模型下拉菜单切换**与**一键拉取最新模型列表**
- **媒体与扩展接口**：
  - **ElevenLabs Speech-to-Text** / **OpenAI Whisper**（语音转逐词时间戳，快速制作动态字幕）
  - **Pexels & Pixabay**（免费商用图片/视频素材搜索并一键导入 AE）
  - **AI 图像生成**（OpenRouter / OpenAI 生图并直接导入当前合成）
- **参考文件全格式支持**：
  - 支持通过 **📎 按钮选择 / 直接拖拽 / `Ctrl+V` 粘贴截图或文件** 添加任意参考文件（图片、`.mp4`/`.mov` 视频、音频、`.srt` 字幕、`.jsx` 脚本、`.ffx` 预设、`.aep`、`.psd`、`.pdf` 等）
  - 拖入参考视频自动抽取多帧拼图，AI 直接“看画面”复刻光效与动效
- **26 个专业 AE 内置工具 + 安全自愈**：
  - 自动识别已安装的第三方特效插件（如 Video Copilot **Optical Flares**、**Deep Glow**、**Sapphire**、**Trapcode** 等）并优先调用
  - 异步多帧画面预览（支持 `range` 局部时间段放大抽帧，并自动恢复当前合成与时间指针）
  - `run_extendscript` 在单个撤销组内运行：报错时**自动撤回清理脏图层**并局部打补丁重试，成功后自动巡检表达式报错
  - 内置本地 **MCP Server**（`http://127.0.0.1:48912/mcp`），可对接外部 MCP 客户端（Cursor、Antigravity、Claude Desktop 等）
  - 按当前 `.aep` 工程路径自动保存聊天历史

---

## 系统与软件要求

- **Adobe After Effects**：**2025 (v25.0) ~ 2027+ 及更高版本**
- **操作系统**：Windows 10 / 11 或 macOS
- **可选依赖**：如需使用 Claude / OpenAI CLI 一键安装，请先安装 [Node.js](https://nodejs.org/)（Google `agy` 为独立安装包，无需 Node.js）

---

## 安装方式

### Windows（推荐，两步搞定）

1. 将压缩包完整**解压**到任意文件夹（不要直接在压缩包预览界面里点运行）。
2. 双击运行根目录下的 **`一键安装.bat`**，看到绿字 **「安装完成！」** 后按任意键关闭。
   > 如需卸载，随时双击运行 **`一键卸载.bat`** 即可。

### macOS

打开终端（Terminal），进入解压后的文件夹，运行：

```bash
bash ./scripts/install-mac.sh
```

---

## 首次使用设置（必看）

1. **重启 After Effects**。
2. 在 AE 顶部菜单打开脚本权限（仅需设置一次）：
   - Windows：`编辑 (Edit) → 首选项 (Preferences) → 脚本和表达式 (Scripting & Expressions)`
   - macOS：`After Effects → 设置 (Settings) → 脚本和表达式`
   - 勾选 **「允许脚本写入文件和访问网络」**，点击确定。
3. 打开插件面板：
   - 顶部菜单点击 **`窗口 (Window) → 扩展 (Extensions) → OpenAE Copilot`**。
4. 配置你的 AI 账号或 API Key：
   - 点击面板右上角 **⚙ 设置**；
   - 在 **「账号免 API 登录」** 页点击 **「一键安装」→「登录账号」→「设为默认」**；
   - 或切到 **「API Key 接口」** 页填入你自己的 Key，点 **「测试连接」→「设为默认」** 即可开始对话！

---

## 常见问题（FAQ）

- **Q：AE 的「窗口 → 扩展」里找不到 `OpenAE Copilot`？**
  - 请确认安装脚本已完整运行成功并**彻底重启了 After Effects**；如使用 AE 2024 或更老版本，可在 `CSXS/manifest.xml` 中将 `[25.0,99.0]` 调低至对应版本号后重新运行安装脚本。
- **Q：点击「一键安装」或「登录账号」没反应 / 报错？**
  - 登录 Google / Claude / OpenAI 账号及下载官方 CLI 需要能正常访问对应官网的网络环境（如有代理，请开启系统代理或 TUN 模式）。
- **Q：插件会收集我的 API Key 或工程文件吗？**
  - 不会。本插件完全开源且无后台账号系统，你的 API Key、聊天记录与 Skill 全部仅保存在你电脑本地的 `~/.openae-copilot/` 目录中。

---

## 开源协议与免责声明

- 本项目基于 **MIT License** 开源，详见根目录 [LICENSE](./LICENSE) 文件。
- 欢迎二次开发、分发与交流，使用时请遵守各 AI 服务商及第三方插件的使用条款。

---

## 联系作者

如有使用问题、功能建议或交流合作，欢迎联系：

- **WeChat**：`867169545`
