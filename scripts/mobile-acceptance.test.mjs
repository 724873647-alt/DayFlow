import versions from "../shared/android-versions.json" with { type: "json" };
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { Pool } from 'pg';
import { chromium } from 'playwright-core';
import { runMigrations } from '../dist-server/migration-runner.js';
import { migrations } from '../dist-server/migrations.js';
import { installSessionAuth } from '../dist-server/session-auth.js';
import { activateCredentials, postgresSessionStore } from '../dist-server/session-store.js';

// Never fall back to .env, the manual acceptance database or the user's ordinary schema.
const url = URL.parse(process.env.DAYFLOW_TEST_DATABASE_URL);
if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || url.search || url.hash ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/^\/dayflow_v2_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
  throw Error('需要本机专用 DAYFLOW_TEST_DATABASE_URL，例如数据库 dayflow_v2_test_ci。');
}
const schema = 'mobile_test_' + randomUUID().replaceAll('-', '');
const admin = new Pool({ connectionString: url.href });
const password = randomUUID();
let pool, server, origin, browser, created;
const capacity = minutes => ({ minutes: Array(7).fill(minutes), buffer: 0, unknown: 15 });

before(async () => {
  await admin.query('CREATE SCHEMA ' + schema);
  created = true;
  url.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = url.href;
  ({ pool } = await import('../dist-server/db.js'));
  assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name, schema);
  await runMigrations(pool, migrations);
  await pool.query('INSERT INTO capacity_preferences(id,preferences) VALUES (1,$1) ON CONFLICT(id) DO UPDATE SET preferences=$1', [capacity(360)]);
  const { router } = await import('../dist-server/routes.js');
  const app = express();
  const generation = await activateCredentials(pool, randomUUID());
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  app.use(express.json());
  installSessionAuth(app, 'mobile', password, origin, postgresSessionStore(pool), generation);
  app.use('/api/ai', (_req, res) => res.sendStatus(403));
  app.use('/api', router);
  app.use(express.static('dist'));
  browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
});

after(async () => {
  try {
    await browser?.close();
    server?.closeAllConnections();
    server?.close();
    await pool?.end();
  } finally {
    try { if (created) await admin.query('DROP SCHEMA ' + schema + ' CASCADE'); }
    finally { await admin.end(); }
  }
});

const button = (root, name) => root.getByRole('button', { name, exact: true });
const visible = locator => locator.waitFor({ state: 'visible' });
const hidden = locator => locator.waitFor({ state: 'hidden' });
const card = (page, title) => page.locator('.task-card').filter({ hasText: title });
const selectPage = (page, name) => page.getByRole('link', { name, exact: true }).click();
const summary = (root, title) => root.locator('summary').filter({ hasText: title }).click();

async function login(t, tab, mobile = true) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile, hasTouch: mobile, locale: 'zh-CN',
    // Keep the entire run away from local midnight, including on CI.
    timezoneId: new Date().getUTCHours() < 12 ? 'Asia/Tokyo' : 'America/Los_Angeles',
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await page.context().close(); assert.deepEqual(errors, []); });
  page.setDefaultTimeout(6000);
  await page.goto(origin + '/#/' + tab);
  await page.locator('[autocomplete=username]').fill('mobile');
  await page.locator('[autocomplete=current-password]').fill(password);
  await button(page, '登录 DayFlow').click();
  await page.locator('.today-workspace').waitFor({ state: 'attached' });
  await hidden(page.locator('.today-offline'));
  return page;
}

async function refresh(page, event = 'focus') {
  const read = page.waitForResponse(origin + '/api/tasks');
  await page.evaluate(type => window.dispatchEvent(new Event(type)), event);
  await read;
}

async function createTask(page, title) {
  await button(page, '快捷创建').tap();
  await page.getByLabel('任务名称').fill(title);
  await button(page, '创建任务').click();
  await visible(card(page, title));
}

async function touch(page, target, dx, dy = 0, hold = 0) {
  await target.evaluate(node => node.scrollIntoView({ block: 'center' }));
  const box = await target.boundingBox();
  const input = await page.context().newCDPSession(page);
  try {
    const point = i => ({ x: box.x + box.width / 2 + dx * i, y: box.y + box.height / 2 + dy * i });
    await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(0)] });
    if (hold) await page.waitForTimeout(hold);
    if (dx || dy) for (const fraction of [0.25, 0.6, 1]) {
      await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(fraction)] });
    }
    await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally { await input.detach(); }
}

test('M04 · long press, scroll, swipe, undo and early completion across calendar days', async t => {
  const page = await login(t, 'tasks');
  const title = '滑动验收';
  await touch(page, button(page, '快捷创建'), 0, 0, 650);
  await visible(page.getByRole('dialog', { name: '智能录入' }));
  await page.keyboard.press('Escape');
  await createTask(page, title);
  const task = card(page, title);
  const feedback = page.locator('.task-feedback');
  await touch(page, task, 16, -80);
  await visible(task.getByText('待安排'));
  assert.equal(await page.locator('dialog[open],.task-feedback').count(), 0);
  await touch(page, task, -104);
  const date = page.locator('.task-schedule input[type=date]');
  const today = await date.inputValue();
  await button(page, '明天').click();
  const tomorrow = await date.inputValue();
  assert.notEqual(tomorrow, today);
  await visible(page.locator('.task-schedule .calendar-date-input').getByText(/年.+月.+日/));
  await button(page, '保存日期').click();
  await visible(task.getByText(/计划 · .*年.*月.*日/));
  await button(feedback, '撤销').click();
  await visible(task.getByText('待安排'));
  await touch(page, task, -102);
  await date.fill(tomorrow);
  await button(page, '保存日期').click();
  await visible(task.getByText(/计划 ·/));
  await touch(page, task, 104);
  await visible(feedback.getByText('已完成 · ' + title));
  await button(feedback, '撤销').click();
  await visible(button(page, '完成任务 ' + title));
  await touch(page, task, 108);
  await visible(feedback.getByText('已完成 · ' + title));
  await page.reload();
  await summary(page, '已完成 ·');
  await visible(button(page, '撤销完成 ' + title));
  await selectPage(page, '日历');
  await button(page, '日').click();
  await page.getByLabel('查看日期').fill(tomorrow);
  await visible(page.locator('.calendar-task-title[data-completed=true]').filter({ hasText: title }));
  await button(page, '实际完成').click();
  await hidden(page.locator('.calendar-task-title').filter({ hasText: title }));
  await button(page, '返回今天').click();
  await visible(page.locator('.calendar-task-title').filter({ hasText: title }));
});

