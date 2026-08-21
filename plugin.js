/**
 * theme-tuner v2.2.0 — Hermes 桌面调色面板 + 聊天区背景图
 *
 * 功能：
 * - 调色盘：用户气泡/聊天区底色/面板条/强调色/边框/选中高亮/代码底/文字主色
 * - 聊天区背景图：图片不透明度、铺开宽度、羽化（smoothstep）、毛玻璃（中心/整图）、
 *   遮罩强度与颜色（选图时自动取图片主色）
 * - 兼容修复（可开关）：发送按钮箭头、tooltip 提示气泡（背景图导致透明/发黑时）
 *
 * 通用化设计：
 * - 主题色动态解析（resolveVar 临时元素法），不硬编码任何颜色 → 深浅色模式都可用
 * - 主题切换实时响应（MutationObserver 监听 html 属性）
 * - 调色规则对深浅两种模式同样生效（用户主动选的颜色）
 * - 版本特定修复（发送按钮/tooltip）默认开启、可在面板关闭
 *
 * 性能设计：
 * - 样式分静态（图片 dataURL）/动态（参数）两个标签，拖滑杆不重写大段 dataURL
 * - 存储分 bgImage（图片，只写一次）/ bg（参数，几字节），拖滑杆不重写图片
 * - DOM 修复（tooltip/发送按钮）由 MutationObserver 触发，120ms 合并执行，
 *   已处理的 tooltip 用 WeakSet 跳过，React 重渲染后自动补修
 *
 * 安装：复制本文件夹到 <hermes home>/desktop-plugins/，⌘K → Reload desktop plugins。
 * 卸载：删除文件夹或 Settings → Plugins 禁用。
 */

import { jsx, jsxs } from 'react/jsx-runtime'
import { useState } from 'react'

const ID = 'theme-tuner'
const STYLE_ID = 'theme-tuner-style'
const STYLE_STATIC_ID = STYLE_ID + '-bg'

let pluginCtx = null

const ELEMENTS = [
  { key: '--dt-user-bubble', label: 'User bubble', hint: '你的消息背景' },
  { key: '--ui-chat-surface-background', label: 'Chat surface', hint: '对话区域背景（有背景图时被图片盖住）' },
  { key: '--ui-bg-sidebar', label: 'Panel bar', hint: '右侧面板标题条' },
  { key: '--dt-midground', label: 'Accent', hint: '链接/滚动条/选中（影响面广）' },
  { key: '--dt-border', label: 'Border', hint: '分割线/卡片描边' },
  { key: '--ui-selection-background', label: 'Selection', hint: '文字/列表选中' },
  { key: '--ui-inline-code-background', label: 'Inline code bg', hint: '消息里代码底色' },
  { key: '--ui-text-primary', label: 'Text primary', hint: '正文 + 发送按钮背景（影响面广）' }
]

const isHex = v => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)

/** 数值回退：非法/缺失值一律回退到 d（比 `Number(x) ?? d` 安全，NaN 也能兜住）。 */
const num = (v, d) => (Number.isFinite(+v) ? +v : d)

function parseCssRgb(value) {
  if (typeof value !== 'string') return null
  const rgb = value.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/)
  if (rgb) return { r: +rgb[1], g: +rgb[2], b: +rgb[3] }
  const srgb = value.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/)
  return srgb
    ? { r: Math.round(+srgb[1] * 255), g: Math.round(+srgb[2] * 255), b: Math.round(+srgb[3] * 255) }
    : null
}

/** 在黑/白中选择与背景对比度更高的一侧（WCAG 相对亮度分界约 0.179）。 */
function contrastColor(c) {
  const linear = value => {
    const channel = Math.min(255, Math.max(0, value)) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b)
  return luminance > 0.179 ? 'rgb(12,12,14)' : 'rgb(250,250,252)'
}

// ── 主题动态解析 ────────────────────────────────────────────────────────────

/**
 * 把任意 CSS 变量解析成 RGB：创建临时元素、background 设 var(name)，
 * 再读计算样式——能解析 color-mix(...) 等复杂链（getPropertyValue 只给原始文本）。
 */
