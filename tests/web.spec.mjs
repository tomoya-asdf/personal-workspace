import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('opens the focus timer from the start notification on calendar and tasks', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await page.locator('.nav-item').filter({ hasText: 'タスク' }).click();
  await page.getByRole('button', { name: '＋ タスク追加', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const title = '集中通知を確認するタスク';
  await dialog.getByLabel('タイトル').fill(title);
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.locator('.task-row').filter({ hasText: title })).toBeVisible();

  await page.locator('.nav-item').filter({ hasText: 'カレンダー' }).click();
  await page.getByRole('group', { name: title }).getByRole('button', { name: '集中', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'カレンダー', exact: true })).toBeVisible();
  const notification = page.getByRole('button', { name: 'タイマーを開始しました。集中タイマーを開く' });
  await notification.click();
  await expect(page.locator('h1')).toHaveText('集中タイマー');
  await expect(page.locator('.timer').getByText(title)).toBeVisible();
  await expect(notification).toBeHidden();
  await page.getByRole('button', { name: '停止', exact: true }).click();
  await expect(page.getByRole('button', { name: '停止', exact: true })).toBeHidden();

  await page.locator('.nav-item').filter({ hasText: 'タスク' }).click();
  await page.locator('.task-row').filter({ hasText: title }).getByRole('button', { name: '集中', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'タスク', exact: true })).toBeVisible();
  await expect(notification).toBeVisible();
  await notification.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('h1')).toBeFocused();
  await expect(page.locator('.timer').getByText(title)).toBeVisible();
  await page.getByRole('button', { name: '停止', exact: true }).click();
  await expect(page.getByRole('button', { name: '停止', exact: true })).toBeHidden();
});

test('groups records in a project, calculates subtask progress, and shows recurring task history', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  const nav = name => page.locator('.nav-item').filter({ hasText: name }).click();
  const dialog = page.getByRole('dialog');
  await nav('プロジェクト');
  await page.getByRole('button', { name: 'プロジェクト追加' }).click();
  await dialog.getByLabel('プロジェクト名').fill('月末報告プロジェクト');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.getByRole('heading', { name: '月末報告プロジェクト' })).toBeVisible();

  await page.getByRole('button', { name: '＋ タスク', exact: true }).click();
  await dialog.getByLabel('タイトル').fill('報告書を書く');
  await dialog.getByLabel('期限', { exact: true }).fill('2020-02-29');
  await dialog.getByLabel('予定工数（分）').fill('60');
  await dialog.getByRole('button', { name: '項目追加' }).click();
  await dialog.getByLabel('チェック項目の内容').fill('表を確認');
  await dialog.getByRole('checkbox', { name: '完了', exact: true }).check();
  await dialog.getByRole('button', { name: '保存' }).click();

  await page.getByRole('button', { name: '＋ タスク', exact: true }).click();
  await dialog.getByLabel('タイトル').fill('報告書の下調べ');
  await dialog.getByLabel('親タスク').selectOption({ label: '報告書を書く' });
  await dialog.getByRole('button', { name: '保存' }).click();
  const parent = page.locator('.project-records .history-row').filter({ hasText: '報告書を書く' });
  await expect(parent).toContainText('進捗 50%');
  await page.getByRole('button', { name: '報告書の下調べ' }).click();
  await dialog.getByLabel('状態').selectOption('done');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(parent).toContainText('進捗 100%');

  await page.getByRole('button', { name: '＋ ノート', exact: true }).click();
  await dialog.getByLabel('タイトル').fill('報告ノート');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.locator('.project-records').getByRole('button', { name: '報告ノート' })).toBeVisible();
  await page.getByRole('button', { name: '＋ 予定', exact: true }).click();
  await dialog.getByLabel('タイトル').fill('レビュー会議');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.locator('.project-records').getByRole('button', { name: 'レビュー会議' })).toBeVisible();
  await page.getByLabel('集計期間').selectOption('month');
  await page.getByLabel('基準日').fill('2020-02-29');
  await page.getByRole('button', { name: '集計', exact: true }).click();
  await expect(page.getByRole('row', { name: '月末報告プロジェクト 1 0 -1 0' })).toBeVisible();

  await nav('タスク');
  await page.getByRole('button', { name: '繰り返しタスク追加' }).click();
  await dialog.getByLabel('タイトル').fill('毎日の学習');
  await dialog.getByLabel('初回の期限').fill('2020-02-28');
  await dialog.getByLabel('繰り返し終了日').fill('2020-02-29');
  await dialog.getByRole('button', { name: '追加', exact: true }).click();
  await page.locator('.history-row').filter({ hasText: '毎日の学習' }).getByRole('button', { name: '履歴' }).click();
  await expect(dialog.locator('.history-row')).toHaveCount(2);
  await expect(dialog.getByText('2020-02-29', { exact: true })).toBeVisible();
});

