import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');

const statusStart = client.indexOf('// Where is the kid right now?');
const statusEnd = client.indexOf('if (!wide) {', statusStart);
const block = client.slice(statusStart, statusEnd);

test('the sidebar shows a permanent kid-status line directly under the action buttons', () => {
  assert.ok(statusStart > 0 && block.length > 300, 'status logic exists before the final sidebar branch');
  // Placement: after the go/chat button row, before the transient action message; only in the wide sidebar.
  const wide = client.slice(client.indexOf("      return h(React.Fragment, null,\n        h('style', { key: 'dpr-home-css' }, HOME_ACTION_CSS + '\\n' + ADOPT_CSS),\n        h('div', { className: 'dpr-home-act' },"));
  const rowAt = wide.indexOf("h('div', { className: 'dpr-home-row' }, goBtn, chatBtn),");
  const statusAt = wide.indexOf("statusInfo ? h('div', {\n            className: 'dpr-home-status tone-' + statusInfo.tone");
  const msgAt = wide.indexOf("message ? h('div', { className: 'dpr-home-msg' }, message) : null));");
  assert.ok(rowAt >= 0 && statusAt > rowAt && msgAt > statusAt, 'row → status → message order');
  assert.match(wide, /className: 'dpr-home-status tone-' \+ statusInfo\.tone \+ \(statusInfo\.canOpen \? ' is-clickable' : ''\)/);
  assert.match(wide, /role: 'status', 'aria-live': 'polite'/);
  // Away visits make the status clickable to open the live visit card.
  assert.match(wide, /statusInfo\.canOpen \? \{\n              tabIndex: 0,\n              onClick: openChat,/);
  assert.match(wide, /statusInfo\.canOpen \? h\('span', \{ className: 'dpr-home-more', 'aria-hidden': 'true' \}, '动态 ›'\) : null/);
  assert.match(wide, /className: 'dpr-home-dot', 'aria-hidden': 'true'/);
  // Rail (collapsed icon-only) layout does not try to render the text.
  const rail = client.slice(client.indexOf("      if (!wide) {"), client.indexOf("      return h(React.Fragment, null,\n        h('style', { key: 'dpr-home-css' }, HOME_ACTION_CSS + '\\n' + ADOPT_CSS),\n        h('div', { className: 'dpr-home-act' },"));
  assert.equal(rail.includes('statusInfo'), false);
  // Styling: small quiet line with a coloured state dot (home green, away amber, night grey).
  assert.match(client, /'\.dpr-home-status\{display:flex;align-items:flex-start;gap:6px;width:100%;min-width:0;font-size:11\.5px;line-height:1\.5;/);
  assert.match(client, /\.dpr-home-status\{[^}]*text-align:left;overflow-wrap:anywhere\}/);
  assert.match(client, /'\.dpr-home-status\.tone-home \.dpr-home-dot\{background:#2e9e63\}'/);
  assert.match(client, /'\.dpr-home-status\.tone-away \.dpr-home-dot\{background:#e0a458\}'/);
  assert.match(client, /'\.dpr-home-status\.tone-night \.dpr-home-dot\{background:#7c8aa5\}'/);
});

test('the status line covers home, visiting, departing, dnd and sleeping states with real location text', () => {
  // Where is she?
  assert.match(block, /statusName \+ ' · 正要去「' \+ data\.departing\.targetName \+ '」家…'/);
  assert.match(block, /statusName \+ ' · 在「' \+ \(awayVisit\.peerName \|\| '邻居'\) \+ '」家串门'/);
  // How long / when back (only from real visit times).
  assert.match(block, /if \(mins < 1\) bits\.push\('刚出门'\);/);
  assert.match(block, /else if \(mins < 60\) bits\.push\('已出门 ' \+ mins \+ ' 分钟'\);/);
  assert.match(block, /bits\.push\('已出门 ' \+ Math\.floor\(mins \/ 60\) \+ ' 小时'/);
  assert.match(block, /const liveNow = data\.visitActivity && data\.visitActivity\.current && data\.visitActivity\.current\.text;/);
  assert.match(block, /if \(liveNow\) bits\.push\(liveNow\);/);
  assert.match(block, /statusInfo = \{ tone: 'away', text: bits\.join\(' · '\), canOpen: true \};/);
  assert.match(block, /if \(backAt > Date\.now\(\)\) \{/);
  assert.match(block, /bits\.push\('约 ' \+ String\(back\.getHours\(\)\)\.padStart\(2, '0'\) \+ ':' \+ String\(back\.getMinutes\(\)\)\.padStart\(2, '0'\) \+ ' 自己回家'\);/);
  // Home states.
  assert.match(block, /statusName \+ ' · 在家 · 勿扰中'/);
  assert.match(block, /statusName \+ ' · 在家 · 睡着了'/);
  assert.match(block, /statusName \+ ' · 在家 · ' \+ \(data\.desktopActive \? '在桌面上' : '在页面里'\)/);
  assert.match(block, /const asleep = data\.nightSleepEnabled !== false && \(nowHour >= 23 \|\| nowHour < 7\);/);
  assert.match(block, /if \(data && data\.adopted !== false\) \{/);
  // Host display payload carries the real visit start time so elapsed time is not guessed.
  assert.match(index, /peerName: v\.peerName \|\| '邻居',\n        petIds: v\.petIds \|\| \[\],\n        startedAt: v\.startedAt \|\| 0,\n        autoReturnAt: v\.autoReturnAt \|\| 0,/);
  assert.match(index, /away: Object\.entries\(identity\.state\.outgoingVisits\)\.map/);
});