function resolveVar(name) {
  const el = document.createElement('div')
  el.style.background = `var(${name})`
  document.body.appendChild(el)
  const rgb = getComputedStyle(el).backgroundColor
  el.remove()
  return parseCssRgb(rgb)
}

let currentTheme = { isDark: false, chrome: { r: 243, g: 243, b: 243 }, fg: { r: 22, g: 22, b: 22 } }

function readTheme() {
  // 读取原生主题值，而不是插件自己注入的透明 chrome / 用户颜色覆盖。
  // disabled 的切换与 computed-style 读取发生在同一同步任务内，不会产生可见闪烁。
  const injected = [STYLE_STATIC_ID, STYLE_ID]
    .map(id => document.getElementById(id))
    .filter(Boolean)
    .map(style => ({ style, disabled: style.disabled }))
  injected.forEach(({ style }) => {
    style.disabled = true
  })
  try {
    currentTheme = {
      isDark: document.documentElement.classList.contains('dark'),
      chrome: resolveVar('--ui-bg-chrome') || currentTheme.chrome,
      fg: resolveVar('--ui-text-primary') || currentTheme.fg
    }
  } finally {
    injected.forEach(({ style, disabled }) => {
      style.disabled = disabled
    })
  }
  return currentTheme
}

const rgba = (c, a) => `rgba(${c.r},${c.g},${c.b},${a})`

// ── 存储与设置 ──────────────────────────────────────────────────────────────

const FIRST_RUN_COLORS = { '--dt-user-bubble': '#dfd5f2' }
const DEFAULT_SETTINGS = { fixSend: true, fixTooltip: true }
const BG_VERSION = 2 // bg 参数结构版本：v2 = dataURL 拆到 bgImage，遗留值迁移完成

let settings = { ...DEFAULT_SETTINGS }
let lastColors = {}
let lastBg = null
let lastStaticDataUrl
let lastStaticThemeKey = ''

function loadColors() {
  const c = pluginCtx?.storage.get('colors', {})
  return c && typeof c === 'object' ? c : {}
}

/** 从内存 bg 对象拆出可持久化的小参数（不含大段 dataURL）。 */
function bgParams(bg) {
  if (!bg) return null
  const { dataUrl, ...rest } = bg
  return rest
}

function persistBg(bg) {
  try {
    pluginCtx.storage.set('bg', bgParams(bg))
  } catch {
    /* 忽略写入失败 */
  }
}

function loadBg() {
  let params = pluginCtx?.storage.get('bg', null)
  let dataUrl = pluginCtx?.storage.get('bgImage', null)

  // 迁移 ≤2.1：dataURL 曾与参数同存于 bg 对象，拖滑杆会反复重写几 MB
  if (params && typeof params === 'object' && typeof params.dataUrl === 'string') {
    dataUrl = params.dataUrl
    params = bgParams(params)
    try {
      pluginCtx.storage.set('bgImage', dataUrl)
      pluginCtx.storage.set('bg', params)
    } catch {
      /* 忽略写入失败 */
    }
  }

  if (typeof dataUrl !== 'string' || !dataUrl) return null
  const b = { ...(params && typeof params === 'object' ? params : {}), dataUrl }

  // 遗留值迁移只跑一次（v2 之前的旧数据），避免把新版合法值误判成旧语义
  if (b.v !== BG_VERSION) {
    // 旧版铺开语义（旧范围 5-40，越大越窄）→ 新语义（10-120，越大越宽）
    if (typeof b.spread === 'number' && b.spread <= 40) {
      b.spread = Math.round(90 - b.spread * 1.25)
    }
    // 旧默认遮罩 75% 会把背景图完全盖住（白纱效应），降到 45
    if (typeof b.mask === 'number' && b.mask > 60) {
      b.mask = 45
    }
    b.v = BG_VERSION
    persistBg(b)
  }
  return b
}

function loadSettings() {
  const s = pluginCtx?.storage.get('settings', null)
  settings = { ...DEFAULT_SETTINGS, ...(s && typeof s === 'object' ? s : {}) }
  return settings
}

