/**
 * Server-rendered admin pages for 谁家小孩 · 云端备份.
 *
 * Visual direction: 「云端备份册页」— a thread-bound album / ledger (书脊、宋体、朱印、
 * 壹贰叁肆章节、点线账本、旁注). All form actions and field names are unchanged from the
 * previous template so server routes keep working as-is.
 */

export const esc = (v: any): string => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Shared by the login spread and the dashboard sheet. */
const BASE = `
:root{
  --desk:#d8d0be;--paper:#f3eee1;--ink:#27221c;--red:#a52c1c;--soft:#6c6355;--line:rgba(39,34,28,.3);
  --serif:"Songti SC","Noto Serif SC","STSong","SimSun",serif;
  --sans:"PingFang SC","Hiragino Sans GB",sans-serif;
  --mono:"SF Mono",Menlo,Consolas,monospace;
}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{background:var(--desk);color:var(--ink);font:400 15px/1.7 var(--serif);-webkit-font-smoothing:antialiased;padding:26px 0}
button,input{font:inherit;color:inherit}
.msg{display:flex;align-items:flex-start;gap:10px;margin-top:24px;padding:11px 14px;border:1px solid var(--line);background:rgba(39,34,28,.04);font:600 13.5px/1.8 var(--serif);letter-spacing:.04em}
.msg .mark{flex:none;width:22px;height:22px;margin-top:3px;background:var(--ink);color:#f8f1e2;font:700 12px/22px var(--serif);text-align:center;letter-spacing:0}
.msg.err .mark{background:var(--red)}
.msg.err{border-color:rgba(165,44,28,.45)}
`;

