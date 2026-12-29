// Home follows the saved appearance selected on another portal page.
export async function setHomeTheme(page, theme) {
  await page.evaluate(value => {
    const key = 'henkaku.appearance.v1';
    localStorage.setItem(key, value);
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }));
  }, theme);
  await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
}
