/**
 * Server-rendered admin pages for 谁家小孩 · 云端备份.
 *
 * Layout: a traditional intranet admin console — dark left sidebar, white top bar,
 * bordered white panels, standard form fields and tables with square buttons.
 * Every form action and field name is unchanged from the previous templates so the
 * routes in routes/admin.ts keep working as-is.
 */

export const esc = (v: any): string => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Shared by the dashboard console and the login page. */
const BASE = `
:root{
  --bg:#edf0f2;--panel:#fff;--ink:#24323c;--muted:#6a7883;--line:#d3dce3;--line-soft:#e5ebef;--head-bg:#f5f7f9;
  --side:#1f2d37;--side-2:#2a3d4a;--side-ink:#e3eaee;--side-muted:#93a5b1;
  --primary:#285f86;--primary-dark:#1e4a6b;--ok:#2c6b4a;--bad:#a8352a;
  --sans:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",Arial,sans-serif;
  --mono:"SF Mono",Menlo,Consolas,monospace;
}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{background:var(--bg);color:var(--ink);font:400 13.5px/1.6 var(--sans);-webkit-font-smoothing:antialiased}
button,input{font:inherit;color:inherit}
a{color:var(--primary);text-decoration:none}
.field{min-width:0}
.field label{display:block;font-size:12.5px;font-weight:500;line-height:1.5;color:#3f4f5b;margin-bottom:5px}
.field input{display:block;width:100%;height:36px;padding:7px 10px;border:1px solid #b9c5cd;border-radius:2px;background:#fff;font:400 13.5px/1.3 var(--sans);color:var(--ink);outline:none;transition:border-color .12s ease,box-shadow .12s ease}
.field input::placeholder{color:#9aa6af}
.field input[type=password]{letter-spacing:.08em}
.field input:hover{border-color:#93a3ae}
.field input:focus{border-color:var(--primary);box-shadow:0 0 0 2px rgba(40,95,134,.16)}
.msg{padding:9px 12px;margin-bottom:16px;border:1px solid;border-radius:2px;font-size:13px;line-height:1.7}
.msg.ok{background:#f1f7f3;border-color:#b8d4c4;color:#23583b}
.msg.err{background:#fbf1ef;border-color:#e2b9b3;color:#8e2d23}
.btn{display:inline-flex;align-items:center;justify-content:center;height:34px;padding:0 16px;border:1px solid #b9c5cd;border-radius:2px;background:#fff;color:#2f4050;font-size:13px;line-height:1;cursor:pointer;white-space:nowrap}
.btn:hover{background:#f3f6f8;border-color:#9fb0bc}
.btn.primary{background:var(--primary);border-color:var(--primary);color:#fff}
.btn.primary:hover{background:var(--primary-dark);border-color:var(--primary-dark)}
.btn:focus-visible,.linkbtn:focus-visible,.nav a:focus-visible{outline:2px solid #5fa8d3;outline-offset:2px}
`;