test('M05 · capacity rejection, today progress and actual list follow completion and undo', async t => {
  const page = await login(t, 'tasks');
  const title = '工作台验收';
  await createTask(page, title);
  await selectPage(page, '今日');
  await summary(page, '未安排任务');
  const assign = button(page, '安排今天：' + title);
  await pool.query('UPDATE capacity_preferences SET preferences=$1 WHERE id=1', [capacity(0)]);
  try {
    await assign.click();
    await visible(page.locator('.today-error').filter({ hasText: '容量' }));
    await visible(assign);
  } finally {
    await pool.query('UPDATE capacity_preferences SET preferences=$1 WHERE id=1', [capacity(360)]);
  }
  await assign.click();
  const plan = page.getByRole('region', { name: '今日计划', exact: true });
  await button(plan, '完成：' + title).click();
  await visible(page.locator('.today-ring[aria-valuenow="100"]'));
  await summary(page, '今日实际完成');
  const actual = page.locator('.today-disclosure').filter({ hasText: '今日实际完成' });
  await button(actual, '撤销完成：' + title).click();
  await visible(page.locator('.today-ring[aria-valuenow="0"]'));
  await hidden(actual.getByText(title));
  await visible(button(plan, '完成：' + title));
});

const goalTab = (page, name) => page.getByRole('tab', { name, exact: true });
const selectedTab = (page, name) => page.getByRole('tab', { name, exact: true, selected: true });

test('04-16 · first use, flexible-only default, device choice, and history without repeating onboarding', async t => {
  const phone = await login(t, 'goals');
  await visible(selectedTab(phone, '项目'));
  const intro = phone.locator('.goals-intro:visible');
  await visible(intro.getByText(/装修新房/));
  await visible(intro.getByText(/每周运动 3 次/));
  await visible(button(phone, '新建项目'));
  await hidden(button(phone, '新建灵活目标'));
  await goalTab(phone, '灵活目标').tap();
  await hidden(button(phone, '新建项目'));
  await button(phone, '新建灵活目标').tap();
  const title = '每周三次散步';
  await phone.getByLabel('目标名称').fill(title);
  await button(phone, '创建目标').tap();
  const card = phone.locator('.flexible-card:visible').filter({ hasText: title });
  await visible(card);
  await hidden(intro);

  const pc = await login(t, 'goals', false);
  await visible(selectedTab(pc, '灵活目标'));
  await visible(pc.getByRole('tabpanel').getByText(title));
  await goalTab(pc, '灵活目标').press('ArrowLeft');
  await visible(selectedTab(pc, '项目'));
  assert.ok(await goalTab(pc, '项目').evaluate(el => el === document.activeElement));
  await visible(pc.getByText('暂无当前项目。'));
  await hidden(pc.locator('.goals-intro:visible'));
  await selectPage(pc, '今日');
  await selectPage(pc, '目标');
  await visible(selectedTab(pc, '项目'));
  await pc.reload();
  await visible(selectedTab(pc, '项目'));
  await phone.reload();
  await visible(selectedTab(phone, '灵活目标'));
  await visible(card);
  await button(card, '完成一次').tap();
  await visible(card.getByText(/1\/4 次/));
  await summary(card, '目标设置');
  phone.once('dialog', dialog => dialog.accept());
  await button(card, '删除目标').tap();
  await visible(phone.getByText('暂无当期灵活目标。'));
  await phone.reload();
  await visible(phone.getByText('暂无当期灵活目标。'));
  await hidden(intro);
  await button(phone, '已结束和已删除的目标').tap();
  await visible(button(phone.getByRole('tabpanel'), title));
});

test('04-16 · late goal data and failed reads cannot override an explicit selection or show onboarding', async t => {
  const page = await login(t, 'today');
  const pending = Promise.withResolvers();
  const path = '**/api/flexible-goals?*checkHistory=true';
  const started = page.waitForRequest(path);
  await page.route(path, async route => {
    await pending.promise;
    await route.fulfill({ status: 503, json: { error: '读取失败' } });
  }, { times: 1 });
  await selectPage(page, '目标');
  try {
    await started;
    await goalTab(page, '灵活目标').tap();
    await visible(selectedTab(page, '灵活目标'));
  } finally { pending.resolve(); }
  await visible(page.getByRole('tabpanel').getByRole('alert'));
  await hidden(page.locator('.goals-intro:visible'));
  await refresh(page);
  await hidden(page.getByRole('tabpanel').getByRole('alert'));
  await visible(selectedTab(page, '灵活目标'));
});

