// ESM resolve hook：插件运行时由 Hermes 提供 react，测试环境用最小 shim 代替。
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react' || specifier === 'react/jsx-runtime') {
    return { url: new URL('./react-shim.mjs', import.meta.url).href, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}
