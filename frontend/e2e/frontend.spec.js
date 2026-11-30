import { test, expect } from '@playwright/test'

async function signedOut(page) {
  await emptyApi(page)
  await page.route('**/api/auth/me', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Please sign in.' } }) }))
}
// Empty but well-formed catalog and library responses for every non-auth API route.
async function emptyApi(page) {
  await page.route(/\/api\/(?!auth\/)/, route => {
    const path = new URL(route.request().url()).pathname
    const body = path.endsWith('/filters') ? { genres: [], platforms: [] }
      : path.endsWith('/games/top') ? { games: [], minCount: 3 }
      : path === '/api/dev/games' ? { games: [] }
      : path === '/api/games/catalog-summary' ? { importedTotal: 0 }
      : path.startsWith('/api/games') ? { games: [], total: 0, page: 1, pages: 0 }
      : path === '/api/steam' ? { steamId: null }
      : path === '/api/me/profile' ? { user: { id: 'synthetic-browser-user', displayName: 'Synthetic Browser Player',
        username: null, avatarUrl: '', bio: '', wishlistVisibility: 'private' } }
      : path === '/api/me/wishlist-visibility' ? { wishlistVisibility: 'private' }
      : path === '/api/me/activity-visibility' ? { activityVisibility: 'public' }
      : path === '/api/feed' ? { entries: [], total: 0, page: 1, pages: 0, followingCount: 0 }
      : path.startsWith('/api/users/') && !path.endsWith('/logs') && !path.endsWith('/wishlist') ? null
      : { logs: [], total: 0, page: 1, pages: 0 }
    return body === null
      ? route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'USER_NOT_FOUND', message: 'User not found.' } }) })
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}
async function fitsViewport(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}
async function openMobileMenu(page) {
  const menu = page.getByRole('button', { name: 'Menu' })
  if (await menu.isVisible()) await menu.click()
}

test('[TC-FE-BROWSER-01] homepage navigation fits the viewport and links reach auth pages', async ({ page }) => {
  await signedOut(page)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /rate, review, and track/i })).toBeVisible()
  await fitsViewport(page)
  await openMobileMenu(page)
  await expect(page.getByRole('link', { name: 'Join now', exact: true })).toHaveCount(1)
  await page.getByRole('link', { name: 'Join now', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Welcome to SideQuest' })).toBeVisible()
  await page.getByRole('link', { name: 'Log in here' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible()
  expect(errors).toEqual([])
})
test('[TC-FE-BROWSER-02] keyboard skip navigation becomes visible and targets main content', async ({ page }) => {
  await signedOut(page)
  await page.goto('/')
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Skip to content' })
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#main-content$/)
})
test('[TC-FE-BROWSER-03] discovery controls reset without horizontal overflow', async ({ page }) => {
  await signedOut(page)
  await page.goto('/games')
  await page.getByRole('searchbox').fill('Synthetic search')
  await page.getByRole('combobox', { name: 'Sort games' }).selectOption('top')
  await page.getByRole('button', { name: 'Reset filters' }).click()
  await expect(page.getByRole('searchbox')).toHaveValue('')
  await expect(page.getByRole('combobox', { name: 'Sort games' })).toHaveValue('title')
  await expect(page.getByRole('heading', { name: 'No games match those filters.' })).toBeVisible()
  await fitsViewport(page)
})
test('[TC-FE-BROWSER-04] long card titles stay inside cards and above metadata', async ({ page }) => {
  await page.route('**/intentionally-missing-synthetic-artwork.svg', route => route.fulfill({ status: 404, body: '' }))
  await page.goto('/e2e/fixtures/cards.html')
  const card = page.getByRole('article').first()
  const title = await card.getByRole('heading').boundingBox()
  const metadata = await card.locator('.star-row').boundingBox()
  const bounds = await card.boundingBox()
  expect(title.y + title.height).toBeLessThanOrEqual(metadata.y)
  expect(title.x + title.width).toBeLessThanOrEqual(bounds.x + bounds.width)
  await expect(card.getByRole('img', { name: /artwork unavailable/i })).toBeVisible()
  await expect(page.getByText(/not rated/i)).toBeVisible()
  await fitsViewport(page)
})
test('[TC-FE-BROWSER-05] signed-in library navigation remains usable and shows empty lists', async ({ page }) => {
  await emptyApi(page)
  await page.route('**/api/auth/me', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: 'synthetic-browser-user', displayName: 'Synthetic Browser Player', email: 'browser@example.test', avatarUrl: '' } }) }))
  await page.goto('/profile')
  await expect(page.getByRole('heading', { name: 'Synthetic Browser Player' })).toBeVisible()
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await openMobileMenu(page)
  await navigation.getByRole('link', { name: 'Wishlist' }).click()
  await expect(page.getByRole('heading', { name: 'Your wishlist is empty' })).toBeVisible()
  await openMobileMenu(page)
  await navigation.getByRole('link', { name: 'Backlog' }).click()
  await expect(page.getByRole('heading', { name: 'Your backlog is empty' })).toBeVisible()
  await fitsViewport(page)
})

