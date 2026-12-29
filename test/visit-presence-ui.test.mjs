import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const chat = readFileSync(new URL('../lib/chat.js', import.meta.url), 'utf8');
const server = readFileSync(new URL('../lib/server.js', import.meta.url), 'utf8');

test('arrival welcome, live visit feed and friend memories are wired end to end', () => {
  // Host: welcome at the door, live activity in /display, memories in /neighbors.
  assert.match(index, /function scheduleVisitWelcome\(info\)/);
  assert.match(index, /mode: 'arrival-welcome'/);
  assert.match(index, /kind: 'arrival-welcome'/);
  assert.match(index, /onVisitAccepted: \(info\) => \{ resetHostUpgradeReminder\(\); scheduleVisitWelcome\(info\);/);
  assert.match(index, /visitActivity: \(\(\) => \{/);
  assert.match(index, /kind: 'arrival-welcome',\n          text: line,\n          hostKidName: ownKidName,/);
  assert.match(index, /identity\.rememberFriend\(info\.sourceInstanceId, \{ kind: 'welcome'/);
  assert.match(index, /friendMemory: \(\(\) => \{/);
  assert.match(index, /identity\.startVisitActivity\(\{/);
  assert.match(index, /identity\.rememberFriendVisitEnd\(peerInstanceId/);
  assert.match(index, /identity\.clearVisitActivity\(\);/);
  assert.match(index, /onVisitEnded: \(info\) => \{/);
  // Visitor: welcome reaches the home feed/journal; live lines; memories for chat/game/gift/relay.
  assert.match(chat, /if \(incomingKind === 'arrival-welcome'\) \{/);
  assert.match(chat, /recordVisitLine\(\{ role: 'friend', name: hostKid, text, kind: 'welcome'/);
  assert.match(chat, /rememberFriendFact\(message\.from\?\.instanceId, \{ kind: 'welcome'/);
  assert.match(chat, /kind: 'chat', currentKind: 'chatting'/);
  assert.match(chat, /kind: 'game', currentKind: 'game'/);
  assert.match(chat, /rememberFriendFact\(message\.from\?\.instanceId, \{ kind: 'game'/);
  assert.match(chat, /rememberFriendFact\(message\.from\?\.instanceId, \{ kind: 'gift'/);
  // Friend memories are injected into both the system prompt and the visit-opening prompt.
  assert.match(chat, /const friendMemory = friendId \? identity\.friendMemoryDigest\(friendId, 6\) : '';/);
  assert.match(chat, /你和「\$\{peer\}」以前的共同回忆/);
  assert.match(chat, /buildVisitOpeningPrompt\(peerName, visitSeed, recentOpenings, config\.maxChatChars, friendMemory\)/);
  assert.match(chat, /共同回忆（如果自然，可以提一句/);
  // Server reports ended visits so the host can count them.
  assert.match(server, /onVisitEnded = null/);
  assert.match(server, /typeof onVisitEnded === 'function'/);
});

test('the UI exposes the live card, clickable status and shared memories', () => {
  // Sidebar status shows the live activity and opens the chat panel on click.
  assert.match(client, /if \(liveNow\) bits\.push\(liveNow\);/);
  assert.match(client, /statusInfo = \{ tone: 'away', text: bits\.join\(' · '\), canOpen: true \};/);
  assert.match(client, /\.dpr-home-status\.is-clickable\{cursor:pointer\}/);
  assert.match(client, /statusInfo\.canOpen \? h\('span', \{ className: 'dpr-home-more', 'aria-hidden': 'true' \}, '动态 ›'\) : null/);
  assert.match(client, /onClick: openChat,/);
  // Chat panel away card: header, current activity, recent lines, hint.
  assert.match(client, /className: 'dpr-away-head'/);
  assert.match(client, /className: 'dpr-away-now'/);
  assert.match(client, /className: 'dpr-away-lines'/);
  assert.match(client, /activityLines\.map\(\(ln, i\) => h\('div', \{ key: i, className: 'dpr-away-line' \+ \(ln\.role === 'kid' \? ' is-kid' : ''\) \}/);
  assert.match(client, /'刚出门，还没传来动态…'/);
  assert.match(client, /const metaFromDisplay = \(disp, prev\) => \{/);
  assert.match(client, /activity: \(disp && disp\.visitActivity\) \|\| null,/);
  // Neighbor card shows the shared memories.
  assert.match(client, /const fm = n\.friendMemory && Array\.isArray\(n\.friendMemory\.facts\)/);
  assert.match(client, /'共同回忆：' \+ fm\.facts\.slice\(-3\)\.map\(\(x\) => x\.text\)\.join\('；'\)/);
  assert.match(client, /tokenLine,\n          memoryLine\);/);
});
