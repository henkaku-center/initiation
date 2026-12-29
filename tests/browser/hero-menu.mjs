// The hero shortcut must expose the same destinations as the main header.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const { chromium } = await import(process.argv[2] ? pathToFileURL(resolve(process.argv[2], 'index.mjs')).href : 'playwright');
const browser = await chromium.launch({ headless: true });
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width === 390 });
    const page = await context.newPage();
    const origin = 'http://localhost:3102';
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/community-pulse') return route.fulfill({ json: { status: 'fresh', issues: [], lastSuccessAt: null } });
      return url.origin === origin ? route.continue() : route.abort();
    });
    await page.goto(origin);
    await page.waitForFunction(() => typeof window.henkakuGatewayReset === 'function');
    const button = page.locator('.pd-typography-hero').getByRole('button', { name: 'HENKAKU COMMUNITY メニュー' });
    const menu = page.locator('.pd-typography-hero').getByRole('navigation', { name: 'ヒーローメニュー' });
    const activate = el => width === 390 ? el.tap() : el.click();
    assert.equal(await button.count(), 1);
    if (width === 1440) {
      await button.hover();
      await page.waitForFunction(() => {
        const color = getComputedStyle(document.querySelector('.pd-hero-menu-trigger')).color;
        const [r,g,b] = color.match(/\d+/g).map(Number);
        return r === g && g === b && r > 50 && r < 180;
      }, null, { timeout: 3000 });
      assert.ok(await menu.isVisible(), 'hover opens the menu without a click');
      await button.click();
      const logo = await button.boundingBox();
      await page.mouse.move(logo.x + 40, logo.y + logo.height + 6);
      await page.waitForTimeout(250);
      assert.ok(await menu.isVisible(), 'the space below the logo must keep the menu open');
      await menu.getByRole('link', { name: 'Community' }).hover();
      const indicators = await menu.locator('a').evaluateAll(items => items.map(a => [
        getComputedStyle(a, '::before').visibility, getComputedStyle(a).textDecorationLine,
      ]));
      assert.deepEqual(indicators[3], ['visible', 'underline']);
      assert.deepEqual(indicators[1], ['hidden', 'none']);
      await page.mouse.move(800, 450);
      await menu.waitFor({ state: 'hidden', timeout: 2000 });
    }
    await button.press('Enter');
    await menu.waitFor();
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
    const links = el => el.locator('a').evaluateAll(items => items.map(a => a.getAttribute('href')));
    assert.deepEqual(await links(menu), ['/#entrance', '/#portal-top', ...await links(page.locator('.pd-header nav'))]);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.innerText.trim()), 'Entrance');
    await page.keyboard.press('Escape');
    assert.ok(await button.evaluate(el => el === document.activeElement));
    await activate(button);
    await page.mouse.click(width - 10, 410);
    await menu.waitFor({ state: 'hidden' });
    await activate(button);
    await activate(menu.getByRole('link', { name: 'TOP' }));
    await page.waitForFunction(() => Math.abs(document.querySelector('.pd-header').getBoundingClientRect().top) < 1);
    await page.locator('.pd-hero-scroll-cue').waitFor({ state: 'hidden' });
    const header = page.locator('.pd-header');
    const headerButton = header.getByRole('button', { name: 'HENKAKU COMMUNITY メニュー' });
    const headerMenu = header.getByRole('navigation', { name: 'ロゴメニュー' });
    const choose = async name => {
      await activate(headerButton);
      await activate(headerMenu.getByRole('link', { name, exact: true }));
    };
    await page.evaluate(() => window.scrollBy(0, 450));
    await page.waitForTimeout(200);
    await activate(headerButton);
    if (width === 390) {
      assert.ok((await headerMenu.boundingBox()).width >= width * .89, 'cover the mobile navigation row');
    }
    await activate(headerMenu.getByRole('link', { name: 'TOP' }));
    await page.waitForFunction(() => Math.abs(document.querySelector('#portal-top').getBoundingClientRect().top) < 1);
    await choose('Entrance');
    await page.waitForFunction(() => scrollY === 0);
    await activate(button);
    await activate(menu.getByRole('link', { name: 'Setup' }));
    await page.waitForURL(origin + '/setup');
    await choose('TOP');
    await page.waitForURL(origin + '/#portal-top');
    await page.waitForFunction(() => scrollY > 0 && Math.abs(document.querySelector('.pd-header').getBoundingClientRect().top) < 1);
    const join = page.locator('.pd-inline-gateway .button-primary[href="/setup"]').first();
    await activate(join);
    await page.waitForURL(origin + '/setup');
    await choose('Entrance');
    await page.waitForURL(origin + '/#entrance');
    await page.waitForFunction(() => scrollY === 0 && !!window.henkakuGatewayReset);
    await button.waitFor();
    await activate(button);
    await activate(menu.getByRole('link', { name: 'TOP' }));
    await page.waitForURL(origin + '/#portal-top', { timeout: 3000 });
    console.log('PASS', width, 'menu, keyboard, outside dismissal, TOP, reset, Setup');
    await context.close();
  }
} finally { await browser.close(); }
