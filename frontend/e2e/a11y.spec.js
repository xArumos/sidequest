import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mockApi, routes } from './fixtures/mock-api.js'

// Automated accessibility scan of every route in src/App.jsx, signed out and signed
// in (#80). The API is mocked with populated synthetic data. Only serious and
// critical violations fail the run; the rest are attached to the report.
const BLOCKING = new Set(['serious', 'critical'])

function describe(violations) {
  return violations.map(violation => `${violation.impact} ${violation.id}: ${violation.help}\n`
    + violation.nodes.slice(0, 5).map(node => `  ${node.target.join(' ')}\n    ${node.failureSummary.replace(/\n/g, '\n    ')}`).join('\n'))
    .join('\n')
}

// axe cannot measure text contrast over a CSS gradient and reports it as "needs
// review" instead, which hid most of the page from the color-contrast rule. This
// swaps each gradient for its solid stop closest in luminance to the element's text
// colour, the worst case for that text, so contrast is measured everywhere.
function flattenGradients() {
  const channel = value => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
  const parse = color => color.match(/[\d.]+/g).map(Number)
  const luminance = color => { const [r, g, b] = parse(color); return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b) }
  for (const element of document.querySelectorAll('*')) {
    const style = getComputedStyle(element)
    if (!style.backgroundImage.includes('gradient')) continue
    const stops = (style.backgroundImage.match(/rgba?\([^)]*\)/g) ?? []).filter(stop => (parse(stop)[3] ?? 1) > 0)
    if (!stops.length) continue
    const text = luminance(style.color)
    const worst = stops.reduce((a, b) => (Math.abs(luminance(a) - text) <= Math.abs(luminance(b) - text) ? a : b))
    element.style.setProperty('background-image', 'none', 'important')
    element.style.setProperty('background-color', worst, 'important')
  }
}

async function scan(page, testInfo) {
  // Wait for loading placeholders to settle so the scan sees the finished page.
  await expect(page.locator('main')).toBeVisible()
  await expect(page.getByText(/^(Checking your session|Loading)/)).toHaveCount(0)
  // Without transitions the flattened colours apply at once, not mid-fade.
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' })
  await page.evaluate(flattenGradients)
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze()
  // Minor and moderate violations, and the "needs review" results, are kept for reviewers.
  await testInfo.attach('axe-results.json', { contentType: 'application/json',
    body: JSON.stringify({ violations: results.violations, incomplete: results.incomplete }, null, 2) })
  const blocking = results.violations.filter(violation => BLOCKING.has(violation.impact))
  expect(blocking, describe(blocking)).toEqual([])
}

for (const signedIn of [false, true]) {
  test.describe(signedIn ? 'signed in' : 'signed out', () => {
    // Signed-out visits to protected routes end on /login, and signed-in visits to
    // /login and /register end on /profile; the scan covers wherever the route lands.
    for (const route of routes) {
      test(`[TC-A11Y-AXE] ${route.name} (${route.path}) has no serious or critical violations`, async ({ page }, testInfo) => {
        await mockApi(page, { signedIn, steam: route.steam })
        await page.goto(route.path)
        await scan(page, testInfo)
      })
    }
  })
}

test('[TC-A11Y-AXE] open dialogs and inline forms have no serious or critical violations', async ({ page }, testInfo) => {
  await mockApi(page, { signedIn: true })
  await page.goto('/profile/edit')
  await page.getByRole('button', { name: 'Delete account…' }).click()
  await expect(page.getByRole('dialog', { name: 'Delete your account?' })).toBeVisible()
  await scan(page, testInfo)

  await page.goto('/dev')
  await page.getByRole('button', { name: /^Remove review by/ }).click()
  await expect(page.getByRole('combobox', { name: 'Reason for removal' })).toBeVisible()
  await scan(page, testInfo)
})