function ensureFirstRun() {
  if (pluginCtx && pluginCtx.storage.get('colors', null) === null) {
    pluginCtx.storage.set('colors', FIRST_RUN_COLORS)
  }
}

/**
 * 解码图片：优先 createImageBitmap 并显式应用 EXIF 方向
 * （手机直出的照片带旋转标记，直接 drawImage 可能横躺）。
 */
async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch {
      /* 回退到 Image 路径 */
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('图片读取失败'))
    }
    img.src = url
  })
}

/** 压缩图片 → JPEG dataURL（base64），宽不超过 maxW；顺带返回 1x1 平均色。 */
async function compressImage(file, maxW = 1920, quality = 0.88) {
  const img = await decodeImage(file)
  const w = img.naturalWidth || img.width
  const h = img.naturalHeight || img.height
  if (!w || !h) throw new Error('图片尺寸无效')
  const scale = Math.min(1, maxW / w)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
  img.close?.() // ImageBitmap 显式释放；HTMLImageElement 无此方法
  const tiny = document.createElement('canvas')
  tiny.width = 1
  tiny.height = 1
  tiny.getContext('2d').drawImage(canvas, 0, 0, 1, 1)
  const d = tiny.getContext('2d').getImageData(0, 0, 1, 1).data
  const avgHex =
    '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('')
  return { dataUrl: canvas.toDataURL('image/jpeg', quality), avgHex }
}

/** 混白提亮：t=0 原色，t=1 纯白。 */
const lighten = (hex, t) => {
  const n = v => Math.round(v + (255 - v) * t)
  return '#' + [1, 3, 5].map(i => n(parseInt(hex.slice(i, i + 2), 16)).toString(16).padStart(2, '0')).join('')
}

/** 混黑压暗：t=0 原色，t=1 纯黑。 */
const darken = (hex, t) => {
  const n = v => Math.round(v * (1 - t))
  return '#' + [1, 3, 5].map(i => n(parseInt(hex.slice(i, i + 2), 16)).toString(16).padStart(2, '0')).join('')
}

function ensureStyle(id) {
  let el = document.getElementById(id)
  if (!el) {
    el = document.createElement('style')
    el.id = id
    document.head.appendChild(el)
  }
  return el
}

/**
 * 静态规则（只在选图、移除图或主题变化时重建）。
 *
 * 图片必须挂在 body 上，同时把应用外壳与聊天区背景改为半透明。
 * [data-chat-surface] 内部还有一个铺满聊天区的实色 composer-bounds；
 * 把图片挂到 chat surface 的负 z-index 伪元素会被该子层完整盖住。
 */
function buildStaticCss(bg, theme) {
  if (!bg || !bg.dataUrl) return ''
  const t = theme || currentTheme
  const base = rgba(t.chrome, 0.05)
  const solid = rgba(t.chrome, 1)
  return (
    `:root { --ui-bg-chrome: ${base} !important; --ui-chat-surface-background: ${base} !important } ` +
    `[data-overlay-surface] { --ui-bg-chrome: ${solid} !important; --ui-chat-surface-background: ${solid} !important; --ui-editor-surface-background: ${solid} !important; --dt-background: ${solid} !important; --background: ${solid} !important } ` +
    `body::before { content: ''; position: fixed; inset: 0; z-index: -1; pointer-events: none; background-image: url("${bg.dataUrl}") !important; background-size: cover !important; background-position: center !important; background-repeat: no-repeat !important; }`
  )
}

