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
    const hero = page.locator('.pd-typography-hero');
    const header = page.locator('.pd-header');
    for (const region of [hero, header]) {
      assert.doesNotMatch(await region.innerText(), /\breturn\b/i);
    }
    const activate = el => width === 390 ? el.tap() : el.click();
    const logo = hero.locator('.pd-hero-menu-trigger');
    const shortcut = hero.getByRole('button', { name: 'Skip' });
    const atTop = () => page.waitForFunction(() => Math.abs(document.querySelector('#portal-top').getBoundingClientRect().top) < 1);
    assert.equal(await page.locator('.pd-hero-menu-icon, .pd-logo-links').count(), 0);
    const checkin = hero.getByRole('link', { name: 'Check-in', exact: true });
    assert.equal(await checkin.count(), 1);
    const checkinBounds = await checkin.boundingBox();
    const bounds = await shortcut.boundingBox();
    const brand = await logo.boundingBox();
    assert.ok(checkinBounds.x > brand.x + brand.width && checkinBounds.x + checkinBounds.width <= width);
    assert.ok(Math.abs(checkinBounds.y - brand.y) < 1);
    assert.ok(Math.abs(bounds.x - brand.x) < 1 && bounds.y > 844 * .8 && bounds.y + bounds.height <= 844);
    await activate(logo);
    await atTop();
    await page.locator('.pd-hero-scroll-cue').waitFor({ state: 'hidden' });
    await page.evaluate(() => window.scrollBy(0, 450));
    await activate(header.locator('.pd-brand'));
    await atTop();
    assert.equal(await header.locator('a, .theme-toggle').count(), 0);
    assert.equal(await header.locator('button').count(), 1);
    assert.equal((await header.boundingBox()).height, width === 390 ? 137 : 99);
    await activate(page.locator('.pd-inline-gateway .button-primary[href="/setup"]').first());
    await page.waitForURL(origin + '/setup');
    assert.equal(await header.locator('nav a').count(), 4);
    assert.equal(await header.locator('.theme-toggle').count(), 1);
    const button = header.getByRole('button', { name: 'HENKAKU COMMUNITY メニュー' });
    const menu = header.getByRole('navigation', { name: 'ロゴメニュー' });
    const choose = async name => {
      await activate(button);
      await activate(menu.getByRole('link', { name, exact: true }));
    };
    assert.equal(await page.locator('.pd-hero-menu-icon').count(), 0);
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
      await menu.getByRole('link', { name: 'Check-in' }).hover();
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
    await choose('TOP');
    await page.waitForURL(origin + '/#portal-top');
    await page.waitForFunction(() => scrollY > 0 && Math.abs(document.querySelector('.pd-header').getBoundingClientRect().top) < 1);
    const join = page.locator('.pd-inline-gateway .button-primary[href="/setup"]').first();
    await activate(join);
    await page.waitForURL(origin + '/setup');
    await choose('Entrance');
    await page.waitForURL(origin + '/#entrance');
    await page.waitForFunction(() => scrollY === 0 && !!window.henkakuGatewayReset);
    await activate(shortcut);
    await atTop();
    await page.evaluate(() => window.henkakuGatewayReset());
    await activate(checkin);
    await page.waitForURL(origin + '/community');
    await page.locator('.pd-daily-checkin').waitFor();
    console.log('PASS', width, 'home logos, Skip, Setup menu, keyboard, outside dismissal, TOP, Entrance');
    await context.close();
  }
} finally { await browser.close(); }
