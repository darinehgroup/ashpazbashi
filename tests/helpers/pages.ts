import type { Page } from 'playwright-core';

/** The names on the tabs, and the titles of their pages. */
export const TABS = { امروز: 'امروز', غذاها: 'غذاها', خرید: 'فهرست خرید', آشپزخانه: 'آشپزخانه' };
/** The page behind the picture of the member, and its title. */
export const OUR_HOME = 'خانه‌ی ما';

export const tabLink = (page: Page, name: string) => page.getByRole('navigation').getByRole('link', { name, exact: true });
/** The picture of the member, on the four pages of the tabs. */
export const profile = (page: Page) => page.getByRole('link', { name: /^خانه‌ی ما و تنظیمات/ });

/** Opens a tab or the page of the home, and from that page one of its rows, and waits for the title. */
export async function openPage(page: Page, name: string, row?: string) {
  if (name === OUR_HOME) {
    // The pages below it have the way back in that place.
    if (!(await profile(page).isVisible())) await tabLink(page, 'امروز').click();
    await profile(page).click();
  } else await tabLink(page, name).click();
  if (row) await page.getByRole('main').getByRole('link', { name: new RegExp(`^${row}`) }).click();
  const title = row ?? TABS[name as keyof typeof TABS] ?? name;
  await page.getByRole('heading', { level: 1, name: title, exact: true }).waitFor();
}
