import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createECDH, randomBytes } from 'node:crypto';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('explains a proxy 413 and resumes the same upload in 1 MiB parts',async({page})=>{
  const headers={'X-Workspace':'1'};
  await page.request.post('/api/login',{headers,data:{password:'workspace-browser-fixture'}});
  const title='Proxy upload fixture';
  const created=await page.request.post('/api/notes',{headers,data:{title,content:''}});
  const {id}=await created.json();
  await page.goto('/?view=notes');
  await page.getByRole('textbox',{name:'検索',exact:true}).fill(title);
  await page.getByRole('button',{name:'編集',exact:true}).click();
  let reject=true;
  const sessions=new Set(),parts=[];
  await page.route('**/attachment-uploads/**',async route=>{
    const request=route.request();
    if(request.method()!=='PUT')return route.continue();
    const path=new URL(request.url()).pathname;
    sessions.add(path.split('/').at(-2));
    if(reject)return route.fulfill({status:413,contentType:'text/html',body:'Payload Too Large'});
    parts.push(Number(path.split('/').at(-1)));
    return route.continue();
  });
  const buffer=Buffer.alloc(2*1024*1024+7,42);
  await page.locator('#attachment-input').setInputFiles({name:'proxy.bin',mimeType:'application/octet-stream',buffer});
  await expect(page.getByText(/HTTP 413.*UPLOAD_CHUNK_MIB/)).toBeVisible();
  reject=false;
  await page.getByRole('button',{name:'再開',exact:true}).click();
  await expect(page.locator('.attachment-row').filter({hasText:'proxy.bin'})).toBeVisible();
  expect(sessions.size).toBe(1);
  expect(parts.sort()).toEqual([0,1,2]);
  const [saved]=await (await page.request.get('/api/notes/'+id+'/attachments')).json();
  expect(saved.size_bytes).toBe(buffer.length);
});

test('synchronizes Markdown panes and manages note and file password locks',async({page})=>{
  const headers={'X-Workspace':'1'};
  await page.request.post('/api/login',{headers,data:{password:'workspace-browser-fixture'}});
  const content=Array.from({length:100},(_,i)=>`## Section ${i}\n\nMarkdown preview text ${i}\n`).join('\n');
  const created=await page.request.post('/api/notes',{headers,data:{title:'ロックとスクロールの確認',content}});
  const {id}=await created.json();
  await page.goto('/?view=notes');
  await page.getByRole('textbox',{name:'検索',exact:true}).fill('ロックとスクロールの確認');
  await page.getByRole('button',{name:'編集',exact:true}).click();
  const editor=page.locator('#editor'),source=editor.locator('[name=content]'),preview=editor.locator('#md-preview');
  await source.evaluate(el=>el.scrollTop=(el.scrollHeight-el.clientHeight)/2);
  await expect.poll(()=>preview.evaluate(el=>el.scrollTop/(el.scrollHeight-el.clientHeight))).toBeCloseTo(0.5,1);
  await preview.evaluate(el=>el.scrollTop=el.scrollHeight-el.clientHeight);
  await expect.poll(()=>source.evaluate(el=>el.scrollTop/(el.scrollHeight-el.clientHeight))).toBeCloseTo(1,1);
  await editor.locator('#attachment-input').setInputFiles({name:'fixture.bin',mimeType:'application/octet-stream',buffer:Buffer.from('fixture')});
  const file=editor.locator('.attachment-row').filter({hasText:'fixture.bin'});
  await expect(file).toBeVisible();
  await file.getByRole('button',{name:'パスワード設定'}).click();
  await page.locator('.password-dialog [name=password]').fill('file-lock-fixture');
  await page.locator('.password-dialog [name=confirmation]').fill('file-lock-fixture');
  await page.locator('.password-dialog').getByRole('button',{name:'設定',exact:true}).click();
  await expect(file.getByRole('button',{name:'ロック解除',exact:true})).toBeVisible();
  await editor.getByRole('button',{name:'保存',exact:true}).click();
  await page.locator('.note-content').getByRole('button',{name:'パスワード設定'}).click();
  await page.locator('.password-dialog [name=password]').fill('note-lock-fixture');
  await page.locator('.password-dialog [name=confirmation]').fill('note-lock-fixture');
  await page.locator('.password-dialog').getByRole('button',{name:'設定',exact:true}).click();
  await expect(page.locator('.note-content')).toContainText('パスワードでロックされています');
  await page.locator('.note-content').getByRole('button',{name:'ロック解除'}).click();
  await page.locator('.password-dialog [name=password]').fill('note-lock-fixture');
  await page.locator('.password-dialog').getByRole('button',{name:'解除',exact:true}).click();
  await expect(page.locator('.note-content')).toContainText('Section 99');
  await page.request.delete('/api/notes/'+id,{headers});
  await page.request.delete('/api/notes/'+id+'/trash',{headers});
});

