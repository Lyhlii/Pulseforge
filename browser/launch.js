import { chromium } from 'playwright';

export async function launch() {
  const channel = process.env.PF_BROWSER || (process.platform === 'win32' ? 'chrome' : undefined);
  return chromium.launch({ channel });
}
