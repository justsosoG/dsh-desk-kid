export const esc = (v: any): string => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const CSS = `
*{box-sizing:border-box}body{margin:0;background:#f4f6fa;color:#1f2430;font:14px/1.55 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:920px;margin:0 auto;padding:24px 16px 60px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:0 0 10px}
.sub{color:#6b7280;font-size:12.5px}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px}
.card{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:16px 18px;margin-bottom:14px;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}
.stat{background:#f8fafc;border:1px solid #eef2f7;border-radius:10px;padding:10px 12px}
.stat b{display:block;font-size:20px;line-height:1.3}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
label{display:block;font-size:12.5px;color:#4b5563;margin-bottom:3px}
input[type=text],input[type=password]{width:100%;padding:8px 10px;border:1px solid #cfd6e0;border-radius:8px;font:inherit;background:#fff}
input:focus{outline:2px solid #bfdbfe;border-color:#60a5fa}
.field{flex:1 1 220px;min-width:0}
.btn{display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:8px;border:1px solid #cfd6e0;background:#fff;color:#1f2430;font:inherit;cursor:pointer;text-decoration:none}
.btn.primary{background:#2563eb;border-color:#2563eb;color:#fff}
.btn.danger{background:#fff;border-color:#fca5a5;color:#b91c1c}
.btn:hover{filter:brightness(.97)}
.msg{border-radius:8px;padding:9px 12px;margin-bottom:12px;font-size:13px}
.msg.ok{background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46}
.msg.err{background:#fef2f2;border:1px solid #fecaca;color:#991b1b}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #eef2f7}th{color:#6b7280;font-weight:500}
.pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;background:#e5e7eb}.pill.ok{background:#d1fae5;color:#065f46}.pill.bad{background:#fee2e2;color:#991b1b}
code{background:#f1f5f9;padding:1px 5px;border-radius:4px}
`;

export function loginPage(basePath: string, error = ''): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>谁家小孩 · 云端管理后台</title><style>${CSS}</style></head><body><div class="wrap" style="max-width:420px;margin-top:12vh">
  <div class="card">
    <h1>谁家小孩 · 云端管理后台</h1>
    <div class="sub" style="margin-bottom:14px">dsh-desk-kid cloud service</div>
    ${error ? `<div class="msg err">${esc(error)}</div>` : ''}
    <form method="post" action="${esc(basePath)}/admin/login">
      <div style="margin-bottom:10px"><label>管理员用户名</label><input type="text" name="username" autocomplete="username" required autofocus></div>
      <div style="margin-bottom:14px"><label>密码</label><input type="password" name="password" autocomplete="current-password" required></div>
      <button class="btn primary" type="submit" style="width:100%;justify-content:center">登录</button>
    </form>
  </div>
