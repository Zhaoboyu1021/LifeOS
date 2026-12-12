import { matchingTags, tagCatalog } from '@/lib/tags'

export function TagSuggestions({ query, onPick }: { query: string; onPick: (value: string) => void }) {
  const trimmed = query.trim()
  if (!trimmed) return null
  const matches = matchingTags(trimmed).slice(0, 8)
  const custom = !tagCatalog.includes(trimmed)
  if (matches.length === 0 && !custom) return null
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {matches.map((tag) => (
        <button
          key={tag}
          type="button"
          onClick={() => onPick(tag)}
          className="h-7 rounded-full bg-muted px-3 text-[12px]"
        >
          {tag}
        </button>
      ))}
      {custom ? (
        <button type="button" onClick={() => onPick(trimmed)} className="h-7 rounded-full bg-muted px-3 text-[12px]">
          添加「{trimmed}」
        </button>
      ) : null}
    </div>
  )
}
