// 测试入口钩子：注册 ESM loader，把 react / react/jsx-runtime 映射到测试 shim。
// 用法：node --import ./tests/hooks.mjs --test tests/
import { register } from 'node:module'

register('./loader.mjs', import.meta.url)
