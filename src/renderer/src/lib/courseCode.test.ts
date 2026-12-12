import { describe, expect, it } from 'vitest'

import { stripCourseCode, titleWithCourseCodeChoice } from '@/lib/courseCode'

describe('课程编号', () => {
  it('去掉标题前面的课程编号，没有编号时保持原样', () => {
    expect(stripCourseCode('[SAI02001]概率统计与随机过程')).toBe('概率统计与随机过程')
    expect(stripCourseCode('[SAI13002A] 模式识别')).toBe('模式识别')
    expect(stripCourseCode('［GEN09005］形势与政策5')).toBe('形势与政策5')
    expect(stripCourseCode('［SAI12006计算机系统导论')).toBe('计算机系统导论')
    expect(stripCourseCode('SAI02001 概率统计与随机过程')).toBe('概率统计与随机过程')
    expect(stripCourseCode('高等数学')).toBe('高等数学')
    expect(stripCourseCode('形势与政策5')).toBe('形势与政策5')
    expect(stripCourseCode('[SAI02001]')).toBe('[SAI02001]')
  })

  it('选择保留时把编号放回原来的位置', () => {
    const coded = '[SAI02001] 模式识别'
    expect(titleWithCourseCodeChoice(coded, '模式识别', false)).toBe('模式识别')
    expect(titleWithCourseCodeChoice(coded, '模式识别', true)).toBe('[SAI02001] 模式识别')
    expect(titleWithCourseCodeChoice(coded, '模式识别补考', true)).toBe('[SAI02001] 模式识别补考')
  })
})