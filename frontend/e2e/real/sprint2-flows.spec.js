import { test, expect, seed, users, games, logIn, logOut, nav, openGame } from './helpers.js'

// #79: the Sprint 2 flows on the real API. Steam is stubbed at both of its
// boundaries: the browser never reaches steamcommunity.com (stubSteamSignIn
// below), and the e2e server swaps in a fake Steam Web API client and OpenID
// verifier (server/test/e2e/server.js). The link, sync and achievement routes
// themselves are the real ones.

const STEAM_OPENID = 'https://steamcommunity.com/openid/login'

// Stands in for Steam's sign-in page. "Connect Steam" posts to the real API,
// which answers 303 to Steam's OpenID page. Playwright can't intercept a request
// reached by a redirect, so this intercepts the POST instead: it sends it to the
// API, checks the redirect goes to Steam, and sends the browser straight to the
// return URL with what Steam would add after approval, an assertion for `steamId`
// signed with the value the stubbed server-side verifier accepts.
async function stubSteamSignIn(page, steamId) {
  // Nothing in a test may reach the real Steam site.
  await page.route(/^https:\/\/steamcommunity\.com\//, route => route.abort('blockedbyclient'))
  await page.route('**/api/steam/connect', async route => {
    const response = await route.fetch({ maxRedirects: 0 })
    const steamPage = new URL(response.headers().location)
    expect(`${steamPage.origin}${steamPage.pathname}`).toBe(STEAM_OPENID)
    const returnTo = steamPage.searchParams.get('openid.return_to')
    const claimedId = `https://steamcommunity.com/openid/id/${steamId}`
    const assertion = new URLSearchParams({
      'openid.ns': 'http://specs.openid.net/auth/2.0',
      'openid.mode': 'id_res',
      'openid.op_endpoint': STEAM_OPENID,
      'openid.claimed_id': claimedId,
      'openid.identity': claimedId,
      'openid.return_to': returnTo,
      'openid.response_nonce': `${new Date().toISOString().slice(0, 19)}Ze2e`,
      'openid.assoc_handle': '1234567890',
      'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
      'openid.sig': 'e2e-signature',
    })
    return route.fulfill({ status: 303, headers: { location: `${returnTo}&${assertion}` } })
  })
}

test('[TC-E2E-07] follows unlock followers-only activity, and a developer filters and removes a review', async ({ page }) => {
  const { pat, kai, devi } = users
  const lantern = games.lantern
  const activity = page.locator('.card-panel', { has: page.getByRole('heading', { name: 'Played games and ratings' }) })
  const blocked = "Only followers can see this player's activity."
  const openPat = async () => {
    await openGame(page, lantern, 'Lantern')
    await page.getByRole('link', { name: pat.displayName }).click()
    await expect(page.getByRole('heading', { level: 1, name: pat.displayName })).toBeVisible()
  }

  // A signed-out stranger: privacy blocks Pat's activity and wishlist.
  await openPat()
  await expect(activity.getByRole('status')).toHaveText(blocked)
  await expect(page.getByText('Only followers can see this wishlist.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Sign in to follow' })).toBeVisible()

  // A signed-in player who doesn't follow Pat is blocked too, until they follow.
  await logIn(page, kai)
  await openPat()
  await expect(activity.getByRole('status')).toHaveText(blocked)
  await expect(page.getByRole('link', { name: '0 followers' })).toBeVisible()
  await page.getByRole('button', { name: 'Follow' }).click()
  await expect(page.getByRole('button', { name: 'Unfollow' })).toBeVisible()
  await expect(page.getByRole('link', { name: '1 follower' })).toBeVisible()
  await page.reload()
  await expect(activity.getByRole('link', { name: lantern.title })).toBeVisible()
  await expect(activity.getByText('Seeded review: spam the developer removes.')).toBeVisible()
  await page.getByRole('link', { name: '1 follower' }).click()
  await expect(page.getByRole('link', { name: kai.displayName })).toBeVisible()
  await logOut(page)

  // The developer filters their game's reviews; the filters live in the URL.
  await logIn(page, devi)
  await nav(page).getByRole('link', { name: 'Developer' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Developer reviews' })).toBeVisible()
  const found = page.getByRole('status').filter({ hasText: /found$/ })
  await expect(found).toHaveText('2 reviews found')
  await page.getByRole('combobox', { name: 'Maximum rating' }).selectOption('2')
  await expect(page).toHaveURL(/maxRating=2/)
  await expect(found).toHaveText('1 review found')
  await page.reload()
  await expect(page.getByRole('combobox', { name: 'Maximum rating' })).toHaveValue('2')
  await expect(found).toHaveText('1 review found')

  // Removal needs a reason, and the review stops counting toward the rating.
  await page.getByRole('button', { name: `Remove review by ${pat.displayName}` }).click()
  const dialog = page.getByRole('dialog', { name: `Remove review by ${pat.displayName}` })
  await dialog.getByRole('button', { name: 'Remove review' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Give a reason for removing this review.')
  await dialog.getByRole('combobox', { name: 'Reason for removal' }).selectOption('Spam or advertising')
  await dialog.getByRole('button', { name: 'Remove review' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Review removed.' })).toBeVisible()
  await expect(page.getByText('No reviews match these filters.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page).toHaveURL(/\/dev$/)

  await openGame(page, lantern, 'Lantern')
  await expect(page.locator('.rating-summary')).toContainText('4.0')
  await expect(page.locator('.rating-summary')).toContainText('Based on 1 community rating')
  await expect(page.getByText('Seeded review: spam the developer removes.')).toHaveCount(0)
  await logOut(page)

  // The author still sees their removed review, with the developer's reason.
  await logIn(page, pat)
  await openGame(page, lantern, 'Lantern')
  await expect(page.getByText(/A developer removed this review/)).toContainText('Reason: Spam or advertising')
})

test('[TC-E2E-08] a player links a stubbed Steam account, syncs, and sees achievements beside their rating', async ({ page }) => {
  const sol = users.sol
  const velvet = games.velvet
  const unlocked = seed.steam.achievements.filter(item => item.unlocked).length
  const total = seed.steam.achievements.length
  await stubSteamSignIn(page, seed.steam.steamId)

  await logIn(page, sol)
  const steamPanel = page.locator('section', { has: page.getByRole('heading', { name: 'Steam account' }) })
  await expect(steamPanel.getByText('No Steam account connected.')).toBeVisible()
  await steamPanel.getByRole('button', { name: 'Connect Steam' }).click()

  // Back from the stubbed Steam page: linked, with the persona from the Web API stub.
  await expect(page).toHaveURL(/\/profile\?steam=linked$/)
  await expect(steamPanel.getByText('Steam sign-in completed.')).toBeVisible()
  await expect(steamPanel.getByText(seed.steam.personaName)).toBeVisible()
  await expect(steamPanel.getByText(`Steam ID ${seed.steam.steamId}`)).toBeVisible()

  await steamPanel.getByRole('button', { name: 'Sync library' }).click()
  await expect(steamPanel.getByText('Synced 2 games, 1 matched.')).toBeVisible()
  await expect(page.getByRole('link', { name: velvet.title })).toBeVisible()
  await expect(page.getByText('Uncatalogued Steam Game')).toBeVisible()

  // Rate the matched game; Steam progress shows beside the rating.
  await openGame(page, velvet, 'Velvet')
  await page.getByRole('button', { name: 'Rate 4 stars' }).click()
  await page.getByRole('button', { name: 'Submit review' }).click()
  await expect(page.getByText('Your rating: ★★★★☆')).toBeVisible()
  const review = page.locator('.review-panel')
  await expect(review.getByRole('progressbar', { name: `Steam achievements: ${unlocked} of ${total} unlocked` })).toBeVisible()
  await expect(review.getByText(`${unlocked} / ${total} achievements`)).toBeVisible()
  await review.getByText(`Unlocked achievements (${unlocked})`).click()
  for (const item of seed.steam.achievements.filter(entry => entry.unlocked)) {
    await expect(review.getByText(item.displayName)).toBeVisible()
  }

  // The same progress appears as a badge in the profile history.
  await nav(page).getByRole('link', { name: 'Profile' }).click()
  const history = page.locator('.card-panel', { has: page.getByRole('heading', { name: 'Played games and rating history' }) })
  await expect(history.getByRole('img', { name: `Steam achievements: ${unlocked} of ${total} unlocked` })).toBeVisible()
})