/** Dashboard console. */
const DASH_CSS = `
.layout{display:flex;min-height:100vh;background:linear-gradient(90deg,var(--side) 0,var(--side) 212px,var(--bg) 212px)}

/* 左侧导航 */
.side{width:212px;flex:none;background:var(--side);color:var(--side-ink);position:sticky;top:0;height:100vh;display:flex;flex-direction:column}
.brand{display:flex;align-items:center;gap:10px;padding:16px 16px 14px;border-bottom:1px solid rgba(255,255,255,.08)}
.brand-mark{flex:none;width:34px;height:34px;background:#2f6a94;color:#fff;font:600 17px/34px var(--sans);text-align:center;border-radius:2px}
.brand-text{min-width:0}
.brand-text strong{display:block;font:600 15px/1.3 var(--sans);letter-spacing:.04em;color:#fff}
.brand-text span{display:block;margin-top:2px;font-size:11px;line-height:1.4;color:var(--side-muted)}
.nav{flex:1;padding:8px 0;overflow-y:auto}
.nav-title{padding:8px 16px 6px;font-size:11px;letter-spacing:.1em;color:#7f93a1}
.nav a{display:block;padding:9px 16px 9px 13px;border-left:3px solid transparent;color:#ccd8df;font-size:13.5px;line-height:1.5}
.nav a:hover{background:rgba(255,255,255,.05);color:#fff}
.nav a.on{background:var(--side-2);border-left-color:#5fa8d3;color:#fff}
.side-foot{padding:12px 16px 14px;border-top:1px solid rgba(255,255,255,.08);font-size:11px;line-height:1.7;color:#7f93a1}

/* 主区域 */
.main{flex:1;min-width:0;display:flex;flex-direction:column}
.topbar{min-height:52px;background:#fff;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;gap:8px 16px;flex-wrap:wrap;padding:8px 26px;position:sticky;top:0;z-index:10}
.crumb{font-size:12.5px;color:var(--muted)}
.crumb i{font-style:normal;color:#a9b5be;margin:0 6px}
.crumb b{font-weight:500;color:#3d4f5c}
.account{display:flex;align-items:center;gap:16px;font-size:12.5px;color:var(--muted)}
.linkbtn{background:none;border:1px solid #c2ced6;border-radius:2px;color:#3d4f5c;font-size:12.5px;line-height:1;padding:7px 12px;cursor:pointer;white-space:nowrap}
.linkbtn:hover{border-color:var(--primary);color:var(--primary)}
.content{flex:1;padding:22px 26px 10px}
.page-head{margin-bottom:16px}
.page-head h1{font:600 20px/1.4 var(--sans);letter-spacing:.01em;color:#1f2e3a}
.page-head p{margin-top:2px;font-size:12.5px;color:var(--muted)}

/* 面板 */
.panel{background:var(--panel);border:1px solid var(--line);border-radius:2px;margin-bottom:18px;scroll-margin-top:68px}
.panel-head{display:flex;align-items:center;justify-content:space-between;gap:6px 20px;flex-wrap:wrap;padding:10px 18px;background:var(--head-bg);border-bottom:1px solid var(--line)}
.panel-head h2{font:600 14.5px/1.5 var(--sans);letter-spacing:.02em;color:#1f2f3b;padding-left:10px;border-left:3px solid var(--primary)}
.panel-note{font-size:12px;line-height:1.6;color:var(--muted);text-align:right}
.panel-body{padding:18px}

/* 概览 */
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid var(--line-soft);background:#fbfcfd}
.stat{padding:14px 18px;border-right:1px solid var(--line-soft)}
.stat:last-child{border-right:0}
.stat .k{display:block;font-size:12px;color:var(--muted);margin-bottom:6px;line-height:1.5}
.stat .v{display:block;font:600 28px/1.1 var(--sans);letter-spacing:-.01em;font-variant-numeric:tabular-nums;color:#1f2f3b;white-space:nowrap}
.vu{font:400 13px/1.1 var(--sans);letter-spacing:0;color:var(--muted);margin-left:5px}
.svc{display:flex;flex-wrap:wrap;gap:4px 22px;margin-top:12px;font-size:12.5px;line-height:1.7;color:var(--muted)}
.svc b{font-weight:600;color:var(--ok)}
.svc .bad{color:var(--bad)}
.subhead{margin:18px 0 8px;font-size:12.5px;font-weight:600;letter-spacing:.04em;color:#3d4f5c}
.empty{padding:10px 12px;border:1px dashed #cfd9e0;background:#fafbfc;font-size:12.5px;color:var(--muted)}
.table-wrap{overflow-x:auto}
table.grid{width:100%;min-width:480px;border-collapse:collapse;font-size:13px}
table.grid th{text-align:left;padding:7px 10px;background:#f5f7f9;border:1px solid var(--line-soft);font-weight:600;font-size:12px;color:#495864;white-space:nowrap}
table.grid td{padding:8px 10px;border:1px solid var(--line-soft);vertical-align:middle}
.muted{color:var(--muted)}

/* 表单 */
.fields{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:14px 18px}
.c2{grid-column:span 2}.c3{grid-column:span 3}
.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}
.reg-row{display:flex;flex-wrap:wrap;gap:14px 18px;align-items:flex-end}
.check{display:flex;align-items:center;gap:8px;height:36px;font-size:13.5px;white-space:nowrap}
.check input{width:16px;height:16px;margin:0;accent-color:var(--primary);cursor:pointer}
.check label{cursor:pointer}
.reg-row .field{flex:1 1 300px;min-width:0}
.pw-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) auto;gap:14px 18px;align-items:end}
.foot{padding:14px 2px 22px;border-top:1px solid var(--line);margin-top:2px;font-size:12px;line-height:1.7;color:var(--muted)}

@media(max-width:960px){
  .layout{display:block;background:var(--bg)}
  .side{width:auto;height:auto;position:static;flex-direction:row;align-items:center;flex-wrap:wrap;padding:0 16px}
  .brand{padding:11px 0;border-bottom:0;flex:none}
  .nav{flex:1 1 100%;display:flex;overflow-x:auto;padding:0;border-top:1px solid rgba(255,255,255,.08);overflow-y:visible}
  .nav-title{display:none}
  .nav a{padding:9px 14px;border-left:0;border-bottom:2px solid transparent;white-space:nowrap}
  .nav a.on{border-bottom-color:#5fa8d3}
  .side-foot{display:none}
  .topbar{position:static;padding:8px 16px}
  .content{padding:16px 16px 8px}
  .fields{grid-template-columns:repeat(2,minmax(0,1fr))}
  .c2,.c3{grid-column:span 2}
  .pw-row{grid-template-columns:1fr 1fr}
  .pw-row .btn{grid-column:span 2;justify-self:start}
}
@media(max-width:640px){
  .stats{grid-template-columns:1fr 1fr}
  .stat{padding:12px 14px}
  .stat:nth-child(2n){border-right:0}
  .stat:nth-child(n+3){border-top:1px solid var(--line-soft)}
  .fields{grid-template-columns:1fr}
  .c2,.c3{grid-column:span 1}
  .pw-row{grid-template-columns:1fr}
  .pw-row .btn{grid-column:span 1}
  .panel-head{flex-direction:column;align-items:flex-start;gap:4px}
  .table-wrap{overflow-x:visible}
  table.grid{min-width:0}
  table.grid th,table.grid td{padding:6px 7px}
  table.grid th{white-space:normal}
  .panel-note{text-align:left}
  .page-head h1{font-size:18px}
  .account{gap:10px}
  .brand-text span{font-size:10.5px}
  .stat .v{font-size:24px}
}
`;