test('M06 · next step stays in project, progress, lifecycle and single celebration', async t => {
  const page = await login(t, 'goals');
  const project = page.locator('.projects-view');
  await button(project, '新建项目').click();
  await page.getByLabel('项目名称').fill('联合验收项目');
  await button(page, '保存项目').click();
  await page.getByLabel('子任务名称').fill('项目第一步');
  await button(project, '添加子任务').click();
  await button(project.locator('.project-next'), '项目第一步').click();
  const checkbox = project.getByRole('checkbox', { name: '项目第一步' });
  assert.equal(new URL(page.url()).hash, '#/goals');
  assert.equal(await checkbox.evaluate(node => node === document.activeElement), true);
  assert.equal(await checkbox.isChecked(), false);
  await checkbox.tap();
  await visible(project.getByText('子任务已完成 1/1'));
  await button(project, '撤销').click();
  await visible(project.getByText('子任务已完成 0/1'));
  await summary(project, '项目操作');
  await button(project, '暂停项目').click();
  await button(project, '继续项目').click();
  await visible(button(project, '暂停项目'));
  await button(project, '归档项目').click();
  await visible(button(project, '取消归档'));
  await hidden(checkbox);
  await hidden(page.getByLabel('子任务名称'));
  await button(project, '取消归档').click();
  await summary(project, '项目操作');
  await button(project, '继续项目').click();
  await visible(button(project, '暂停项目'));
  await checkbox.tap();
  await visible(project.getByText('子任务已完成 1/1'));
  for (const first of [true, false]) {
    await button(project, '完成项目').click();
    await button(page, '仅完成项目').click();
    await visible(button(project, '重新开启项目'));
    assert.equal(await project.locator('[data-celebration=true]').count(), Number(first));
    if (first) await button(project, '撤销').click();
  }
  await selectPage(page, '更多');
  await summary(page, '成长足迹');
  await visible(page.locator('.growth-footprints').getByText('联合验收项目'));
});