/** 动态规则（每次更新重建，几 KB）：颜色变量 + 图片层 opacity/blur + 遮罩层。 */
function buildDynCss(colors, bg, theme) {
  const rules = []
  const colorRules = Object.entries(colors).filter(([, v]) => isHex(v))

  // 调色仅浅色模式生效（深色模式保持主题原样，避免污染）
  if (colorRules.length) {
    rules.push(
      `:root:not(.dark) { ${colorRules.map(([k, v]) => `${k}: ${v} !important`).join('; ')} }`
    )
  }

  if (bg && bg.dataUrl) {
    const t = theme || currentTheme
    const op = Math.min(100, Math.max(10, num(bg.opacity, 75)))
    const m = Math.min(95, Math.max(0, num(bg.mask, 45))) / 100
    const blur = Math.min(12, Math.max(0, num(bg.blur, 6)))
    const blurAll = Math.min(12, Math.max(0, num(bg.blurAll, 0)))
    // 铺开 = 遮罩覆盖宽度%（10-120：100 = 实心区到窗口边缘，>100 = 实心区伸出窗外，
    // 让羽化带完整落在窗口内，过渡从窗外开始）；羽化独立，不互相钳制。
    const spread = Math.min(120, Math.max(10, num(bg.spread, 70)))
    const feather = Math.min(20, Math.max(0, num(bg.feather, 16)))
    const lb = (100 - spread) / 2 // 实心区左边界（可为负 = 伸出窗外）
    const rb = 100 - lb // 实心区右边界（可 >100）
    const fl = lb - feather // 左羽化起点（可为负）
    const fr = rb + feather // 右羽化终点（可 >100）
    const tb = lb / 2 // 顶部实心边界（与铺开联动）
    const tf = tb - feather / 2 // 顶部羽化起点（可为负）
    // 遮罩色：深色模式下自动压暗（浅色遮罩在深色界面会很突兀）
    const maskRaw = isHex(bg.maskColor) ? bg.maskColor : '#f6f6f8'
    const maskHex = t.isDark ? darken(maskRaw, 0.6) : maskRaw
    const mr = parseInt(maskHex.slice(1, 3), 16)
    const mg = parseInt(maskHex.slice(3, 5), 16)
    const mb = parseInt(maskHex.slice(5, 7), 16)

    // 图片层透明度 + 整图毛玻璃
    const blurAllDecl = blurAll > 0 ? `filter: blur(${blurAll}px) !important; ` : ''
    // 遮罩+毛玻璃层：mask 裁剪中心矩形（宽度 = spread%，顶部联动），
    // 羽化带 5 段 smoothstep（0→0.157→0.5→0.844→1，近似 AE box blur）；
    // 矩形外该层完全不可见 → 边缘图片干净清晰。
    const mkStops = (a, b) => {
      const w = b - a
      return `rgba(0,0,0,0) ${a}%, rgba(0,0,0,0.157) ${a + w * 0.25}%, rgba(0,0,0,0.5) ${a + w * 0.5}%, rgba(0,0,0,0.844) ${a + w * 0.75}%, rgba(0,0,0,1) ${b}%`
    }
    const mkStopsRev = (a, b) => {
      const w = b - a
      return `rgba(0,0,0,1) ${a}%, rgba(0,0,0,0.844) ${a + w * 0.25}%, rgba(0,0,0,0.5) ${a + w * 0.5}%, rgba(0,0,0,0.157) ${a + w * 0.75}%, rgba(0,0,0,0) ${b}%`
    }
    const maskCss =
      `-webkit-mask-image: linear-gradient(to right, ${mkStops(fl, lb)}, ${mkStopsRev(rb, fr)}), linear-gradient(to bottom, ${mkStops(tf, tb)}, rgba(0,0,0,1) 100%) !important; ` +
      `-webkit-mask-composite: source-in !important; ` +
      `mask-image: linear-gradient(to right, ${mkStops(fl, lb)}, ${mkStopsRev(rb, fr)}), linear-gradient(to bottom, ${mkStops(tf, tb)}, rgba(0,0,0,1) 100%) !important; ` +
      `mask-composite: intersect !important; `
    const blurDecl = blur > 0 ? `backdrop-filter: blur(${blur}px) !important; ` : ''
    rules.push(`body::before { ${blurAllDecl}opacity: ${op / 100} !important; }`)
    rules.push(
      `body::after { content: ''; position: fixed; inset: 0; z-index: -1; pointer-events: none; ${blurDecl}${maskCss}background: rgba(${mr},${mg},${mb},${m}) !important; }`
    )
  }

  return rules.join('\n')
}

