import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardPage, settingsPage, loginPage } from '../src/admin/views.ts';

const stamp = (ms) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
const T1 = Date.UTC(2026, 11, 28, 14, 5, 0); // 2026-12-28 22:05 Beijing
const T2 = Date.UTC(2026, 11, 27, 16, 3, 0); // 2026-12-28 00:03 Beijing
const T3 = Date.UTC(2026, 11, 26, 10, 0, 0);

function dash(over = {}) {
  return {
    basePath: '/deskid',
    adminUsername: 'admin',
    generatedAt: T1,
    stats: { accounts: 12, kids: 9, currentBytes: 1048576, snapshotBytes: 3145728, totalBytes: 4194304, snapshotCount: 4, activeSessions: 3, newAccounts7d: 2, newKids7d: 1 },
    trend: [
      { key: '2026-12-22', label: '12/22', accounts: 0, snapshots: 0 },
      { key: '2026-12-23', label: '12/23', accounts: 1, snapshots: 0 },
      { key: '2026-12-24', label: '12/24', accounts: 0, snapshots: 1 },
      { key: '2026-12-25', label: '12/25', accounts: 0, snapshots: 0 },
      { key: '2026-12-26', label: '12/26', accounts: 1, snapshots: 1 },
      { key: '2026-12-27', label: '12/27', accounts: 0, snapshots: 0 },
      { key: '2026-12-28', label: '12/28', accounts: 0, snapshots: 1 },
    ],
    recentAccounts: [],
    kidRows: [],
    recentSnapshots: [],
    audit: [],
    storage: { db: 'ok', driver: 'cos', cosConfigured: true, bucket: 'desk-kid-1250000000', prefix: 'desk-kid' },
    ...over,
  };
}

function settings(over = {}) {
  return {
    basePath: '/deskid',
    adminUsername: 'admin',
    cos: { region: 'ap-guangzhou', bucket: 'desk-kid-1250000000', secretId: 'AKIDtest', secretKeySet: false, secretKeyTail: '', prefix: 'desk-kid', configured: false },
    registration: { open: true, code: '' },
    ...over,
  };
}

// ------------------------------------------------------------------ login page