/** Dashboard sheet. */
const DASH_CSS = `
.sheet{display:grid;grid-template-columns:196px minmax(0,1fr);max-width:1200px;margin:0 auto;min-height:calc(100vh - 52px);
  background:linear-gradient(90deg,#ece4d3 0,#f3eee1 3%,#f3eee1 97%,#ece4d3 100%);
  box-shadow:0 18px 38px -22px rgba(48,36,18,.6)}

/* 书脊 */
.spine{border-right:1px solid rgba(39,34,28,.35)}
.spine-inner{position:sticky;top:48px;display:flex;flex-direction:column;align-items:center;gap:28px;padding:56px 0 40px}
.spine-mark{display:block;width:1px;height:44px;background:var(--red)}
.vtitle{writing-mode:vertical-rl;font:600 19px/1 var(--serif);letter-spacing:.36em}
.seal4{width:76px;height:76px;background:var(--red);color:#f8f1e2;display:grid;grid-template-columns:1fr 1fr;place-items:center;padding:6px 4px 4px 6px;font:700 20px/1 var(--serif);box-shadow:inset 0 0 0 2px rgba(248,241,226,.35);transform:rotate(-1.5deg)}

.main{padding:40px 60px 34px 56px;min-width:0}

/* 书眉 */
.run{display:flex;justify-content:space-between;align-items:center;gap:16px;border-bottom:1px solid var(--ink);padding-bottom:10px;font:400 12.5px/1.6 var(--serif);letter-spacing:.16em;color:var(--soft)}
.run-r{display:flex;align-items:center;gap:22px}
.run-r em{font-style:normal}
.exit{background:none;border:0;border-bottom:1px solid var(--red);color:var(--red);padding:1px 0;font:600 12.5px/1.6 var(--serif);letter-spacing:.12em;cursor:pointer}
.exit:hover{color:var(--ink);border-color:var(--ink)}

/* 标题页 */
.head{margin-top:42px}
.rule-short{width:36px;height:2px;background:var(--ink);margin-bottom:22px}
.kicker{font:600 13.5px/1.6 var(--serif);letter-spacing:.3em;color:var(--soft)}
h1{margin-top:10px;font:900 clamp(44px,5.6vw,76px)/1.12 var(--serif);letter-spacing:.12em}
.dek{margin-top:18px;font:400 15px/1.9 var(--serif);letter-spacing:.06em;color:var(--soft)}

/* 章节 */
.chapter{margin-top:46px}
.ch-head{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;border-bottom:1px solid var(--ink);padding-bottom:12px}
.num{font:600 30px/1 var(--serif);color:var(--red)}
h2{font:900 26px/1.15 var(--serif);letter-spacing:.12em}
.cn{font:400 14px/1.5 var(--serif);letter-spacing:.08em;color:var(--soft)}
.gap{flex:1}
.marg{max-width:250px;font:400 12px/1.8 var(--serif);letter-spacing:.02em;color:var(--soft)}

/* 账本 */
.ledger{display:grid;grid-template-columns:1fr 1fr;column-gap:56px;margin-top:6px}
.led{display:flex;align-items:baseline;gap:14px;padding:13px 0;border-bottom:1px solid var(--line)}
.led .k{font:600 15.5px/1.4 var(--serif);letter-spacing:.12em;white-space:nowrap}
.led .dots{flex:1;align-self:center;border-bottom:1px dotted rgba(39,34,28,.45);transform:translateY(3px)}
.led .v{font:600 40px/1 var(--serif);letter-spacing:.02em;white-space:nowrap;font-variant-numeric:tabular-nums}
.led .vu{font-size:.45em;font-weight:400;letter-spacing:.1em;margin-left:.35em}
.health{display:flex;flex-wrap:wrap;gap:6px 28px;padding-top:16px;font:400 14px/1.7 var(--serif);letter-spacing:.06em;color:var(--soft)}
.health b{font-weight:700;color:var(--ink)}
.health .bad{color:var(--red)}
.recent{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 18px;margin-top:12px;font:400 13.5px/1.8 var(--serif);letter-spacing:.04em}
.recent .rk{font-weight:700;letter-spacing:.1em}
.recent .rv{color:var(--soft)}
.recent-title{padding-top:18px;font:600 13px/1.8 var(--serif);letter-spacing:.12em}
.recent-table{width:100%;border-collapse:collapse;margin-top:4px;font-size:13.5px}
.recent-table th{text-align:left;font:600 11.5px/1.6 var(--serif);letter-spacing:.1em;color:var(--soft);padding:7px 14px 7px 0;border-bottom:1px solid var(--ink)}
.recent-table td{padding:9px 14px 9px 0;border-bottom:1px solid var(--line)}
.muted{color:var(--soft)}

/* 表单 */
.fields{display:grid;grid-template-columns:repeat(6,1fr);gap:22px 28px;margin-top:6px}
.c2{grid-column:span 2}.c3{grid-column:span 3}
.field{min-width:0}
.field label{display:block;font:600 12.5px/1.6 var(--serif);letter-spacing:.1em;margin-bottom:1px}
.field input{display:block;width:100%;min-height:42px;padding:8px 0 9px;border:0;border-bottom:1px solid rgba(39,34,28,.6);border-radius:0;background:transparent;font:400 16.5px/1.35 var(--serif);outline:none}
.field input::placeholder{color:#8f8674}
.field input[type=password]{letter-spacing:.1em}
.field input:focus{border-bottom-color:var(--red);box-shadow:0 1px 0 var(--red)}
.msg + form{margin-top:26px}
.actions{display:flex;flex-wrap:wrap;align-items:center;gap:26px;margin-top:26px}
.solid{background:var(--red);border:1px solid var(--red);color:#f6f0e2;padding:12px 28px;font:600 14px/1 var(--serif);letter-spacing:.2em;cursor:pointer;white-space:nowrap}
.solid:hover{background:#8b2416;border-color:#8b2416}
.ghost{background:none;border:0;border-bottom:1px solid var(--red);color:var(--red);padding:10px 0;font:600 14px/1 var(--serif);letter-spacing:.14em;cursor:pointer;white-space:nowrap}
.ghost:hover{color:var(--ink);border-color:var(--ink)}
.solid:focus-visible,.ghost:focus-visible,.exit:focus-visible{outline:2px solid var(--red);outline-offset:3px}
.check-row{display:flex;align-items:center;gap:10px;padding-bottom:10px}
.check-row input{width:18px;height:18px;margin:0;accent-color:var(--red)}
.check-row label{font:600 15px/1.5 var(--serif);letter-spacing:.08em;cursor:pointer}
.reg-row{display:grid;grid-template-columns:max-content minmax(0,1fr) auto;gap:32px;align-items:end;margin-top:2px}
.pw-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) auto;gap:28px;align-items:end;margin-top:2px}
.row-btn{padding-bottom:0}

/* 版权页 */
.colophon{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:56px;padding-top:16px;border-top:1px solid var(--ink);font:400 12.5px/1.8 var(--serif);letter-spacing:.06em;color:var(--soft)}
.seal-s{flex:none;width:28px;height:28px;background:var(--red);color:#f8f1e2;font:700 13px/28px var(--serif);text-align:center;letter-spacing:0}

@media(max-width:920px){
  body{padding:0;background:var(--paper)}
  .sheet{grid-template-columns:1fr;min-height:0;background:var(--paper);box-shadow:none}
  .spine{border-right:0;border-bottom:1px solid var(--line)}
  .spine-inner{position:static;flex-direction:row;justify-content:space-between;align-items:center;gap:16px;padding:18px 24px}
  .spine-mark{display:none}
  .vtitle{writing-mode:horizontal-tb;font-size:17px;letter-spacing:.2em}
  .seal4{width:46px;height:46px;font-size:12px;padding:3px 2px 2px 3px}
  .main{padding:28px 22px 28px}
  .fields{grid-template-columns:repeat(2,1fr)}
  .c2,.c3{grid-column:span 2}
  .reg-row{grid-template-columns:1fr 1fr}
  .reg-row .check-row{grid-column:span 2}
  .pw-row{grid-template-columns:1fr 1fr}
  .pw-row .row-btn{grid-column:span 2}
  .run{flex-wrap:wrap;gap:6px}
  .marg{margin-left:0;max-width:none;flex-basis:100%}
  .gap{display:none}
}
@media(max-width:600px){
  .fields{grid-template-columns:1fr}
  .c2,.c3{grid-column:span 1}
  .ledger{grid-template-columns:1fr}
  .reg-row{grid-template-columns:1fr;gap:22px}
  .reg-row .check-row{grid-column:span 1;padding-bottom:0}
  .pw-row{grid-template-columns:1fr}
  .pw-row .row-btn{grid-column:span 1}
  .run-r{flex-wrap:wrap;gap:6px 16px}
  .vtitle{font-size:15px;letter-spacing:.12em}
  .spine-inner{padding:14px 18px;gap:12px}
  .colophon{align-items:flex-start}
  .head{margin-top:32px}
}
`;