/** 更新两个 style 标签；大 dataURL 未变化时只重写动态规则。 */
function applyStyles(colors, bg, theme) {
  const t = theme || currentTheme
  const dataUrl = bg?.dataUrl || null
  const themeKey = `${t.isDark ? 1 : 0}:${t.chrome.r},${t.chrome.g},${t.chrome.b}`
  lastColors = colors
  lastBg = bg
  if (dataUrl !== lastStaticDataUrl || themeKey !== lastStaticThemeKey) {
    ensureStyle(STYLE_STATIC_ID).textContent = buildStaticCss(bg, t)
    lastStaticDataUrl = dataUrl
    lastStaticThemeKey = themeKey
  }
  ensureStyle(STYLE_ID).textContent = buildDynCss(colors, bg, t)
  // 主题或参数变化后 tooltip 需要按新主题色重修
  tooltipFixed = new WeakSet()
  if (dataUrl && settings.fixSend) fixSendButton()
  else clearSendButtonFix()
  if (dataUrl && settings.fixTooltip) fixTooltips()
  else clearTooltipFix()
}

// ── 拖动节流：rAF 合并样式更新，400ms 防抖持久化 ──
let rafId = null
let pendingApply = null

function scheduleApply(colors, bg) {
  pendingApply = { colors, bg }
  if (rafId) return
  rafId = requestAnimationFrame(() => {
    rafId = null
    const p = pendingApply
    pendingApply = null
    if (p) applyStyles(p.colors, p.bg, currentTheme)
  })
}

let persistTimer = null

function schedulePersist(key, value) {
  clearTimeout(persistTimer)
  persistTimer = setTimeout(() => {
    try {
      pluginCtx.storage.set(key, value)
    } catch {
      /* 配额超限：忽略 */
    }
  }, 400)
}

// ── 兼容修复（可开关） ──────────────────────────────────────────────────────

const PRIMARY_ACTION_SELECTOR =
  '[data-chat-surface] button[type="submit"], [data-chat-surface] button[class*="bg-foreground"][class*="text-background"]'

function primaryActionButtons() {
  const scoped = [...document.querySelectorAll(PRIMARY_ACTION_SELECTOR)]
  if (scoped.length) return scoped
  return [
    ...document.querySelectorAll('button[type="submit"], button[class*="bg-foreground"][class*="text-background"]')
  ]
}

/** 主按钮的图标色按其实际计算背景选择黑/白，不依赖已透明化的 background token。 */
function fixSendButton() {
  if (!settings.fixSend || !lastBg?.dataUrl) return true
  const btns = primaryActionButtons()
  btns.forEach(button => {
    const background = parseCssRgb(getComputedStyle(button).backgroundColor) || currentTheme.fg
    button.style.setProperty('color', contrastColor(background), 'important')
  })
  return btns.length > 0
}

function clearSendButtonFix() {
  primaryActionButtons().forEach(button => {
    button.style.removeProperty('color')
  })
}

/** Tooltip 的可见色块是 content 内层 span；直接修它，外层只负责定位。 */
let tooltipObs = null
let tooltipFixed = new WeakSet() // 已修复的节点跳过；applyStyles 时重置（主题/参数可能变了）

function tooltipElements() {
  return [...new Set(document.querySelectorAll('[data-slot="tooltip-content"], [role="tooltip"]'))]
}

function fixTooltips() {
  if (!settings.fixTooltip || !lastBg?.dataUrl) return
  const bgc = rgba(currentTheme.fg, 1)
  const fgc = contrastColor(currentTheme.fg)
  tooltipElements().forEach(tooltip => {
    if (tooltipFixed.has(tooltip)) return
    tooltipFixed.add(tooltip)
    const chip = tooltip.firstElementChild || tooltip
    tooltip.style.setProperty('color', fgc, 'important')
    chip.style.setProperty('background-color', bgc, 'important')
    chip.style.setProperty('color', fgc, 'important')
    chip.querySelectorAll('*').forEach(child => {
      child.style.setProperty('color', fgc, 'important')
    })
  })
}