test('M06 · the add form and the actual next checkbox stay in the first viewport of a long project', async t => {
  const page = await login(t, 'goals');
  const project = page.locator('.projects-view');
  const name = '本周分享计划'.repeat(16);
  await button(project, '新建项目').tap();
  await page.getByLabel('项目名称').fill(name);
  await summary(page.locator('.project-editor'), '项目详情');
  await page.getByLabel('项目目标').fill('整理分享资料和演讲提纲。'.repeat(80));
  await page.getByLabel('目标日期').fill('2031-02-03');
  await button(page, '保存项目').tap();
  const field = project.getByLabel('子任务名称');
  const add = button(project, '添加子任务');
  await visible(field);
  await add.tap();
  assert.equal(await field.evaluate(node => node === document.activeElement), true);
  await visible(project.getByText('子任务已完成 0/0'));
  await visible(project.getByText('目标日期 2031年2月3日'));
  await hidden(button(page, '新建灵活目标'));
  await hidden(page.getByRole('tablist', { name: '目标类型' }));
  await hidden(button(project, '生成日期建议（无需 AI）'));
  const titles = ['确认主题', '拟定大纲', '整理资料', '制作幻灯片', '安排试讲', '补充案例'.repeat(45)];
  for (const [i, title] of titles.entries()) {
    await field.fill(title);
    if (i === 0) await field.press('Enter');
    else await add.tap();
    await visible(project.getByText('子任务已完成 0/' + (i + 1)));
  }
  await button(project, '返回项目列表').tap();
  await visible(selectedTab(page, '项目'));
  await visible(goalTab(page, '灵活目标'));
  await hidden(button(page, '新建灵活目标'));
  await button(project, name).tap();
  const next = project.locator('.project-next');
  const first = project.getByRole('checkbox', { name: titles[0] });
  await visible(first);
  assert.equal(await project.getByRole('checkbox').count(), titles.length);
  assert.equal((await project.innerText()).split(titles[0]).length - 1, 1);
  assert.equal(await next.getByRole('checkbox').getAttribute('id'), await first.getAttribute('id'));

  for (const [width, height] of [[390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light', reducedMotion: 'reduce' });
    const nav = await page.locator('.workspace-links').boundingBox();
    assert.equal(await page.evaluate(() => scrollY === 0 && document.documentElement.scrollWidth <= innerWidth), true);
    for (const control of [field, add, first, button(next, titles[0])]) {
      const box = await control.boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44 && box.y >= 0 && box.y + box.height <= nav.y,
        'control outside first viewport or too small at ' + width + ': ' + JSON.stringify(box));
    }
  }
  // Tap the center of the drawn circle, not a Playwright click on a second checkbox below it.
  const circle = await next.locator('.project-check svg').boundingBox();
  await page.touchscreen.tap(circle.x + circle.width / 2, circle.y + circle.height / 2);
  await visible(project.getByText('子任务已完成 1/6'));
  assert.equal(await first.isChecked(), true);
  await visible(button(next, titles[1]));
  await button(project, '撤销').tap();
  await visible(project.getByText('子任务已完成 0/6'));
  await visible(button(next, titles[0]));
  assert.equal(await first.isChecked(), false);
  await button(next, '任务操作 ' + titles[0]).tap();
  await visible(button(next, '编辑任务'));
  await visible(button(next, '调整所属项目'));
  await visible(button(next, '删除子任务'));
  await page.keyboard.press('Escape');
  await hidden(button(next, '编辑任务'));
  await summary(project, '项目操作');
  await visible(button(project, '生成日期建议（无需 AI）'));
  await summary(project, '项目操作');
  await button(project, '返回项目列表').tap();
  await button(project, name).tap();
  await visible(project.getByText('子任务已完成 0/6'));
});

test('M06 · failed creation keeps input, failed completion keeps state, keyboard retry persists', async t => {
  const page = await login(t, 'goals');
  const project = page.locator('.projects-view');
  const name = '保存失败复测';
  const title = '核对进度';
  await button(project, '新建项目').click();
  await page.getByLabel('项目名称').fill(name);
  await button(page, '保存项目').click();
  const input = project.getByLabel('子任务名称');
  await input.fill(title);
  await page.route('**/api/projects/*/tasks', route => route.fulfill({ status: 409, json: { error: '添加失败，请重试' } }), { times: 1 });
  await button(project, '添加子任务').tap();
  await visible(project.getByRole('alert').filter({ hasText: '添加失败，请重试' }));
  assert.equal(await input.inputValue(), title);
  await visible(project.getByText('子任务已完成 0/0'));
  await button(project, '添加子任务').tap();
  const check = project.getByRole('checkbox', { name: title });
  await visible(check);
  await page.route('**/api/lightweight-tasks/*', route => route.abort(), { times: 1 });
  await check.tap();
  await visible(project.getByRole('alert').filter({ hasText: '保存结果未确认' }));
  assert.equal(await check.isChecked(), false);
  await visible(project.getByText('子任务已完成 0/1'));
  const pending = Promise.withResolvers();
  await page.route('**/api/lightweight-tasks/*', async route => {
    await pending.promise;
    await route.continue();
  }, { times: 1 });
  try {
    await check.press('Space');
    await visible(project.getByText('正在保存…'));
    assert.equal(await check.isDisabled(), true);
    assert.equal(await check.isChecked(), false);
    await visible(project.getByText('子任务已完成 0/1'));
  } finally { pending.resolve(); }
  await visible(project.getByText('子任务已完成 1/1'));
  await hidden(project.getByRole('alert'));
  await button(project, '返回项目列表').tap();
  await button(project, name).tap();
  await visible(project.getByText('子任务已完成 1/1'));
  assert.equal(await check.isChecked(), true);
  await check.tap();
  await visible(project.getByText('子任务已完成 0/1'));
  await visible(button(project.locator('.project-next'), title));
});

test('M07 · overachievement, undo, history, retained goal draft and shared progress', async t => {
  const page = await login(t, 'goals');
  const title = '联合验收目标';
  const goal = page.locator('.flexible-card:visible').filter({ hasText: title });
  await goalTab(page, '灵活目标').tap();
  await button(page, '新建灵活目标').click();
  await page.getByLabel('目标名称').fill(title);
  await page.getByLabel('目标次数').fill('1');
  await button(page, '创建目标').click();
  await button(goal, '完成一次').click();
  await visible(goal.getByText('已达标'));
  await button(goal, '完成一次').click();
  await visible(goal.getByText(/超额 1 次/));
  await button(goal, '历史记录').click();
  await visible(goal.locator('.goal-history').getByText(/2\/1 次/));
  await button(goal, '撤销一次').click();
  await visible(goal.locator('.goal-history').getByText(/1\/1 次/));
  await goalTab(page, '项目').tap();
  await hidden(goal);
  await goalTab(page, '灵活目标').tap();
  await visible(goal.locator('.goal-history').getByText(/1\/1 次/));
  await summary(goal, '目标设置');
  await button(goal, '编辑目标').click();
  await page.getByLabel('目标名称').fill('未保存的草稿');
  const reload = page.waitForResponse(response => response.url().endsWith('/history'));
  await refresh(page);
  await reload;
  assert.equal(await page.getByLabel('目标名称').inputValue(), '未保存的草稿');
  await button(page.getByRole('dialog'), '取消').click();
  await visible(goal.locator('.goal-history').getByText(/1\/1 次/));
  await selectPage(page, '今日');
  await visible(goal.getByText(/1\/1 次/));
  await selectPage(page, '日历');
  await summary(page, '当期灵活目标');
  await button(goal, '完成一次').click();
  await visible(goal.getByText(/超额 1 次/));
  await selectPage(page, '今日');
  await visible(goal.getByText(/超额 1 次/));
  await button(goal, '撤销一次').click();
  await visible(goal.getByText(/1\/1 次/));
  await selectPage(page, '目标');
  await visible(goal.getByText(/1\/1 次/));
});

test('04-16 · desktop shortcuts show the saved item and project details keep the M06 layout', async t => {
  const page = await login(t, 'goals', false);
  await goalTab(page, '灵活目标').click();
  const create = async name => {
    await button(page, '快捷创建').click();
    await button(page.getByRole('dialog', { name: '新建', exact: true }), name).click();
  };
  await create('项目');
  await page.getByLabel('项目名称').fill('双标签项目');
  await button(page, '保存项目').click();
  await visible(page.getByLabel('子任务名称'));
  await hidden(page.getByRole('tablist', { name: '目标类型' }));
  await button(page, '返回项目列表').click();
  await visible(selectedTab(page, '项目'));
  await button(page, '双标签项目').click();
  await visible(page.getByLabel('子任务名称'));
  await create('灵活目标');
  await page.getByLabel('目标名称').fill('晚间拉伸');
  await button(page, '创建目标').click();
  await visible(selectedTab(page, '灵活目标'));
  await visible(page.getByRole('tabpanel').getByText('晚间拉伸'));
  await goalTab(page, '灵活目标').press('Home');
  await visible(button(page, '双标签项目'));
  await goalTab(page, '项目').press('End');
  await visible(page.getByRole('tabpanel').getByText('晚间拉伸'));
});

test('M08 · account settings refresh without replacing drafts or local appearance', async t => {
  const phone = await login(t, 'more');
  const pc = await login(t, 'more', false);
  for (const page of [phone, pc]) {
    await summary(page, '通知设置');
    await visible(button(page, '保存通知设置'));
  }
  await phone.getByLabel('启用安静时段').check();
  await phone.getByLabel('开始时间').fill('23:30');
  await phone.getByLabel('结束时间').fill('06:30');
  await button(phone, '保存通知设置').click();
  await visible(phone.getByText('通知设置已保存。'));
  await refresh(pc);
  assert.equal(await pc.getByLabel('开始时间').inputValue(), '23:30');
  assert.equal(await pc.getByLabel('结束时间').inputValue(), '06:30');
  await pc.getByLabel('结束时间').fill('08:00');
  await refresh(pc);
  await visible(button(pc, '放弃修改并重新读取'));
  assert.equal(await pc.getByLabel('结束时间').inputValue(), '08:00');
  await button(pc, '放弃修改并重新读取').click();
  assert.equal(await pc.getByLabel('结束时间').inputValue(), '06:30');
  await summary(phone, '外观与交互');
  await phone.getByRole('combobox', { name: '主题', exact: true }).selectOption('dark');
  await phone.getByRole('combobox', { name: '动效', exact: true }).selectOption('minimal');
  await phone.reload();
  await visible(phone.locator('html[data-theme=dark][data-motion=minimal]'));
  assert.equal(await pc.locator('html').getAttribute('data-theme'), null);
  await summary(phone, '分类与标签');
  await phone.getByLabel('新标签名称').fill('同步标签');
  await button(phone, '新建标签').click();
  const tag = page => page.locator('.taxonomy-item').filter({ hasText: '同步标签' });
  await button(tag(phone), '归档').click();
  await summary(phone, '已归档的分类与标签');
  await visible(button(tag(phone), '恢复'));
  await refresh(pc);
  await summary(pc, '分类与标签');
  await summary(pc, '已归档的分类与标签');
  await visible(button(tag(pc), '恢复'));
});

test('M09 · two sessions, concurrent rename and completion, failure recovery and restore', async t => {
  const phone = await login(t, 'tasks');
  const pc = await login(t, 'tasks', false);
  const title = '双端任务';
  const renamed = '电脑改名';
  await createTask(phone, title);
  await refresh(pc);
  await button(pc, title).click();
  await pc.getByLabel('任务名称').fill(renamed);
  await button(phone, '完成任务 ' + title).click();
  await visible(phone.locator('.task-feedback').getByText('已完成 · ' + title));
  await refresh(pc);
  await button(pc, '保存修改').click();
  await visible(pc.locator('.task-filter-panel').filter({ hasText: renamed }));
  await refresh(phone, 'online');
  await phone.getByPlaceholder('搜索任务...').fill(renamed);
  await visible(button(phone, '撤销完成 ' + renamed));
  await button(phone, '撤销完成 ' + renamed).click();
  await visible(button(phone, '完成任务 ' + renamed));
  await pc.route('**/api/tasks', route => route.abort(), { times: 1 });
  await refreshFailure(pc);
  await button(pc, '重新同步').click();
  await visible(button(pc, '完成任务 ' + renamed));
  await pc.route('**/api/lightweight-tasks/*', route => route.abort(), { times: 1 });
  await button(pc, '完成任务 ' + renamed).click();
  await visible(card(pc, renamed).getByText(/保存结果未确认/));
  await visible(button(pc, '完成任务 ' + renamed));
  await button(pc, '任务操作 ' + renamed).click();
  pc.once('dialog', dialog => dialog.accept());
  await button(card(pc, renamed), '删除任务').click();
  await hidden(card(pc, renamed));
  await selectPage(phone, '更多');
  await summary(phone, '回收站');
  const deleted = phone.locator('.task-row').filter({ hasText: renamed });
  await button(deleted, '恢复').click();
  await hidden(deleted);
  await pc.reload();
  await visible(button(pc, '完成任务 ' + renamed));
  assert.equal(await card(pc, renamed).count(), 1);
});

async function refreshFailure(page) {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await visible(button(page, '重新同步'));
}

test('M09 · a late background read cannot undo a saved change', async t => {
  const page = await login(t, 'tasks');
  const title = '延迟同步';
  await createTask(page, title);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route('**/api/tasks', async route => {
    const response = await route.fetch();
    started.resolve();
    await release.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  const result = refresh(page);
  try {
    await started.promise;
    await button(page, '完成任务 ' + title).click();
    await visible(page.locator('.task-feedback').getByText('已完成 · ' + title));
  } finally { release.resolve(); }
  await result;
  await page.getByPlaceholder('搜索任务...').fill(title);
  await visible(button(page, '撤销完成 ' + title));
  assert.equal(await card(page, title).count(), 1);
});

test('M04–M09 · five pages fit narrow, tablet and desktop viewports', async t => {
  const page = await login(t, 'today');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 820 });
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme, reducedMotion: colorScheme === 'dark' ? 'reduce' : 'no-preference' });
      for (const name of ['今日', '日历', '任务', '目标', '更多']) {
        await selectPage(page, name);
        await visible(page.getByRole('main', { name }));
        assert.equal(await page.locator('.workspace-links a:visible').count(), 5);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(overflow <= 1, name + ' ' + width + ' ' + colorScheme + ' overflow ' + overflow);
      }
    }
  }
});