/** Login spread (open book). */
const LOGIN_CSS = `
.book{display:grid;grid-template-columns:1fr 1fr;max-width:1120px;margin:0 auto;min-height:calc(100vh - 52px);
  box-shadow:0 18px 38px -22px rgba(48,36,18,.6)}
.page{position:relative;padding:40px 56px;display:flex;flex-direction:column;min-width:0}
.page.L{background:linear-gradient(90deg,#f3eee1 0,#f3eee1 92%,#e9e1cf 100%)}
.page.R{background:linear-gradient(90deg,#e9e1cf 0,#f3eee1 8%,#f3eee1 100%)}
.run{display:flex;justify-content:space-between;gap:16px;border-bottom:1px solid var(--ink);padding-bottom:10px;font:400 12px/1.6 var(--serif);letter-spacing:.18em;color:var(--soft)}
.rule-short{width:36px;height:2px;background:var(--ink);margin-bottom:22px}
.kicker{font:600 13px/1.6 var(--serif);letter-spacing:.3em;color:var(--soft)}
.mid{margin:auto 0}
h1{margin-top:14px;font:900 clamp(58px,7vw,100px)/1.22 var(--serif);letter-spacing:.2em}
.dek{margin-top:24px;font:400 15px/2 var(--serif);letter-spacing:.06em;color:var(--soft);max-width:24em}
.seal4{position:absolute;left:56px;bottom:56px;width:76px;height:76px;background:var(--red);color:#f8f1e2;display:grid;grid-template-columns:1fr 1fr;place-items:center;padding:6px 4px 4px 6px;font:700 20px/1 var(--serif);box-shadow:inset 0 0 0 2px rgba(248,241,226,.35);transform:rotate(-1.5deg)}
.foot{position:absolute;right:56px;bottom:44px;font:400 12px/1.7 var(--serif);letter-spacing:.16em;color:var(--soft)}
.inner{margin:auto 0;width:100%;max-width:360px}
.inner .msg{margin:0 0 24px;background:rgba(165,44,28,.05)}
.panel-title{display:flex;align-items:baseline;gap:12px;margin:34px 0 26px}
.panel-title .no{font:600 22px/1 var(--serif);color:var(--red)}
.panel-title h2{font:900 28px/1 var(--serif);letter-spacing:.14em}
.field{margin-bottom:24px}
.field label{display:block;font:600 12.5px/1.6 var(--serif);letter-spacing:.1em;margin-bottom:1px}
.field input{display:block;width:100%;min-height:42px;padding:8px 0 9px;border:0;border-bottom:1px solid rgba(39,34,28,.6);border-radius:0;background:transparent;font:400 16.5px/1.35 var(--serif);outline:none}
.field input[type=password]{letter-spacing:.1em}
.field input:focus{border-bottom-color:var(--red);box-shadow:0 1px 0 var(--red)}
.solid{width:100%;background:var(--red);border:1px solid var(--red);color:#f6f0e2;padding:14px 28px;font:600 14px/1 var(--serif);letter-spacing:.3em;cursor:pointer;margin-top:6px}
.solid:hover{background:#8b2416;border-color:#8b2416}
.solid:focus-visible{outline:2px solid var(--red);outline-offset:3px}
.fine{margin-top:18px;font:400 12px/1.8 var(--serif);letter-spacing:.04em;color:var(--soft)}
@media(max-width:880px){
  body{padding:0;background:var(--paper)}
  .book{grid-template-columns:1fr;min-height:0;box-shadow:none}
  .page{padding:26px 22px 32px;min-height:0}
  .page.L{background:var(--paper)}
  .page.R{background:var(--paper)}
  .seal4,.foot{position:static;margin-top:28px}
  .seal4{width:52px;height:52px;font-size:14px;padding:4px 2px 2px 4px}
  .inner{margin:20px 0 0;max-width:none}
}
`;

