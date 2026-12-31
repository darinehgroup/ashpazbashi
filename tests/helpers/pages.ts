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

const PASSWORD = 'ghormeh-sabzi';
let lastPhone = 0;
/** A number that nobody in the tests has yet. */
export const nextPhone = () => `0936${String(Date.now() % 1000).padStart(3, '0')}${String(++lastPhone).padStart(4, '0')}`;

/** Fills in the form of a new account; without a home it is the one behind an invite. */
export async function fillAccount(page: Page, name: string, home: string | null, phone = nextPhone()) {
  await page.getByLabel('شماره‌ی همراه').fill(phone);
  await page.getByLabel('رمز', { exact: true }).fill(PASSWORD);
  await page.getByLabel('نام شما').fill(name);
  if (home !== null) await page.getByLabel('نام خانه').fill(home);
}

/** Makes an account with a home, from the first screen. Returns the number. */
export async function signUp(page: Page, name = 'مریم', home = 'خانه‌ی ما', phone = nextPhone()) {
  await fillAccount(page, name, home, phone);
  await page.getByRole('button', { name: 'ساختن حساب و خانه' }).click();
  return phone;
}

/** Makes an account on the page of an invite. */
export async function joinAs(page: Page, name: string, phone = nextPhone()) {
  await fillAccount(page, name, null, phone);
  await page.getByRole('button', { name: 'ورود به خانه' }).click();
  return phone;
}

export async function logIn(page: Page, phone: string) {
  await page.getByLabel('شماره‌ی همراه').fill(phone);
  await page.getByLabel('رمز', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
}

/** The field for the code of another device, which is not on the first screen itself. */
export async function openCodeForm(page: Page) {
  await page.getByRole('button', { name: /^(رمز یادم نیست|ورود با کد دستگاه دیگر)$/ }).click();
}