/** Login page. */
const LOGIN_CSS = `
.login-top{height:52px;background:var(--side);color:var(--side-ink);display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 24px;font-size:13px;letter-spacing:.02em}
.login-brand b{font-weight:600;color:#fff}
.login-entry{font-size:12px;color:var(--side-muted)}
.login-main{min-height:calc(100vh - 52px);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px 16px 32px}
.login-box{width:100%;max-width:380px;background:#fff;border:1px solid var(--line);border-top:3px solid var(--primary);border-radius:2px}
.login-box-head{padding:20px 24px 14px;border-bottom:1px solid var(--line-soft)}
.login-box-head h1{font:600 18px/1.4 var(--sans);letter-spacing:.02em;color:#1f2e3a}
.login-box-head p{margin-top:4px;font-size:12px;color:var(--muted)}
.login-box-body{padding:20px 24px 22px}
.login-box-body .field{margin-bottom:14px}
.login-submit{width:100%;height:38px;margin-top:4px;font-size:14px}
.login-note{margin-top:14px;font-size:12px;line-height:1.7;color:var(--muted)}
.login-foot{margin-top:18px;font-size:12px;line-height:1.7;color:var(--muted);text-align:center}
.login-box .msg{margin-bottom:14px}
@media(max-width:600px){
  .login-top{padding:0 16px;font-size:12px}
  .login-entry{display:none}
  .login-main{justify-content:flex-start;padding:44px 16px 28px}
  .login-box-head{padding:18px 18px 12px}
  .login-box-body{padding:18px}
}
`;

const DASH_EXTRA = `
/* Dashboard data views + settings sub-navigation */
.page-head{display:flex;align-items:flex-end;justify-content:space-between;gap:10px 20px;flex-wrap:wrap}
.page-head>div:first-child{min-width:0}
.head-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.head-actions a.btn{text-decoration:none}
.kpi-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.kpi{border:1px solid var(--line-soft);background:#fbfcfd;padding:12px 14px;min-width:0}
.kpi .k{display:block;font-size:12px;line-height:1.5;color:var(--muted);margin-bottom:6px}
.kpi .v{display:block;font:600 24px/1.15 var(--sans);letter-spacing:-.01em;font-variant-numeric:tabular-nums;color:#1f2f3b;white-space:nowrap}
.kpi .vu{font:400 12.5px/1.1 var(--sans);letter-spacing:0;color:var(--muted);margin-left:4px}
.kpi .sub{display:block;margin-top:5px;font-size:11.5px;line-height:1.5;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mix{margin-top:16px;padding-top:14px;border-top:1px solid var(--line-soft)}
.mix-head{display:flex;justify-content:space-between;gap:6px 16px;flex-wrap:wrap;font-size:12.5px;color:#3d4f5c;margin-bottom:8px}
.mix-head b{font-weight:600}
.mix-bar{display:flex;height:10px;border:1px solid var(--line-soft);background:#f2f5f7;overflow:hidden}
.mix-bar i{display:block;height:100%}
.mix-bar .cur{background:var(--primary)}
.mix-bar .snap{background:#9cb8ca}
.mix-legend{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:7px;font-size:12px;color:var(--muted)}
.mix-legend .dot{display:inline-block;width:8px;height:8px;margin-right:6px;border-radius:1px;vertical-align:middle}
.mix-legend .dot.cur{background:var(--primary)}
.mix-legend .dot.snap{background:#9cb8ca}
.charts{display:grid;grid-template-columns:1fr 1fr;gap:20px 28px}
.chart{min-width:0}
.chart-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:12px}
.chart-head strong{font-size:13px;font-weight:600;color:#2f4050}
.chart-head span{font-size:12px;color:var(--muted)}
.chart-cols{display:flex;gap:8px;align-items:flex-end}
.chart-col{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:4px}
.chart-col .cv{font-size:11.5px;font-weight:600;line-height:1.2;color:#3d4f5c}
.chart-col .ct{height:84px;width:100%;display:flex;align-items:flex-end;justify-content:center;border-bottom:1px solid var(--line)}
.chart-col .ct i{display:block;width:100%;max-width:26px;background:var(--primary);border-radius:1px 1px 0 0}
.chart-col .ct i.zero{background:#d3dde5}
.chart-col .cl{font-size:11px;line-height:1.3;color:var(--muted);white-space:nowrap}
.table-wrap{overflow-x:auto;max-width:100%}
table.grid{min-width:0;font-size:12.5px}
table.grid.wide{min-width:860px}
table.grid.mid{min-width:620px}
table.grid th{white-space:nowrap}
table.grid td{white-space:nowrap}
.wrap-text{display:block;min-width:160px;max-width:360px;white-space:normal;overflow-wrap:anywhere;line-height:1.5}
.mono{font-family:var(--mono);font-size:11.5px;letter-spacing:.01em}
.settings-nav{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:18px}
.settings-nav a{display:inline-flex;align-items:center;height:32px;padding:0 14px;border:1px solid var(--line);border-radius:2px;background:#fff;font-size:12.5px;color:#3d4f5c;text-decoration:none}
.settings-nav a:hover{border-color:var(--primary);color:var(--primary);background:#f8fafb}
.settings-nav a:focus-visible{outline:2px solid #5fa8d3;outline-offset:2px}
@media(max-width:960px){
  .kpi-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .charts{grid-template-columns:1fr}
}
@media(max-width:640px){
  .kpi .v{font-size:22px}
  .kpi .sub{white-space:normal}
  .chart-cols{gap:4px}
  .chart-col .cv{font-size:11px}
  .chart-col .cl{font-size:10px}
  .page-head h1{font-size:18px}
}
`;

