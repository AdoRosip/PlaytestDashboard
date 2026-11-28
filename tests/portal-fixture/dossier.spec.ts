import { test, expect, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { mapPortalData } from '../../lib/playlytix/mapper';
import { portalGenericConfig } from '../../lib/games/portalGeneric';
import { dossierFixture } from '../fixtures/tester-dossier';

async function openTest(page: Page, adjust?: (data: ReturnType<typeof mapPortalData>) => void) {
  const data = mapPortalData(dossierFixture(), '7', '18', portalGenericConfig);
  adjust?.(data);
  await page.route('**/api/portal/tests/18', route => route.fulfill({ json: data }));
  await page.route('https://media.example.test/**', route => route.abort());
  const payload = Buffer.from(JSON.stringify({ d: 7, e: Math.floor(Date.now() / 1000) + 300 })).toString('base64url');
  const sig = createHmac('sha256', 'fixture-launch-secret-for-browser-test-only').update(payload).digest('base64url');
  await page.goto(`/tests/18?token=${payload}.${sig}`);
  await expect(page.getByRole('link', { name: 'All Questions', exact: true })).toBeVisible();
  await page.goto('/tests/18/testers?tab=roster');
  await expect(page.getByRole('link', { name: 'Tester-28', exact: true })).toBeVisible();
}

test('a video still being prepared says so instead of failing to play', async ({ page }) => {
  await openTest(page, data => {
    for (const file of data.testers.flatMap(t => t.files ?? [])) {
      if (file.mimeType?.startsWith('video/')) { file.videoState = 'preparing'; delete file.url; }
    }
  });
  await page.getByRole('link', { name: 'Tester-28', exact: true }).click();
  await page.getByRole('tab', { name: 'Videos 1' }).click();
  await expect(page.getByText('This video is still being prepared. Reload the page later to watch it.')).toBeVisible();
  await expect(page.getByRole('listbox', { name: 'Recordings' }).getByText('Preparing…')).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);
});

test('an idle dashboard only checks its session and activity renews it', async ({ page }) => {
  await page.clock.install();
  await openTest(page);
  const renewals: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/portal/session') renewals.push(request.url());
  });
  const idleCheck = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/portal/session');
  await page.clock.fastForward(15_000);
  expect((await idleCheck).ok()).toBe(true);
  expect(renewals).toHaveLength(0);

  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointermove')));
  const renewed = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/portal/session');
  await page.clock.fastForward(15_000);
  const response = await renewed;
  expect(response.ok()).toBe(true);
  expect(await response.headerValue('set-cookie')).toContain('Max-Age=7200');
  await page.clock.fastForward(15_000);
  expect(renewals).toHaveLength(1);
});

