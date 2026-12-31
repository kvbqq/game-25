import { expect, test } from '@playwright/test'
import { appConfig } from '../src/config/app'
import { registrationQrImage } from '../src/ui/RegistrationQr'
import { qrDestination } from './qr'

test('strona startowa udostępnia trzy widoki i pozwala przejść do panelu', async ({ page }) => {
  await page.goto('/')

  await expect(page).toHaveTitle(appConfig.name)
  await expect(page.locator('html')).toHaveAttribute('lang', 'pl')
  const views = page.getByRole('navigation', { name: 'Widoki turnieju' })
  await expect(views.getByRole('link')).toHaveCount(3)
  await expect(views.getByRole('link', { name: /Widok uczestnika/ })).toHaveAttribute('href', '/play')
  await expect(views.getByRole('link', { name: /Ekran publiczny/ })).toHaveAttribute('href', '/display')
  await views.getByRole('link', { name: /Panel administratora/ }).click()
  await expect(page).toHaveURL('/admin')
  await expect(page.getByRole('heading', { name: 'Panel administratora' })).toBeVisible()
})

test('panel na laptopie informuje o braku konfiguracji po odświeżeniu', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/admin')
  await page.reload()

  await expect(page.getByRole('heading', { name: 'Panel administratora' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Skonfiguruj adres projektu')
  await expect(page.getByRole('table')).toHaveCount(0)
})

test('widok uczestnika mieści się na wąskim telefonie', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/play')

  await expect(page.getByRole('heading', { name: 'Widok uczestnika' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Skonfiguruj adres projektu')
  await expect(page.getByRole('button', { name: 'Dołącz do gry' })).toHaveCount(0)
  expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBe(320)
})

test('ekran TV bez konfiguracji nie pokazuje nieprawdziwej poczekalni ani QR', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/display')

  await expect(page.getByText(appConfig.name, { exact: true })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Skonfiguruj adres projektu')
  await expect(page.getByRole('img', { name: 'Kod QR do rejestracji' })).toHaveCount(0)
  expect(await page.locator('html').evaluate((element) => element.scrollHeight)).toBe(1080)
})

test('nieznany adres pozwala wrócić do wyboru widoku', async ({ page }) => {
  await page.goto('/nieznany-adres')

  await expect(page.getByRole('heading', { name: 'Nie znaleziono widoku' })).toBeVisible()
  await page.getByRole('link', { name: 'Wróć do wyboru widoku' }).click()
  await expect(page).toHaveURL('/')
})

test('rzeczywisty obraz QR koduje wskazany adres i kod pokoju', async ({ page }) => {
  const destination = 'http://192.0.2.10:5173/play?room=012345'
  const png = await registrationQrImage(destination)
  await page.setContent(`<img alt="QR" src="${png}">`)

  expect(await qrDestination(page.getByRole('img', { name: 'QR' }))).toBe(destination)
})
