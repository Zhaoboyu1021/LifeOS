import { Briefcase, GraduationCap } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { IdentityType } from '@/types'

type WelcomePageProps = {
  pending: boolean
  error: string | null
  onContinue: (identity: IdentityType) => void
}

const choices: { id: IdentityType; label: string; detail: string; icon: typeof GraduationCap }[] = [
  { id: 'student', label: '学生', detail: '填写画像后进入工作台', icon: GraduationCap },
  { id: 'professional', label: '社会人士', detail: '查看后续开放说明', icon: Briefcase },
]

export function WelcomePage({ pending, error, onContinue }: WelcomePageProps) {
  const [selected, setSelected] = useState<IdentityType | null>(null)

  return (
    <main className="grid h-full place-items-center bg-background px-6">
      <section className="w-full max-w-[520px]">
        <h1 className="text-center text-[34px] leading-10 font-semibold">选择你的身份</h1>
        <p className="mx-auto mt-3 max-w-md text-center text-[13px] leading-6 text-muted-foreground">
          学生会进入画像设置。社会人士可以查看说明并返回重选。第一版的工作台只对学生开放。
        </p>
        <div className="mt-10 grid grid-cols-2 gap-3" role="radiogroup" aria-label="身份">
          {choices.map((choice) => {
            const Icon = choice.icon
            const active = selected === choice.id
            return (
              <button
                key={choice.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setSelected(choice.id)}
                className={cn(
                  'rounded-2xl bg-card px-4 py-6 text-left',
                  active && 'shadow-[0_0_0_2px_var(--primary)]',
                )}
              >
                <Icon aria-hidden="true" className={cn('size-6', active ? 'text-primary' : 'text-muted-foreground')} />
                <span className="mt-4 block text-[15px] font-medium">{choice.label}</span>
                <span className="mt-1 block text-[12px] leading-5 text-muted-foreground">{choice.detail}</span>
              </button>
            )
          })}
        </div>
        {error ? <p className="mt-4 text-center text-[13px] text-destructive">{error}</p> : null}
        <Button
          className="mt-8 h-10 w-full"
          disabled={!selected || pending}
          onClick={() => selected && onContinue(selected)}
        >
          {pending ? '正在保存' : '继续'}
        </Button>
      </section>
    </main>
  )
}
