import { Button } from '@/components/ui/button'

type ProfessionalPageProps = {
  pending: boolean
  error: string | null
  onBack: () => void
}

export function ProfessionalPage({ pending, error, onBack }: ProfessionalPageProps) {
  return (
    <main className="grid h-full place-items-center bg-background px-6">
      <section className="w-full max-w-[520px] rounded-2xl bg-card px-10 py-12">
        <h1 className="text-[28px] leading-9 font-semibold tracking-tight">社会人士端稍后开放</h1>
        <p className="mt-4 text-[14px] leading-7 text-muted-foreground">
          第一版先完成学生的画像、今日概览和本地数据保存。职场日程、项目和邮件还没有实现。你可以返回，重新选择学生身份。
        </p>
        {error ? <p className="mt-4 text-[13px] text-destructive">{error}</p> : null}
        <Button className="mt-8" variant="outline" disabled={pending} onClick={onBack}>
          {pending ? '正在返回' : '返回重选'}
        </Button>
      </section>
    </main>
  )
}
