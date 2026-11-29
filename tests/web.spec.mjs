import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('log in, create a note and render Markdown, math, a table, and Mermaid', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Personal Workspace', exact: true })).toBeVisible();
  await expect(page.getByText('v' + version, { exact: true })).toBeVisible();
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.locator('link[href="/assets/vendor/editor.css"]')).toHaveCount(1);
  await page.locator('.nav-item').filter({ hasText: 'ノート' }).click();
  await page.locator('[data-act="new-note"]').first().click();
  const dialog = page.locator('dialog');
  await dialog.locator('[name="title"]').fill('回帰テスト用ノート');
  await dialog.locator('[name="content"]').fill([
    '# 見出し', '', '|項目|値|', '|---|---|', '|A|B|', '',
    '$E=mc^2$', '', '<strong>生HTML</strong>', '',
    '```mermaid', 'flowchart TD', 'A[開始] --> B[終了]', '```',
  ].join('\n'));
  const preview = dialog.locator('#md-preview');
  await expect(preview.getByRole('heading', { name: '見出し' })).toBeVisible();
  await expect(preview.locator('table')).toBeVisible();
  await expect(preview.getByText('<strong>生HTML</strong>')).toBeVisible();
  await expect(preview.locator('.katex')).toBeVisible();
  await expect(preview.locator('.mermaid-diagram svg')).toBeVisible();
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('回帰テスト用ノート').first()).toBeVisible();
});

test('saves a note edited in the rich editor', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.locator('link[href="/assets/vendor/editor.css"]')).toHaveCount(1);
  await page.locator('.nav-item').filter({ hasText: 'ノート' }).click();
  await page.locator('[data-act="new-note"]').first().click();
  const dialog = page.locator('dialog');
  await dialog.locator('[name="title"]').fill('リッチ編集テスト');
  await dialog.locator('[name="content"]').fill('編集前の本文');
  await dialog.getByRole('button', { name: 'リッチテキスト' }).click();
  const editor = dialog.locator('#rich-editor [contenteditable="true"]:visible');
  await expect(editor).toContainText('編集前の本文');
  await editor.fill('リッチエディタで更新');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#app .note-content .markdown').getByText('リッチエディタで更新')).toBeVisible();
});

test('creates a task and opens its calendar placement form from the board', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await page.locator('.nav-item').filter({ hasText: 'タスク' }).click();
  await page.locator('[data-act="new-task"]').first().click();
  const dialog = page.locator('dialog');
  await dialog.locator('[name="title"]').fill('回帰テスト用タスク');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await page.locator('[data-act="board-mode"]').click();
  await expect(page.getByText('回帰テスト用タスク').first()).toBeVisible();
  await page.locator('.nav-item').filter({ hasText: 'カレンダー' }).click();
  await page.locator('[data-act="schedule-task"]').first().click();
  await expect(dialog.locator('[name="task_id"] option:checked')).toHaveText('回帰テスト用タスク');
  await dialog.locator('[name="title"]').fill('回帰テスト用予定');
  await dialog.locator('[name="repeat_rule"]').selectOption('weekly');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.locator('.cal-event', { hasText: '回帰テスト用予定' }).first().click();
  await dialog.locator('[name="title"]').fill('回帰テスト用予定・更新');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.locator('.cal-event', { hasText: '回帰テスト用予定・更新' }).first().click();
  page.once('dialog', (confirm) => confirm.accept());
  await dialog.getByRole('button', { name: '削除', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.cal-event', { hasText: '回帰テスト用予定・更新' })).toHaveCount(0);
});
