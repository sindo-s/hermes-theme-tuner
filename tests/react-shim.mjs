// 最小 React shim：jsx/jsxs 只返回 vnode 对象，useState 返回初值 + 空 setter。
// 面板渲染测试只做结构冒烟，不验证交互状态流转。
export const Fragment = Symbol.for('react.fragment')

export const jsx = (type, props) => ({ type, props: props ?? {} })
export const jsxs = jsx

export const useState = init => [typeof init === 'function' ? init() : init, () => {}]
