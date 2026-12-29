// Native gestures over the iframe must scroll the page without a second input controller.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const { chromium } = await import(process.argv[2] ? pathToFileURL(resolve(process.argv[2], 'index.mjs')).href : 'playwright');
const browser = await chromium.launch({ headless: true });
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: true });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/community-pulse') return route.fulfill({ json: { status: 'fresh', issues: [], lastSuccessAt: null } });
      return url.origin === 'http://localhost:3102' ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    await page.goto('http://localhost:3102');
    await page.waitForFunction(() => typeof window.henkakuGatewayReset === 'function');
    const hero = page.locator('.pd-typography-hero');
    const sheet = hero.frameLocator('iframe').locator('#sheet');
    await sheet.waitFor();
    const cue = hero.locator('.pd-hero-scroll-cue');
    assert.equal(await cue.count(), 1);
    assert.equal((await cue.textContent()).trim(), 'SCROLL');
    assert.equal(await cue.evaluate(el => getComputedStyle(el).fontSize), width === 390 ? '7px' : '10px');
    const line = await cue.evaluate(el => getComputedStyle(el, '::after').backgroundImage);
    assert.match(line, /linear-gradient/);
    const cueStyle = () => cue.evaluate(el => {
      const style = getComputedStyle(el);
      return [style.opacity, style.pointerEvents];
    });
    assert.deepEqual(await cueStyle(), ['1', 'none']);
    const scale = () => hero.evaluate(el => Number(el.querySelector('iframe').contentDocument
      .querySelector('#sheet').style.getPropertyValue('--zoom-scale')));
    const travel = await hero.evaluate(el => el.offsetHeight - el.firstElementChild.offsetHeight);
    assert.equal(travel, 1620);
    await page.locator('#portal-main').evaluate(el => el.focus({ preventScroll: true }));
    await page.evaluate(() => {
      const doc = document.querySelector('.pd-typography-hero iframe').contentDocument;
      const sheet = doc.querySelector('#sheet');
      // Simulate a late-finishing letter so a timer from scroll start cannot pass.
      const letter = sheet.querySelector('.motion-node');
      letter.style.setProperty('transition-duration', '950ms', 'important');
      window.holdSample = new Promise(resolve => {
        let completed;
        const sample = () => {
          const now = performance.now();
          const moving = sheet.getAnimations({ subtree: true }).some(a =>
            'transitionProperty' in a && a.playState === 'running');
          if (!moving && !sheet.classList.contains('is-dispersed')) completed ??= now;
          if (Number(sheet.style.getPropertyValue('--zoom-scale')) > 1) {
            letter.style.removeProperty('transition-duration');
            resolve({ moving, hold: completed === undefined ? 0 : now - completed });
          } else requestAnimationFrame(sample);
        };
        window.addEventListener('scroll', () => requestAnimationFrame(sample), { once: true });
      });
    });
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(async () => Boolean(await window.holdSample));
    const sample = await page.evaluate(() => window.holdSample);
    console.log(width, sample);
    assert.deepEqual(await cueStyle(), ['1', 'none']);
    assert.ok(!sample.moving && sample.hold >= 420, 'must hold after the last transition');
    await page.evaluate(() => window.henkakuGatewayReset());
    assert.equal(await page.evaluate(() => scrollY), 0);
    assert.equal(await scale(), 1);
    const gesture = async () => {
      if (width === 390) {
        const cdp = await context.newCDPSession(page);
        const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', {
          type, touchPoints: y ? [{ x: 195, y }] : [],
        });
        await touch('touchStart', 600);
        for (const y of [575, 550, 525, 500]) await touch('touchMove', y);
        await page.waitForTimeout(200);
        await touch('touchEnd');
        await cdp.detach();
      } else {
        await page.mouse.move(width / 2, 450);
        await page.mouse.wheel(0, 100);
      }
    };
    await gesture();
    await page.waitForFunction(() => scrollY > 0);
    await hero.frameLocator('iframe').locator('#sheet:not(.is-dispersed)').waitFor();
    await page.waitForFunction(() => Number(document.querySelector('.pd-typography-hero')
      .style.getPropertyValue('--hero-progress')) > 0);
    assert.ok(await scale() > 1);
    const seek = async y => {
      await page.evaluate(top => scrollTo({ top, behavior: 'instant' }), y);
      await page.waitForFunction(({ y, travel }) => {
        const el = document.querySelector('.pd-typography-hero');
        return scrollY === y && Number(el.style.getPropertyValue('--hero-progress')) === Math.min(1, y / travel);
      }, { y, travel });
      return scale();
    };
    const first = await seek(120);
    assert.ok(Math.abs(first - 5000 ** (120 / travel / .98)) < .0001);
    assert.equal(await seek(travel), 5000);
    assert.equal(await hero.locator('.pd-typography-hero-panel').evaluate(el => getComputedStyle(el, '::after').opacity), '1');
    assert.equal(await sheet.isVisible(), false);
    const cueInView = () => cue.evaluate(el => {
      const box = el.getBoundingClientRect();
      return getComputedStyle(el).visibility === 'visible' && box.top > 0 && box.bottom <= innerHeight && box.width > 0;
    });
    assert.ok(await cueInView(), 'cue remains visible on black');
    const gradient = await page.locator('.pd-hero-transition').evaluate(el => el.offsetHeight);
    await seek(travel + Math.floor(gradient / 2));
    assert.ok(await cueInView(), 'cue stays visible through the gradient');
    await seek(travel + gradient + 1);
    await cue.waitFor({ state: 'hidden', timeout: 2500 });
    const headerY = await page.locator('.pd-header').evaluate(el => Math.ceil(scrollY + el.getBoundingClientRect().top));
    await seek(headerY);
    await cue.waitFor({ state: 'hidden' });
    assert.equal(await cueInView(), false);
    await seek(headerY + 500);
    assert.equal(await cueInView(), false, 'cue stays hidden below TOP');
    await seek(travel);
    await cue.waitFor({ state: 'visible' });
    assert.ok(await cueInView(), 'reverse scroll restores cue');
    assert.equal(await seek(120), first);
    assert.equal(await sheet.isVisible(), true);
    assert.equal(await seek(0), 1);
    await hero.frameLocator('iframe').locator('#sheet.is-dispersed').waitFor();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.pd-hero-scroll-cue')).opacity === '1');
    await gesture();
    await page.waitForFunction(() => scrollY > 0);
    await page.evaluate(() => window.henkakuGatewayReset());
    assert.equal(await scale(), 1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gesture();
    await page.waitForFunction(() => scrollY > 0);
    assert.equal(await scale(), 1);
    console.log('PASS', width, 'native input, zoom, blackout, handoff, reverse, reset, reduced motion');
    await context.close();
  }
} finally { await browser.close(); }
