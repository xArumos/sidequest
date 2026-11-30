import { test, expect } from '@playwright/test'
import { mockApi, celeste, hades, other, viewer } from './fixtures/mock-api.js'

// Keyboard-only flows (#81, TC-A11Y-01). Every step uses Tab, Shift+Tab, Enter,
// Space, arrow keys or Escape; nothing is clicked. Each Tab stop must show a visible
// focus indicator, and reaching the target proves focus was not trapped on the way.

// Describes the focused element and whether it shows a focus indicator.
const focusInfo = () => {
  const element = document.activeElement
  const style = getComputedStyle(element)
  const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0
  const name = element.getAttribute('aria-label') || element.closest('label')?.textContent || element.textContent || ''
  return {
    body: element === document.body,
    // A date field's calendar button lives in the browser's own shadow DOM: the field
    // stays the active element but stops matching :focus, and the browser draws that
    // button's focus ring itself, out of reach of page styles.
    browserControl: element.matches('input[type="date"]') && !element.matches(':focus'),
    label: `${element.tagName.toLowerCase()} "${name.trim().slice(0, 40)}"`,
    visible: outline || style.boxShadow !== 'none',
  }
}

// Presses Tab (or Shift+Tab) until `target` has focus, checking every stop.
async function tabTo(page, target, { back = false, max = 80 } = {}) {
  await expect(target).toBeVisible()
  const stops = []
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab')
    const info = await page.evaluate(focusInfo)
    if (!info.body) {
      stops.push(info.label)
      if (!info.browserControl) expect(info.visible, `no visible focus indicator on ${info.label}`).toBe(true)
    }
    if (await target.evaluate(element => element === document.activeElement)) return stops
  }
  throw new Error(`Tab never reached the target. Focus went through: ${stops.join(', ')}`)
}

test('[TC-A11Y-01] signs in with the keyboard only', async ({ page }) => {
  await mockApi(page)
  await page.goto('/login')
  await tabTo(page, page.getByLabel('Username or email'))
  await page.keyboard.type('synthetic_player')
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Password', { exact: true })).toBeFocused()
  await page.keyboard.type('synthetic-password-for-browser-tests')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: viewer.displayName })).toBeVisible()
  const menu = page.getByRole('button', { name: 'Menu', exact: true })
  if (await menu.isVisible()) {
    await tabTo(page, menu)
    await page.keyboard.press('Enter')
  }
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
})

test('[TC-A11Y-01] searches the catalog and opens a game with the keyboard only', async ({ page }) => {
  await mockApi(page)
  await page.goto('/games')
  await tabTo(page, page.getByRole('searchbox'))
  await page.keyboard.type('Underworld')
  await expect(page.getByRole('heading', { name: celeste.title })).toHaveCount(0)
  const result = page.getByRole('article').filter({ has: page.getByRole('heading', { name: hades.title }) })
    .getByRole('link', { name: 'View details' })
  await tabTo(page, result)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`/games/${hades.id}$`))
  await expect(page.getByRole('heading', { level: 1, name: hades.title })).toBeVisible()
})

test('[TC-A11Y-01] rates and reviews a game with the keyboard only', async ({ page }) => {
  await mockApi(page, { signedIn: true })
  await page.goto(`/games/${celeste.id}`)
  const fourStars = page.getByRole('button', { name: 'Rate 4 stars' })
  await tabTo(page, fourStars)
  await page.keyboard.press('Space')
  await expect(fourStars).toHaveAttribute('aria-pressed', 'true')
  await tabTo(page, page.getByRole('textbox', { name: 'Your review (optional)' }))
  await page.keyboard.type('Synthetic keyboard review.')
  await tabTo(page, page.getByRole('button', { name: 'Submit review' }))
  const saved = page.waitForRequest(request => request.url().endsWith(`/api/games/${celeste.id}/log`) && request.method() === 'POST')
  await page.keyboard.press('Enter')
  expect((await saved).postDataJSON()).toEqual({ rating: 4, text: 'Synthetic keyboard review.' })
  await expect(page.getByText('Review saved.')).toBeVisible()
})