const CSS = BASE + DASH_CSS;
const LOGIN_CSS_ALL = BASE + LOGIN_CSS;

export function loginPage(basePath: string, error = ''): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>谁家小孩 · 云端管理后台</title><style>${LOGIN_CSS_ALL}</style></head><body>
<div class="book">
  <div class="page L">
    <div class="run"><span>谁家小孩 · 云端备份服务</span><span>管理员入口</span></div>
    <div class="mid">
      <div class="rule-short"></div>
      <div class="kicker">云端备份服务</div>
      <h1>管理<br>后台</h1>
      <p class="dek">孩子数据端到端加密，服务器只见密文。<br>这里只处理账号用量、对象存储与注册开关。</p>
    </div>
    <div class="seal4" aria-hidden="true"><span>谁</span><span>家</span><span>小</span><span>孩</span></div>
    <div class="foot">谁家小孩（dsh-desk-kid）</div>
  </div>
  <div class="page R">
    <div class="run"><span>登录</span><span>仅管理员可见</span></div>
    <div class="inner">
      <div class="panel-title"><span class="no" aria-hidden="true">零</span><h2>管理员登录</h2></div>
      ${error ? `<div class="msg err" role="alert"><span class="mark">误</span><span>${esc(error)}</span></div>` : ''}
      <form method="post" action="${esc(basePath)}/admin/login">
        <div class="field"><label for="username">管理员用户名</label><input id="username" type="text" name="username" autocomplete="username" required autofocus></div>
        <div class="field"><label for="password">密码</label><input id="password" type="password" name="password" autocomplete="current-password" required></div>
        <button class="solid" type="submit">登录</button>
        <p class="fine">仅管理员可见。登录后可修改管理员密码与 COS 配置。</p>
      </form>
    </div>
  </div>