test('mobile navigation opens by keyboard and closes on Escape or navigation', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await signedOut(page)
  await page.goto('/')
  const menu = page.getByRole('button', { name: 'Menu' })
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  await expect(navigation).toBeHidden()
  await menu.press('Enter')
  await expect(menu).toHaveAttribute('aria-expanded', 'true')
  await navigation.getByRole('link', { name: 'Games' }).focus()
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
  await expect(navigation).toBeHidden()
  await menu.press('Enter')
  await navigation.getByRole('link', { name: 'Games' }).click()
  await expect(page).toHaveURL(/\/games$/)
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  await fitsViewport(page)
})

test.describe('release date outside UTC', () => {
  test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' })
  test('shows the catalog day for releases recorded at UTC midnight', async ({ page }) => {
    await signedOut(page)
    await page.route('**/api/games/celeste', route => route.fulfill({
      json: { game: { title: 'Celeste', genres: [], platforms: [], releaseDate: '2018-01-25T00:00:00.000Z', reviewCount: 0 } },
    }))
    await page.route('**/api/games/celeste/reviews?*', route => route.fulfill({ json: { reviews: [], total: 0, page: 1, pages: 0 } }))
    await page.goto('/games/celeste')
    await expect(page.getByText(/Jan 25, 2018/)).toBeVisible()
  })
})
test('[TC-FE-BROWSER-06] unknown profile route reveals no list data or edit controls', async ({ page }) => {
  await signedOut(page)
  await page.goto('/users/synthetic-private-player')
  await expect(page.getByRole('heading', { name: 'Player not found' })).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /edit|delete/i })).toHaveCount(0)
})
test('[TC-FE-BROWSER-07] displays the local Google option without configuration banners', async ({ page }, testInfo) => {
  await signedOut(page)
  await page.goto('/login')
  const google = page.getByRole('button', { name: 'Continue with Google' })
  await expect(google).toBeVisible()
  await expect(google).toBeDisabled()
  const buttonBounds = await google.boundingBox()
  const dividerBounds = await page.locator('.auth-divider').boundingBox()
  expect(Math.abs(buttonBounds.x + buttonBounds.width / 2 - dividerBounds.x - dividerBounds.width / 2)).toBeLessThan(1)
  await page.screenshot({ path: testInfo.outputPath('google-signin.png'), fullPage: true })
  await expect(page.getByText(/not configured|until the application is configured/i)).toHaveCount(0)
  await fitsViewport(page)
})

test('[PBI-23] starts Steam linking from the keyboard and renders a linked profile across viewports', async ({ page }, testInfo) => {
  await emptyApi(page)
  await page.route('**/api/auth/me', route => route.fulfill({ json: {
    user: { id: 'steam-browser-user', displayName: 'SideQuest Player', email: 'player@example.test' },
  } }))
  let linked = false
  await page.route('**/api/steam', route => route.fulfill({ json: linked
    ? { steamId: '76561198000000001', personaName: 'LongSteamPersonaNameForSmallScreens'.repeat(3) }
    : { steamId: null },
  }))
  await page.route('**/api/steam/connect', route => {
    expect(route.request().method()).toBe('POST')
    linked = true
    return route.fulfill({ status: 303, headers: { location: '/profile?steam=linked' } })
  })
  await page.goto('/profile')
  const steam = page.getByRole('region', { name: 'Steam account' })
  const connect = steam.getByRole('button', { name: 'Connect Steam' })
  await connect.focus()
  await expect(connect).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/profile\?steam=linked$/)
  await expect(steam.getByText('Connected to Steam.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'SideQuest Player' })).toBeVisible()
  await fitsViewport(page)
  await steam.screenshot({ path: testInfo.outputPath('steam-account.png') })
})

test('profile bio retains its accessible label when saved text is loaded', async ({ page }) => {
  await emptyApi(page)
  const user = { id: 'synthetic-browser-user', displayName: 'Synthetic Browser Player',
    email: 'browser@example.test', bio: 'I enjoy platform games.', avatarUrl: '' }
  await page.route('**/api/auth/me', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ user }),
  }))
  await page.route('**/api/me/profile', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ user }),
  }))
  await page.goto('/profile/edit')
  const bio = page.getByLabel('Bio', { exact: true })
  await expect(bio).toHaveValue(user.bio)
  await bio.fill('')
  await expect(bio).toHaveValue('')
  await fitsViewport(page)
})

test('public community guidelines are reachable from registration and the footer', async ({ page }) => {
  await signedOut(page)
  await page.goto('/register')
  await page.getByRole('main').getByRole('link', { name: 'Community Guidelines' }).click()
  await expect(page).toHaveURL('/community-guidelines')
  await expect(page.getByRole('heading', { name: 'Community Guidelines', level: 1 })).toBeVisible()
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveCount(7)
  await fitsViewport(page)
  await page.goBack()
  await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible()
  await page.getByRole('contentinfo').getByRole('link', { name: 'Community Guidelines' }).click()
  await expect(page).toHaveURL('/community-guidelines')
  await expect(page.getByRole('heading', { name: 'Community Guidelines' })).toBeVisible()
})

