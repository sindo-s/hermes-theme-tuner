// theme-tuner 注册 / 样式注入 / 存储迁移 / 兼容修复 / 卸载清理测试。
// DOM 用 jsdom；react 用 ./react-shim.mjs（经 ./loader.mjs 映射）。
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'

const DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='

let dom
let plugin

/** Map 版插件存储，与 Hermes ctx.storage 同形。 */
function makeStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    get: (key, fallback) => (map.has(key) ? map.get(key) : fallback),
    set: (key, value) => void map.set(key, value),
    remove: key => void map.delete(key),
    dump: () => Object.fromEntries(map)
  }
}

function makeCtx(storage) {
  const disposers = []
  const registrations = []
  return {
    storage,
    onDispose: fn => disposers.push(fn),
    register: def => registrations.push(def),
    dispose: () => disposers.forEach(fn => fn()),
    registrations
  }
}

function freshDocument() {
  dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', {
    pretendToBeVisual: true
  })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.getComputedStyle = dom.window.getComputedStyle
  globalThis.MutationObserver = dom.window.MutationObserver
  globalThis.requestAnimationFrame = cb => setTimeout(cb, 0)
  globalThis.cancelAnimationFrame = id => clearTimeout(id)
}

before(async () => {
  freshDocument()
  plugin = (await import('../plugin.js')).default
})

after(() => {
  dom?.window.close()
})

test('注册：注入两个 style 标签、注册右侧面板、写首运颜色', () => {
  const ctx = makeCtx(makeStorage())
  plugin.register(ctx)

  assert.ok(document.getElementById('theme-tuner-style'))
  assert.ok(document.getElementById('theme-tuner-style-bg'))
  assert.equal(ctx.registrations.length, 1)
  assert.equal(ctx.registrations[0].id, 'tuner-pane')
  assert.equal(ctx.registrations[0].area, 'panes')
  assert.deepEqual(ctx.storage.dump().colors, { '--dt-user-bubble': '#dfd5f2' })

  ctx.dispose()
})

test('面板渲染冒烟：render 返回 vnode 树', () => {
  const ctx = makeCtx(makeStorage())
  plugin.register(ctx)
  const tree = ctx.registrations[0].render()
  assert.ok(tree && typeof tree === 'object')
  ctx.dispose()
})

test('颜色覆盖：只作用于浅色模式，非法值被过滤', () => {
  const ctx = makeCtx(makeStorage({
    colors: { '--dt-user-bubble': '#aabbcc', '--dt-border': 'not-a-color' }
  }))
  plugin.register(ctx)

  const css = document.getElementById('theme-tuner-style').textContent
  assert.match(css, /:root:not\(\.dark\)/)
  assert.match(css, /--dt-user-bubble: #aabbcc !important/)
  assert.doesNotMatch(css, /not-a-color/)

  ctx.dispose()
})

test('背景图：静态样式挂 body::before，旧版存储迁移为 bgImage/bg 拆分', () => {
  // ≤2.1 旧格式：dataUrl 与参数同存于 bg，且 spread/mask 是旧语义
  const storage = makeStorage({
    bg: { dataUrl: DATA_URL, spread: 20, mask: 75, opacity: 80 }
  })
  const ctx = makeCtx(storage)
  plugin.register(ctx)

  const staticCss = document.getElementById('theme-tuner-style-bg').textContent
  assert.match(staticCss, new RegExp(`background-image: url\\("${DATA_URL}"\\)`))

  const saved = storage.dump()
  assert.equal(saved.bgImage, DATA_URL)
  assert.equal(saved.bg.dataUrl, undefined, 'bg 参数里不应再带 dataURL')
  assert.equal(saved.bg.spread, 65, '旧 spread=20 应迁移为新语义 65')
  assert.equal(saved.bg.mask, 45, '旧 mask=75 应降到 45')
  assert.equal(saved.bg.opacity, 80, '新版合法值原样保留')
  assert.equal(saved.bg.v, 2)

  ctx.dispose()
})

test('v2 存储：合法的小 spread 不再被误迁移', () => {
  const storage = makeStorage({
    bgImage: DATA_URL,
    bg: { v: 2, spread: 20, mask: 60 }
  })
  const ctx = makeCtx(storage)
  plugin.register(ctx)

  const saved = storage.dump()
  assert.equal(saved.bg.spread, 20)
  assert.equal(saved.bg.mask, 60)

  ctx.dispose()
})

test('tooltip 修复：内层色块背景=前景色、文字=对比色，且不重复修复', () => {
  document.body.innerHTML =
    '<div data-slot="tooltip-content"><span><b>tip</b></span></div>'
  const ctx = makeCtx(makeStorage({ bgImage: DATA_URL, bg: { v: 2 } }))
  plugin.register(ctx)

  const tooltip = document.querySelector('[data-slot="tooltip-content"]')
  const chip = tooltip.firstElementChild
  // 不绑死具体序列化格式（jsdom 会规范化 rgba），验「有值 + important」
  assert.ok(chip.style.getPropertyValue('background-color'))
  assert.equal(chip.style.getPropertyPriority('background-color'), 'important')
  assert.ok(chip.style.getPropertyValue('color'))
  assert.equal(chip.style.getPropertyPriority('color'), 'important')
  assert.ok(chip.querySelector('b').style.getPropertyValue('color'))

  ctx.dispose()
  // 卸载后修复样式应被清掉
  assert.equal(chip.style.getPropertyValue('background-color'), '')
  assert.equal(chip.style.getPropertyValue('color'), '')
})

test('卸载清理：style 标签移除、不残留注入内容', () => {
  const ctx = makeCtx(makeStorage({ bgImage: DATA_URL, bg: { v: 2 } }))
  plugin.register(ctx)
  assert.ok(document.getElementById('theme-tuner-style'))

  ctx.dispose()
  assert.equal(document.getElementById('theme-tuner-style'), null)
  assert.equal(document.getElementById('theme-tuner-style-bg'), null)
})
