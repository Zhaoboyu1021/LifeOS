import { useEffect, useRef, useState } from 'react'

export function FlipClock({ value, label, large = false }: { value: string; label: string; large?: boolean }) {
  return (
    <div className={large ? 'lifeos-flip is-large' : 'lifeos-flip'} role="timer" aria-label={`${label} ${value}`} aria-live="off">
      {value.split('').map((char, index) =>
        char === ':' ? (
          <span key={`sep-${index}`} className="lifeos-flip-sep" aria-hidden="true">
            :
          </span>
        ) : (
          <FlipDigit key={`digit-${index}`} value={char} />
        ),
      )}
    </div>
  )
}

function FlipDigit({ value }: { value: string }) {
  const previous = useRef(value)
  const [from, setFrom] = useState(value)
  const [flipping, setFlipping] = useState(false)

  useEffect(() => {
    if (previous.current === value) return
    setFrom(previous.current)
    previous.current = value
    setFlipping(true)
    const id = window.setTimeout(() => setFlipping(false), 420)
    return () => window.clearTimeout(id)
  }, [value])

  return (
    <span className={flipping ? 'lifeos-flip-digit is-flipping' : 'lifeos-flip-digit'}>
      <span className="lifeos-flip-half lifeos-flip-top">{value}</span>
      <span className="lifeos-flip-half lifeos-flip-bottom">{flipping ? from : value}</span>
      {flipping ? (
        <>
          <span className="lifeos-flip-half lifeos-flip-fold-top">{from}</span>
          <span className="lifeos-flip-half lifeos-flip-fold-bottom">{value}</span>
        </>
      ) : null}
    </span>
  )
}