const CSS = BASE + DASH_CSS + DASH_EXTRA;
const LOGIN_CSS_ALL = BASE + LOGIN_CSS;

export function loginPage(basePath: string, error = ''): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>谁家小孩 · 云端管理后台</title><style>${LOGIN_CSS_ALL}</style></head><body>
<div class="login-top">
  <span class="login-brand"><b>谁家小孩</b> · 云端备份管理后台</span>
  <span class="login-entry">管理员入口</span>
</div>
<main class="login-main">
  <div class="login-box">
    <div class="login-box-head">
      <h1>管理员登录</h1>
      <p>谁家小孩 · 云端备份管理后台</p>
    </div>
    <div class="login-box-body">
      ${error ? `<div class="msg err" role="alert">${esc(error)}</div>` : ''}
      <form method="post" action="${esc(basePath)}/admin/login">
        <div class="field"><label for="username">管理员用户名</label><input id="username" type="text" name="username" autocomplete="username" required autofocus></div>
        <div class="field"><label for="password">密码</label><input id="password" type="password" name="password" autocomplete="current-password" required></div>
        <button class="btn primary login-submit" type="submit">登录</button>
      </form>
      <p class="login-note">仅管理员可见。登录后可修改管理员密码与 COS 配置。</p>
    </div>
  </div>
  <p class="login-foot">谁家小孩（dsh-desk-kid）云端备份服务 · 孩子数据端到端加密，服务器只见密文。</p>
