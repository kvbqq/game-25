import { useEffect, useRef, useState } from 'react'

type Turnstile = {
  render: (element: HTMLElement, options: {
    sitekey: string
    callback: (token: string) => void
    'expired-callback': () => void
    'error-callback': () => void
  }) => string
  remove: (id: string) => void
}

const siteKey: string | undefined = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim()
export const captchaEnabled = Boolean(siteKey)
let loadingTurnstile: Promise<Turnstile> | undefined

function loadTurnstile(): Promise<Turnstile> {
  loadingTurnstile ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.onload = () => {
      const { turnstile } = window as Window & { turnstile?: Turnstile }
      if (turnstile) resolve(turnstile)
      else reject(new Error('Turnstile'))
    }
    script.onerror = () => reject(new Error('Turnstile'))
    document.head.append(script)
  }).catch((error: unknown) => {
    loadingTurnstile = undefined
    throw error
  })
  return loadingTurnstile
}

export function Captcha({ onToken }: { onToken: (token: string | undefined) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const element = host.current
    if (!element || !siteKey) return
    let active = true
    let cleanup = () => {}

    function showFailure() {
      if (!active) return
      onToken(undefined)
      setFailed(true)
    }

    void loadTurnstile().then((turnstile) => {
      if (!active) return
      const id = turnstile.render(element, {
        sitekey: siteKey,
        callback: onToken,
        'expired-callback': () => onToken(undefined),
        'error-callback': showFailure,
      })
      cleanup = () => turnstile.remove(id)
    }).catch(showFailure)

    return () => {
      active = false
      cleanup()
    }
  }, [onToken, attempt])

  if (!siteKey) return null
  return (
    <div>
      <div ref={host} />
      {failed && (
        <button className="button button--secondary" type="button" onClick={() => { setFailed(false); setAttempt((value) => value + 1) }}>
          Ponów weryfikację bezpieczeństwa
        </button>
      )}
    </div>
  )
}