test('tester list opens the dossier, keeps filters, paginates and persists tabs', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openTest(page);
  await page.getByRole('link', { name: 'Tester-28', exact: true }).click();
  await expect(page).toHaveURL(/\/tests\/18\/testers\/portal_7_18_s_28$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Tester-28', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Answers 26' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Videos 1' })).toBeVisible();
  await page.screenshot({ path: 'test-results/dossier-desktop.png' });
  await expect(page.getByRole('meter').first()).toHaveAttribute('aria-label', 'Rated 1 of 5, group average 3.0');
  await expect(page.getByText('avg 3.0').first()).toHaveCSS('color', 'rgb(250, 204, 21)');
  await expect(page.getByText('168 games · 3,755 h')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Setup', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Setup', exact: true }).click();
  await expect(page.getByText('RTX 3070', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '6 more answers' }).click();
  await expect(page.getByText('Question 26', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Written \d+$/ }).click();
  await expect(page.getByRole('meter')).toHaveCount(0);
  await expect(page.getByText('Second line of feedback.', { exact: false }).first()).toBeVisible();
  await page.getByRole('tab', { name: 'Videos 1' }).click();
  await expect(page).toHaveURL(/tab=videos/);
  await expect(page.getByText("This video can't be played in the browser")).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Videos 1' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: /Linked answer/ }).click();
  await expect(page.getByRole('tab', { name: 'Answers 26' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-answer-id="portal_7_18_s_28_portal_7_18_q_955"]')).toBeFocused();
  expect(await page.locator('body').innerText()).not.toMatch(/hidden-user|evaluationScore|payoutStatus|@/);
  await page.getByRole('link', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tester-29' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await page.getByRole('link', { name: 'Testers', exact: true }).last().click();
  await page.getByPlaceholder('Search response ID or country').fill('29');
  await page.getByRole('link', { name: 'Tester-29', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Prev', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await page.getByRole('link', { name: 'Testers', exact: true }).last().click();
  await expect(page).toHaveURL(/\/tests\/18\/testers\?search=29&tab=roster$/);
  await expect(page.getByPlaceholder('Search response ID or country')).toHaveValue('29');
  expect(errors).toEqual([]);
});

test('dialog retains focus, keyboard tabs, scroll lock and empty videos', async ({ page }) => {
  await openTest(page, data => { data.testers[0].files = []; });
  await page.getByRole('link', { name: 'Responses', exact: true }).click();
  const trigger = page.getByRole('button', { name: 'Profile →', exact: true }).first();
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Tester-28' });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close tester profile' })).toBeFocused();
  expect(await page.locator('body').evaluate(el => el.style.overflow)).toBe('hidden');
  await dialog.getByRole('tab', { name: 'Answers 26' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('tab', { name: 'Videos 0' })).toBeFocused();
  await expect(dialog.getByText('No recordings uploaded.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await page.locator('body').evaluate(el => el.style.overflow)).not.toBe('hidden');
});

test('375px detail has no horizontal overflow and respects registry tri-state', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openTest(page, data => { data.testers[0].inRegistry = undefined; data.testers[1].inRegistry = false; });
  await page.getByRole('link', { name: 'Tester-28', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tester-28' })).toBeVisible();
  await expect(page.getByText('profile data unavailable', { exact: true })).toBeVisible();
  await expect(page.getByText('No registry profile', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Setup', exact: true })).toHaveCount(0);
  await expect(page.getByText('Submitted', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/dossier-mobile.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('tab', { name: 'Videos 1' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('link', { name: 'Next', exact: true }).click();
  await expect(page.getByText('No registry profile', { exact: true })).toBeVisible();
  await expect(page.getByText('Submitted', { exact: true })).toHaveCount(0);
});

test('cohort averages update on the detail page and existing profile buttons still open the dialog', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openTest(page, data => { data.testers[1].segments.gender = 'Female'; });
  await page.getByRole('link', { name: 'Tester-28', exact: true }).click();
  // The filter panel starts collapsed.
  await page.getByRole('button', { name: 'Expand filters', exact: true }).click();
  await page.getByRole('button', { name: 'Male', exact: true }).first().click();
  await expect(page.getByRole('meter').first()).toHaveAttribute('aria-label', 'Rated 1 of 5, group average 1.0');
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await page.getByRole('link', { name: 'Responses', exact: true }).click();
  const responseTrigger = page.getByRole('button', { name: 'Profile →', exact: true }).first();
  await responseTrigger.click();
  await expect(page.getByRole('dialog', { name: 'Tester-28' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(responseTrigger).toBeFocused();
  await page.goto('/tests/18/questions/portal_7_18_q_950');
  const questionTrigger = page.getByRole('button', { name: 'Profile →', exact: true }).first();
  await questionTrigger.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('tab', { name: 'Videos 1' })).toBeVisible();
});

test('native playback reads metadata, captures thumbnails and selects recordings by keyboard', async ({ page }) => {
  await openTest(page, data => {
    const file = data.testers[0].files![0];
    data.testers[0].files = [{ ...file, id: 'first', portalFileId: 101, title: 'First recording', durationSec: 61 }, { ...file, id: 'second', portalFileId: 102, title: 'Second recording', durationSec: 59 }];
  });
  // A 1.2-second synthetic VP8 recording with a moving rectangle, 320 × 180 px.
  const bytes = await readFile('tests/fixtures/recording.webm');
  await page.route('https://media.example.test/recording.mp4', route => route.fulfill({ body: bytes, contentType: 'video/webm', headers: { 'Access-Control-Allow-Origin': '*' } }));
  await page.getByRole('link', { name: 'Tester-28', exact: true }).click();
  await page.getByRole('tab', { name: 'Videos 2' }).click();
  await expect(page.getByText('2 min total', { exact: true })).toBeVisible();
  await expect(page.getByText(/320 × 180/)).toBeVisible();
  const first = page.getByRole('option', { name: 'First recording' });
  await expect(first.locator('img')).toBeVisible();
  await first.focus(); await page.keyboard.press('ArrowDown');
  const second = page.getByRole('option', { name: 'Second recording' });
  await expect(second).toBeFocused();
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Second recording' })).toBeVisible();
  const video = page.locator('video');
  expect(await video.evaluate((el: HTMLVideoElement) => el.paused && !el.autoplay)).toBe(true);
  await video.evaluate((el: HTMLVideoElement) => { el.muted = true; return el.play(); });
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(0);

  const freshUrl = 'https://media.example.test/refreshed.mp4';
  const updated = mapPortalData(dossierFixture(), '7', '18', portalGenericConfig);
  const file = updated.testers[0].files![0];
  updated.testers[0].files = [
    { ...file, id: 'first', portalFileId: 102, url: freshUrl },
    { ...file, id: 'second', portalFileId: 101 },
  ];
  await page.route('**/api/portal/tests/18', route => route.fulfill({ json: updated }));
  await page.route(freshUrl, route => route.fulfill({ body: bytes, contentType: 'video/webm' }));
  const resumeAt = await video.evaluate((el: HTMLVideoElement) => {
    el.pause();
    el.currentTime = 0.5;
    // Simulate the media error a browser dispatches after a signed range request fails.
    el.dispatchEvent(new Event('error'));
    return el.currentTime;
  });
  await expect(video).toHaveAttribute('src', freshUrl);
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState > 0 && el.paused ? el.currentTime : -1)).toBeCloseTo(resumeAt);
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await page.screenshot({ path: 'test-results/dossier-videos.png' });

  updated.testers[0].files[1].url = freshUrl;
  const expiredUrl = 'https://media.example.test/recording.mp4';
  await page.route(expiredUrl, route => route.fulfill({ status: 403 }));
  const expired = page.waitForResponse(response => response.url() === expiredUrl && response.status() === 403);
  await first.click();
  await expired;
  await expect(video).toHaveAttribute('src', freshUrl);
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThan(0);
});

test('players rows expand into labelled column charts and fit 375px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openTest(page);
  await page.getByRole('tab', { name: 'Players' }).click();
  await expect(page.getByRole('heading', { name: 'Typical tester' })).toBeVisible();
  const age = page.getByRole('button', { name: /^Age\b/ });
  await expect(age).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('img', { name: /^Age:/ })).toHaveCount(0);
  await age.click();
  await expect(age).toHaveAttribute('aria-expanded', 'true');
  const panel = page.locator(`#${await age.getAttribute('aria-controls')}`);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('img', { name: /^Age: .+ \d+%/ })).toBeVisible();
  await page.getByRole('button', { name: /^Gender\b/ }).click();
  await expect(age).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('category layout persists and many answer ratings fit narrow screens', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openTest(page);
  await page.goto('/tests/18/categories/portal_7_18_category_controls');
  await page.getByRole('button', { name: 'Chart layout: medium', exact: true }).click();
  await page.getByRole('button', { name: 'Small', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Chart layout: small', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Chart layout: small', exact: true })).toBeVisible();
  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: 812 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), {
      message: `Category content should fit the ${width}px viewport after charts resize`,
      timeout: 10000,
    }).toBeLessThanOrEqual(width);
  }
  expect(errors).toEqual([]);
});

test('screenshots show in one grid and open in a viewer that keeps the profile dialog open', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openTest(page);
  // A 1×1 PNG served in place of the signed storage URL.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await page.route('https://media.example.test/screenshot.jpg', route => route.fulfill({ body: png, contentType: 'image/png' }));
  await page.getByRole('link', { name: 'Tester-28', exact: true }).click();
  await page.getByRole('tab', { name: 'Screenshots 1' }).click();
  await expect(page).toHaveURL(/tab=screenshots/);
  await expect(page.getByText('Question 6', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'View screenshot.jpg' }).click();
  const viewer = page.getByRole('dialog', { name: 'screenshot.jpg' });
  await expect(viewer).toBeVisible();
  await expect.poll(() => viewer.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await expect(viewer.getByRole('link', { name: 'Open original' })).toHaveAttribute('href', 'https://media.example.test/screenshot.jpg');
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Screenshots 1' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('link', { name: 'Responses', exact: true }).click();
  await page.getByRole('button', { name: 'Profile →', exact: true }).first().click();
  const profile = page.getByRole('dialog', { name: 'Tester-28' });
  await profile.getByRole('tab', { name: 'Videos 1' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(profile.getByRole('tab', { name: 'Screenshots 1' })).toBeFocused();
  await profile.getByRole('button', { name: 'View screenshot.jpg' }).click();
  await expect(page.getByRole('dialog', { name: 'screenshot.jpg' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'screenshot.jpg' })).toHaveCount(0);
  await expect(profile).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(profile).toHaveCount(0);
});
