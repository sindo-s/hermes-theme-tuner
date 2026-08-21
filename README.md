# Hermes Theme Tuner

A no-build desktop plugin for [Hermes Agent](https://github.com/NousResearch/hermes-agent) that adds chat wallpapers, theme tuning, and accessible contrast fixes.

Hermes Theme Tuner 是一个无需构建的 Hermes 桌面插件，用于设置聊天背景图、微调界面颜色，并修复背景图模式下常见的按钮与提示文字对比度问题。

> 非 Nous Research 官方项目。

## 预览

![Hermes Theme Tuner 界面预览](docs/assets/theme-tuner-preview.webp)

## 功能

- 从本地选择聊天背景图，并在浏览器端压缩后保存
- 调节图片不透明度、铺开范围、羽化、局部毛玻璃和整图模糊
- 自动提取图片平均色作为中央遮罩色，也可手动调整
- 调整用户气泡、聊天背景、侧栏、强调色、边框、选中状态、行内代码和正文颜色
- 支持 Hermes 深色与浅色模式切换
- 设置及其他覆盖层保持主题实色，避免壁纸影响可读性
- 根据按钮实际背景自动选择黑色或白色图标
- 修复 Tooltip 内层色块和文字在深浅模式下的对比度
- 热重载时自动清理样式、定时器和观察器

所有图片处理均在 Hermes 渲染进程本地完成。插件不会上传图片，也不包含网络请求。

## 安装

插件本身只有一个入口文件，不需要 `npm install` 或构建步骤。

### Windows（Git）

```powershell
$pluginDir = Join-Path $env:LOCALAPPDATA 'hermes\desktop-plugins\theme-tuner'
git clone https://github.com/sindo-s/hermes-theme-tuner.git $pluginDir
```

### 手动安装

1. 下载本仓库中的 `plugin.js`。
2. 创建 `<HERMES_HOME>/desktop-plugins/theme-tuner/`。
3. 将 `plugin.js` 放入该目录。
4. Hermes 通常会在几秒内热加载；若没有出现，打开命令面板并运行 **Reload desktop plugins**。

常见目录：

- Windows：`%LOCALAPPDATA%\hermes\desktop-plugins\theme-tuner\`
- macOS / Linux：`$HERMES_HOME/desktop-plugins/theme-tuner/`（通常位于 `~/.hermes/` 下）

## 使用

安装后，Hermes 会注册一个名为 **Theme Tuner** 的右侧面板：

1. 点击“选择图片”添加壁纸。
2. 使用滑杆调整图片、遮罩、羽化和模糊效果。
3. 使用颜色选择器修改支持的主题变量。
4. “兼容修复”开关可单独控制主按钮和 Tooltip 的对比度处理。

颜色覆盖默认只作用于浅色模式，以避免用户选择的浅色值污染深色主题；背景图和对比度修复支持两种模式。

## 更新

Git 安装可执行：

```powershell
git -C "$env:LOCALAPPDATA\hermes\desktop-plugins\theme-tuner" pull --ff-only
```

手动安装则直接用新版 `plugin.js` 替换旧文件。插件数据保存在 Hermes 的插件专属存储中，更新文件不会删除已保存的设置。

## 卸载

可以在 Hermes 的 **Settings → Plugins** 中禁用插件，或删除 `desktop-plugins/theme-tuner` 文件夹。

## 技术说明

- 入口：`plugin.js`（原生 ESM）
- 运行时依赖：Hermes 自带的 `react` 与 `react/jsx-runtime`
- 图片存储：压缩后的 JPEG data URL 存在 `bgImage`（只写一次），调节参数存在 `bg`（几字节），拖动滑杆不会重写图片
- 插件 ID：`theme-tuner`
- 许可证：[MIT](LICENSE)

## 开发验证

ESM 语法检查：

```powershell
Get-Content -Raw -Encoding UTF8 plugin.js | node --input-type=module --check
```

自动化测试（jsdom + React shim，覆盖注册、样式注入、存储迁移、对比度修复和卸载清理）：

```bash
npm install
npm test
```

每次 push 还会由 GitHub Actions 自动跑这两项检查。
