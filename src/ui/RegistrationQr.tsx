import { useEffect, useState } from 'react'
import { toDataURL } from 'qrcode'

export function registrationQrImage(link: string): Promise<string> {
  return toDataURL(link, { width: 336, margin: 4, errorCorrectionLevel: 'M' })
}

export function RegistrationQr({ link, roomCode }: { link: string; roomCode?: string }) {
  const [image, setImage] = useState<string>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    void registrationQrImage(link).then((source) => {
      if (active) setImage(source)
    }).catch(() => {
      if (active) setFailed(true)
    })
    return () => { active = false }
  }, [link])

  return (
    <section className="panel display-join" aria-labelledby="qr-heading">
      <h2 id="qr-heading">Dołącz do gry</h2>
      <p>Zeskanuj QR i wpisz imię lub pseudonim.</p>
      {image && <a href={link}><img height={336} width={336} src={image} alt="Kod QR do rejestracji" /></a>}
      {roomCode && <p>Kod pokoju <strong className="room-code">{roomCode}</strong></p>}
      {failed && <p role="status">Użyj kodu pokoju, aby dołączyć.</p>}
    </section>
  )
}
