import { Button } from '@/components/ui/button'

export function LoadingBlock({ label }: { label: string }) {
  return (
    <div className="grid h-full place-items-center" role="status">
      <p className="text-[13px] text-muted-foreground">{label}</p>
    </div>
  )
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="grid h-full place-items-center px-6" role="alert">
      <div className="max-w-sm text-center">
        <p className="text-sm">{message}</p>
        {onRetry ? (
          <Button className="mt-4" variant="outline" onClick={onRetry}>
            重试
          </Button>
        ) : null}
      </div>
    </div>
  )
}