test('moves a note to the trash, restores it, and permanently deletes it', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await page.locator('.nav-item').filter({ hasText: 'ノート' }).click();
  await page.getByRole('button', { name: 'ノート追加' }).click();
  const dialog = page.getByRole('dialog');
  const title = 'ゴミ箱の動作確認ノート';
  await dialog.getByLabel('タイトル').fill(title);
  await dialog.getByLabel('Markdown本文').fill('復元する本文');
  await dialog.getByRole('button', { name: '保存' }).click();

  const heading = page.getByRole('heading', { name: title });
  const listEntry = page.locator('.note-list').getByRole('button', { name: title });
  const moveToTrash = async () => {
    await page.locator('.note-content').getByRole('button', { name: '編集', exact: true }).click();
    page.once('dialog', prompt => prompt.accept());
    await dialog.getByRole('button', { name: 'ゴミ箱に移動' }).click();
    await expect(listEntry).toHaveCount(0);
    await page.getByRole('button', { name: 'ゴミ箱', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'ゴミ箱' })).toBeVisible();
  };

  await expect(heading).toBeVisible();
  await moveToTrash();
  const entry = page.locator('.history-row').filter({ hasText: title });
  await entry.getByRole('button', { name: '復元' }).click();
  await expect(entry).toHaveCount(0);
  await page.getByRole('button', { name: 'ノートに戻る' }).click();
  await listEntry.click();
  await expect(page.locator('.note-content').getByText('復元する本文')).toBeVisible();
  await moveToTrash();
  page.once('dialog', prompt => prompt.accept());
  await entry.getByRole('button', { name: '完全に削除' }).click();
  await expect(page.getByText('ゴミ箱は空です')).toBeVisible();
});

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

test('reuses categories and filters the task list, board, and calendar', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await page.locator('.nav-item[data-id="tasks"]').click();
  await page.locator('[data-act="new-task"]').click();
  const dialog = page.locator('dialog');
  await dialog.getByLabel('タイトル').fill('カテゴリ付きタスク');
  await dialog.getByRole('combobox', { name: 'カテゴリ', exact: true }).selectOption('custom');
  await dialog.getByLabel('新しいカテゴリ', { exact: true }).fill('共通カテゴリ');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toBeHidden();

  const uncategorized = await page.request.post('/api/tasks', {
    headers: { 'X-Workspace': '1' },
    data: { title: '未分類のテストタスク' },
  });
  expect(uncategorized.ok()).toBeTruthy();
  await page.locator('[data-act="refresh"]').click();
  const categoryFilter = page.getByLabel('カテゴリで絞り込み');
  const taskList = page.locator('#task-list');
  await expect(taskList.getByText('未分類のテストタスク')).toBeVisible();
  await categoryFilter.selectOption({ label: '共通カテゴリ' });
  await expect(taskList.getByText('カテゴリ付きタスク')).toBeVisible();
  await expect(taskList.getByText('未分類のテストタスク')).toHaveCount(0);
  await page.locator('[data-act="board-mode"]').click();
  await expect(page.locator('.kanban').getByText('カテゴリ付きタスク')).toBeVisible();
  await expect(page.locator('.kanban').getByText('未分類のテストタスク')).toHaveCount(0);

  await page.locator('.nav-item[data-id="calendar"]').click();
  await page.locator('[data-act="new-event"]').first().click();
  await dialog.getByLabel('タイトル').fill('カテゴリ付き予定');
  await dialog.getByRole('combobox', { name: 'カテゴリ', exact: true }).selectOption({ label: '共通カテゴリ' });
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toBeHidden();
  await categoryFilter.selectOption({ label: '未分類' });
  await expect(page.locator('.cal-event', { hasText: 'カテゴリ付き予定' })).toHaveCount(0);
  await expect(page.locator('.event-list-date').getByText('カテゴリ付き予定')).toHaveCount(0);
  await categoryFilter.selectOption({ label: '共通カテゴリ' });
  await expect(page.locator('.cal-event', { hasText: 'カテゴリ付き予定' })).toBeVisible();
  await expect(page.locator('.event-list-date').getByText('カテゴリ付き予定')).toBeVisible();
  await expect(page.locator('.calendar-tray').getByText('カテゴリ付きタスク')).toBeVisible();
  await expect(page.locator('.calendar-tray').getByText('未分類のテストタスク')).toHaveCount(0);
});

test('filters nested note folders and renders a linked note after login', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.locator('.nav-item[data-id="notes"]')).toBeVisible();
  const create = async (title, folder) => {
    const result = await page.request.post('/api/notes', {
      headers: { 'X-Workspace': '1' },
      data: { title, folder, content: '## ' + title + 'の本文' },
    });
    expect(result.ok()).toBeTruthy();
    return (await result.json()).id;
  };
  const linked = await create('会議メモ', '仕事/会議');
  await create('請求メモ', '仕事/経理');
  await create('個人メモ', '');
  await page.locator('.nav-item[data-id="notes"]').click();
  await page.locator('[data-act="refresh"]').click();
  const tree = page.getByRole('navigation', { name: 'フォルダ' });
  await tree.getByRole('button', { name: '仕事 のサブフォルダ' }).click();
  await tree.getByRole('button', { name: /^会議 / }).click();
  await expect(page.locator('#note-list').getByText('会議メモ')).toBeVisible();
  await expect(page.locator('#note-list').getByText('請求メモ')).toHaveCount(0);
  await expect(page.locator('#note-list').getByText('個人メモ')).toHaveCount(0);
  await expect(page.locator('.note-content').getByRole('heading', { name: '会議メモの本文' })).toBeVisible();

  const visitor = await browser.newPage();
  try {
    await visitor.goto(new URL('/?note=' + linked, page.url()).href);
    await visitor.getByLabel('パスワード').fill('workspace-browser-fixture');
    await visitor.getByRole('button', { name: 'ログイン', exact: true }).click();
    await expect(visitor.locator('.note-content').getByRole('heading', { name: '会議メモの本文' })).toBeVisible();
    await expect(visitor.locator('[data-act="folder-select"][aria-pressed="true"]')).toHaveAttribute('data-id', '仕事/会議');
  } finally {
    await visitor.close();
  }
});
