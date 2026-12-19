import { Star } from 'lucide-react'

import { cn } from '@/lib/utils'

type FavoriteStarProps = {
  favorited: boolean
  disabled?: boolean
  onToggle: () => void
}

export function FavoriteStar({ favorited, disabled, onToggle }: FavoriteStarProps) {
  return (
    <button
      type="button"
      aria-label={favorited ? '取消收藏' : '收藏'}
      aria-pressed={favorited}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors disabled:pointer-events-none disabled:opacity-40',
        favorited ? 'text-[#f5b400] hover:bg-muted' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      <Star size={18} fill={favorited ? 'currentColor' : 'none'} strokeWidth={favorited ? 1.5 : 2} aria-hidden />
    </button>
  )
}
