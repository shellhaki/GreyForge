import type { Page } from "playwright";

export async function press(page: Page, key: string, holdMs = 0): Promise<void> {
  if (holdMs > 0) {
    await page.keyboard.down(key);
    await page.waitForTimeout(holdMs);
    await page.keyboard.up(key);
  } else {
    await page.keyboard.press(key);
  }
}

export async function click(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.click(x, y);
}