</div></body></html>`;
}

export interface DashboardData {
  basePath: string; adminUsername: string;
  stats: { accounts: number; kids: number; currentBytes: number; snapshotBytes: number; recent: Array<{ username: string; created_at: number; hasKid: number; kidName: string }> };
  cos: { region: string; bucket: string; secretId: string; secretKeySet: boolean; secretKeyTail: string; prefix: string; configured: boolean };
  registration: { open: boolean; code: string };
  health: { db: string; storage: string };
  notice?: string; error?: string; cosTest?: string;
}

export function dashboardPage(d: DashboardData): string {
  const kb = (n: number) => n > 1048576 ? (n / 1048576).toFixed(2) + ' MB' : (n / 1024).toFixed(1) + ' KB';
  const time = (ms: number) => ms ? new Date(ms).toLocaleString('zh-CN', { hour12: false }) : '—';
  const noticeText: Record<string, string> = {
    'cos-saved': 'COS 配置已保存，即时生效。', 'registration-saved': '注册设置已保存。', 'logged-out': '已退出登录。', 'password-changed': '管理员密码已修改，请重新登录。',
  };
  const notice = d.notice ? (noticeText[d.notice] || d.notice) : '';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>谁家小孩 · 云端管理后台</title><style>${CSS}</style></head><body><div class="wrap">
  <div class="top">
    <div><h1>谁家小孩 · 云端管理后台</h1><div class="sub">登录为 ${esc(d.adminUsername)} · 仅管理员可见</div></div>
    <form method="post" action="${esc(d.basePath)}/admin/logout"><button class="btn" type="submit">退出登录</button></form>
  </div>
  ${notice ? `<div class="msg ok">${esc(notice)}</div>` : ''}
  ${d.error ? `<div class="msg err">${esc(d.error)}</div>` : ''}

  <div class="card">
    <h2>概览</h2>
    <div class="grid">
      <div class="stat"><span class="sub">账号</span><b>${d.stats.accounts}</b></div>
      <div class="stat"><span class="sub">孩子（云档案）</span><b>${d.stats.kids}</b></div>
      <div class="stat"><span class="sub">当前数据</span><b>${kb(d.stats.currentBytes)}</b></div>
      <div class="stat"><span class="sub">快照占用</span><b>${kb(d.stats.snapshotBytes)}</b></div>
    </div>
    <div class="row" style="margin-top:10px">
      <span class="sub">服务状态：数据库 <span class="pill ${d.health.db === 'ok' ? 'ok' : 'bad'}">${esc(d.health.db)}</span> · 存储 <span class="pill ${d.health.storage === 'unconfigured' ? 'bad' : 'ok'}">${esc(d.health.storage)}</span> · COS <span class="pill ${d.cos.configured ? 'ok' : 'bad'}">${d.cos.configured ? '已配置' : '未配置'}</span></span>
    </div>
    ${d.stats.recent.length ? `<table style="margin-top:12px"><thead><tr><th>最近注册</th><th>孩子</th><th>注册时间</th></tr></thead><tbody>${d.stats.recent.map((r) => `<tr><td>${esc(r.username)}</td><td>${r.hasKid ? esc(r.kidName || '—') : '<span class="sub">还没有孩子</span>'}</td><td>${esc(time(r.created_at))}</td></tr>`).join('')}</tbody></table>` : ''}
  </div>

  <div class="card">
    <h2>对象存储（腾讯云 COS）</h2>
    <div class="sub" style="margin-bottom:10px">孩子的密文数据与快照都存在这里。密钥加密存储在数据库中，保存后即时生效，不需要重启服务。</div>
    ${d.cosTest ? `<div class="msg ${d.cosTest === 'OK' ? 'ok' : 'err'}">${d.cosTest === 'OK' ? 'COS 连接测试成功：写入 / 读取 / 删除 均正常。' : 'COS 连接测试失败：' + esc(d.cosTest)}</div>` : ''}
    <form method="post" action="${esc(d.basePath)}/admin/cos/test">
      <div class="row">
        <div class="field"><label>Region（地域，如 ap-guangzhou）</label><input type="text" name="region" value="${esc(d.cos.region)}" placeholder="ap-guangzhou"></div>
        <div class="field"><label>Bucket（存储桶名，如 desk-kid-125xxxx）</label><input type="text" name="bucket" value="${esc(d.cos.bucket)}" placeholder="my-bucket-1250000000"></div>
      </div>
      <div class="row" style="margin-top:10px">
        <div class="field"><label>SecretId</label><input type="text" name="secret_id" value="${esc(d.cos.secretId)}" autocomplete="off"></div>
        <div class="field"><label>SecretKey ${d.cos.secretKeySet ? `（已配置，留空保持不变 · 尾号 ${esc(d.cos.secretKeyTail)}）` : '（未配置）'}</label><input type="password" name="secret_key" value="" autocomplete="new-password" placeholder="${d.cos.secretKeySet ? '留空 = 不修改' : '填写 SecretKey'}"></div>
        <div class="field" style="flex:0 1 180px"><label>前缀（可选，如 desk-kid）</label><input type="text" name="prefix" value="${esc(d.cos.prefix)}" placeholder="可留空"></div>
      </div>
      <div class="row" style="margin-top:12px">
        <button class="btn" type="submit">测试连接</button>
        <button class="btn primary" type="submit" formaction="${esc(d.basePath)}/admin/cos/save">保存 COS 配置</button>
      </div>
    </form>
  </div>

  <div class="card">
    <h2>注册设置</h2>
    <form method="post" action="${esc(d.basePath)}/admin/registration">
      <div class="row">
        <label class="row" style="gap:6px;margin:0"><input type="checkbox" name="open" value="1" ${d.registration.open ? 'checked' : ''}> 开放注册</label>
        <div class="field" style="flex:1 1 260px"><label>邀请码（可选，填写后必须带对才能注册）</label><input type="text" name="code" value="${esc(d.registration.code)}" placeholder="留空 = 不需要邀请码"></div>
        <button class="btn primary" type="submit">保存</button>
      </div>
    </form>
  </div>

  <div class="card">
    <h2>修改管理员密码</h2>
    <form method="post" action="${esc(d.basePath)}/admin/password">
      <div class="row">
        <div class="field"><label>当前密码</label><input type="password" name="current" autocomplete="current-password" required></div>
        <div class="field"><label>新密码（至少 8 位）</label><input type="password" name="next" autocomplete="new-password" minlength="8" required></div>
        <div class="field"><label>再输一次</label><input type="password" name="confirm" autocomplete="new-password" minlength="8" required></div>
      </div>
      <div style="margin-top:12px"><button class="btn" type="submit">修改密码</button></div>
    </form>
  </div>

  <div class="sub">谁家小孩（dsh-desk-kid）云端备份服务 · 孩子数据端到端加密，服务器只见密文。</div>
</div></body></html>`;
}
