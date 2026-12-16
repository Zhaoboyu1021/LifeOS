import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { WelcomePage } from '@/pages/WelcomePage'

describe('身份选择', () => {
  it('选中学生后继续', () => {
    const onContinue = vi.fn()
    render(<WelcomePage pending={false} error={null} onContinue={onContinue} />)
    fireEvent.click(screen.getByRole('radio', { name: /学生/ }))
    fireEvent.click(screen.getByRole('button', { name: '继续' }))
    expect(onContinue).toHaveBeenCalledWith('student')
  })

  it('选中工作后继续', () => {
    const onContinue = vi.fn()
    render(<WelcomePage pending={false} error={null} onContinue={onContinue} />)
    fireEvent.click(screen.getByRole('radio', { name: /^工作/ }))
    fireEvent.click(screen.getByRole('button', { name: '继续' }))
    expect(onContinue).toHaveBeenCalledWith('professional')
    expect(screen.queryByText('社会人士')).toBeNull()
  })
})
