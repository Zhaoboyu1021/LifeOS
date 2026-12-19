import { describe, expect, it } from 'vitest'

import { adaptTextColor, applyTextStyle, themeTextColor } from '@/lib/text-style'

describe('字体颜色跟随主题', () => {
  it('深色用浅色字，浅色用深色字', () => {
    expect(themeTextColor(true)).toBe('#f5f5f7')
    expect(themeTextColor(false)).toBe('#1d1d1f')
  })

  it('选过的深色在深色模式里会调亮，浅色在浅色模式里会调暗', () => {
    expect(adaptTextColor('#112233', false)).toBe('#112233')
    expect(adaptTextColor('#112233', true)).not.toBe('#112233')
    expect(adaptTextColor('#f5f5f7', true)).toBe('#f5f5f7')
    expect(adaptTextColor('#f5f5f7', false)).not.toBe('#f5f5f7')
    const darkBlue = adaptTextColor('#112233', true)
    expect(darkBlue).not.toBe('#112233')
    expect(adaptTextColor(darkBlue, true)).toBe(darkBlue)
  })

  it('没有单独选颜色时，降低不透明度仍按当前主题上色', () => {
    document.documentElement.style.removeProperty('--foreground')
    applyTextStyle(null, 80, true)
    expect(document.documentElement.style.getPropertyValue('--foreground')).toBe('rgba(245, 245, 247, 0.8)')
    applyTextStyle(null, 80, false)
    expect(document.documentElement.style.getPropertyValue('--foreground')).toBe('rgba(29, 29, 31, 0.8)')
    applyTextStyle(null, 100, true)
    expect(document.documentElement.style.getPropertyValue('--foreground')).toBe('')
  })
})