test('M07 · task and goal creation keep separate drafts', async t => {
  const page = await login(t, 'goals');
  await button(page, '快捷创建').tap();
  await page.getByLabel('任务名称').fill('任务草稿');
  await page.keyboard.press('Escape');
  await goalTab(page, '灵活目标').tap();
  await button(page, '新建灵活目标').click();
  assert.equal(await page.getByLabel('目标名称').inputValue(), '');
  await page.getByLabel('目标名称').fill('目标草稿');
  await page.keyboard.press('Escape');
  await button(page, '快捷创建').tap();
  assert.equal(await page.getByLabel('任务名称').inputValue(), '任务草稿');
  await page.keyboard.press('Escape');
  await goalTab(page, '灵活目标').tap();
  await button(page, '新建灵活目标').click();
  assert.equal(await page.getByLabel('目标名称').inputValue(), '目标草稿');
});

test('M09 · visible desktop retrieves the phone change on its next timer tick', async t => {
  const pc = await login(t, 'tasks', false);
  await pc.clock.install();
  await pc.reload();
  await visible(pc.locator('.tasks-workspace'));
  await hidden(pc.locator('.today-offline'));
  const phone = await login(t, 'tasks');
  const title = '自动同步';
  await createTask(phone, title);
  const updated = pc.waitForResponse(origin + '/api/tasks');
  await pc.clock.fastForward(31000);
  await updated;
  await visible(card(pc, title));
});

