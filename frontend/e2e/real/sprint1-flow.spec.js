import { test, expect, users, games, nav, openGame, logOut } from './helpers.js'

// #78: the Sprint 1 demo flow from registration to logout, on the real API.
// The new account is created here; Tidal Echoes and Grace's public wishlist are seeded.

test('[TC-E2E-06] a new player registers, rates a game, uses rankings, filters and lists, views a friend\'s wishlist, and logs out', async ({ page }) => {
  const player = { username: 'rio_e2e', email: 'rio@e2e.sidequest.test', password: 'rio-e2e-password-not-secret' }
  const grace = users.grace
  const reviewText = 'E2E review: tight tracks and a great soundtrack.'

  // Register, which signs the new player in.
  await page.goto('/')
  await page.getByRole('link', { name: /join now|sign up/i }).first().click()
  await expect(page).toHaveURL(/\/register$/)
  await page.getByLabel('Username').fill(player.username)
  await page.getByLabel('Email').fill(player.email)
  await page.getByLabel('Password', { exact: true }).fill(player.password)
  await page.getByLabel('Confirm password').fill(player.password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/profile$/)
  await expect(page.getByRole('heading', { level: 1, name: player.username })).toBeVisible()

  // The session is a real server session: it survives a reload.
  await page.reload()
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()

  // Search, open, rate and review; the average and count update from the database.
  await openGame(page, games.tidal, 'Tidal')
  await expect(page.locator('.rating-summary')).toContainText('3.0')
  await expect(page.locator('.rating-summary')).toContainText('Based on 1 community rating')
  await page.getByRole('button', { name: 'Rate 5 stars' }).click()
  await page.getByLabel('Your review (optional)').fill(reviewText)
  await page.getByRole('button', { name: 'Submit review' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Review saved.' })).toBeVisible()
  await expect(page.locator('.rating-summary')).toContainText('4.0')
  await expect(page.locator('.rating-summary')).toContainText('Based on 2 community ratings')
  await page.reload()
  await expect(page.locator('.rating-summary')).toContainText('Based on 2 community ratings')
  const recent = page.locator('.card-panel', { has: page.getByRole('heading', { name: 'Recent reviews' }) })
  await expect(recent.getByText(reviewText)).toBeVisible()

  // Rankings: the new average and count, in both orderings.
  await nav(page).getByRole('link', { name: 'Rankings' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Rankings' })).toBeVisible()
  const tidalRow = page.locator('.ranking-row', { has: page.getByRole('heading', { name: games.tidal.title }) })
  await expect(tidalRow).toContainText('4.0')
  await expect(tidalRow).toContainText('2 ratings')
  await page.getByRole('combobox', { name: 'Rank games by' }).selectOption('popular')
  await expect(tidalRow).toContainText('2 ratings')

  // Combined filters, an empty result, and reset.
  await nav(page).getByRole('link', { name: 'Games' }).click()
  await page.getByRole('combobox', { name: 'Filter by genre' }).selectOption('Racing')
  await expect(page.getByRole('status')).toHaveText('1 game found')
  await expect(page.getByRole('heading', { level: 3, name: games.tidal.title })).toBeVisible()
  await page.getByRole('combobox', { name: 'Filter by platform' }).selectOption('PlayStation 5')
  await expect(page.getByRole('status')).toHaveText('0 games found')
  await page.getByRole('button', { name: 'Reset filters' }).click()
  await expect(page.getByRole('combobox', { name: 'Filter by genre' })).toHaveValue('')

  // Wishlist one game and backlog another, then check both lists.
  await openGame(page, games.lantern, 'Lantern')
  await page.getByRole('button', { name: 'Add to wishlist' }).click()
  await expect(page.getByRole('button', { name: 'Remove from wishlist' })).toBeVisible()
  await openGame(page, games.harbor, 'Harbor')
  await page.getByRole('button', { name: 'Add to backlog' }).click()
  await expect(page.getByRole('button', { name: 'Remove from backlog' })).toBeVisible()
  await page.goto('/wishlist')
  await expect(page.getByRole('heading', { level: 1, name: 'My Wishlist' })).toBeVisible()
  await expect(page.getByRole('heading', { name: games.lantern.title })).toBeVisible()
  await expect(page.getByRole('heading', { name: games.harbor.title })).toHaveCount(0)
  await page.goto('/backlog')
  await expect(page.getByRole('heading', { name: games.harbor.title })).toBeVisible()
  await expect(page.getByRole('heading', { name: games.lantern.title })).toHaveCount(0)

  // A friend's public wishlist: follow Grace from a review and read her wishlist.
  await openGame(page, games.tidal, 'Tidal')
  await page.getByRole('link', { name: grace.displayName }).click()
  await expect(page.getByRole('heading', { level: 1, name: grace.displayName })).toBeVisible()
  await page.getByRole('button', { name: 'Follow' }).click()
  await expect(page.getByRole('button', { name: 'Unfollow' })).toBeVisible()
  const wishlist = page.locator('.card-panel', { has: page.getByRole('heading', { name: 'Wishlist' }) })
  await expect(wishlist.getByRole('link', { name: games.circuit.title })).toBeVisible()

  await logOut(page)
  await page.goto('/wishlist')
  await expect(page).toHaveURL(/\/login$/)
})
