import type { Locator } from '@playwright/test'
import jsQR from 'jsqr'

export async function qrDestination(image: Locator): Promise<string> {
  const frame = await image.evaluate(async (element: HTMLImageElement) => {
    await element.decode()
    const canvas = document.createElement('canvas')
    canvas.width = element.naturalWidth
    canvas.height = element.naturalHeight
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Nie można odczytać obrazu QR.')
    context.drawImage(element, 0, 0)
    return { width: canvas.width, height: canvas.height, rgba: Array.from(context.getImageData(0, 0, canvas.width, canvas.height).data) }
  })
  const decoded = jsQR(Uint8ClampedArray.from(frame.rgba), frame.width, frame.height)
  if (!decoded) throw new Error('Wyświetlony QR nie daje się odczytać.')
  return decoded.data
}