function clearTooltipFix() {
  tooltipFixed = new WeakSet()
  tooltipElements().forEach(tooltip => {
    const chip = tooltip.firstElementChild || tooltip
    const coloredElements = [tooltip, chip, ...chip.querySelectorAll('*')]
    coloredElements.forEach(element => {
      element.style.removeProperty('color')
    })
    chip.style.removeProperty('background-color')
    // 清理 v2.0 旧实现留在 tooltip 外壳上的盒模型样式。
    const legacyBoxProperties = ['background-color', 'border-radius', 'padding', 'border', 'box-shadow']
    legacyBoxProperties.forEach(property => {
      tooltip.style.removeProperty(property)
    })
  })
}

/**
 * DOM 修复入口：聊天流式输出/打字会高频触发 childList 变动，
 * 120ms 合并成一次；顺带重放发送按钮修复（React 重渲染会冲掉内联 color）。
 */
let domFixTimer = null

function queueDomFixes() {
  if (domFixTimer) return
  domFixTimer = setTimeout(() => {
    domFixTimer = null
    fixTooltips()
    fixSendButton()
  }, 120)
}

function watchTooltips() {
  if (tooltipObs) {
    queueDomFixes()
    return
  }
  fixTooltips()
  fixSendButton()
  tooltipObs = new MutationObserver(queueDomFixes)
  tooltipObs.observe(document.body, { childList: true, subtree: true })
}

// ── 主题切换监听：重新解析主题色并重放样式 ──
let themeObs = null

function watchTheme() {
  if (themeObs) return
  readTheme()
  themeObs = new MutationObserver(() => {
    readTheme()
    applyStyles(lastColors, lastBg, currentTheme)
  })
  themeObs.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'style', 'data-hermes-mode']
  })
}

// ── 面板 UI ─────────────────────────────────────────────────────────────────

