import { test as base, expect } from '@playwright/test'
import seed from '../../../server/test/e2e/seed.js'

// Shared by the full-stack specs, which run against the real API and an in-memory
// MongoDB seeded from server/test/e2e/seed.js (see playwright.e2e.config.js).

const byKey = list => Object.fromEntries(list.map(item => [item.key, item]))
export const users = byKey(seed.users)
export const games = byKey(seed.games)
export { seed, expect }

// Fails any test whose page throws an uncaught error.
export const test = base.extend({
  // Named `runTest`, not `use`, so the React hooks lint rule does not misfire.
  page: async ({ page }, runTest) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await runTest(page)
    expect(errors, 'uncaught page errors').toEqual([])
  },
})

export async function logIn(page, user) {
  await page.goto('/login')
  await page.getByLabel('Username or email').fill(user.username)
  await page.getByLabel('Password').fill(user.password)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page).toHaveURL(/\/profile$/)
  await expect(page.getByRole('heading', { level: 1, name: user.displayName })).toBeVisible()
}

// Protected pages then redirect to /login; public pages stay put, signed out.
export async function logOut(page) {
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page.getByRole('button', { name: 'Log out' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Log in', exact: true }).first()).toBeVisible()
}

export const nav = page => page.getByRole('navigation', { name: 'Main navigation' })

// Searches the catalog for a unique word in `game`'s title and opens its page.
export async function openGame(page, game, query = game.title.split(' ')[0]) {
  await page.goto('/games')
  await page.getByRole('searchbox', { name: 'Search games' }).fill(query)
  await expect(page.getByRole('status')).toHaveText('1 game found')
  await page.getByRole('link', { name: 'View details' }).click()
  await expect(page.getByRole('heading', { level: 1, name: game.title })).toBeVisible()
}
