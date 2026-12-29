// A large gesture must traverse zoom and blackout, with a short tail and prompt reversal.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const { chromium } = await import(process.argv[2] ? pathToFileURL(resolve(process.argv[2], 'index.mjs')).href : 'playwright');
const browser = await chromium.launch({ headless: true });
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/community-pulse') return route.fulfill({ json: { status: 'fresh', issues: [], lastSuccessAt: null } });
      return url.origin === 'http://localhost:3102' ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    await page.goto('http://localhost:3102');
    await page.waitForFunction(() => typeof window.henkakuGatewayMoveIntent === 'function');
    const narrow = width <= 820;
    const assembly = 220;
    const gate = assembly + 320;
    const hero = page.locator('.pd-typography-hero');
    const panel = hero.locator('.pd-typography-hero-panel');
    const travel = await hero.evaluate(el => el.offsetHeight) - await panel.evaluate(el => el.offsetHeight);
    assert.equal(travel, narrow ? 963 : 1116);
    await page.evaluate(() => window.henkakuGatewayMoveIntent(1));
    const sheet = hero.frameLocator('iframe').locator('.sheet:not(.is-dispersed)');
    await sheet.waitFor();
    for (const selector of ['.motion-node', '.float-node']) {
      const duration = await sheet.locator(selector).first().evaluate(el => getComputedStyle(el).transitionDuration);
      assert.equal(parseFloat(duration) * 1000, assembly);
    }
    await page.waitForTimeout(gate + 50);
    await page.evaluate(() => window.henkakuGatewayMoveIntent(100));
    const expected = Math.min(100, travel * 0.1);
    await page.waitForFunction(() => scrollY > 0);
    await page.waitForTimeout(300);
    const progress = await hero.evaluate(el => Number(el.style.getPropertyValue('--hero-progress')));
    assert.ok(Math.abs(progress - expected / travel) < 0.006, `progress ${progress}, expected ${expected / travel}`);
    const scale = await sheet.evaluate(el => Number(el.style.getPropertyValue('--zoom-scale')));
    assert.ok(scale > 1, 'first input must visibly zoom before the former 18% threshold');
    const samples = await sheet.evaluate(el => {
      const frame = el.ownerDocument.defaultView;
      return [.0405, .1391, .2388, .55, .2388, .1391, .0405, 0].map(p => {
        frame.henkakuSetZoom(p, true);
        return Number(el.style.getPropertyValue('--zoom-scale'));
      });
    });
    assert.deepEqual(samples.slice(4), [...samples.slice(0, 3).reverse(), 1]);
    assert.equal(samples[3], 20.2356);
    console.log(`PASS ${width}: first scale ${scale}, forward and reverse ${samples}`);
    console.log(`PASS ${width}: ${assembly}ms, travel ${travel}px, 100px input progress ${progress}`);
    await page.evaluate(() => window.henkakuGatewayReset());
    // Simulate a 700px small viewport with taller browser content after toolbar collapse.
    if (width === 390) {
      await page.evaluate(async () => {
        const hero = document.querySelector(".pd-typography-hero");
        const panel = hero.querySelector(".pd-typography-hero-panel");
        const sample = async top => {
          window.scrollTo({ top, behavior: "instant" });
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          return Number(hero.style.getPropertyValue("--hero-progress"));
        };
        try {
          window.henkakuGatewayReset();
          // Only measure layout here. Avoid painting a direct jump to 5000x zoom.
          panel.style.visibility = "hidden";
          hero.style.height = "1890px";
          panel.style.height = "700px";
          const halfway = await sample(595);
          const nearEnd = await sample(1150);
          const active = window.henkakuGatewayScrollIntent();
          const end = await sample(1190);
          const released = !window.henkakuGatewayMoveIntent(1);
          if (halfway !== 0.5 || nearEnd !== 0.9664 || !active || end !== 1 || !released)
            throw new Error(JSON.stringify({halfway, nearEnd, active, end, released}));
          return {halfway, nearEnd, active, end, released};
        } finally {
          hero.style.removeProperty("height");
          panel.style.removeProperty("height");
          panel.style.removeProperty("visibility");
          window.henkakuGatewayReset();
        }
      });
    }
    console.log(`PASS ${width}: layout checks`);
    for (const target of ['parent', 'iframe']) {
      await page.evaluate(() => { window.henkakuGatewayReset(); window.henkakuGatewayMoveIntent(1); });
      await page.waitForTimeout(gate + 100);
      const result = await page.evaluate(async target => {
        const hero = document.querySelector('.pd-typography-hero');
        const distance = hero.getBoundingClientRect().height - hero.querySelector('.pd-typography-hero-panel').getBoundingClientRect().height;
        const frame = hero.querySelector('iframe').contentWindow;
        const receiver = target === 'iframe' ? frame : window;
        const wheel = deltaY => receiver.dispatchEvent(new receiver.WheelEvent('wheel', { deltaY, cancelable: true }));
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
        wheel(100000);
        await wait(80);
        const early = scrollY / distance;
        await wait(220);
        const stopped = scrollY;
        await wait(100);
        const tail = scrollY - stopped;
        wheel(-20);
        await wait(80);
        const reversed = scrollY < stopped;
        const samples = [];
        const start = performance.now();
        while (scrollY < distance - 1 && performance.now() - start < 20000) {
          wheel(100000);
          await new Promise(requestAnimationFrame);
          samples.push(scrollY / distance);
        }
        const complete = scrollY >= distance - 1;
        const black = getComputedStyle(hero.querySelector('.pd-typography-hero-panel'), '::after').opacity;
        const released = wheel(100);
        window.henkakuGatewayReset();
        await wait(100);
        return { early, tail, reversed, samples, complete, black, released, reset: scrollY };
      }, target);
      assert.ok(result.early > 0 && result.early < .15, 'large input moves without skipping');
      assert.equal(result.tail, 0, 'no long coast after release');
      assert.ok(result.reversed, 'upward input reverses promptly');
      for (const progress of [.2, .4, .6, .8]) assert.ok(result.samples.some(value => Math.abs(value - progress) < .04), `must show ${progress}`);
      assert.ok(result.complete, 'continuous input reaches the end');
      assert.equal(result.black, '1');
      assert.ok(result.released, 'normal scrolling resumes after blackout');
      assert.equal(result.reset, 0, 'reset discards queued input');
      console.log(`PASS ${width} ${target}: paced zoom, blackout, stop, reverse, handoff, reset`);
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.evaluate(() => window.henkakuGatewayMoveIntent(10000)), false);
    await context.close();
  }
} finally { await browser.close(); }