</div>
</body></html>`;
}

export interface DashboardData {
  basePath: string; adminUsername: string;
  stats: { accounts: number; kids: number; currentBytes: number; snapshotBytes: number; recent: Array<{ username: string; created_at: number; hasKid: number; kidName: string }> };
  cos: { region: string; bucket: string; secretId: string; secretKeySet: boolean; secretKeyTail: string; prefix: string; configured: boolean };
  registration: { open: boolean; code: string };
  health: { db: string; storage: string };
  notice?: string; error?: string; cosTest?: string;
}

/** "0.0 KB" / "1.23 MB" split so the unit can sit smaller on the ledger line. */
function kbParts(n: number): [string, string] {
  const bytes = Number(n) || 0;
  return bytes > 1048576 ? [(bytes / 1048576).toFixed(2), 'MB'] : [(bytes / 1024).toFixed(1), 'KB'];
}

export function dashboardPage(d: DashboardData): string {
  const time = (ms: number) => ms ? new Date(ms).toLocaleString('zh-CN', { hour12: false }) : '—';
  const noticeText: Record<string, string> = {
    'cos-saved': 'COS 配置已保存，即时生效。',
    'cos-invalid': 'COS 配置不完整：Region、Bucket、SecretId 都需填写。',
    'registration-saved': '注册设置已保存。',
    'logged-out': '已退出登录。',
    'password-changed': '管理员密码已修改，请重新登录。',
  };
  // Only known notice codes are displayed; anything else in ?notice= is ignored.
  const notice = d.notice ? (noticeText[d.notice] || '') : '';
  const [curNum, curUnit] = kbParts(d.stats.currentBytes);
  const [snapNum, snapUnit] = kbParts(d.stats.snapshotBytes);
  const cosOk = d.cosTest === 'OK';
  const recent = d.stats.recent;
  const recentBlock = recent.length
    ? `<div class="recent-title">最近注册</div>
      <table class="recent-table">
        <thead><tr><th>用户名</th><th>孩子</th><th>注册时间</th></tr></thead>
        <tbody>${recent.map((r) => `<tr><td>${esc(r.username)}</td><td>${r.hasKid ? esc(r.kidName || '—') : '<span class="muted">还没有孩子</span>'}</td><td>${esc(time(r.created_at))}</td></tr>`).join('')}</tbody>
      </table>`
    : `<div class="recent"><span class="rk">最近注册</span><span class="rv">尚无账号注册。</span></div>`;

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>谁家小孩 · 云端管理后台</title><style>${CSS}</style></head><body>
<div class="sheet">

  <aside class="spine" aria-hidden="true">
    <div class="spine-inner">
      <span class="spine-mark"></span>
      <div class="vtitle">谁家小孩 · 云端备份管理后台</div>
      <div class="seal4"><span>谁</span><span>家</span><span>小</span><span>孩</span></div>
      <span class="spine-mark"></span>
    </div>
  </aside>

  <main class="main">
    <div class="run">
      <span>云端备份 · 管理后台</span>
      <span class="run-r">
        <em>登录为 ${esc(d.adminUsername)} · 仅管理员可见</em>
        <form method="post" action="${esc(d.basePath)}/admin/logout"><button class="exit" type="submit">退出登录</button></form>
      </span>
    </div>

    <header class="head">
      <div class="rule-short"></div>
      <div class="kicker">谁家小孩 · 云端备份服务</div>
      <h1>管理后台</h1>
      <p class="dek">孩子数据端到端加密，服务器只见密文。</p>
    </header>

    ${notice ? `<div class="msg ok" role="status"><span class="mark">记</span><span>${esc(notice)}</span></div>` : ''}
    ${d.error ? `<div class="msg err" role="alert"><span class="mark">误</span><span>${esc(d.error)}</span></div>` : ''}

    <section class="chapter" aria-label="概览">
      <div class="ch-head">
        <span class="num">壹</span><h2>概览</h2>
      </div>
      <div class="ledger">
        <div class="led"><span class="k">账号</span><i class="dots"></i><span class="v">${esc(d.stats.accounts)}</span></div>
        <div class="led"><span class="k">孩子（云档案）</span><i class="dots"></i><span class="v">${esc(d.stats.kids)}</span></div>
        <div class="led"><span class="k">当前数据</span><i class="dots"></i><span class="v">${esc(curNum)}<span class="vu">${esc(curUnit)}</span></span></div>
        <div class="led"><span class="k">快照占用</span><i class="dots"></i><span class="v">${esc(snapNum)}<span class="vu">${esc(snapUnit)}</span></span></div>
      </div>
      <div class="health">
        <span>服务状态</span>
        <span>数据库 <b${d.health.db === 'ok' ? '' : ' class="bad"'}>${esc(d.health.db)}</b></span>
        <span>存储 <b${d.health.storage === 'unconfigured' ? ' class="bad"' : ''}>${esc(d.health.storage)}</b></span>
        <span>COS <b${d.cos.configured ? '' : ' class="bad"'}>${d.cos.configured ? '已配置' : '未配置'}</b></span>
      </div>
      ${recentBlock}
    </section>

    <section class="chapter" id="cos">
      <div class="ch-head">
        <span class="num">贰</span><h2>对象存储</h2><span class="cn">腾讯云 COS</span>
        <span class="gap"></span>
        <span class="marg">孩子的密文数据与快照都存在这里。密钥加密存储在数据库中，保存后即时生效，不需要重启服务。</span>
      </div>
      ${d.cosTest ? `<div class="msg ${cosOk ? 'ok' : 'err'}" role="${cosOk ? 'status' : 'alert'}"><span class="mark">${cosOk ? '记' : '误'}</span><span>${cosOk ? 'COS 连接测试成功：写入 / 读取 / 删除 均正常。' : 'COS 连接测试失败：' + esc(d.cosTest)}</span></div>` : ''}
      <form method="post" action="${esc(d.basePath)}/admin/cos/test">
        <div class="fields">
          <div class="field c2"><label for="region">Region（地域，如 ap-guangzhou）</label><input id="region" type="text" name="region" value="${esc(d.cos.region)}" placeholder="ap-guangzhou" autocomplete="off"></div>
          <div class="field c2"><label for="bucket">Bucket（存储桶名，如 desk-kid-125xxxx）</label><input id="bucket" type="text" name="bucket" value="${esc(d.cos.bucket)}" placeholder="my-bucket-1250000000" autocomplete="off"></div>
          <div class="field c2"><label for="prefix">前缀（可选，如 desk-kid）</label><input id="prefix" type="text" name="prefix" value="${esc(d.cos.prefix)}" placeholder="可留空" autocomplete="off"></div>
          <div class="field c3"><label for="secret_id">SecretId</label><input id="secret_id" type="text" name="secret_id" value="${esc(d.cos.secretId)}" autocomplete="off"></div>
          <div class="field c3"><label for="secret_key">SecretKey ${d.cos.secretKeySet ? `（已配置，留空保持不变 · 尾号 ${esc(d.cos.secretKeyTail)}）` : '（未配置）'}</label><input id="secret_key" type="password" name="secret_key" value="" autocomplete="new-password" placeholder="${d.cos.secretKeySet ? '留空 = 不修改' : '填写 SecretKey'}"></div>
        </div>
        <div class="actions">
          <button class="ghost" type="submit">测试连接</button>
          <button class="solid" type="submit" formaction="${esc(d.basePath)}/admin/cos/save">保存 COS 配置</button>
        </div>
      </form>
    </section>

    <section class="chapter" id="reg">
      <div class="ch-head">
        <span class="num">叁</span><h2>注册设置</h2>
        <span class="gap"></span>
        <span class="marg">开放注册时，新用户可在插件的云端备份里自行注册；设了邀请码就必须带对。</span>
      </div>
      <form method="post" action="${esc(d.basePath)}/admin/registration">
        <div class="reg-row">
          <div class="check-row">
            <input id="open" type="checkbox" name="open" value="1"${d.registration.open ? ' checked' : ''}>
            <label for="open">开放注册</label>
          </div>
          <div class="field"><label for="code">邀请码（可选，填写后必须带对才能注册）</label><input id="code" type="text" name="code" value="${esc(d.registration.code)}" placeholder="留空 = 不需要邀请码" autocomplete="off"></div>
          <button class="solid row-btn" type="submit">保存</button>
        </div>
      </form>
    </section>

    <section class="chapter" id="pwd">
      <div class="ch-head">
        <span class="num">肆</span><h2>修改管理员密码</h2>
        <span class="gap"></span>
        <span class="marg">改完会退出当前登录，需要用新密码重新进。</span>
      </div>
      <form method="post" action="${esc(d.basePath)}/admin/password">
        <div class="pw-row">
          <div class="field"><label for="current">当前密码</label><input id="current" type="password" name="current" autocomplete="current-password" required></div>
          <div class="field"><label for="next">新密码（至少 8 位）</label><input id="next" type="password" name="next" autocomplete="new-password" minlength="8" required></div>
          <div class="field"><label for="confirm">再输一次</label><input id="confirm" type="password" name="confirm" autocomplete="new-password" minlength="8" required></div>
          <button class="ghost row-btn" type="submit">修改密码</button>
        </div>
      </form>
    </section>

    <footer class="colophon">
      <span class="seal-s" aria-hidden="true">密</span>
      <span>谁家小孩（dsh-desk-kid）云端备份服务 · 孩子数据端到端加密，服务器只见密文。</span>
    </footer>
  </main>
</div>
</body></html>`;
}