test('04-16 · both goal tabs and the matching creation action stay above a long project list', async t => {
  const page = await login(t, 'today');
  for (let i = 0; i < 10; i++) {
    const response = await page.request.post(origin + '/api/projects', {
      headers: { Origin: origin }, data: { id: randomUUID(), title: '项目列表布局样例 ' + i },
    });
    assert.equal(response.status(), 201);
  }
  await selectPage(page, '目标');
  await visible(selectedTab(page, '项目'));
  await visible(button(page, '项目列表布局样例 9'));
  for (const width of [320, 390, 768, 1440]) {
    const height = width === 320 ? 568 : 844;
    await page.setViewportSize({ width, height });
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme, reducedMotion: colorScheme === 'dark' ? 'reduce' : 'no-preference' });
      for (const name of ['项目', '灵活目标']) {
        await goalTab(page, name).tap();
        await visible(selectedTab(page, name));
        const active = page.getByRole('tabpanel', { name, exact: true });
        await visible(active);
        const create = button(active, '新建' + name);
        await visible(create);
        assert.equal(await page.getByRole('tabpanel').count(), 1);
        assert.equal(await page.getByRole('button', { name: /^新建(项目|灵活目标)$/ }).count(), 1);
        assert.equal(await page.locator('.workspace-links a:visible').count(), 5);
        assert.ok(await page.evaluate(() => scrollY === 0 && document.documentElement.scrollWidth <= innerWidth));
        const bottom = width < 768 ? (await page.locator('.workspace-links').boundingBox()).y : height;
        for (const control of [goalTab(page, '项目'), goalTab(page, '灵活目标'), create]) {
          const box = await control.boundingBox();
          assert.ok(box.width >= 44 && box.height >= 44 && box.y >= 0 && box.y + box.height <= bottom,
            name + ' at ' + width + ' ' + colorScheme + ' ' + JSON.stringify(box));
        }
      }
    }
  }
});

const draft06 = title => ({title, dueDate:null, category:'收件箱', priority:'medium', estimatedMinutes:15});
test('06-01/02/03 quick entry protects edits, cancels late results and reconciles a lost response', async t => {
  const page = await login(t,'more');
  await page.setViewportSize({width:320,height:680});
  const quick = () => touch(page,button(page,'快捷创建'),0,0,650);
  const title = '审核'+randomUUID();
  const panel = page.locator('.ai-panel');
  const input = page.getByLabel('智能录入内容');
  let writes = 0, release;
  const late = new Promise(resolve => { release = resolve; });
  let calls = 0;
  await page.route('**/api/ai/task-breakdown',async route=>{
    calls++;
    if(calls===2)return route.abort();
    if(calls===3)await late;
    await route.fulfill({json:{drafts:[draft06('联系场地'),draft06('提交方案')]}});
  });
  await page.route('**/api/tasks/batch',async route=>{
    writes++;
    assert.equal((await route.fetch()).status(),201);
    await route.abort();
  });
  await quick();
  await input.fill('准备活动');
  await button(page,'智能拆解').click();
  await summary(panel,'联系场地');
  await panel.getByLabel('任务名称').first().fill(title);
  await page.getByLabel('采纳第2项').uncheck();
  await panel.getByLabel('计划日期').first().fill('2032-01-05');
  await panel.getByLabel('截止日期').first().fill('2032-01-04');
  assert.ok(await button(page,'确认创建').isDisabled());
  await panel.getByLabel('截止日期').first().fill('2032-01-06');
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth && el.querySelector('.ai-scroll').scrollWidth<=el.querySelector('.ai-scroll').clientWidth));
  await button(page,'智能拆解').click();
  await visible(panel.getByText('暂时无法生成',{exact:false}));
  await button(page,'智能拆解').click();
  await visible(button(page,'停止生成'));
  await button(page,'停止生成').click();
  release();
  await page.keyboard.press('Escape');
  await button(page,'个人秘书').click();
  assert.equal(await input.inputValue(),'');
  await button(panel,'关闭').click();
  await quick();
  assert.equal(await input.inputValue(),'准备活动');
  assert.ok(!await page.getByLabel('采纳第2项').isChecked());
  assert.equal(writes,0);
  await button(page,'确认创建').evaluate(el=>{el.click();el.click();});
  await button(page,'核对保存结果').click();
  await hidden(panel);
  assert.equal(writes,1);
  assert.deepEqual((await pool.query('SELECT planned_date::text, due_date::text FROM tasks WHERE title=$1',[title])).rows,
    [{planned_date:'2032-01-05',due_date:'2032-01-06'}]);
  const pc=await login(t,'tasks',false);
  await visible(card(pc,title));
});

test('06-04 project restores prerequisites and retries an undelivered request with the same IDs',async t=>{
  const page=await login(t,'more');
  const panel=page.locator('.ai-panel');
  const title='项目'+randomUUID();
  const bodies=[];
  await page.route('**/api/ai/secretary',route=>route.fulfill({json:{kind:'draft',reply:'请确认两项',
    drafts:[draft06('预订'),{...draft06('开会'),dependsOn:[1]}],sources:[]}}));
  await page.route('**/api/projects',async route=>{
    if(route.request().method()!=='POST')return route.continue();
    bodies.push(route.request().postData());
    if(bodies.length===1)return route.abort();
    await route.continue();
  });
  await button(page,'个人秘书').click();
  await page.getByLabel('智能录入内容').fill(title);
  await button(page,'发送聊天').click();
  await page.getByLabel('采纳第1项').uncheck();
  await page.getByLabel('保存为项目').check();
  assert.ok(await button(page,'确认创建项目').isDisabled());
  await button(page,'补选前置任务').click();
  assert.equal(bodies.length,0);
  await button(page,'确认创建项目').click();
  await button(page,'核对保存结果').click();
  await button(page,'重试原提交').click();
  await hidden(panel);
  assert.equal(bodies.length,2);
  assert.equal(bodies[0],bodies[1]);
  const {id,tasks}=JSON.parse(bodies[0]);
  assert.deepEqual(tasks[1].dependsOn,[tasks[0].id]);
  assert.equal((await pool.query('SELECT 1 FROM tasks WHERE project_id=$1 AND planned_date IS NULL',[id])).rowCount,2);
});

