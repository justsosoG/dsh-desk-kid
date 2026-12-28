import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const block = client.slice(client.indexOf('function AdoptStart(props) {'), client.indexOf('function RoamSettings() {'));

test('new-device start popup offers both guided paths: adopt a new kid with registration, or move an existing kid by logging in', () => {
  assert.ok(block.length > 1000, 'AdoptStart component should be present');
  // two tabs in the popup
  assert.match(block, /'领养新孩子'/);
  assert.match(block, /'已有孩子搬到新家'/);
  // adopt-new path: name + cloud registration fields + optional local-only adoption
  assert.match(block, /'孩子的名字（可留空）'/);
  assert.match(block, /'云端备份用户名'/);
  assert.match(block, /'云端备份密码（至少 8 位）'/);
  assert.match(block, /'邀请码（可选，管理员开启时需要）'/);
  assert.match(block, /'注册并领养'/);
  assert.match(block, /'暂不注册，先领养'/);
  // move-existing path: login + claim/restore, both from logged-out and already-logged-in states
  assert.match(block, /'登录并接回孩子'/);
  assert.match(block, /'从云端恢复（搬到这台）'/);
  assert.match(block, /旧电脑上注册的用户名/);
  assert.match(block, /旧电脑上设的密码/);
  assert.match(block, /旧电脑最迟约 1 分钟自动退养/);
  assert.match(block, /忘记密码无法找回/);
  // dialog semantics
  assert.match(block, /role: 'dialog'/);
  assert.match(block, /'aria-modal': 'true'/);
  assert.match(block, /'aria-labelledby': 'dpr-start-title'/);
  assert.match(block, /'aria-label': '关闭'/);
  assert.match(block, /role: 'tab'/);
  assert.match(block, /'aria-selected'/);
  assert.match(block, /ev\.key === 'Escape'/);
  assert.match(block, /ev\.target === ev\.currentTarget/);
});

test('adopt-new registers before adopting; move-existing logs in then restores; empty cloud account switches to adopt', () => {
  const reg = block.indexOf("api('/cloud/register'");
  const adopt = block.indexOf("api('/adopt'");
  assert.ok(reg > 0 && adopt > reg, 'register runs before adopt so a failed registration leaves the device untouched');
  const login = block.indexOf("api('/cloud/login'");
  assert.ok(login > 0, 'move pane logs in');
  // after a successful login the very next cloud call in that flow is restore
  const afterLogin = block.slice(login);
  assert.ok(afterLogin.indexOf("api('/cloud/restore'") > 0, 'restore runs after login');
  assert.match(block, /setMode\('adopt'\)/);
  assert.match(block, /登录成功，但这个账号的云端还没有孩子档案/);
  assert.match(block, /已注册并登录云端账号，但领养没成功/);
  // a logged-in account that already owns a cloud kid must not adopt a second kid
  assert.match(block, /blockedAdopt = Boolean\(cloudKid\)/);
  assert.match(block, /新的孩子会和云端档案冲突/);
  assert.match(block, /去把云端的孩子接回来/);
  // password Enter submits; all buttons are type=button inside non-form panes
  assert.match(block, /ev\.key === 'Enter'\) submitAdopt\(true\)/);
  assert.match(block, /ev\.key === 'Enter'\) submitLoginRestore\(\)/);
});

test('sidebar adopt button opens the popup instead of adopting immediately; settings uses the same panel inline', () => {
  const home = client.slice(client.indexOf('function PetHomeAction'));
  assert.match(home, /onClick: \(\) => setStartOpen\(true\)/);
  assert.match(home, /variant: 'modal', initialMode: 'adopt'/);
  assert.match(home, /startOpen \? h\(AdoptStart/);
  assert.match(home, /onDone: \(result\) => \{ setStartOpen\(false\)/);
  assert.match(home, /家里还没有小孩。点「领养孩子」：领养一个新的，或把旧电脑上的孩子搬过来。/);
  // old immediate adopt wiring is gone from both surfaces
  assert.equal(home.includes('const adopt = async () => {'), false);
  assert.equal(client.includes('doAdopt'), false);
  assert.equal(client.includes('adoptName'), false);
  // settings card offers both entries and renders the shared panel inline
  assert.match(client, /variant: 'inline', initialMode: adoptMode/);
  assert.match(client, /setAdoptMode\('adopt'\); setAdoptOpen\(true\)/);
  assert.match(client, /setAdoptMode\('move'\); setAdoptOpen\(true\)/);
  assert.match(client, /'🍼 领养新孩子'/);
  assert.match(client, /'🏠 已有孩子搬到新家'/);
  // switching to an adopted state folds the panel away
  assert.match(client, /if \(adoptOpen && data && data\.self && data\.self\.adopted !== false\) setAdoptOpen\(false\)/);
  assert.match(home, /if \(data && data\.adopted === true\) setStartOpen\(false\)/);
});

test('the popup ships its own CSS using DSH theme tokens (works in light and dark themes)', () => {
  assert.match(client, /\.dpr-modal\{position:fixed;inset:0;z-index:1200;/);
  for (const cls of ['dpr-modal', 'dpr-modal-card', 'dpr-modal-head', 'dpr-modal-title', 'dpr-modal-x', 'dpr-start-tabs', 'dpr-start-tab', 'dpr-start-hint', 'dpr-start-field', 'dpr-start-row', 'dpr-start-btn', 'dpr-start-link', 'dpr-start-msg', 'dpr-start-cloud']) {
    assert.ok(client.includes('.' + cls + '{') || client.includes('.' + cls + '.') || client.includes('.dpr-modal .' + cls), `missing css for ${cls}`);
  }
  assert.match(client, /\.dpr-modal-card\{[^}]*background:var\(--dsw-alias-bg-base/);
  assert.match(client, /\.dpr-modal-card\{[^}]*color:var\(--dsw-alias-label-primary/);
  assert.match(client, /max-height:calc\(100dvh - 36px\)/);
  assert.match(client, /\.dpr-start-btn\.primary\{[^}]*background:#2f6feb/);
});
