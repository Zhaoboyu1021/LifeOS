import type { InfoCategory } from '@/types'

export const categoryLabels: Record<InfoCategory, string> = {
  competition: '学科竞赛',
  research: '科研前沿',
  internship: '实习招聘',
  lecture: '学术讲座',
  summer_school: '暑期学校',
  exchange: '海外交流',
  campus: '校园通知',
  scholarship: '奖学金',
  postgraduate: '升学考研',
  conference: '学术会议',
  career: '职业发展',
  language: '语言考试',
  club: '校园活动',
  policy: '政策通知',
  opensource: '开源项目',
  custom: '自定义',
}

export const tagCatalog = [
  '人工智能',
  '机器学习',
  '深度学习',
  '计算机视觉',
  '自然语言处理',
  '数学建模',
  '程序设计',
  '算法',
  '数据科学',
  '网络安全',
  '软件工程',
  '前端',
  '后端',
  '论文',
  '实习',
  '就业',
  '考研',
  '保研',
  '雅思',
  '托福',
  ...Object.values(categoryLabels).filter((label) => label !== '自定义'),
]

export function matchingTags(query: string) {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return []
  return tagCatalog.filter((tag) => tag.toLocaleLowerCase().includes(needle))
}
