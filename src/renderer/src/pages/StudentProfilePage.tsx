import { useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import type { Interest, Profile } from '@/types'

const categories = ['学科竞赛', '科研前沿', '实习招聘', '学术讲座']

type StudentProfilePageProps = {
  profile: Profile
  pending: boolean
  error: string | null
  onSubmit: (body: Record<string, unknown>) => void
  onBack: () => void
}

function valuesOf(profile: Profile, kind: Interest['kind']) {
  return profile.interests
    .filter((item) => item.kind === kind)
    .map((item) => item.value)
    .join('、')
}

function splitValues(raw: string, kind: Interest['kind']): Interest[] {
  return raw
    .split(/[、,，]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((value) => ({ kind, value, origin: 'explicit' as const }))
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
}) {
  const id = label
  return (
    <label className="block" htmlFor={id}>
      <span className="mb-1 block text-[12px] text-muted-foreground">{label}</span>
      <input
        id={id}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-full rounded-md border border-border bg-card px-2 text-[13px] outline-none focus:border-primary"
      />
    </label>
  )
}

export function StudentProfilePage({ profile, pending, error, onSubmit, onBack }: StudentProfilePageProps) {
  const [nickname, setNickname] = useState(profile.nickname ?? '')
  const [school, setSchool] = useState(profile.school ?? '')
  const [major, setMajor] = useState(profile.major ?? '')
  const [gradeLevel, setGradeLevel] = useState(profile.grade_level ?? '')
  const [educationStage, setEducationStage] = useState(profile.education_stage ?? '')
  const [domains, setDomains] = useState(valuesOf(profile, 'domain'))
  const [technologies, setTechnologies] = useState(valuesOf(profile, 'technology'))
  const [research, setResearch] = useState(valuesOf(profile, 'research'))
  const [competitions, setCompetitions] = useState(valuesOf(profile, 'competition'))
  const [internship, setInternship] = useState(profile.internship_direction ?? '')
  const [furtherStudy, setFurtherStudy] = useState(profile.further_study_goal ?? '')
  const [reminderTime, setReminderTime] = useState(profile.reminder_preferences.time ?? '')
  const [selectedCategories, setSelectedCategories] = useState<string[]>(profile.push_preferences.categories ?? [])

  function toggleCategory(category: string) {
    setSelectedCategories((current) =>
      current.includes(category) ? current.filter((item) => item !== category) : [...current, category],
    )
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    onSubmit({
      nickname,
      school,
      major,
      grade_level: gradeLevel,
      education_stage: educationStage,
      internship_direction: internship,
      further_study_goal: furtherStudy,
      push_preferences: { categories: selectedCategories },
      reminder_preferences: reminderTime ? { time: reminderTime } : {},
      interests: [
        ...splitValues(domains, 'domain'),
        ...splitValues(technologies, 'technology'),
        ...splitValues(research, 'research'),
        ...splitValues(competitions, 'competition'),
      ],
      complete: true,
    })
  }

  return (
    <main className="h-full overflow-auto px-6 py-8">
      <form onSubmit={submit} className="mx-auto max-w-[760px] rounded-2xl bg-card px-8 py-8">
        <h1 className="text-[28px] leading-9 font-semibold tracking-tight">学生画像</h1>
        <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
          这些字段都可以留空。保存后会写入本机数据库，下次启动直接进入工作台。
        </p>

        <section className="mt-8">
          <h2 className="text-sm font-medium">基本信息</h2>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Field label="昵称" value={nickname} onChange={setNickname} />
            <Field label="学校" value={school} onChange={setSchool} />
            <Field label="专业" value={major} onChange={setMajor} />
            <Field label="年级" value={gradeLevel} onChange={setGradeLevel} />
            <label className="block">
              <span className="mb-1 block text-[12px] text-muted-foreground">学历阶段</span>
              <select
                aria-label="学历阶段"
                value={educationStage}
                onChange={(event) => setEducationStage(event.target.value)}
                className="h-8 w-full rounded-md border border-border bg-card px-2 text-[13px]"
              >
                <option value="">暂不填写</option>
                <option>本科</option>
                <option>硕士</option>
                <option>博士</option>
                <option>其他</option>
              </select>
            </label>
          </div>
        </section>

        <section className="mt-8">
          <h2 className="text-sm font-medium">兴趣与方向</h2>
          <div className="mt-3 grid gap-3">
            <Field label="兴趣领域" value={domains} onChange={setDomains} placeholder="用顿号分隔，例如人工智能、设计" />
            <Field label="技术方向" value={technologies} onChange={setTechnologies} placeholder="用顿号分隔" />
            <Field label="科研兴趣" value={research} onChange={setResearch} placeholder="用顿号分隔" />
            <Field label="感兴趣的竞赛类别" value={competitions} onChange={setCompetitions} placeholder="用顿号分隔" />
            <Field label="实习与就业方向" value={internship} onChange={setInternship} />
            <Field label="升学目标" value={furtherStudy} onChange={setFurtherStudy} />
          </div>
        </section>

        <section className="mt-8">
          <h2 className="text-sm font-medium">推送与提醒</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {categories.map((category) => {
              const checked = selectedCategories.includes(category)
              return (
                <label key={category} className="inline-flex h-8 items-center gap-2 rounded-md border border-border px-3 text-[13px]">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleCategory(category)}
                  />
                  {category}
                </label>
              )
            })}
          </div>
          <label className="mt-3 block max-w-[220px]">
            <span className="mb-1 block text-[12px] text-muted-foreground">提醒时间偏好</span>
            <input
              aria-label="提醒时间偏好"
              type="time"
              value={reminderTime}
              onChange={(event) => setReminderTime(event.target.value)}
              className="h-8 w-full rounded-md border border-border bg-card px-2 text-[13px]"
            />
          </label>
        </section>

        {error ? <p className="mt-4 text-[13px] text-destructive">{error}</p> : null}
        <div className="mt-8 flex gap-2">
          <Button type="submit" disabled={pending}>
            {pending ? '正在保存' : '保存并进入'}
          </Button>
          <Button type="button" variant="ghost" disabled={pending} onClick={onBack}>
            返回重选
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() =>
              onSubmit({
                nickname: '',
                school: '',
                major: '',
                grade_level: '',
                education_stage: '',
                internship_direction: '',
                further_study_goal: '',
                push_preferences: {},
                reminder_preferences: {},
                interests: [],
                complete: true,
              })
            }
          >
            跳过并进入
          </Button>
        </div>
      </form>
    </main>
  )
}