</main>
</body></html>`;
}

export interface TrendPoint { key: string; label: string; accounts: number; snapshots: number; }
export interface RecentAccountRow { username: string; created_at: number; hasKid: boolean; kidName: string; kidBytes: number; revision: number; lastSeenAt: number; }
export interface KidRow { kidId: string; username: string; kidName: string; revision: number; currentBytes: number; snapshotCount: number; snapshotBytes: number; homeDeviceName: string; storage: string; createdAt: number; updatedAt: number; }
export interface RecentSnapshotRow { username: string; kidName: string; revision: number; kind: string; bytes: number; createdAt: number; }
export interface AuditRow { adminUsername: string; action: string; detail: string; ip: string; at: number; }

export interface DashboardData {
  basePath: string; adminUsername: string; generatedAt: number;
  stats: {
    accounts: number; kids: number; currentBytes: number; snapshotBytes: number; totalBytes: number;
    snapshotCount: number; activeSessions: number; newAccounts7d: number; newKids7d: number;
  };
  trend: TrendPoint[];
  recentAccounts: RecentAccountRow[];
  kidRows: KidRow[];
  recentSnapshots: RecentSnapshotRow[];
  audit: AuditRow[];
  storage: { db: string; driver: string; cosConfigured: boolean; bucket: string; prefix: string };
}

export interface SettingsData {
  basePath: string; adminUsername: string;
  cos: { region: string; bucket: string; secretId: string; secretKeySet: boolean; secretKeyTail: string; prefix: string; configured: boolean };
  registration: { open: boolean; code: string };
  notice?: string; error?: string; cosTest?: string;
}

const TZ = 'Asia/Shanghai';

/** yyyy/mm/dd hh:mm in Beijing time — the admin's wall clock, whatever the server TZ is. */
function fmtStamp(ms: number): string {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '—';
  try {
    return new Intl.DateTimeFormat('zh-CN', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(n));
  } catch { return new Date(n).toLocaleString('zh-CN', { hour12: false }); }
}

/** Split bytes into [number, unit]; keeps the unit small next to KPI numbers. */
function bytesParts(n: number): [string, string] {
  const b = Math.max(0, Number(n) || 0);
  if (b >= 1073741824) return [(b / 1073741824).toFixed(2), 'GB'];
  if (b >= 1048576) return [(b / 1048576).toFixed(2), 'MB'];
  return [(b / 1024).toFixed(1), 'KB'];
}
function bytesHtml(n: number): string { const [v, u] = bytesParts(n); return `${esc(v)}<span class="vu">${esc(u)}</span>`; }
function bytesText(n: number): string { const [v, u] = bytesParts(n); return `${v} ${u}`; }

const NOTICE_TEXT: Record<string, string> = {
  'cos-saved': 'COS 配置已保存，即时生效。',
  'cos-invalid': 'COS 配置不完整：Region、Bucket、SecretId 都需填写。',
  'registration-saved': '注册设置已保存。',
  'logged-out': '已退出登录。',
  'password-changed': '管理员密码已修改，请重新登录。',
};

const SNAPSHOT_KIND_LABEL: Record<string, string> = {
  periodic: '自动', manual: '手动', daily: '每日', 'pre-claim': '换机前',
};

const AUDIT_ACTION_LABEL: Record<string, string> = {
  'admin.login': '登录管理后台',
  'admin.login.fail': '管理员登录失败',
  'admin.cos.save': '保存 COS 配置',
  'admin.cos.test': '测试 COS 连接',
  'admin.registration.save': '保存注册设置',
  'admin.password.change': '修改管理员密码',
};

function sideNav(basePath: string, active: 'data' | 'settings'): string {
  const on = (k: 'data' | 'settings') => (active === k ? ' class="on"' : '');
  return `<aside class="side">
    <div class="brand">
      <div class="brand-mark" aria-hidden="true">谁</div>
      <div class="brand-text"><strong>谁家小孩</strong><span>云端备份管理后台</span></div>
    </div>
    <nav class="nav" aria-label="后台导航">
      <div class="nav-title">管理菜单</div>
      <a${on('data')} href="${esc(basePath)}/admin">数据总览</a>
      <a${on('settings')} href="${esc(basePath)}/admin/settings">设置</a>
    </nav>
    <div class="side-foot">谁家小孩（dsh-desk-kid）<br>云端备份服务</div>
  </aside>`;
}

function topbar(basePath: string, adminUsername: string, crumb: string): string {
  return `<div class="topbar">
      <div class="crumb">控制台<i>/</i><b>${esc(crumb)}</b></div>
      <div class="account">
        <span>登录为 ${esc(adminUsername)} · 仅管理员可见</span>
        <form method="post" action="${esc(basePath)}/admin/logout"><button class="linkbtn" type="submit">退出登录</button></form>
      </div>
    </div>`;
}

function footLine(): string {
  return `<div class="foot">谁家小孩（dsh-desk-kid）云端备份服务 · 孩子数据端到端加密，服务器只见密文。</div>`;
}

/** Bordered grid table used by the data page. Cells are already-escaped HTML. */
function gridTable(headers: string[], rows: string[][], empty: string, className = ''): string {
  if (!rows.length) return `<div class="empty">${esc(empty)}</div>`;
  return `<div class="table-wrap"><table class="grid${className ? ' ' + className : ''}"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export function dashboardPage(d: DashboardData): string {
  const s = d.stats;
  const accounts = Math.max(0, Number(s.accounts) || 0);
  const kids = Math.max(0, Number(s.kids) || 0);
  const currentBytes = Math.max(0, Number(s.currentBytes) || 0);
  const snapshotBytes = Math.max(0, Number(s.snapshotBytes) || 0);
  const totalBytes = Math.max(0, Number(s.totalBytes) || 0) || (currentBytes + snapshotBytes);
  const snapshotCount = Math.max(0, Number(s.snapshotCount) || 0);
  const trend = Array.isArray(d.trend) ? d.trend : [];
  const snapshots7d = trend.reduce((sum, p) => sum + Math.max(0, Number(p.snapshots) || 0), 0);
  const newKids7d = Math.max(0, Number(s.newKids7d) || 0);
  const newAccounts7d = Math.max(0, Number(s.newAccounts7d) || 0);

  const kpi = (label: string, valueHtml: string, sub: string) => `<div class="kpi"><span class="k">${esc(label)}</span><span class="v">${valueHtml}</span><span class="sub">${esc(sub)}</span></div>`;
  const avgText = kids > 0 ? '平均 ' + bytesText(currentBytes / kids) + ' / 孩子' : '尚无孩子档案';
  const kpiGrid = `<div class="kpi-grid">
        ${kpi('账号总数', esc(accounts), `其中 ${Math.min(kids, accounts)} 个已领养孩子`)}
        ${kpi('孩子档案', esc(kids), `近 7 天新增 ${newKids7d}`)}
        ${kpi('当前数据', bytesHtml(currentBytes), avgText)}
        ${kpi('快照占用', bytesHtml(snapshotBytes), `${snapshotCount} 个快照版本`)}
        ${kpi('总占用', bytesHtml(totalBytes), '当前数据 + 快照')}
        ${kpi('快照数量', esc(snapshotCount), `近 7 天新增 ${snapshots7d}`)}
        ${kpi('有效会话', esc(Math.max(0, Number(s.activeSessions) || 0)), '未过期的登录会话')}
        ${kpi('近 7 天新增账号', esc(newAccounts7d), `近 7 天新增孩子 ${newKids7d}`)}
      </div>`;

  const dbOk = d.storage.db === 'ok';
  const storageBad = d.storage.driver === 'unconfigured';
  const cosConfigured = Boolean(d.storage.cosConfigured);
  const bucketText = d.storage.bucket ? (d.storage.prefix ? `${d.storage.bucket}/${d.storage.prefix}` : d.storage.bucket) : '';
  const svcBlock = `<div class="svc">
        <span>服务状态：</span>
        <span>数据库 <b${dbOk ? '' : ' class="bad"'}>${esc(d.storage.db)}</b></span>
        <span>存储 <b${storageBad ? ' class="bad"' : ''}>${esc(d.storage.driver)}</b></span>
        <span>COS <b${cosConfigured ? '' : ' class="bad"'}>${cosConfigured ? '已配置' : '未配置'}</b>${cosConfigured && bucketText ? ` · <span class="mono">${esc(bucketText)}</span>` : ''}</span>
      </div>`;

  const curPct = totalBytes > 0 ? Math.round((currentBytes / totalBytes) * 100) : 0;
  const snapPct = totalBytes > 0 ? 100 - curPct : 0;
  const mixBlock = `<div class="mix">
        <div class="mix-head"><b>存储构成</b><span>${totalBytes > 0 ? `当前数据 ${curPct}% · 快照占用 ${snapPct}%` : '暂无存储用量'}</span></div>
        <div class="mix-bar" aria-hidden="true"><i class="cur" style="width:${curPct}%"></i><i class="snap" style="width:${snapPct}%"></i></div>
        <div class="mix-legend">
          <span><i class="dot cur"></i>当前数据 ${esc(bytesText(currentBytes))}</span>
          <span><i class="dot snap"></i>快照占用 ${esc(bytesText(snapshotBytes))}</span>
        </div>
      </div>`;

  const chartBlock = (title: string, get: (p: TrendPoint) => number): string => {
    const vals = trend.map((p) => Math.max(0, Number(get(p)) || 0));
    const total = vals.reduce((a, b) => a + b, 0);
    const max = Math.max(1, ...vals);
    const body = trend.length
      ? `<div class="chart-cols">${trend.map((p, i) => {
        const v = vals[i];
        const h = v > 0 ? Math.max(4, Math.round((v / max) * 78)) : 2;
        return `<div class="chart-col"><span class="cv">${esc(v)}</span><div class="ct"><i${v ? '' : ' class="zero"'} style="height:${h}px"></i></div><span class="cl">${esc(p.label)}</span></div>`;
      }).join('')}</div>`
      : `<div class="empty">暂无趋势数据。</div>`;
    return `<div class="chart"><div class="chart-head"><strong>${esc(title)}</strong><span>共 ${esc(total)} 个</span></div>${body}</div>`;
  };
  const trendBlock = `<div class="charts">${chartBlock('新增账号', (p) => p.accounts)}${chartBlock('新增快照版本', (p) => p.snapshots)}</div>`;

  const kidTable = gridTable(
    ['账号', '孩子', '版本', '当前大小', '快照', '所在设备', '存储', '最近备份'],
    (d.kidRows || []).map((r) => [
      esc(r.username), esc(r.kidName), esc(r.revision), esc(bytesText(r.currentBytes)),
      `${esc(r.snapshotCount)} 个 · ${esc(bytesText(r.snapshotBytes))}`,
      esc(r.homeDeviceName || '—'), esc(r.storage), esc(fmtStamp(r.updatedAt)),
    ]),
    '还没有孩子档案。', 'wide',
  );

  const recentAccountTable = gridTable(
    ['账号', '孩子', '当前数据', '最近活动', '注册时间'],
    (d.recentAccounts || []).map((r) => [
      esc(r.username),
      r.hasKid ? esc(r.kidName || '—') : '<span class="muted">还没有孩子</span>',
      r.hasKid ? esc(bytesText(r.kidBytes)) : '—',
      esc(fmtStamp(r.lastSeenAt)),
      esc(fmtStamp(r.created_at)),
    ]),
    '尚无账号注册。', 'mid',
  );

  const snapshotTable = gridTable(
    ['孩子', '账号', '版本', '类型', '大小', '时间'],
    (d.recentSnapshots || []).map((r) => [
      esc(r.kidName), esc(r.username), esc(r.revision),
      esc(SNAPSHOT_KIND_LABEL[r.kind] || r.kind || '—'),
      esc(bytesText(r.bytes)), esc(fmtStamp(r.createdAt)),
    ]),
    '还没有快照版本。', 'mid',
  );

  const auditTable = gridTable(
    ['时间', '管理员', '操作', '详情', 'IP'],
    (d.audit || []).map((r) => [
      esc(fmtStamp(r.at)),
      esc(r.adminUsername || '—'),
      esc(AUDIT_ACTION_LABEL[r.action] || r.action || '—'),
      `<span class="wrap-text">${esc(r.detail || '—')}</span>`,
      `<span class="mono">${esc(r.ip || '—')}</span>`,
    ]),
    '暂无管理操作记录。', 'wide',
  );

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>谁家小孩 · 云端管理后台</title><style>${CSS}</style></head><body>
<div class="layout" id="top">
  ${sideNav(d.basePath, 'data')}

  <div class="main">
    ${topbar(d.basePath, d.adminUsername, '数据总览')}

    <div class="content">
      <div class="page-head">
        <div><h1>数据总览</h1><p>谁家小孩 · 云端备份服务 · 统计时间 ${esc(fmtStamp(d.generatedAt))}（北京时间）</p></div>
        <div class="head-actions"><a class="btn" href="${esc(d.basePath)}/admin">刷新数据</a></div>
      </div>

      <section class="panel" id="overview" aria-label="概览">
        <div class="panel-head"><h2>概览</h2><span class="panel-note">数据每次打开页面实时从数据库统计</span></div>
        <div class="panel-body">
          ${kpiGrid}
          ${svcBlock}
          ${mixBlock}
        </div>
      </section>

      <section class="panel" id="trend" aria-label="近 7 天增长">
        <div class="panel-head"><h2>近 7 天增长</h2><span class="panel-note">按北京时间自然日统计 · 新增账号与新增快照版本</span></div>
        <div class="panel-body">${trendBlock}</div>
      </section>

      <section class="panel" id="kids" aria-label="孩子档案">
        <div class="panel-head"><h2>孩子档案</h2><span class="panel-note">按最近备份时间排序 · 最多显示 20 个</span></div>
        <div class="panel-body">${kidTable}</div>
      </section>

      <section class="panel" id="accounts" aria-label="最近注册">
        <div class="panel-head"><h2>最近注册</h2><span class="panel-note">最新 10 个账号 · 时间为北京时间</span></div>
        <div class="panel-body">${recentAccountTable}</div>
      </section>

      <section class="panel" id="snapshots" aria-label="最近快照">
        <div class="panel-head"><h2>最近快照</h2><span class="panel-note">最新 10 个快照版本</span></div>
        <div class="panel-body">${snapshotTable}</div>
      </section>

      <section class="panel" id="audit" aria-label="管理操作记录">
        <div class="panel-head"><h2>管理操作记录</h2><span class="panel-note">最近 10 条管理员操作 · IP 为网关转发后的来源</span></div>
        <div class="panel-body">${auditTable}</div>
      </section>

      ${footLine()}
    </div>
  </div>
</div>
</body></html>`;
}

export function settingsPage(d: SettingsData): string {
  const notice = d.notice ? (NOTICE_TEXT[d.notice] || '') : '';
  const cosOk = d.cosTest === 'OK';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>谁家小孩 · 云端管理后台 · 设置</title><style>${CSS}</style></head><body>
<div class="layout" id="top">
  ${sideNav(d.basePath, 'settings')}

  <div class="main">
    ${topbar(d.basePath, d.adminUsername, '设置')}

    <div class="content">
      <div class="page-head">
        <div><h1>设置</h1><p>对象存储、注册设置与管理员密码</p></div>
        <div class="head-actions"><a class="btn" href="${esc(d.basePath)}/admin">返回数据总览</a></div>
      </div>

      ${notice ? `<div class="msg ok" role="status">${esc(notice)}</div>` : ''}
      ${d.error ? `<div class="msg err" role="alert">${esc(d.error)}</div>` : ''}

      <nav class="settings-nav" aria-label="设置项目">
        <a href="#cos">对象存储</a>
        <a href="#reg">注册设置</a>
        <a href="#pwd">管理员密码</a>
      </nav>

      <section class="panel" id="cos">
        <div class="panel-head">
          <h2>对象存储（腾讯云 COS）</h2>
          <span class="panel-note">孩子的密文数据与快照都存在这里。密钥加密存储在数据库中，保存后即时生效，不需要重启服务。</span>
        </div>
        <div class="panel-body">
          ${d.cosTest ? `<div class="msg ${cosOk ? 'ok' : 'err'}" role="${cosOk ? 'status' : 'alert'}">${cosOk ? 'COS 连接测试成功：写入 / 读取 / 删除 均正常。' : 'COS 连接测试失败：' + esc(d.cosTest)}</div>` : ''}
          <form method="post" action="${esc(d.basePath)}/admin/cos/test">
            <div class="fields">
              <div class="field c2"><label for="region">Region（地域，如 ap-guangzhou）</label><input id="region" type="text" name="region" value="${esc(d.cos.region)}" placeholder="ap-guangzhou" autocomplete="off"></div>
              <div class="field c2"><label for="bucket">Bucket（存储桶名，如 desk-kid-125xxxx）</label><input id="bucket" type="text" name="bucket" value="${esc(d.cos.bucket)}" placeholder="my-bucket-1250000000" autocomplete="off"></div>
              <div class="field c2"><label for="prefix">前缀（可选，如 desk-kid）</label><input id="prefix" type="text" name="prefix" value="${esc(d.cos.prefix)}" placeholder="可留空" autocomplete="off"></div>
              <div class="field c3"><label for="secret_id">SecretId</label><input id="secret_id" type="text" name="secret_id" value="${esc(d.cos.secretId)}" autocomplete="off"></div>
              <div class="field c3"><label for="secret_key">SecretKey ${d.cos.secretKeySet ? `（已配置，留空保持不变 · 尾号 ${esc(d.cos.secretKeyTail)}）` : '（未配置）'}</label><input id="secret_key" type="password" name="secret_key" value="" autocomplete="new-password" placeholder="${d.cos.secretKeySet ? '留空 = 不修改' : '填写 SecretKey'}"></div>
            </div>
            <div class="actions">
              <button class="btn" type="submit">测试连接</button>
              <button class="btn primary" type="submit" formaction="${esc(d.basePath)}/admin/cos/save">保存 COS 配置</button>
            </div>
          </form>
        </div>
      </section>

      <section class="panel" id="reg">
        <div class="panel-head">
          <h2>注册设置</h2>
          <span class="panel-note">开放注册时，新用户可在插件的云端备份里自行注册；设了邀请码就必须带对。</span>
        </div>
        <div class="panel-body">
          <form method="post" action="${esc(d.basePath)}/admin/registration">
            <div class="reg-row">
              <div class="check">
                <input id="open" type="checkbox" name="open" value="1"${d.registration.open ? ' checked' : ''}>
                <label for="open">开放注册</label>
              </div>
              <div class="field"><label for="code">邀请码（可选，填写后必须带对才能注册）</label><input id="code" type="text" name="code" value="${esc(d.registration.code)}" placeholder="留空 = 不需要邀请码" autocomplete="off"></div>
              <button class="btn primary" type="submit">保存</button>
            </div>
          </form>
        </div>
      </section>

      <section class="panel" id="pwd">
        <div class="panel-head">
          <h2>修改管理员密码</h2>
          <span class="panel-note">改完会退出当前登录，需要用新密码重新进。</span>
        </div>
        <div class="panel-body">
          <form method="post" action="${esc(d.basePath)}/admin/password">
            <div class="pw-row">
              <div class="field"><label for="current">当前密码</label><input id="current" type="password" name="current" autocomplete="current-password" required></div>
              <div class="field"><label for="next">新密码（至少 8 位）</label><input id="next" type="password" name="next" autocomplete="new-password" minlength="8" required></div>
              <div class="field"><label for="confirm">再输一次</label><input id="confirm" type="password" name="confirm" autocomplete="new-password" minlength="8" required></div>
              <button class="btn" type="submit">修改密码</button>
            </div>
          </form>
        </div>
      </section>

      ${footLine()}
    </div>
  </div>
</div>
</body></html>`;
}