test('07-03 mobile series preview, creation and stopping appear on another device',async t=>{
  const page=await login(t,'tasks');
  const name='复盘'+randomUUID();
  await button(page,'周期任务').click();
  const panel=page.getByRole('dialog',{name:'周期任务'});
  await panel.getByLabel('周期任务名称').fill(name);
  await panel.getByLabel('开始日期').fill('2032-03-01');
  await panel.getByLabel('次数').fill('3');
  await button(panel,'预览日期').click();
  await visible(panel.getByText('2032年3月1日 · 2032年3月8日 · 2032年3月15日'));
  assert.equal((await pool.query('SELECT id FROM tasks WHERE title=$1',[name])).rowCount,0);
  await button(panel,'确认创建 3 项').click();
  await visible(panel.getByText('已创建 3 项计划任务'));
  const desktop=await login(t,'tasks',false);
  await visible(card(desktop,name).first());
  assert.equal(await card(desktop,name).count(),3);
  page.once('dialog',dialog=>dialog.accept());
  await button(panel,'停止后续安排').click();
  await visible(panel.getByText('已停止，移入已删除任务 3 项，可逐项恢复'));
  await refresh(desktop);
  await hidden(card(desktop,name).first());
});

test('06-06 and 09-03 joint examples never fall through to AI and the access mode is visible',async t=>{
  const page=await login(t,'more');
  await page.route('**/api/auth/session',route=>route.fulfill({json:{authenticated:true,mode:'examples'}}));
  await page.reload();
  await summary(page,'数据与同步');
  await visible(page.getByText('临时验收',{exact:false}));
  await button(page,'个人秘书').click();
  await visible(page.getByText('个人秘书 · 本地示例'));
  assert.equal(await page.getByLabel('允许本次对话按需联网搜索').count(),0);
  await page.keyboard.press('Escape');
  await page.route('**/api/auth/session',route=>route.fulfill({json:{authenticated:true,mode:'private'}}));
  await page.reload();
  await summary(page,'数据与同步');
  await visible(button(page,'复制访问地址'));
  await visible(page.getByText(origin,{exact:true}));
});

test('06-07 timeout, keeping an old draft, and retrying an explicit rejection preserve edits',async t=>{
  const page=await login(t,'more',false);
  await page.evaluate(()=>{
    const timer=window.setTimeout.bind(window);
    window.draftAttempts=0;
    window.setTimeout=(fn,ms,...args)=>timer(fn,ms===95000&&++window.draftAttempts===2?250:ms,...args);
  });
  const title='单条'+randomUUID();
  let calls=0,posts=0;
  await page.route('**/api/ai/task-draft',async route=>{
    calls++;
    if(calls===2)await new Promise(resolve=>setTimeout(resolve,500));
    await route.fulfill({json:{draft:draft06('原稿')}});
  });
  await page.route('**/api/tasks/batch',async route=>{
    posts++;
    if(posts===1)return route.fulfill({status:409,json:{error:'计划冲突，请调整日期'}});
    await route.continue();
  });
  await button(page,'快捷创建').click();
  await button(page,'智能录入').click();
  const panel=page.locator('.ai-panel');
  await page.getByLabel('智能录入内容').fill('整理资料');
  await button(panel,'解析任务').click();
  await summary(panel,'原稿');
  await panel.getByLabel('任务名称').fill(title);
  await button(panel,'解析任务').click();
  await visible(panel.getByText('生成超时',{exact:false}));
  page.once('dialog',dialog=>dialog.dismiss());
  await button(panel,'解析任务').click();
  await visible(panel.getByText('已保留原草稿和输入'));
  assert.equal(await panel.getByLabel('任务名称').inputValue(),title);
  assert.equal(posts,0);
  await button(panel,'确认创建').click();
  await visible(panel.getByText('计划冲突，请调整日期'));
  assert.equal(await panel.getByLabel('任务名称').inputValue(),title);
  await button(panel,'确认创建').click();
  await visible(card(page,title));
  assert.equal((await pool.query('SELECT 1 FROM tasks WHERE title=$1 AND planned_date IS NULL',[title])).rowCount,1);
});

test('05/14 authenticated inbox, account dismissal, direct navigation and undo',async t=>{
  const phone=await login(t,'more');
  const pc=await login(t,'more',false);
  const title='到期 '+randomUUID();
  const id=randomUUID(),project=randomUUID(),goal=randomUUID();
  const request=async(path,data)=>phone.evaluate(async({path,data})=>{
    const result=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    return result.status;
  },{path,data});
  assert.equal(await request('tasks',{id,title,dueDate:'2020-05-01',completed:false}),201);
  assert.equal(await request('projects',{id:project,title:'项目'+title,goal:'归档',targetDate:'2020-05-01'}),201);
  assert.equal(await request('flexible-goals',{id:goal,title:'目标'+title,cycle:'day',targetCount:3,estimatedMinutes:null}),201);
  await summary(phone,'通知设置');
  for(const name of ['任务','项目','目标'])await phone.getByRole('checkbox',{name,exact:true}).check();
  await phone.getByLabel('摘要时间').fill('08:15');
  await button(phone,'保存通知设置').click();
  await visible(phone.getByText('通知设置已保存。'));
  await phone.setViewportSize({width:320,height:680});
  await phone.goto(origin+'/#/inbox');
  const item=(page,name)=>page.locator('.reminder-center li').filter({has:page.getByText(name,{exact:true})});
  await visible(item(phone,title));
  assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const projectDate=item(phone,'项目'+title).locator('time');
  assert.equal(await projectDate.innerText(),'2020年5月1日');
  assert.ok(await projectDate.evaluate(date=>{
    const range=document.createRange();
    range.selectNodeContents(date);
    return range.getClientRects().length===1;
  }));
  let rejectOnce=true;
  await phone.route('**/api/reminders',route=>{
    if(route.request().method()!=='PUT'||!rejectOnce)return route.continue();
    rejectOnce=false;
    return route.fulfill({status:409,json:{error:'请刷新'}});
  });
  await button(item(phone,title),'今日忽略').click();
  await visible(phone.getByText('操作未确认，请核对列表后重试。'));
  await button(item(phone,title),'今日忽略').click();
  await visible(phone.getByText(/今日已忽略/));
  await summary(pc,'通知中心');
  await summary(pc,'今日已忽略');
  await button(item(pc,title),'撤销忽略').click();
  await visible(button(item(pc,title),'今日忽略'));
  await button(phone,'刷新通知').click();
  await visible(button(item(phone,title),'今日忽略'));
  assert.equal((await pool.query('SELECT completed FROM tasks WHERE id=$1',[id])).rows[0].completed,false);
  await pc.reload();
  await summary(pc,'通知中心');
  await item(pc,title).locator('.reminder-link').click();
  await visible(pc.getByRole('dialog'));
  await pc.keyboard.press('Escape');
  await item(phone,'项目'+title).locator('.reminder-link').click();
  await visible(button(phone,'返回项目列表'));
  await item(pc,'目标'+title).locator('.reminder-link').click();
  await visible(pc.locator('.goals-panel .flexible-card:focus').filter({hasText:title}));
});

