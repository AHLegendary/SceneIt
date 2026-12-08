import { expect, test } from './helpers.js'

test.describe('login form', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/#/login')
  })

  test('empty submit shows field errors', async ({ page }) => {
    await page.getByRole('button', { name: 'Log in', exact: true }).last().click()
    await expect(page.locator('.field-error').first()).toBeVisible()
  })

  test('wrong credentials show an error alert', async ({ page }) => {
    await page.getByLabel('Email or username').fill('nobody@example.com')
    await page.getByLabel('Password').fill('wrongpassword1')
    await page.locator('button.login-submit').click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page).toHaveURL(/#\/login/)
  })

  test('the entire account switch row works and the return action supports keyboard', async ({ page }) => {
    const row = page.locator('.login-switch')
    await expect(row.getByText('Create an account')).toBeVisible()
    await row.click({ position: { x: 8, y: 20 } })
    await expect(page.getByRole('heading', { name: 'Create your SceneIt account' })).toBeVisible()
    await expect(page.getByLabel('Username')).toBeVisible()

    await page.getByRole('main').getByRole('button', { name: 'Log in', exact: true }).press('Enter')
    await expect(page.getByRole('heading', { name: 'Log in to SceneIt' })).toBeVisible()
    await expect(page.getByLabel('Email or username')).toBeVisible()
  })
})

test('sign up validates username, email and password', async ({ page }) => {
  await page.goto('/#/signup')
  await page.getByLabel('Username').fill('a')
  await page.getByLabel('Email').fill('not-an-email')
  await page.getByLabel('Password', { exact: false }).first().fill('x')
  await page.locator('button.login-submit').click()
  await expect(page.locator('.field-error').first()).toBeVisible()
  await expect(page).toHaveURL(/#\/signup/)
})

test.describe('mobile account pages', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  for (const route of ['login', 'signup']) {
    test(`a visitor can return to Home from ${route}`, async ({ page }) => {
      await page.goto(`/#/${route}`)
      const back = page.getByRole('link', { name: 'Back to Home' })
      await expect(back).toBeVisible()
      await back.tap()
      await expect(page.getByRole('heading', { name: 'Welcome to SceneIt' })).toBeVisible()
    })
  }

  test('the password toggle is a touch target and preserves the password', async ({ page }) => {
    await page.goto('/#/login')
    const password = page.getByLabel('Password', { exact: true })
    const show = page.getByRole('button', { name: /^Show(?: password)?$/i })
    await password.fill('local-only-password')
    await expect(password).toHaveAttribute('type', 'password')
    await expect(show).toBeVisible()
    const size = await show.boundingBox()
    expect(size.width).toBeGreaterThanOrEqual(44)
    expect(size.height).toBeGreaterThanOrEqual(44)

    await show.tap()
    await expect(password).toHaveAttribute('type', 'text')
    await expect(password).toHaveValue('local-only-password')
    await page.getByRole('button', { name: /^Hide(?: password)?$/i }).tap()
    await expect(password).toHaveAttribute('type', 'password')
    await expect(password).toHaveValue('local-only-password')
  })
})
