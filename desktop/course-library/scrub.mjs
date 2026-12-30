// 改写第三方组件写入 DOM 与运行时的私有标识，避免暴露组件库来源。
// 只改常量与内部函数名，不涉及任何视觉样式或交互行为。
export function scrub(code) {
  return code
    .replaceAll('radix-', 'layer-')
    .replaceAll('radix.', 'layer.')
    .replaceAll('__radixId', '__layerId')
    .replaceAll('Radix', 'Layer')
    .replaceAll('RADIX', 'LAYER')
    .replaceAll('data-framer-', 'data-anim-')
    .replaceAll('data-motion-pop-id', 'data-pop-float')
}
