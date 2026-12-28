import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardPage, loginPage } from '../src/admin/views.ts';

function base(over = {}) {
  return {
    basePath: '/deskid',
    adminUsername: 'admin',
    stats: { accounts: 12, kids: 9, currentBytes: 1572864, snapshotBytes: 2048, recent: [] },
    cos: { region: 'ap-guangzhou', bucket: 'desk-kid-1250000000', secretId: 'AKIDtest', secretKeySet: false, secretKeyTail: '', prefix: 'desk-kid', configured: false },
    registration: { open: true, code: '' },
    health: { db: 'ok', storage: 'local' },
    ...over,
  };
}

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

test('dashboard keeps every form, field and formaction of the old admin page', () => {
  const html = dashboardPage(base());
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
  assert.match(html, /孩子数据端到端加密，服务器只见密文/);
  assert.match(html, /保存后即时生效，不需要重启服务。/);
});

test('ledger stats, KB/MB units and empty recent state follow the real data', () => {
  const html = dashboardPage(base());
  assert.match(html, />12</);
  assert.match(html, />9</);
  assert.match(html, /<span class="v">1\.50<span class="vu">MB<\/span><\/span>/);
  assert.match(html, /<span class="v">2\.0<span class="vu">KB<\/span><\/span>/);
  assert.match(html, /尚无账号注册。/);
  assert.doesNotMatch(html, /class="recent-table"/);

  const small = dashboardPage(base({ stats: { accounts: 0, kids: 0, currentBytes: 0, snapshotBytes: 0, recent: [] } }));
  assert.match(small, /<span class="v">0\.0<span class="vu">KB<\/span><\/span>/);

  const rows = dashboardPage(base({
    stats: {
      accounts: 2, kids: 1, currentBytes: 0, snapshotBytes: 0,
      recent: [
        { username: 'alice', created_at: 1798460000000, hasKid: 1, kidName: '小豆' },
        { username: 'bob', created_at: 1798450000000, hasKid: 0, kidName: '' },
      ],
    },
  }));
  assert.match(rows, /class="recent-table"/);
  assert.match(rows, /<th>用户名<\/th><th>孩子<\/th><th>注册时间<\/th>/);
  assert.match(rows, /<td>alice<\/td><td>小豆<\/td>/);
  assert.match(rows, /<td>bob<\/td><td><span class="muted">还没有孩子<\/span><\/td>/);
  assert.doesNotMatch(rows, /尚无账号注册/);
});

test('COS config state, health warnings and password field semantics', () => {
  const html = dashboardPage(base());
  assert.match(html, /SecretKey （未配置）/);
  assert.match(html, /placeholder="填写 SecretKey"/);
  assert.match(html, /COS <b class="bad">未配置<\/b>/);
  assert.match(html, /数据库 <b>ok<\/b>/);
  assert.match(html, /存储 <b>local<\/b>/);
  assert.match(html, /name="secret_key" value=""/);

  const configured = dashboardPage(base({
    cos: { region: 'ap-guangzhou', bucket: 'desk-kid-1250000000', secretId: 'AKIDtest', secretKeySet: true, secretKeyTail: 'wxyz', prefix: 'desk-kid', configured: true },
    registration: { open: false, code: 'kun-2026' },
  }));
  assert.match(configured, /（已配置，留空保持不变 · 尾号 wxyz）/);
  assert.match(configured, /placeholder="留空 = 不修改"/);
  assert.match(configured, /COS <b>已配置<\/b>/);
  assert.match(configured, /name="secret_key" value=""/);
  assert.match(configured, /name="open" value="1">/);
  assert.match(configured, /name="code" value="kun-2026"/);

  const unhealthy = dashboardPage(base({ health: { db: 'error', storage: 'unconfigured' } }));
  assert.match(unhealthy, /数据库 <b class="bad">error<\/b>/);
  assert.match(unhealthy, /存储 <b class="bad">unconfigured<\/b>/);
});

test('notices are mapped, unknown notice codes are dropped and all dynamic values are escaped', () => {
  const saved = dashboardPage(base({ notice: 'cos-saved' }));
  assert.match(saved, /COS 配置已保存，即时生效。/);
  assert.match(saved, /<span class="mark">记<\/span>/);
  const invalid = dashboardPage(base({ notice: 'cos-invalid' }));
  assert.match(invalid, /COS 配置不完整：Region、Bucket、SecretId 都需填写。/);
  const unknown = dashboardPage(base({ notice: '<script>alert(1)</script>' }));
  assert.doesNotMatch(unknown, /alert\(1\)/);
  assert.doesNotMatch(unknown, /<script>/);
  assert.doesNotMatch(unknown, /class="msg ok"/);

  const nasty = dashboardPage(base({
    adminUsername: 'ad"min<x>',
    cos: { region: 'ap"><script>x</script>', bucket: 'b&b', secretId: 'id<', secretKeySet: true, secretKeyTail: 'w>z&', prefix: "p'", configured: true },
    registration: { open: true, code: 'c">' },
    error: 'bad <b>err</b>',
    cosTest: 'AccessDenied <x>',
    stats: {
      accounts: 1, kids: 1, currentBytes: 0, snapshotBytes: 0,
      recent: [{ username: '<img src=x onerror=alert(1)>', created_at: 0, hasKid: 1, kidName: '小豆&<b>' }],
    },
  }));
  assert.doesNotMatch(nasty, /<script>x<\/script>/);
  assert.doesNotMatch(nasty, /<img src=x onerror=/);
  assert.doesNotMatch(nasty, /<b>err<\/b>/);
  assert.doesNotMatch(nasty, /<x>/);
  assert.doesNotMatch(nasty, /小豆&<b>/);
  assert.match(nasty, /登录为 ad&quot;min&lt;x&gt; · 仅管理员可见/);
  assert.match(nasty, /value="ap&quot;&gt;&lt;script&gt;x&lt;\/script&gt;"/);
  assert.match(nasty, /value="b&amp;b"/);
  assert.match(nasty, /尾号 w&gt;z&amp;/);
  assert.match(nasty, /value="c&quot;&gt;"/);
  assert.match(nasty, /bad &lt;b&gt;err&lt;\/b&gt;/);
  assert.match(nasty, /COS 连接测试失败：AccessDenied &lt;x&gt;/);
  assert.match(nasty, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(nasty, /小豆&amp;&lt;b&gt;/);
});

test('COS test result is rendered as a notice in both states', () => {
  const ok = dashboardPage(base({ cosTest: 'OK' }));
  assert.match(ok, /COS 连接测试成功：写入 \/ 读取 \/ 删除 均正常。/);
  assert.match(ok, /role="status"/);
  const fail = dashboardPage(base({ cosTest: 'NoSuchBucket: bucket missing' }));
  assert.match(fail, /COS 连接测试失败：NoSuchBucket: bucket missing/);
  assert.match(fail, /class="msg err" role="alert"/);
});

test('admin pages no longer carry the old SaaS-looking classes', () => {
  const html = dashboardPage(base());
  assert.doesNotMatch(html, /border-radius:12px|class="card"|class="pill/);
});
