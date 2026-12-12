const COURSE_CODE_BODY = String.raw`[A-Za-z]{1,8}\d[A-Za-z0-9]{1,12}`
const LEADING_COURSE_CODE = new RegExp(
  String.raw`^(?:[\[【［(（]\s*${COURSE_CODE_BODY}\s*[\]】］)）]|[\[【［(（]\s*${COURSE_CODE_BODY}(?=\s|[\u4e00-\u9fff])|${COURSE_CODE_BODY}(?=\s|[\u4e00-\u9fff]))\s*`,
)

export function stripCourseCode(title: string): string {
  const original = title.trim()
  let rest = original
  for (let step = 0; step < 3; step += 1) {
    const next = rest.replace(LEADING_COURSE_CODE, '').trim()
    if (next === rest) break
    rest = next
  }
  return rest.length >= 2 ? rest : original
}

export function titleWithCourseCodeChoice(codedTitle: string, current: string, keep: boolean): string {
  if (!keep) return stripCourseCode(current)
  const source = codedTitle.trim()
  const strippedSource = stripCourseCode(source)
  if (strippedSource === source) return current.trim()
  const prefix = source.slice(0, source.length - strippedSource.length)
  if (current.trim().startsWith(prefix.trim())) return current.trim()
  return `${prefix}${stripCourseCode(current)}`
}