test('places search and sidebar controls in the top bar and remembers desktop preference', async ({page}) => {
  await page.goto('/');
  await page.locator('#login-form [name=credential]').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  const sidebar=page.getByRole('navigation',{name:'メインメニュー'});
  await expect(sidebar).toBeVisible();
  const header=page.getByRole('banner');
  const searchButton=header.getByRole('button',{name:'横断検索',exact:true});
  await expect(searchButton).toHaveText('横断検索');
  await expect(searchButton.locator('svg')).toBeVisible();
  expect((await searchButton.boundingBox()).x).toBeGreaterThan((await header.locator('#sidebar-toggle').boundingBox()).x);
  await sidebar.getByRole('button',{name:'ノート',exact:true}).click();
  const search=page.getByRole('textbox',{name:'検索'});
  await search.fill('入力中の検索');
  await page.getByRole('button',{name:'メニューを閉じる'}).click();
  await expect(sidebar).toBeHidden();
  await expect(searchButton).toBeVisible();
  await expect(search).toHaveValue('入力中の検索');
  await expect(page.locator('.shell')).toHaveClass(/sidebar-collapsed/);
  await page.reload();
  await expect(page.getByRole('button',{name:'メニューを開く'})).toHaveAttribute('aria-expanded','false');
  await page.getByRole('button',{name:'メニューを開く'}).click();
  await expect(sidebar).toBeVisible();
  await sidebar.getByRole('button',{name:'設定',exact:true}).click();
  await expect(page.getByRole('heading',{name:'設定',exact:true})).toBeVisible();
  const brand=page.getByRole('button',{name:'Personal Workspace',exact:true});
  await brand.click();
  await expect(page.getByRole('heading',{name:'ホーム',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'メニューを閉じる'}).click();
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await expect(sidebar).toBeHidden();
  await expect(searchButton).toBeVisible();
  await page.getByRole('button',{name:'メニューを開く'}).click();
  await expect(sidebar).toBeVisible();
  await sidebar.getByRole('button',{name:'ノート',exact:true}).click();
  await expect(page.getByRole('heading',{name:'ノート',exact:true})).toBeVisible();
  await expect(sidebar).toBeHidden();
  await page.getByRole('button',{name:'メニューを開く'}).click();
  await brand.click();
  await expect(page.getByRole('heading',{name:'ホーム',exact:true})).toBeVisible();
  await page.setViewportSize({width:1280,height:720});
  await expect(sidebar).toBeHidden();
  await expect(page.getByRole('button',{name:'メニューを開く'})).toBeVisible();
});

test('clears the password after a failed login and allows retrying', async ({page}) => {
  await page.goto('/');
  const password=page.getByLabel('パスワード');
  const login=page.getByRole('button',{name:'ログイン',exact:true});
  await password.fill('incorrect-browser-fixture');
  await login.click();
  await expect(page.getByRole('alert')).toHaveText('ログインできませんでした。パスワードが違います');
  await expect(password).toHaveAttribute('aria-invalid','true');
  await expect(password).toHaveValue('');
  await expect(password).toBeFocused();
  await password.fill('workspace-browser-fixture');
  await login.click();
  await expect(page.getByRole('heading',{name:'ホーム',exact:true})).toBeVisible();
});

test('shows the kiosk icon before and after device registration', async ({page}) => {
  await page.goto('/');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  await expect(page.getByRole('heading',{name:'ホーム',exact:true})).toBeVisible();
  const headers={'X-Workspace':'1'};
  const response=await page.request.post('/api/devices',{headers,data:{name:'テスト表示端末'}});
  const {id,code}=await response.json();
  try{
    await page.goto('/kiosk');
    await expect.poll(()=>page.locator('.login-mark').evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
    await page.getByLabel('登録コード').fill('000000000000');
    await page.getByRole('button',{name:'端末登録',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('コードが無効または期限切れです');
    await page.getByLabel('登録コード').fill(code);
    await page.getByRole('button',{name:'端末登録',exact:true}).click();
    await expect.poll(()=>page.locator('.kiosk-brand img').evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('.kiosk-brand')).toContainText('テスト表示端末');
  }finally{
    await page.request.delete('/api/devices/'+id,{headers});
  }
});

test('imports the old timer sounds and plays the shared high tick sample', async ({page}) => {
  await page.addInitScript(()=>{
    localStorage.setItem('workspace.timer-sound.start','bell');
    const start=AudioBufferSourceNode.prototype.start;
    window.playedTimerSounds=0;
    AudioBufferSourceNode.prototype.start=function(...args){
      window.playedTimerSounds++;
      return start.apply(this,args);
    };
  });
  await page.goto('/?view=settings');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  const section=page.locator('.panel').filter({has:page.getByRole('heading',{name:'タイマーの音',exact:true})});
  await expect(section.getByRole('combobox',{name:'開始',exact:true})).toHaveValue('bell');
  const tick=section.getByRole('combobox',{name:'毎秒のチック音',exact:true});
  const highTickSample=page.waitForResponse(response=>response.url().endsWith('/sounds/high-tick-0.wav'));
  await tick.selectOption({label:'高音チック'});
  await expect(tick).toBeEnabled();
  expect((await highTickSample).ok()).toBeTruthy();
  await section.getByRole('button',{name:'毎秒のチック音の音を試聴'}).click();
  await expect.poll(()=>page.evaluate(()=>window.playedTimerSounds)).toBeGreaterThan(0);
  expect((await (await page.request.get('/api/watch')).json()).timer_sounds).toMatchObject({start:'bell',tick:'high-tick'});
  await page.reload();
  await expect(tick).toHaveValue('high-tick');
  await page.request.put('/api/timer/sounds',{headers:{'X-Workspace':'1'},data:{start:'off',tick:'off'}});
});

test('keeps the mobile top bar visible and scrolls the desktop sidebar independently', async ({page}) => {
  await page.setViewportSize({width:390,height:700});
  await page.goto('/?view=settings');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  const sidebar=page.locator('#workspace-sidebar');
  const nav=page.getByRole('navigation',{name:'メインメニュー'});
  const header=page.getByRole('banner');
  await expect(header).toBeVisible();
  await page.evaluate(()=>window.scrollTo(0,350));
  expect(await page.evaluate(()=>window.scrollY)).toBeGreaterThan(200);
  expect((await header.boundingBox()).y).toBeCloseTo(0,0);
  await header.getByRole('button',{name:'メニューを開く'}).click();
  await expect(sidebar).toBeVisible();
  const goals=nav.getByRole('button',{name:'目標',exact:true});
  const projects=nav.getByRole('button',{name:'プロジェクト',exact:true});
  expect((await goals.boundingBox()).y).toBeLessThan((await projects.boundingBox()).y);
  await page.keyboard.press('Escape');
  await expect(sidebar).toBeHidden();

  await page.setViewportSize({width:1280,height:350});
  await page.evaluate(()=>window.scrollTo(0,0));
  await sidebar.hover();
  await page.mouse.wheel(0,480);
  await expect.poll(()=>sidebar.evaluate(el=>el.scrollTop)).toBeGreaterThan(100);
  expect(await page.evaluate(()=>window.scrollY)).toBe(0);
  await expect(sidebar.getByRole('button',{name:'ログアウト',exact:true})).toBeInViewport();
  const scrollTop=await sidebar.evaluate(el=>el.scrollTop);
  const before=await sidebar.elementHandle();
  await page.locator('[data-act="refresh"]').click();
  await page.waitForFunction(el=>el&&!el.isConnected,before);
  expect(await sidebar.evaluate(el=>el.scrollTop)).toBe(scrollTop);
});

test('creates a goal with its own project and links both directions', async ({page}) => {
  await page.goto('/');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  const nav=page.getByRole('navigation',{name:'メインメニュー'});
  const goals=nav.getByRole('button',{name:'目標',exact:true});
  await expect(goals).toBeVisible();
  const projectTab=nav.getByRole('button',{name:'プロジェクト',exact:true});
  await expect.poll(async()=>{
    const [goalBox,projectBox]=await Promise.all([goals.boundingBox(),projectTab.boundingBox()]);
    return goalBox&&projectBox?projectBox.y-goalBox.y:0;
  }).toBeGreaterThan(0);

  const modifiers=await page.evaluate(()=>/Mac|iPhone|iPad|iPod/.test(navigator.platform)?'Control+Shift+':'Alt+Shift+');
  await page.keyboard.press(modifiers+'B');
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel('目標名').fill('Web目標テスト');
  await dialog.getByLabel('期限').fill('2027-03-31');
  await dialog.getByLabel('状態').selectOption('doing');
  await dialog.getByRole('button',{name:'保存'}).click();
  const goalHeading=page.getByRole('heading',{name:'Web目標テスト',exact:true});
  await expect(goalHeading).toBeVisible();
  await page.getByRole('button',{name:'＋ プロジェクト追加'}).click();
  await expect(dialog.getByLabel('上位目標').locator('option:checked')).toHaveText('Web目標テスト');
  await dialog.getByLabel('プロジェクト名').fill('関連プロジェクトテスト');
  await dialog.getByRole('button',{name:'保存'}).click();
  await page.getByRole('button',{name:'関連プロジェクトテスト',exact:true}).click();
  await expect(page.getByRole('heading',{name:'関連プロジェクトテスト',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'↑ Web目標テスト',exact:true}).click();
  await expect(goalHeading).toBeVisible();
});

test('opens the selected note for reading and remembers the theme', async ({page}) => {
  await page.emulateMedia({colorScheme:'dark'});
  await page.goto('/?view=settings');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  const html=page.locator('html');
  const theme=page.getByLabel('カラーモード');
  await expect(html).toHaveAttribute('data-theme','dark');
  await theme.selectOption('light');
  await expect(html).toHaveAttribute('data-theme','light');
  await theme.selectOption('dark');
  await page.emulateMedia({colorScheme:'light'});
  await page.reload();
  await expect(theme).toHaveValue('dark');
  await expect(html).toHaveCSS('color-scheme','dark');

  const note=await page.request.post('/api/notes',{headers:{'X-Workspace':'1'},
    data:{title:'閲覧専用ノートのテスト',content:'## 表示される本文'}});
  expect(note.status()).toBe(201);
  const {id}=await note.json();
  await page.goto('/?note='+id);
  await page.getByRole('link',{name:'閲覧専用で開く'}).click();
  await expect(page).toHaveURL(new RegExp('/window=notes-viewonly\\?note='+id+'$'));
  await expect(page.getByRole('heading',{name:'表示される本文'})).toBeVisible();
  await expect(page.getByRole('button',{name:'編集',exact:true})).toHaveCount(0);
  const modifiers=await page.evaluate(()=>/Mac|iPhone|iPad|iPod/.test(navigator.platform)?'Control+Shift+':'Alt+Shift+');
  await page.keyboard.press(modifiers+'M');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('link',{name:'ノート一覧'}).click();
  await page.getByRole('link',{name:/閲覧専用ノートのテスト/}).click();
  await expect(page.getByRole('heading',{name:'閲覧専用ノートのテスト'})).toBeVisible();
  await page.getByRole('link',{name:'通常表示'}).click();
  await expect(page.getByRole('button',{name:'編集',exact:true})).toBeVisible();
});

test('keeps the note and timer popups dedicated to their own features', async ({page,context}) => {
  await page.goto('/');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  const sidebar=page.getByRole('navigation',{name:'メインメニュー'});
  const openWindow=page.getByRole('button',{name:'別ウィンドウで開く',exact:true});
  await expect(sidebar).toBeVisible();
  const noteTitle='別ウィンドウで開くノート';
  const response=await page.request.post('/api/notes',{headers:{'X-Workspace':'1'},data:{title:noteTitle}});
  expect(response.status()).toBe(201);
  await page.locator('[data-act=refresh]').click();
  await sidebar.getByRole('button',{name:'ノート',exact:true}).click();
  await page.getByRole('textbox',{name:'検索',exact:true}).fill(noteTitle);
  await expect(page.locator('.note-content h2')).toHaveText(noteTitle);
  const [noteWindow]=await Promise.all([context.waitForEvent('page'),openWindow.click()]);
  await expect(noteWindow.getByRole('heading',{name:noteTitle,exact:true})).toBeVisible();
  await expect(noteWindow).toHaveURL(/\?window=notes&note=/);
  await expect(noteWindow.getByRole('navigation',{name:'メインメニュー'})).toHaveCount(0);
  await expect(noteWindow.getByRole('button',{name:'別ウィンドウで開く',exact:true})).toHaveCount(0);
  await noteWindow.keyboard.press('ControlOrMeta+k');
  await expect(noteWindow.getByRole('dialog')).toHaveCount(0);
  await noteWindow.getByRole('button',{name:'編集',exact:true}).click();
  await expect(noteWindow.getByRole('heading',{name:'編集 / ノート'})).toBeVisible();
  await noteWindow.getByRole('button',{name:'キャンセル'}).click();
  await noteWindow.reload();
  await expect(noteWindow.getByRole('heading',{name:noteTitle,exact:true})).toBeVisible();
  const modifiers=await noteWindow.evaluate(()=>/Mac|iPhone|iPad|iPod/.test(navigator.platform)?'Control+Shift+':'Alt+Shift+');
  await noteWindow.keyboard.press(modifiers+'J');
  await expect(noteWindow.getByRole('dialog')).toHaveCount(0);
  await noteWindow.keyboard.press(modifiers+'M');
  await expect(noteWindow.getByRole('heading',{name:'新規作成 / ノート'})).toBeVisible();
  await noteWindow.close();
  await expect(page.getByRole('heading',{name:'ノート',exact:true})).toBeVisible();
  await sidebar.getByRole('button',{name:'集中タイマー',exact:true}).click();
  const [timerWindow]=await Promise.all([context.waitForEvent('page'),openWindow.click()]);
  await expect(timerWindow.getByRole('heading',{name:'集中タイマー',exact:true})).toBeVisible();
  await expect(timerWindow).toHaveURL(/\?window=focus$/);
  await expect(timerWindow.getByRole('navigation',{name:'メインメニュー'})).toHaveCount(0);
  await expect(timerWindow.getByRole('button',{name:'別ウィンドウで開く',exact:true})).toHaveCount(0);
  await expect(timerWindow.getByRole('heading',{name:'作業履歴'})).toHaveCount(0);
  await expect(timerWindow.getByLabel('カテゴリで絞り込み')).toHaveCount(0);
  await expect(timerWindow.getByLabel('モード')).toHaveCount(0);
  await timerWindow.getByRole('button',{name:'ポモドーロ設定',exact:true}).click();
  const preferences=timerWindow.getByRole('dialog');
  await expect(preferences.getByRole('heading',{name:'ポモドーロ設定'})).toBeVisible();
  await expect(preferences.getByRole('button',{name:'タイマー設定を保存'})).toBeEnabled();
  await preferences.getByRole('button',{name:'閉じる',exact:true}).click();
  await expect(timerWindow.getByRole('heading',{name:'集中タイマー',exact:true})).toBeVisible();
  const timerKey=modifiers+'F';
  await timerWindow.keyboard.press(timerKey);
  await expect(timerWindow.getByRole('button',{name:'一時停止',exact:true})).toBeVisible();
  await timerWindow.keyboard.press(timerKey);
  await expect(timerWindow.getByRole('button',{name:'再開',exact:true})).toBeVisible();
  await timerWindow.getByRole('button',{name:'途中終了',exact:true}).click();
  await expect(timerWindow.getByRole('button',{name:'ポモドーロを開始',exact:true})).toBeEnabled();
  await timerWindow.close();
});

test('creates tasks, events and notes with defaults and preserves existing bindings', async ({page}) => {
  await page.goto('/?view=settings');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  const taskKey=page.getByRole('textbox',{name:'タスクを登録',exact:true});
  const eventKey=page.getByRole('textbox',{name:'予定を登録',exact:true});
  const noteKey=page.getByRole('textbox',{name:'ノートを作成',exact:true});
  const modifiers=await page.evaluate(()=>/Mac|iPhone|iPad|iPod/.test(navigator.platform)?'Ctrl+Shift+':'Alt+Shift+');
  await expect(taskKey).toHaveValue(modifiers+'J');
  await expect(eventKey).toHaveValue(modifiers+'E');
  await expect(noteKey).toHaveValue(modifiers+'M');
  const checkShortcut=key=>page.keyboard.press((modifiers+key).replace(/^Ctrl\+/,'Control+'));
  const editor=page.locator('#editor');
  const taskTitle='ショートカットで登録したタスク';
  const eventTitle='ショートカットで登録した予定';
  const noteTitle='ショートカットで作成したノート';
  await checkShortcut('J');
  await expect(editor.getByRole('heading',{name:'新規作成 / タスク'})).toBeVisible();
  await editor.getByLabel('タイトル').fill(taskTitle);
  await editor.getByRole('button',{name:'保存',exact:true}).click();
  await expect(editor).toBeHidden();
  await checkShortcut('E');
  await expect(editor.getByRole('heading',{name:'新規作成 / 予定'})).toBeVisible();
  await editor.getByLabel('タイトル').fill(eventTitle);
  await editor.getByRole('button',{name:'保存',exact:true}).click();
  await expect(editor).toBeHidden();
  await checkShortcut('M');
  await expect(editor.getByRole('heading',{name:'新規作成 / ノート'})).toBeVisible();
  await editor.getByLabel('タイトル').fill(noteTitle);
  await editor.getByRole('button',{name:'保存',exact:true}).click();
  await expect(editor).toBeHidden();
  const state=await (await page.request.get('/api/state')).json();
  expect(state.tasks).toEqual(expect.arrayContaining([expect.objectContaining({title:taskTitle})]));
  expect(state.events).toEqual(expect.arrayContaining([expect.objectContaining({title:eventTitle})]));
  expect(state.notes).toEqual(expect.arrayContaining([expect.objectContaining({title:noteTitle})]));
  await page.evaluate(key=>localStorage.setItem('workspace.shortcuts',JSON.stringify({home:key})),modifiers+'J');
  await page.reload();
  await expect(page.getByRole('textbox',{name:'ホーム',exact:true})).toHaveValue(modifiers+'J');
  await expect(taskKey).toHaveValue('');
  await checkShortcut('J');
  await expect(page.getByRole('heading',{name:'ホーム',exact:true})).toBeVisible();
});

test('saves unique keyboard shortcuts and keeps them inactive while typing', async ({page}) => {
  await page.goto('/?view=settings');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  const notesKey=page.getByRole('textbox',{name:'ノート',exact:true});
  const homeKey=page.getByRole('textbox',{name:'ホーム',exact:true});
  const searchKey=page.getByRole('textbox',{name:'横断検索',exact:true});
  await notesKey.press('n');
  await searchKey.press('Alt+Shift+S');
  await homeKey.press('n');
  await expect(page.locator('#toast')).toContainText('「ノート」に設定済み');
  await expect(homeKey).toHaveValue('');
  await page.reload();
  await expect(notesKey).toHaveValue('N');
  await expect(searchKey).toHaveValue('Alt+Shift+S');
  await page.keyboard.press('n');
  await expect(page.getByRole('heading',{name:'ノート',exact:true})).toBeVisible();
  const notesSearch=page.getByRole('textbox',{name:'検索',exact:true});
  await notesSearch.press('Alt+Shift+S');
  const searchPanel=page.getByRole('dialog',{name:'横断検索'});
  await expect(searchPanel).toBeHidden();
  await notesSearch.blur();
  await page.keyboard.press('Alt+Shift+S');
  await expect(searchPanel).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'設定',exact:true}).click();
  await page.getByRole('button',{name:'ノートのショートカットを解除'}).click();
  await expect(notesKey).toHaveValue('');
  await page.reload();
  await expect(notesKey).toHaveValue('');
  await page.keyboard.press('n');
  await expect(page.getByRole('heading',{name:'設定',exact:true})).toBeVisible();
});

test('finds and executes commands by name or assigned key in the palette', async ({page}) => {
  await page.goto('/?view=settings');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  const notesKey=page.getByRole('textbox',{name:'ノート',exact:true});
  await notesKey.press('Shift+F8');
  await notesKey.blur();
  await page.keyboard.press('ControlOrMeta+k');
  const palette=page.getByRole('dialog',{name:'コマンドパレット'});
  const query=palette.getByRole('combobox',{name:'コマンドを検索'});
  await expect(query).toBeFocused();
  await query.press('ArrowDown');
  await expect(palette.getByRole('option',{name:'ホーム',exact:true})).toHaveAttribute('aria-selected','true');
  await query.fill('shift+f8');
  await expect(palette.getByRole('option')).toHaveText('ノートShift+F8');
  await query.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page.getByRole('heading',{name:'ノート',exact:true})).toBeVisible();
  const paletteButton=page.getByRole('button',{name:'コマンドパレット',exact:true});
  await expect(paletteButton).toHaveCount(0);
  await page.getByRole('button',{name:'横断検索',exact:true}).click();
  const searchPanel=page.getByRole('dialog',{name:'横断検索'});
  const searchQuery=searchPanel.getByRole('searchbox',{name:'検索語'});
  await searchQuery.fill('入力中の検索語');
  await searchPanel.getByRole('button',{name:'コマンドパレット',exact:true}).click();
  await expect(query).toBeFocused();
  await query.press('Escape');
  await expect(searchQuery).toHaveValue('入力中の検索語');
  await searchPanel.getByRole('button',{name:'コマンドパレット',exact:true}).click();
  await query.fill('ノートを作成');
  await palette.getByRole('option',{name:/ノートを作成/}).click();
  await expect(palette).toBeHidden();
  await expect(searchPanel).toBeHidden();
  await expect(page.getByRole('heading',{name:'新規作成 / ノート'})).toBeVisible();
  await expect(page.locator('.topbar h1')).toHaveText('ノート');
});

test('orders filtered notes while keeping pinned notes at the top', async ({page}) => {
  await page.goto('/');
  await page.locator('#login-form [name=credential]').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  const notesButton=page.locator('.nav [data-id=notes]');
  await expect(notesButton).toBeVisible();
  for(const [letter,pinned] of [['B',false],['A',false],['Z',true]]){
    const response=await page.request.post('/api/notes',{headers:{'X-Workspace':'1'},data:{title:'順序の確認 '+letter,pinned}});
    expect(response.ok()).toBeTruthy();
  }
  await page.locator('[data-act=refresh]').click();
  await notesButton.click();
  await page.getByRole('textbox',{name:'検索'}).fill('順序の確認');
  const sort=page.getByRole('combobox',{name:'並び順'});
  await sort.selectOption('title');
  await expect(page.locator('#note-list .note-row strong')).toHaveText(['★ 順序の確認 Z','順序の確認 A','順序の確認 B']);
  await page.reload();
  await notesButton.click();
  await expect(sort).toHaveValue('title');
});

function trackTimerSounds(){
  const start=AudioBufferSourceNode.prototype.start;
  window.played=[];
  AudioBufferSourceNode.prototype.start=function(...args){
    window.played.push(Math.round(this.buffer.duration*1000));
    return start.apply(this,args);
  };
}

test('saves phase-specific sounds and plays a newly completed phase once', async ({page}) => {
  await page.addInitScript(trackTimerSounds);
  await page.goto('/?view=settings');
  await page.locator('#login-form [name=credential]').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  await page.getByRole('combobox',{name:'集中終了',exact:true}).selectOption('bell');
  await page.getByRole('combobox',{name:'長休憩の終了',exact:true}).selectOption('chime');
  await expect(page.getByRole('combobox',{name:'短休憩・単発休憩の終了',exact:true})).toHaveValue('off');
  await page.reload();
  await expect(page.getByRole('combobox',{name:'長休憩の終了',exact:true})).toHaveValue('chime');
  await page.getByRole('button',{name:'集中終了の音を試聴'}).click();
  await expect.poll(()=>page.evaluate(()=>window.played)).toEqual([390]);
  const ended_at=new Date().toISOString();
  await page.route('**/api/timer/completions',route=>route.fulfill({json:{
    history:[{id:'test-long-break',kind:'break',break_type:'long',ended_at}],server_now:new Date().toISOString(),
  }}));
  await page.locator('#timer-preferences [name=focus_minutes]').focus();
  await expect.poll(()=>page.evaluate(()=>window.played)).toEqual([390,530]);
  await page.waitForResponse(response=>new URL(response.url()).pathname==='/api/timer/completions');
  await expect.poll(()=>page.evaluate(()=>window.played.length)).toBe(2);
});

test('plays the configured start and clock tick sounds only while the timer runs', async ({page}) => {
  await page.addInitScript(trackTimerSounds);
  await page.goto('/?view=focus');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  await expect(page.getByRole('heading',{name:'集中タイマー',exact:true})).toBeVisible();
  const headers={'X-Workspace':'1'};
  expect((await page.request.put('/api/timer/sounds',{headers,data:{start:'bell',tick:'clock'}})).ok()).toBeTruthy();
  await page.reload();
  try{
    await page.getByRole('button',{name:'ポモドーロを開始'}).click();
    await expect.poll(()=>page.evaluate(()=>window.played.slice(0,2))).toEqual([390,70]);
    await page.getByRole('button',{name:'一時停止',exact:true}).click();
    await expect(page.getByRole('button',{name:'再開',exact:true})).toBeVisible();
    const tickCount=await page.evaluate(()=>window.played.length);
    await page.waitForTimeout(1250);
    expect(await page.evaluate(()=>window.played.length)).toBe(tickCount);
  }finally{
    const {timer}=await (await page.request.get('/api/watch')).json();
    if(timer)await page.request.post('/api/timer/action',{headers,data:{action:'stop',id:timer.id}});
    await page.request.put('/api/timer/sounds',{headers,data:{start:'off',tick:'off'}});
  }
});

test('searches over the current view, preserves it on close and opens a matching note', async ({page}) => {
  await page.goto('/');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  await expect(page.getByRole('heading',{name:'ホーム',exact:true})).toBeVisible();
  for(const [collection,data] of [
    ['tasks',{title:'横断テスト作業'}],
    ['notes',{title:'検索で開くノート',content:'本文の横断テスト'}],
  ]){
    const response=await page.request.post('/api/'+collection,{headers:{'X-Workspace':'1'},data});
    expect(response.status()).toBe(201);
  }
  await page.getByRole('button',{name:'タスク',exact:true}).click();
  const taskSearch=page.getByRole('textbox',{name:'検索',exact:true});
  await taskSearch.fill('タスクの絞り込み');
  const searchButton=page.getByRole('button',{name:'横断検索',exact:true});
  await searchButton.click();
  const panel=page.getByRole('dialog',{name:'横断検索'});
  const query=panel.getByRole('searchbox',{name:'検索語'});
  await expect(query).toBeFocused();
  await expect(page.locator('.topbar h1')).toHaveText('タスク');
  await panel.getByRole('button',{name:'閉じる',exact:true}).click();
  await expect(panel).toBeHidden();
  await expect(taskSearch).toHaveValue('タスクの絞り込み');
  await expect(searchButton).toBeFocused();
  await searchButton.click();
  await query.fill('横断テスト');
  const search=panel.getByRole('button',{name:'検索',exact:true});
  await search.click();
  const result=page.locator('#workspace-search-results');
  await expect(result.getByRole('status')).toHaveText('2件');
  await expect(result.getByRole('button',{name:/横断テスト作業/})).toBeVisible();
  await page.getByRole('combobox',{name:'種類'}).selectOption('notes');
  await search.click();
  await expect(result.getByRole('status')).toHaveText('1件');
  await result.getByRole('button',{name:/検索で開くノート/}).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('heading',{name:'ノート',exact:true})).toBeVisible();
  await expect(page.locator('.note-row.chosen')).toContainText('検索で開くノート');
});

test('uses one timer screen for Pomodoro and single sessions', async ({ page }) => {
  await page.goto('/?view=focus');
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', {name:'ログイン',exact:true}).click();
  await expect(page.locator('h1')).toHaveText('集中タイマー');
  await expect(page.getByLabel('モード')).toHaveValue('pomodoro');
  await page.getByRole('button', {name:'ポモドーロを開始'}).click();
  await expect(page.locator('.timer-ring')).toContainText('1/4');
  await page.getByRole('button', {name:'一時停止',exact:true}).click();
  await expect(page.getByRole('button', {name:'再開',exact:true})).toBeVisible();
  await page.getByRole('button', {name:'途中終了',exact:true}).click();
  await page.getByLabel('モード').selectOption('single-break');
  await expect(page.getByLabel('短休憩（分）')).toBeHidden();
  await expect(page.locator('#custom-timer [name=minutes]')).toHaveValue('5');
  await page.getByRole('button', {name:'開始',exact:true}).click();
  await expect(page.getByRole('heading', {name:'単発タイマー'})).toBeVisible();
  await expect(page.locator('.timer-ring')).toContainText('休憩');
  await page.getByRole('button', {name:'途中終了',exact:true}).click();
  await expect(page.getByRole('button', {name:'途中終了',exact:true})).toBeHidden();
});

test('persists Pomodoro preferences and shows skip and reset without counting a focus round', async ({page}) => {
  await page.goto('/?view=settings');
  await page.locator('#login-form [name=credential]').fill('workspace-browser-fixture');
  await page.getByRole('button',{name:'ログイン',exact:true}).click();
  await page.getByLabel('長休憩（分）').fill('20');
  await page.getByLabel('休憩を自動開始').uncheck();
  await page.getByRole('button',{name:'タイマー設定を保存'}).click();
  await expect(page.locator('#toast')).toContainText('ポモドーロ設定を保存しました');
  await page.reload();
  await expect(page.getByLabel('長休憩（分）')).toHaveValue('20');
  await expect(page.getByLabel('休憩を自動開始')).not.toBeChecked();
  await page.locator('.nav [data-id=focus]').click();
  await page.getByRole('button',{name:'ポモドーロを開始'}).click();
  const timer=page.locator('.timer');
  await expect(timer.getByRole('progressbar')).toBeVisible();
  await timer.getByRole('button',{name:'スキップ'}).click();
  await expect(timer.locator('.timer-ring')).toContainText('短休憩');
  await expect(timer).toContainText('集中完了 0/4');
  await expect(timer.getByRole('button',{name:'開始',exact:true})).toBeVisible();
  await timer.getByRole('button',{name:'スキップ'}).click();
  await expect(timer.locator('.timer-ring')).toContainText('集中');
  await timer.getByRole('button',{name:'開始',exact:true}).click();
  await expect(timer.getByRole('button',{name:'一時停止',exact:true})).toBeVisible();
  await timer.getByRole('button',{name:'リセット'}).click();
  await expect(timer.locator('#timer-value')).toHaveText('25:00');
  await expect(timer.getByRole('button',{name:'開始',exact:true})).toBeVisible();
  await timer.getByRole('button',{name:'途中終了'}).click();
  await expect(timer.getByRole('button',{name:'途中終了'})).toBeHidden();
  await page.locator('.nav [data-id=settings]').click();
  await page.getByLabel('長休憩（分）').fill('15');
  await page.getByLabel('休憩を自動開始').check();
  await page.getByRole('button',{name:'タイマー設定を保存'}).click();
  await expect(page.locator('#toast')).toContainText('ポモドーロ設定を保存しました');
});

test('PWA serves a public offline page and keeps authenticated responses uncached', async ({page,context}) => {
  await page.goto('/');
  const manifest=await (await page.request.get('/manifest.webmanifest')).json();
  expect(manifest.display).toBe('standalone');
  for(const icon of manifest.icons){
    const response=await page.request.get(icon.src);
    expect(response.headers()['content-type']).toBe('image/png');
    expect((await response.body()).readUInt32BE(16)).toBe(parseInt(icon.sizes,10));
  }
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  await expect.poll(()=>page.evaluate(()=>Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', {name:'ログイン',exact:true}).click();
  await expect(page.getByRole('heading',{name:'ホーム',exact:true})).toBeVisible();
  const cached=await page.evaluate(async()=>{
    const paths=[];
    for(const key of await caches.keys())for(const request of await (await caches.open(key)).keys())paths.push(new URL(request.url).pathname);
    return paths.sort();
  });
  expect(cached).toEqual(['/icons/workspace-192.png','/offline.html']);
  const focusURL=url=>url.pathname==='/'&&url.searchParams.get('view')==='focus';
  await context.route(focusURL,route=>route.request().serviceWorker()
    ?route.abort('internetdisconnected'):route.continue());
  await context.setOffline(true);
  try{
    await page.goto('/?view=focus');
    await expect(page.getByRole('heading',{name:'オフラインです'})).toBeVisible();
    expect(await page.evaluate(()=>fetch('/api/state').then(()=>true,()=>false))).toBe(false);
  }finally{
    await context.setOffline(false);
    await context.unroute(focusURL);
  }
  await page.getByRole('link',{name:'再試行'}).click();
  await expect(page.getByRole('heading',{name:'集中タイマー',exact:true})).toBeVisible();
});

test('the service worker displays a push and routes its click to the timer', async ({page,context}) => {
  await page.goto('/');
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', {name:'ログイン',exact:true}).click();
  await expect(page.getByRole('heading',{name:'ホーム',exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>Boolean(navigator.serviceWorker.controller))).toBe(true);
  const worker=context.serviceWorkers()[0];
  const notification=await worker.evaluate(async()=>{
    let displayed;
    const original=self.registration.showNotification;
    self.registration.showNotification=async(title,options)=>{displayed={title,...options};};
    try{
      const event=Object.assign(new Event('push'),{
        data:{json:()=>({body:'集中時間が終了しました',tag:'0123456789abcdef0123456789abcdef',target:'/?view=focus'})},
        waitUntil:()=>{},
      });
      self.dispatchEvent(event);
      return displayed;
    }finally{self.registration.showNotification=original;}
  });
  expect(notification).toMatchObject({title:'Personal Workspace',body:'集中時間が終了しました',data:{target:'/?view=focus'}});
  const closed=await worker.evaluate(async data=>{
    const matchAll=self.clients.matchAll.bind(self.clients);
    const windows=await matchAll({type:'window'});
    // Replace focus for a synthetic click. The actual WindowClient still delivers postMessage.
    self.clients.matchAll=async()=>windows.map(window=>({url:window.url,focus:async()=>window}));
    let completion;
    let closed=false;
    try{
      const event=Object.assign(new Event('notificationclick'),{
        notification:{data,close(){closed=true;}},
        waitUntil:promise=>{completion=promise;},
      });
      self.dispatchEvent(event);
      await completion;
      return closed;
    }finally{self.clients.matchAll=matchAll;}
  },notification.data);
  expect(closed).toBe(true);
  await expect(page.getByRole('heading',{name:'集中タイマー',exact:true})).toBeVisible();
  await expect(page).toHaveURL('/?view=focus');
});

test('registers and manages a push device in settings', async ({page,context}) => {
  const endpoint='https://fcm.googleapis.com/fcm/send/playwright';
  const keys={p256dh:createECDH('prime256v1').generateKeys().toString('base64url'),auth:randomBytes(16).toString('base64url')};
  await page.addInitScript(({endpoint,keys})=>{
    let local=null;
    Object.defineProperty(Notification,'permission',{get:()=> 'granted'});
    PushManager.prototype.getSubscription=async()=>local;
    PushManager.prototype.subscribe=async options=>{
      local={endpoint,options,toJSON:()=>({endpoint,keys}),unsubscribe:async()=>{local=null;return true;}};
      return local;
    };
  },{endpoint,keys});
  await page.goto('/?view=settings');
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', {name:'ログイン',exact:true}).click();
  const name=page.getByLabel('この端末の名前');
  await name.fill('テスト端末');
  await page.evaluate(()=>window.dispatchEvent(Object.assign(new Event('beforeinstallprompt',{cancelable:true}),{prompt:async()=>{}})));
  await expect(name).toHaveValue('テスト端末');
  await page.getByRole('button',{name:'この端末を登録'}).click();
  await expect(page.locator('#toast')).toContainText('この端末に通知を登録しました');
  const device=page.locator('.push-device').filter({hasText:'テスト端末'});
  await expect(device.getByRole('heading')).toContainText('このブラウザ');
  const request=context.waitForEvent('request',{predicate:request=>/\/notifications\/devices\/[^/]+\/test$/.test(request.url())});
  await page.route('**/api/notifications/devices/*/test',route=>route.fulfill({status:202,json:{queued:true}}));
  await device.getByRole('button',{name:'テスト通知'}).click();
  expect((await request).method()).toBe('POST');
  await expect(page.locator('#toast')).toContainText('送信キュー');
  await device.getByLabel('この端末の通知').uncheck();
  await device.getByRole('button',{name:'保存'}).click();
  await expect(device.getByRole('button',{name:'テスト通知'})).toBeHidden();
  page.once('dialog',dialog=>dialog.accept());
  await device.getByRole('button',{name:'登録を削除'}).click();
  await expect(device).toHaveCount(0);
});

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
  await page.getByRole('button', { name: '途中終了', exact: true }).click();
  await expect(page.getByRole('button', { name: '途中終了', exact: true })).toBeHidden();

  await page.locator('.nav-item').filter({ hasText: 'タスク' }).click();
  await page.locator('.task-row').filter({ hasText: title }).getByRole('button', { name: '集中', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'タスク', exact: true })).toBeVisible();
  await expect(notification).toBeVisible();
  await notification.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('h1')).toBeFocused();
  await expect(page.locator('.timer').getByText(title)).toBeVisible();
  await page.getByRole('button', { name: '途中終了', exact: true }).click();
  await expect(page.getByRole('button', { name: '途中終了', exact: true })).toBeHidden();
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
  await expect(page.getByRole('heading', { name: 'ログイン', exact: true })).toBeVisible();
  await expect(page.getByText('v' + version, { exact: true })).toBeVisible();
  await page.getByLabel('パスワード').fill('workspace-browser-fixture');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.locator('link[href="/assets/vendor/editor.css"]')).toHaveCount(1);
  await page.locator('.nav-item').filter({ hasText: 'ノート' }).click();
  await page.locator('[data-act="new-note"]').first().click();
  const dialog = page.locator('#editor');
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
  const dialog = page.locator('#editor');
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
  const dialog = page.locator('#editor');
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
  const dialog = page.locator('#editor');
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
  const start = dialog.locator('[name="start_at"]');
  const date = (await start.inputValue()).slice(0, 10);
  await start.fill(`${date}T10:00`);
  await dialog.locator('[name="end_at"]').fill(`${date}T11:00`);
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