function TunerPane() {
  const [colors, setColors] = useState(loadColors)
  const [bg, setBg] = useState(loadBg)
  const [s, setS] = useState(loadSettings)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const saveColors = next => {
    setColors(next)
    scheduleApply(next, bg)
    schedulePersist('colors', next)
  }

  const saveBg = next => {
    setBg(next)
    scheduleApply(colors, next)
    schedulePersist('bg', bgParams(next)) // 图片在 bgImage，拖滑杆只写小参数
  }

  const saveSettings = next => {
    setS(next)
    settings = next
    try {
      pluginCtx.storage.set('settings', next)
    } catch {
      /* 忽略写入失败 */
    }
    if (next.fixSend) fixSendButton()
    else clearSendButtonFix()
    if (next.fixTooltip) fixTooltips()
    else clearTooltipFix()
  }

  const resetOne = key => {
    const next = { ...colors }
    delete next[key]
    setColors(next)
    applyStyles(next, bg, currentTheme)
    pluginCtx.storage.set('colors', next)
  }

  const resetAll = () => {
    setColors({})
    applyStyles({}, bg, currentTheme)
    pluginCtx.storage.remove('colors')
  }

  const removeBg = () => {
    setBg(null)
    applyStyles(colors, null, currentTheme)
    pluginCtx.storage.remove('bg')
    pluginCtx.storage.remove('bgImage')
  }

  const onPickImage = async e => {
    const file = e.target.files && e.target.files[0]
    if (!file) return
    setBusy(true)
    setErr('')
    try {
      const { dataUrl, avgHex } = await compressImage(file)
      // 遮罩默认色：浅色模式提亮、深色模式压暗（保证文字可读）
      const maskColor = currentTheme.isDark ? darken(avgHex, 0.7) : lighten(avgHex, 0.75)
      const next = {
        dataUrl,
        opacity: num(bg?.opacity, 75),
        mask: num(bg?.mask, 45),
        blur: num(bg?.blur, 6),
        blurAll: num(bg?.blurAll, 0),
        spread: num(bg?.spread, 70),
        feather: num(bg?.feather, 16),
        maskColor,
        v: BG_VERSION
      }
      setBg(next)
      applyStyles(colors, next, currentTheme)
      try {
        pluginCtx.storage.set('bgImage', dataUrl) // 大图只在此刻写一次
        pluginCtx.storage.set('bg', bgParams(next))
      } catch {
        setErr('图片太大，存不进插件存储；试试分辨率小一点的图')
      }
    } catch {
      setErr('图片处理失败，换一张试试')
    }
    setBusy(false)
    e.target.value = ''
  }

  const row = (label, value, onChange, extra) =>
    jsxs('div', {
      className: 'flex items-center gap-2 text-xs',
      children: [
        jsx('span', { className: 'w-14 shrink-0 text-(--ui-text-tertiary)', children: label }),
        jsx('input', {
          type: 'range',
          min: extra?.min ?? 0,
          max: extra?.max ?? 100,
          value,
          onChange,
          'aria-label': label,
          className: 'min-w-0 flex-1'
        })
      ]
    })

  return jsxs('div', {
    className: 'flex h-full flex-col gap-2 overflow-y-auto p-3 text-sm select-none',
    children: [
      jsx('div', {
        className: 'text-xs text-(--ui-text-tertiary)',
        children: 'Theme Tuner — 选色/调参即生效并自动保存。深浅色模式均可用。'
      }),

      // ── 背景图片区块 ──
      jsxs('div', {
        className: 'flex flex-col gap-2 rounded-lg border border-(--ui-stroke-secondary) bg-(--ui-bg-card) p-2',
        children: [
          jsx('div', { className: 'font-medium', children: '聊天区背景图片' }),
          bg && bg.dataUrl
            ? jsxs('div', {
                className: 'flex flex-col gap-1.5',
                children: [
                  jsx('div', {
                    className: 'text-xs text-(--ui-text-tertiary)',
                    children: `图片已加载 ${Math.round((bg.dataUrl.length * 3) / 4 / 1024)} KB`
                  }),
                  row('图片', num(bg.opacity, 75), e => saveBg({ ...bg, opacity: Number(e.target.value) }), { min: 10, max: 100 }),
                  row('铺开', num(bg.spread, 70), e => saveBg({ ...bg, spread: Number(e.target.value) }), { min: 10, max: 120 }),
                  row('羽化', num(bg.feather, 16), e => saveBg({ ...bg, feather: Number(e.target.value) }), { max: 20 }),
                  row('模糊', num(bg.blur, 6), e => saveBg({ ...bg, blur: Number(e.target.value) }), { max: 12 }),
                  row('整图模糊', num(bg.blurAll, 0), e => saveBg({ ...bg, blurAll: Number(e.target.value) }), { max: 12 }),
                  jsxs('div', {
                    className: 'flex items-center gap-2 text-xs',
                    children: [
                      jsx('span', { className: 'w-14 shrink-0 text-(--ui-text-tertiary)', children: '遮罩' }),
                      jsx('input', {
                        type: 'range',
                        min: 0,
                        max: 95,
                        value: num(bg.mask, 45),
                        onChange: e => saveBg({ ...bg, mask: Number(e.target.value) }),
                        'aria-label': '遮罩强度',
                        className: 'min-w-0 flex-1'
                      }),
                      jsx('input', {
                        type: 'color',
                        value: isHex(bg.maskColor) ? bg.maskColor : '#f6f6f8',
                        onChange: e => saveBg({ ...bg, maskColor: e.target.value }),
                        title: '遮罩颜色（选图时自动取图片主色）',
                        'aria-label': '遮罩颜色',
                        className: 'h-6 w-8 shrink-0 cursor-pointer rounded border border-(--ui-stroke-secondary) bg-transparent p-0.5'
                      }),
                      jsx('button', {
                        type: 'button',
                        onClick: removeBg,
                        className: 'shrink-0 rounded px-1.5 py-1 text-xs text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground',
                        children: '移除'
                      })
                    ]
                  })
                ]
              })
            : jsxs('div', {
                className: 'flex flex-col gap-1.5',
                children: [
                  jsxs('label', {
                    className: 'inline-flex cursor-pointer items-center justify-center rounded-lg border border-(--ui-stroke-secondary) px-2 py-1.5 text-xs text-(--ui-text-secondary) hover:bg-(--chrome-action-hover) hover:text-foreground',
                    children: [
                      busy ? '处理中…' : '选择图片…',
                      jsx('input', { type: 'file', accept: 'image/*', className: 'hidden', onChange: onPickImage })
                    ]
                  }),
                  err
                    ? jsx('div', { className: 'text-xs text-(--ui-text-error,#c44040)', children: err })
                    : null
                ].filter(Boolean)
              })
        ]
      }),

      // ── 兼容修复开关 ──
      jsxs('div', {
        className: 'flex flex-col gap-1.5 rounded-lg border border-(--ui-stroke-secondary) bg-(--ui-bg-card) p-2 text-xs',
        children: [
          jsx('div', { className: 'font-medium', children: '兼容修复' }),
          jsxs('label', {
            className: 'flex items-center gap-2',
            children: [
              jsx('input', {
                type: 'checkbox',
                checked: !!s.fixSend,
                onChange: e => saveSettings({ ...s, fixSend: e.target.checked })
              }),
              '发送按钮箭头（浅色+背景图）'
            ]
          }),
          jsxs('label', {
            className: 'flex items-center gap-2',
            children: [
              jsx('input', {
                type: 'checkbox',
                checked: !!s.fixTooltip,
                onChange: e => saveSettings({ ...s, fixTooltip: e.target.checked })
              }),
              'Tooltip 提示气泡'
            ]
          })
        ]
      }),

      // ── 颜色元素列表 ──
      ...ELEMENTS.map(el =>
        jsxs('div', {
          key: el.key,
          className: 'flex items-center gap-2 rounded-lg border border-(--ui-stroke-secondary) bg-(--ui-bg-card) p-2',
          children: [
            jsxs('div', {
              className: 'min-w-0 flex-1',
              children: [
                jsx('div', { className: 'truncate font-medium', children: el.label }),
                jsx('div', { className: 'truncate text-xs text-(--ui-text-tertiary)', children: el.hint })
              ]
            }),
            jsx('input', {
              type: 'color',
              value: isHex(colors[el.key]) ? colors[el.key] : '#b57edc',
              onChange: e => saveColors({ ...colors, [el.key]: e.target.value }),
              'aria-label': el.label,
              className: 'h-7 w-9 shrink-0 cursor-pointer rounded border border-(--ui-stroke-secondary) bg-transparent p-0.5'
            }),
            jsx('button', {
              type: 'button',
              onClick: () => resetOne(el.key),
              title: '还原默认',
              className: 'shrink-0 rounded px-1.5 py-1 text-xs text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground',
              children: '还原'
            })
          ]
        })
      ),

      jsx('button', {
        type: 'button',
        onClick: resetAll,
        className: 'rounded-lg border border-(--ui-stroke-secondary) px-2 py-1.5 text-xs text-(--ui-text-secondary) hover:bg-(--chrome-action-hover) hover:text-foreground',
        children: '全部还原'
      })
    ]
  })
}