test('catalog covers retain portrait proportions and the import total is independent of game search', async ({ page }) => {
  await signedOut(page)
  const games = ['Hades', 'Hollow Knight'].map((title, index) => ({
    id: String(index + 1), title, genres: [], platforms: [], coverUrl: `/preview-cover-${index}.svg`,
  }))
  await page.route('**/preview-cover-*.svg', route => {
    const height = route.request().url().endsWith('-0.svg') ? 352 : 220
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="264" height="${height}"><rect width="264" height="${height}" fill="#625b91"/></svg>`,
    })
  })
  await page.route(/\/api\/games(?:\?|$)/, route => {
    const search = new URL(route.request().url()).searchParams.get('q')
    const matches = search ? games.filter(game => game.title.toLowerCase().includes(search.toLowerCase())) : games
    return route.fulfill({ json: { games: matches, total: matches.length, page: 1, pages: 1 } })
  })
  await page.route('**/api/games/catalog-summary', route => route.fulfill({ json: { importedTotal: 500 } }))

  await page.goto('/')
  await expect(page.getByText('500 games', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Discover games' }).click()
  for (const game of games) {
    const cover = page.getByRole('img', { name: game.title })
    await cover.scrollIntoViewIfNeeded()
    await expect(cover).toHaveAttribute('src', game.coverUrl)
    await expect(cover).toHaveCSS('object-fit', 'cover')
    await expect.poll(() => cover.evaluate(image => image.naturalWidth)).toBe(264)
    const { width, height } = await cover.boundingBox()
    expect(width / height).toBeCloseTo(0.75, 2)
    const card = page.getByRole('article').filter({ has: cover })
    const cardBox = await card.boundingBox()
    expect(cardBox.width - width).toBeLessThanOrEqual(2)
    const headingBox = await card.getByRole('heading').boundingBox()
    const coverBox = await cover.boundingBox()
    expect(headingBox.y).toBeGreaterThanOrEqual(coverBox.y + height)
  }
  await page.getByRole('searchbox').fill('Hades')
  await expect(page.getByRole('heading', { name: 'Hollow Knight' })).toHaveCount(0)
  await openMobileMenu(page)
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Home' }).click()
  await expect(page.getByText('500 games', { exact: true })).toBeVisible()
  await fitsViewport(page)
})

test('developer registration choice is keyboard accessible and explains self-declaration', async ({ page }, testInfo) => {
  await signedOut(page)
  await page.goto('/register')
  const regular = page.getByRole('radio', { name: 'Regular User' })
  await expect(regular).toBeChecked()
  await regular.focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio', { name: 'Game Developer' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: /I certify/ })).toBeVisible()
  await expect(page.getByText(/not independently verified/i)).toBeVisible()
  await fitsViewport(page)
  if (testInfo.project.name === 'mobile') await page.screenshot({ path: testInfo.outputPath('account-type.png'), fullPage: true })
})

test('a claimed game supports keyboard cancellation and confirmed moderation', async ({ page }, testInfo) => {
  await emptyApi(page)
  const gameId = 'a'.repeat(24)
  const game = { id: gameId, title: 'Celeste', genres: ['Platform'], platforms: ['PC'], reviewCount: 1, ratingCount: 1, ratingAvg: 1 }
  const review = { id: 'r1', rating: 1, text: 'Spam link.', user: { id: 'u2', displayName: 'Example Reviewer' } }
  let removed = false
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: {
    id: 'browser-developer', displayName: 'Example Developer', email: 'developer@example.test', role: 'developer',
  } } }))
  await page.route('**/api/dev/games', route => route.fulfill({ json: { games: [game] } }))
  await page.route(`**/api/games/${gameId}`, route => route.fulfill({ json: { game } }))
  await page.route(new RegExp(`/api/games/${gameId}/reviews`), route => route.fulfill({ json: { reviews: removed ? [] : [review], pages: 1 } }))
  await page.route(`**/api/games/${gameId}/developer-requests/me`, route => route.fulfill({ json: { request: { status: 'approved' } } }))
  await page.route('**/api/dev/reviews/r1', route => {
    expect(route.request().method()).toBe('DELETE')
    expect(route.request().postDataJSON()).toEqual({ reason: 'Spam or advertising' })
    removed = true
    return route.fulfill({ json: { review: { id: 'r1', removalReason: 'Spam or advertising' } } })
  })
  await page.goto('/profile')
  await expect(page.getByRole('heading', { name: 'Developer Dashboard' })).toBeVisible()
  await page.getByRole('link', { name: 'Celeste', exact: true }).click()
  const trigger = page.getByRole('button', { name: 'Remove review by Example Reviewer' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Remove review by Example Reviewer' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('combobox')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await trigger.click()
  await dialog.getByRole('combobox').selectOption('Spam or advertising')
  await fitsViewport(page)
  if (testInfo.project.name === 'mobile') await page.screenshot({ path: testInfo.outputPath('moderation.png') })
  await dialog.getByRole('button', { name: 'Remove review', exact: true }).click()
  await expect(page.getByText('Review removed.')).toBeVisible()
  await expect(page.getByText('Spam link.')).toHaveCount(0)
})