test('login page keeps the login form and shows escaped errors', () => {
  const plain = loginPage('/deskid');
  assert.match(plain, /<form method="post" action="\/deskid\/admin\/login">/);
  assert.match(plain, /name="username"[^>]*autocomplete="username"[^>]*required/);
  assert.match(plain, /name="password"[^>]*autocomplete="current-password"[^>]*required/);
  assert.match(plain, /type="submit">登录</);
  assert.doesNotMatch(plain, /class="msg err"/);

  const bad = loginPage('/deskid', '<script>alert("x")</script>');
  assert.doesNotMatch(bad, /<script>alert/);
  assert.match(bad, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
  assert.match(bad, /class="msg err" role="alert"/);
});

// ------------------------------------------------------------------ dashboard (data only)

test('dashboard is a read-only data page: nav to settings, logout, and no configuration forms', () => {
  const html = dashboardPage(dash());
  assert.match(html, /<h1>数据总览<\/h1>/);
  assert.match(html, /<a class="on" href="\/deskid\/admin">数据总览<\/a>/);
  assert.match(html, /<a href="\/deskid\/admin\/settings">设置<\/a>/);
  assert.match(html, /action="\/deskid\/admin\/logout"/);
  assert.match(html, /登录为 admin · 仅管理员可见/);
  assert.match(html, /统计时间 /);
  assert.doesNotMatch(html, /<script/);
  // configuration lives on /admin/settings, not here
  for (const gone of ['action="/deskid/admin/cos/test"', 'action="/deskid/admin/cos/save"', 'formaction="/deskid/admin/cos/save"', 'action="/deskid/admin/registration"', 'action="/deskid/admin/password"', 'name="region"', 'name="secret_key"', 'name="open"', 'name="current"', '保存 COS 配置', '修改管理员密码', '开放注册']) {
    assert.equal(html.includes(gone), false, `dashboard should not contain ${gone}`);
  }
  // only the logout form
  assert.equal((html.match(/<form /g) || []).length, 1);
  assert.match(html, /孩子数据端到端加密，服务器只见密文/);
});

test('overview shows eight KPIs, service status, storage split and 7-day charts from the data', () => {
  const html = dashboardPage(dash());
  for (const [label, value] of [
    ['账号总数', '</span><span class="v">12</span>'],
    ['孩子档案', '</span><span class="v">9</span>'],
    ['当前数据', '</span><span class="v">1.00<span class="vu">MB</span>'],
    ['快照占用', '</span><span class="v">3.00<span class="vu">MB</span>'],
    ['总占用', '</span><span class="v">4.00<span class="vu">MB</span>'],
    ['快照数量', '</span><span class="v">4</span>'],
    ['有效会话', '</span><span class="v">3</span>'],
    ['近 7 天新增账号', '</span><span class="v">2</span>'],
  ]) {
    assert.ok(html.includes(`<span class="k">${label}${value}`), `missing KPI ${label}=${value}`);
  }
  assert.match(html, /其中 9 个已领养孩子/);
  assert.match(html, /平均 113\.8 KB \/ 孩子/);
  assert.match(html, /4 个快照版本/);
  assert.match(html, /近 7 天新增孩子 1/);
  assert.match(html, /近 7 天新增 3/);

  // service status + bucket location from the real config
  assert.match(html, /数据库 <b>ok<\/b>/);
  assert.match(html, /存储 <b>cos<\/b>/);
  assert.match(html, /COS <b>已配置<\/b> · <span class="mono">desk-kid-1250000000\/desk-kid<\/span>/);

  // storage mix: 1 MB current + 3 MB snapshots = 25% / 75%
  assert.match(html, /当前数据 25% · 快照占用 75%/);
  assert.match(html, /<i class="cur" style="width:25%"><\/i><i class="snap" style="width:75%"><\/i>/);
  assert.match(html, /当前数据 1\.00 MB/);
  assert.match(html, /快照占用 3\.00 MB/);

  // two 7-day charts with 7 columns each and totals
  assert.match(html, /新增账号/);
  assert.match(html, /新增快照版本/);
  assert.equal((html.match(/class="chart"|class="chart"/g) || []).length, 2);
  assert.equal((html.match(/class="chart-col"/g) || []).length, 14);
  assert.match(html, /共 2 个/);
  assert.match(html, /共 3 个/);
  assert.match(html, /class="cl">12\/28<\/span>/);
  assert.ok((html.match(/style="height:\d+px"/g) || []).length >= 14, 'every bar has a computed height');
});

test('dashboard tables list kid archives, recent accounts, snapshots and admin audit with Beijing times', () => {
  const html = dashboardPage(dash({
    recentAccounts: [
      { username: 'alice', created_at: T3, hasKid: true, kidName: '小豆', kidBytes: 12345, revision: 3, lastSeenAt: T1 },
      { username: 'bob', created_at: T2, hasKid: false, kidName: '', kidBytes: 0, revision: 0, lastSeenAt: 0 },
    ],
    kidRows: [
      { kidId: 'kid-1', username: 'alice', kidName: '小豆', revision: 3, currentBytes: 22528, snapshotCount: 2, snapshotBytes: 4096, homeDeviceName: 'Qingming', storage: 'COS', createdAt: T3, updatedAt: T1 },
      { kidId: 'kid-2', username: 'carol', kidName: '阿土', revision: 1, currentBytes: 2048, snapshotCount: 0, snapshotBytes: 0, homeDeviceName: '', storage: '本地', createdAt: T2, updatedAt: T2 },
    ],
    recentSnapshots: [
      { username: 'alice', kidName: '小豆', revision: 2, kind: 'periodic', bytes: 229376, createdAt: T1 },
      { username: 'alice', kidName: '小豆', revision: 1, kind: 'daily', bytes: 2048, createdAt: T2 },
      { username: 'carol', kidName: '阿土', revision: 1, kind: 'pre-claim', bytes: 1024, createdAt: T3 },
    ],
    audit: [
      { adminUsername: 'admin', action: 'admin.cos.test', detail: 'ok', ip: '10.0.0.9', at: T1 },
      { adminUsername: 'admin', action: 'admin.login.fail', detail: 'user=someone', ip: '192.168.1.50', at: T2 },
    ],
  }));

  // 孩子档案
  assert.match(html, /<h2>孩子档案<\/h2>/);
  assert.match(html, /<th>账号<\/th><th>孩子<\/th><th>版本<\/th><th>当前大小<\/th><th>快照<\/th><th>所在设备<\/th><th>存储<\/th><th>最近备份<\/th>/);
  assert.match(html, /<td>alice<\/td><td>小豆<\/td><td>3<\/td><td>22\.0 KB<\/td><td>2 个 · 4\.0 KB<\/td><td>Qingming<\/td><td>COS<\/td>/);
  assert.match(html, /<td>carol<\/td><td>阿土<\/td><td>1<\/td><td>2\.0 KB<\/td><td>0 个 · 0\.0 KB<\/td><td>—<\/td><td>本地<\/td>/);
  assert.ok(html.includes(`<td>${stamp(T1)}</td>`));

  // 最近注册
  assert.match(html, /<th>账号<\/th><th>孩子<\/th><th>当前数据<\/th><th>最近活动<\/th><th>注册时间<\/th>/);
  assert.match(html, /<td>alice<\/td><td>小豆<\/td><td>12\.1 KB<\/td>/);
  assert.ok(html.includes(`<td>${stamp(T1)}</td>`));
  assert.match(html, /<td>bob<\/td><td><span class="muted">还没有孩子<\/span><\/td><td>—<\/td><td>—<\/td>/);

  // 最近快照 + kind labels
  assert.match(html, /<th>孩子<\/th><th>账号<\/th><th>版本<\/th><th>类型<\/th><th>大小<\/th><th>时间<\/th>/);
  assert.match(html, /<td>小豆<\/td><td>alice<\/td><td>2<\/td><td>自动<\/td><td>224\.0 KB<\/td>/);
  assert.match(html, /<td>小豆<\/td><td>alice<\/td><td>1<\/td><td>每日<\/td><td>2\.0 KB<\/td>/);
  assert.match(html, /<td>阿土<\/td><td>carol<\/td><td>1<\/td><td>换机前<\/td><td>1\.0 KB<\/td>/);

  // 管理操作记录 + action labels
  assert.match(html, /<h2>管理操作记录<\/h2>/);
  assert.match(html, /<th>时间<\/th><th>管理员<\/th><th>操作<\/th><th>详情<\/th><th>IP<\/th>/);
  assert.match(html, /<td>admin<\/td><td>测试 COS 连接<\/td><td><span class="wrap-text">ok<\/span><\/td><td><span class="mono">10\.0\.0\.9<\/span><\/td>/);
  assert.match(html, /<td>admin<\/td><td>管理员登录失败<\/td><td><span class="wrap-text">user=someone<\/span><\/td>/);
  // times are formatted in Beijing time (T2 is already 00:03 next day in Shanghai)
  assert.ok(html.includes(stamp(T2)));
  assert.ok(html.includes('00:03'));
});

test('dashboard empty states and unhealthy status are handled without inventing data', () => {
  const empty = dashboardPage(dash({
    stats: { accounts: 0, kids: 0, currentBytes: 0, snapshotBytes: 0, totalBytes: 0, snapshotCount: 0, activeSessions: 0, newAccounts7d: 0, newKids7d: 0 },
    trend: [],
    storage: { db: 'error', driver: 'unconfigured', cosConfigured: false, bucket: '', prefix: '' },
  }));
  assert.match(empty, /<span class="v">0\.0<span class="vu">KB<\/span><\/span>/);
  assert.match(empty, /尚无孩子档案|还没有孩子档案。/);
  assert.match(empty, /尚无账号注册。/);
  assert.match(empty, /还没有快照版本。/);
  assert.match(empty, /暂无管理操作记录。/);
  assert.match(empty, /暂无趋势数据。/);
  assert.match(empty, /暂无存储用量/);
  assert.equal(empty.includes('<table'), false);
  assert.match(empty, /数据库 <b class="bad">error<\/b>/);
  assert.match(empty, /存储 <b class="bad">unconfigured<\/b>/);
  assert.match(empty, /COS <b class="bad">未配置<\/b>/);
  assert.doesNotMatch(empty, /desk-kid-1250000000/);
  assert.doesNotMatch(empty, /NaN|undefined|Infinity/);
});

test('dashboard escaping: every dynamic field in cards, charts, tables and audit is HTML-escaped', () => {
  const html = dashboardPage(dash({
    adminUsername: 'ad"min<x>',
    generatedAt: T1,
    trend: [
      { key: '2026-12-27', label: '<b>12/27</b>', accounts: 1, snapshots: 0 },
      { key: '2026-12-28', label: '12/28', accounts: 0, snapshots: 1 },
    ],
    storage: { db: 'ok', driver: 'cos', cosConfigured: true, bucket: 'b&b<script>', prefix: 'p"x' },
    recentAccounts: [
      { username: '<img src=x onerror=alert(1)>', created_at: 0, hasKid: true, kidName: '小豆&<i>', kidBytes: 0, revision: 1, lastSeenAt: T1 },
    ],
    kidRows: [
      { kidId: 'k', username: 'u<', kidName: 'kid<b>', revision: 1, currentBytes: 1, snapshotCount: 0, snapshotBytes: 0, homeDeviceName: 'dev&<>', storage: 'C<OS', createdAt: T1, updatedAt: T1 },
    ],
    recentSnapshots: [
      { username: 'snap&user', kidName: '<kid>', revision: 1, kind: '<daily>', bytes: 1, createdAt: T1 },
    ],
    audit: [
      { adminUsername: '<admin>', action: 'custom.<action>', detail: 'detail <img src=x onerror=alert(2)>', ip: '<ip>', at: T1 },
    ],
  }));
  assert.doesNotMatch(html, /<script/);
  assert.doesNotMatch(html, /<img src=x onerror=/);
  assert.doesNotMatch(html, /<b>12\/27<\/b>/);
  assert.doesNotMatch(html, /小豆&<i>/);
  assert.doesNotMatch(html, /<admin>/);
  assert.doesNotMatch(html, /<daily>/);
  assert.doesNotMatch(html, /<action>/);
  assert.doesNotMatch(html, /custom\.<action>/);
  assert.match(html, /登录为 ad&quot;min&lt;x&gt; · 仅管理员可见/);
  assert.match(html, /&lt;b&gt;12\/27&lt;\/b&gt;/);
  assert.match(html, /b&amp;b&lt;script&gt;\/p&quot;x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /小豆&amp;&lt;i&gt;/);
  assert.match(html, /kid&lt;b&gt;/);
  assert.match(html, /dev&amp;&lt;&gt;/);
  assert.match(html, /C&lt;OS/);
  assert.match(html, /snap&amp;user/);
  assert.match(html, /&lt;daily&gt;/);
  assert.match(html, /&lt;admin&gt;/);
  assert.match(html, /custom\.&lt;action&gt;/);
  assert.match(html, /detail &lt;img src=x onerror=alert\(2\)&gt;/);
});

// ------------------------------------------------------------------ settings page

test('settings page keeps every config form, field and formaction, and links back to the data page', () => {
  const html = settingsPage(settings());
  assert.match(html, /<h1>设置<\/h1>/);
  assert.match(html, /<a href="\/deskid\/admin">数据总览<\/a>/);
  assert.match(html, /<a class="on" href="\/deskid\/admin\/settings">设置<\/a>/);
  assert.match(html, /<a href="#cos">对象存储<\/a>/);
  assert.match(html, /<a href="#reg">注册设置<\/a>/);
  assert.match(html, /<a href="#pwd">管理员密码<\/a>/);
  for (const action of [
    'action="/deskid/admin/logout"',
    'action="/deskid/admin/cos/test"',
    'formaction="/deskid/admin/cos/save"',
    'action="/deskid/admin/registration"',
    'action="/deskid/admin/password"',
  ]) assert.ok(html.includes(action), `missing ${action}`);
  for (const field of ['region', 'bucket', 'prefix', 'secret_id', 'secret_key', 'open', 'code', 'current', 'next', 'confirm']) {
    assert.match(html, new RegExp(`name="${field}"`), `missing field ${field}`);
  }
  assert.match(html, /<input id="open" type="checkbox" name="open" value="1" checked>/);
  assert.match(html, /name="next"[^>]*minlength="8"[^>]*required/);
  assert.match(html, /name="confirm"[^>]*minlength="8"[^>]*required/);
  assert.match(html, /type="submit" formaction="\/deskid\/admin\/cos\/save">保存 COS 配置</);
  assert.match(html, /type="submit">测试连接</);
  assert.match(html, /保存后即时生效，不需要重启服务。/);
  assert.match(html, /孩子数据端到端加密，服务器只见密文/);
  // no data KPIs on the settings page (look at the body, not the shared CSS)
  const body = html.slice(html.indexOf('</style>'));
  assert.equal(body.includes('kpi-grid'), false);
  assert.equal(body.includes('chart-cols'), false);
  assert.equal(body.includes('<table'), false);
});

test('COS config state, registration state and password semantics on the settings page', () => {
  const html = settingsPage(settings());
  assert.match(html, /SecretKey （未配置）/);
  assert.match(html, /placeholder="填写 SecretKey"/);
  assert.match(html, /name="secret_key" value=""/);

  const configured = settingsPage(settings({
    cos: { region: 'ap-guangzhou', bucket: 'desk-kid-1250000000', secretId: 'AKIDtest', secretKeySet: true, secretKeyTail: 'wxyz', prefix: 'desk-kid', configured: true },
    registration: { open: false, code: 'kun-2026' },
  }));
  assert.match(configured, /（已配置，留空保持不变 · 尾号 wxyz）/);
  assert.match(configured, /placeholder="留空 = 不修改"/);
  assert.match(configured, /name="secret_key" value=""/);
  assert.match(configured, /name="open" value="1">/);
  assert.match(configured, /name="code" value="kun-2026"/);
});

test('settings notices are mapped, unknown notice codes are ignored, and all dynamic values are escaped', () => {
  assert.match(settingsPage(settings({ notice: 'cos-saved' })), /class="msg ok" role="status">COS 配置已保存，即时生效。/);
  assert.match(settingsPage(settings({ notice: 'cos-invalid' })), /COS 配置不完整：Region、Bucket、SecretId 都需填写。/);
  assert.match(settingsPage(settings({ notice: 'registration-saved' })), /注册设置已保存。/);
  const unknown = settingsPage(settings({ notice: '<script>alert(1)</script>' }));
  assert.doesNotMatch(unknown, /alert\(1\)|<script>|class="msg ok"/);

  const nasty = settingsPage(settings({
    adminUsername: 'ad"min<x>',
    cos: { region: 'ap"><script>x</script>', bucket: 'b&b', secretId: 'id<', secretKeySet: true, secretKeyTail: 'w>z&', prefix: "p'", configured: true },
    registration: { open: true, code: 'c">' },
    error: 'bad <b>err</b>',
    cosTest: 'AccessDenied <x>',
  }));
  assert.doesNotMatch(nasty, /<script/, 'no script tag from configuration values');
  assert.doesNotMatch(nasty, /<b>err<\/b>|小豆&<b>|value="ap"/);
  assert.match(nasty, /登录为 ad&quot;min&lt;x&gt; · 仅管理员可见/);
  assert.match(nasty, /value="ap&quot;&gt;&lt;script&gt;x&lt;\/script&gt;"/);
  assert.match(nasty, /value="b&amp;b"/);
  assert.match(nasty, /尾号 w&gt;z&amp;/);
  assert.match(nasty, /value="c&quot;&gt;"/);
  assert.match(nasty, /bad &lt;b&gt;err&lt;\/b&gt;/);
  assert.match(nasty, /COS 连接测试失败：AccessDenied &lt;x&gt;/);
});

test('COS test result is rendered on the settings page in both states', () => {
  const ok = settingsPage(settings({ cosTest: 'OK' }));
  assert.match(ok, /COS 连接测试成功：写入 \/ 读取 \/ 删除 均正常。/);
  assert.match(ok, /role="status"/);
  assert.match(ok, /<h1>设置<\/h1>/);
  const fail = settingsPage(settings({ cosTest: 'NoSuchBucket: bucket missing' }));
  assert.match(fail, /COS 连接测试失败：NoSuchBucket: bucket missing/);
  assert.match(fail, /class="msg err" role="alert"/);
});

test('admin pages use plain bordered panels, not the old rounded-card / pill template', () => {
  for (const html of [dashboardPage(dash()), settingsPage(settings())]) {
    assert.doesNotMatch(html, /border-radius:12px|class="card"|class="pill/);
    assert.match(html, /<style>/);
    assert.match(html, /class="layout"/);
  }
});