export default {
  id: ID,
  name: 'Theme Tuner',
  register(ctx) {
    pluginCtx = ctx
    ensureFirstRun()
    loadSettings()
    readTheme()
    applyStyles(loadColors(), loadBg(), currentTheme)
    // 轮询等待 composer 挂载后修复发送按钮箭头（最多 10s）
    let tries = 0
    const timer = setInterval(() => {
      tries++
      if (fixSendButton() || tries > 20) clearInterval(timer)
    }, 500)
    watchTooltips()
    watchTheme()
    ctx.onDispose(() => {
      clearInterval(timer)
      clearTimeout(persistTimer)
      clearTimeout(domFixTimer)
      domFixTimer = null
      if (rafId) cancelAnimationFrame(rafId)
      rafId = null
      pendingApply = null
      tooltipObs?.disconnect()
      tooltipObs = null
      themeObs?.disconnect()
      themeObs = null
      document.getElementById(STYLE_ID)?.remove()
      document.getElementById(STYLE_STATIC_ID)?.remove()
      clearSendButtonFix()
      clearTooltipFix()
    })
    ctx.register({
      id: 'tuner-pane',
      area: 'panes',
      title: 'Theme Tuner',
      data: { placement: 'right', width: '260px' },
      render: () => jsx(TunerPane, {})
    })
  }
}