test('15 USB report is opt-in, read only and only copies known fields',async t=>{
  const page=await login(t,'more');
  let reads=0;
  await page.route('**/api/preview/checks',route=>{
    assert.equal(route.request().method(),'GET');
    reads++;
    const report={checkedAt:'2026-12-24T08:30:00Z',backup:'v13',https:'missing',model:'configured',
      internal:'not-for-clipboard'};
    return route.fulfill({json:reads===1?{...report,backup:'not-for-clipboard'}:report});
  });
  await summary(page,'数据与同步');
  assert.equal(await page.locator('.acceptance-checks').count(),0);
  assert.equal(reads,0);
  await page.route('**/api/auth/session',route=>route.fulfill({json:{authenticated:true,mode:'examples',usbPreview:true}}));
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}}));
  await page.reload();
  await summary(page,'数据与同步');
  await visible(button(page,'重新读取'));
  await button(page,'重新读取').click();
  const report=page.locator('.acceptance-checks');
  await visible(report.getByText('V13 的 20 张业务表',{exact:false}));
  assert.equal(await report.getByText("未测",{exact:true}).count(),2);
  for(const [width,scheme] of [[320,'dark'],[390,'light'],[768,'dark'],[1440,'light']]){
    await page.setViewportSize({width,height:780});
    await page.emulateMedia({colorScheme:scheme,reducedMotion:'reduce'});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await button(report,'复制自检结果').click();
  await visible(report.getByText('自检结果已复制。'));
  const copied=await page.evaluate(()=>window.copied);
  assert.match(copied,/20 张业务表/);
  assert.doesNotMatch(copied,/not-for-clipboard|127\.0\.0\.1|https?:|@/);
  assert.equal(reads,2);
});

test('15 digest check explains delivery without sending or changing business data',async t=>{
  const page=await login(t,'more');
  const results=[{enabled:false,count:0,ready:false},{enabled:true,count:1,ready:false,quiet:true},
    {enabled:true,count:1,ready:false,quiet:false,remindAt:'16:05'}, {enabled:true,count:1,ready:true}];
  let reads=0;
  const writes=[];
  await page.route('**/api/reminders?summary=1',route=>{
    const i=reads++;
    return i===0 ? route.fulfill({status:503,json:{}}):route.fulfill({json:results[Math.min(i-1,3)]});
  });
  await page.route('**/api/auth/session',route=>route.fulfill({json:{authenticated:true,mode:'examples',usbPreview:true}}));
  await page.reload();
  page.on('request',req=>{if(req.method()!=='GET')writes.push(req.method());});
  await summary(page,'通知中心');
  await summary(page,'检查每日摘要');
  const check=page.locator('.digest-check');
  await visible(check.getByText('暂时无法检查',{exact:false}));
  await visible(check.getByText('USB 模式不发送每日摘要',{exact:false}));
  for(const message of ['还没有开启提醒类别','当前是安静时段','还没到摘要时间 16:05','服务端条件已满足']){
    await button(check,'重新检查').click();
    await visible(check.getByText(message,{exact:false}));
  }
  assert.deepEqual(writes,[]);
  await page.route('**/api/auth/session',route=>route.fulfill({json:{authenticated:true,mode:'private'}}));
  await page.reload();
  await summary(page,'通知中心');
  await summary(page,'检查每日摘要');
  await visible(check.getByText('已连接私网。',{exact:false}));
  await visible(check.getByText('服务端条件已满足。',{exact:false}));
  assert.deepEqual(writes,[]);
});

test('15 check results redact configuration and distinguish skipped external services',async()=>{
  const {collectChecks}=await import('./readiness.mjs');
  const env={DATABASE_URL:'postgres://do-not-copy.invalid/private',AI_MODEL:'test-only',AI_API_KEY:'never-shared'};
  const report=await collectChecks(env);
  assert.deepEqual(report,{checkedAt:report.checkedAt,backup:'failed',https:'missing',model:'configured'});
  assert.ok(Number.isFinite(Date.parse(report.checkedAt)));
  const badCert=await collectChecks({...env,DAYFLOW_PRIVATE_IP:'127.0.0.1',DAYFLOW_PRIVATE_ORIGIN:'http://127.0.0.1',
    DAYFLOW_TLS_CERT:'not-a-certificate',DAYFLOW_TLS_KEY:'not-a-key'});
  assert.equal(badCert.https,'certificate');
  assert.doesNotMatch(JSON.stringify(badCert),/private|test-only|never-shared|do-not-copy|not-a-/);
});

test('16 shows a channel-specific manual update on Android without affecting browsers',async t=>{
  const page=await login(t,'more');
  await summary(page,'数据与同步');
  assert.equal(await page.locator('.android-version').count(),0);
  await page.addInitScript(code=>Object.defineProperty(navigator,'userAgent',{
    value:'Mozilla/5.0 DayFlowAndroid/personal/'+code+'/old'
  }),versions.personal.code-1);
  await page.reload();
  await summary(page,'数据与同步');
  const panel=page.locator('.android-version');
  for(const [width,scheme] of [[320,'dark'],[390,'light'],[768,'dark'],[1440,'light']]){
    await page.setViewportSize({width,height:780});
    await page.emulateMedia({colorScheme:scheme,reducedMotion:'reduce'});
    await visible(panel.getByText('个人版 '+versions.personal.name+' 可更新',{exact:true}));
    assert.equal(await panel.locator('a,button').count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
});
