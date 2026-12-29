// Check hero shortcuts and direct navigation from the shared header logo.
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
    const family = item => item.evaluate(node => getComputedStyle(node).fontFamily);
    assert.equal(await family(shortcut), await family(checkin));
    assert.equal(await shortcut.evaluate(node => getComputedStyle(node).fontWeight), '600');
    assert.equal(await shortcut.evaluate(node => getComputedStyle(node).color), 'rgb(84, 84, 84)');
    assert.equal(await family(hero.locator('.pd-hero-scroll-cue')), await family(checkin));
    const separator = await hero.locator('.pd-hero-menu').evaluate(node => {
      const style = getComputedStyle(node, '::after');
      return [style.width, style.backgroundColor];
    });
    assert.deepEqual(separator, ['1px', 'rgb(133, 133, 133)']);
    const corners = await checkin.evaluate(node => ['::before', '::after'].map(pseudo => {
      const style = getComputedStyle(node, pseudo);
      return [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth];
    }));
    assert.deepEqual(corners, [['1px', '0px', '0px', '1px'], ['0px', '1px', '1px', '0px']]);
    assert.equal(await shortcut.evaluate(node => getComputedStyle(node, '::after').height), '1px');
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
    const home = header.locator('.pd-brand');
    assert.equal(await home.getAttribute('href'), '/#portal-top');
    if (width === 1440) await home.hover();
    assert.equal(await header.locator('.pd-logo-links, [aria-expanded]').count(), 0);
    if (width === 1440) await home.press('Enter');
    else await activate(home);
    await page.waitForURL(origin + '/#portal-top');
    await page.waitForFunction(() => scrollY > 0 && Math.abs(document.querySelector('.pd-header').getBoundingClientRect().top) < 1);
    await page.evaluate(() => window.henkakuGatewayReset());
    await activate(shortcut);
    await atTop();
    await page.evaluate(() => window.henkakuGatewayReset());
    await activate(checkin);
    await page.waitForURL(origin + '/community');
    await page.locator('.pd-daily-checkin').waitFor();
    const sharedLogo = await home.elementHandle();
    await activate(header.getByRole('link', { name: 'Setup', exact: true }));
    await page.waitForURL(origin + '/setup');
    assert.ok(await home.evaluate((logo, previous) => logo === previous, sharedLogo),
      'navigation between subpages should reuse the header logo');
    await sharedLogo.dispose();
    console.log('PASS', width, 'home logos, Skip, Setup logo to TOP, Check-in');
    await context.close();
  }
} finally { await browser.close(); }