test('[TC-A11Y-01] adds to and removes from the wishlist and backlog with the keyboard only', async ({ page }) => {
  await mockApi(page, { signedIn: true })
  await page.goto(`/games/${celeste.id}`)
  await tabTo(page, page.getByRole('button', { name: 'Add to wishlist' }))
  await page.keyboard.press('Enter')
  const remove = page.getByRole('button', { name: 'Remove from wishlist' })
  await expect(remove).toHaveAttribute('aria-pressed', 'true')

  // Open the collapsed header on mobile before navigating to the wishlist.
  const menu = page.getByRole('button', { name: 'Menu', exact: true })
  const collapsed = await menu.isVisible()
  if (collapsed) {
    await tabTo(page, menu, { back: true })
    await page.keyboard.press('Enter')
  }
  await tabTo(page, page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Wishlist' }), { back: !collapsed })
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'My Wishlist' })).toBeVisible()
  await tabTo(page, page.getByRole('button', { name: 'Remove from wishlist' }))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Your wishlist is empty' })).toBeVisible()

  await page.goto('/backlog')
  await tabTo(page, page.getByRole('button', { name: 'Remove from backlog' }))
  await page.keyboard.press('Space')
  await expect(page.getByRole('heading', { name: 'Your backlog is empty' })).toBeVisible()
})

test('[TC-A11Y-01] keeps focus inside the delete account dialog and closes it with Escape', async ({ page }) => {
  await mockApi(page, { signedIn: true })
  await page.goto('/profile/edit')
  const trigger = page.getByRole('button', { name: 'Delete account…' })
  await tabTo(page, trigger)
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Delete your account?' })
  await expect(dialog).toBeVisible()
  const password = dialog.getByLabel('Password')
  await expect(password).toBeFocused()

  // Tab cycles through the dialog's controls and wraps; it never leaves the dialog.
  for (const name of ['Cancel', 'Delete account']) {
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('button', { name, exact: true })).toBeFocused()
  }
  await page.keyboard.press('Tab')
  await expect(password).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('button', { name: 'Delete account', exact: true })).toBeFocused()
  expect((await page.evaluate(focusInfo)).visible).toBe(true)

  // Submitting empty keeps the dialog open with an error and focus on the field.
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('alert')).toHaveText('Enter your password.')
  await expect(password).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()

  // Confirming with the keyboard deletes the account and signs out.
  await page.keyboard.press('Enter')
  await expect(dialog.getByLabel('Password')).toBeFocused()
  await page.keyboard.type('synthetic-password-for-browser-tests')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Your account and its data have been deleted.')).toBeVisible()
})

test('[TC-A11Y-01] filters and removes a developer review with the keyboard only', async ({ page }) => {
  await mockApi(page, { signedIn: true })
  await page.goto('/dev')
  const sort = page.getByRole('combobox', { name: 'Sort reviews' })
  await tabTo(page, sort)
  await page.keyboard.press('o')
  await expect(page).toHaveURL(/\/dev\?sort=oldest$/)
  await tabTo(page, page.getByRole('button', { name: 'Clear filters' }))
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/dev$/)
  await expect(page.getByRole('combobox', { name: 'Game' })).toBeFocused()

  const opener = page.getByRole('button', { name: `Remove review by ${other.displayName}` })
  await tabTo(page, opener)
  await page.keyboard.press('Enter')
  const reason = page.getByRole('combobox', { name: 'Reason for removal' })
  await expect(reason).toBeFocused()
  // Cancel returns focus to the button that opened the form.
  await tabTo(page, page.getByRole('button', { name: 'Cancel' }))
  await page.keyboard.press('Enter')
  await expect(opener).toBeFocused()

  await page.keyboard.press('Enter')
  await expect(reason).toBeFocused()
  await tabTo(page, page.getByRole('button', { name: 'Remove review' }))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert')).toHaveText('Give a reason for removing this review.')
  await expect(reason).toBeFocused()
  await page.keyboard.press('s')
  await expect(reason).toHaveValue('Spam or advertising')
  await tabTo(page, page.getByRole('button', { name: 'Remove review' }))
  await page.keyboard.press('Enter')
  const status = page.getByRole('status').filter({ hasText: 'Review removed.' })
  await expect(status).toBeFocused()
  await expect(page.getByText('No reviews match these filters.')).toBeVisible()
})

for (const [name, path, signedIn] of [['home', '/', false], ['game detail', `/games/${celeste.id}`, true], ['edit profile', '/profile/edit', true]]) {
  test(`[TC-A11Y-01] Tab reaches the footer on the ${name} page without a trap`, async ({ page }) => {
    await mockApi(page, { signedIn })
    await page.goto(path)
    await expect(page.locator('main')).toBeVisible()
    await expect(page.getByText(/^(Checking your session|Loading)/)).toHaveCount(0)
    await tabTo(page, page.locator('.footer-links a').last(), { max: 150 })
  })
}
