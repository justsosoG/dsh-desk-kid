# desk-kid-cloud · 谁家小孩 云端备份服务

为 [dsh-desk-kid](../README.md) 提供账号、端到端加密的孩子数据备份、换机恢复与管理后台。

- **运行时**：Node 24（直接运行 TypeScript 源码，type stripping，无需构建）、Fastify 5、`mysql2`、`cos-nodejs-sdk-v5`
- **存储**：MySQL 8（PVE 上已有的 MySQL 实例，独立库 `desk_kid_cloud`）+ 腾讯云 COS（密文对象，内容寻址）
- **孩子数据端到端加密**：服务器只存密文；`APP_SECRET` 只用来加密后台填写的 COS 密钥

## 部署（当前生产）

| 项 | 值 |
|---|---|
| LXC | 217 `desk-kid-cloud`，10.168.1.66，Node 24.24 在 `/usr/local/bin/node` |
| 代码 | `/opt/desk-kid-cloud`（`npm install --omit=dev`） |
| 配置 | `/etc/desk-kid-cloud/env`（0600）：MySQL 连接、`APP_SECRET`、`PORT=8787`、`BASE_PATH=/deskid`、`STORAGE_DIR`、`ADMIN_USERNAME/ADMIN_PASSWORD` |
| 进程 | `systemd` 单元 `desk-kid-cloud.service`，`journalctl -u desk-kid-cloud` |
| MySQL | PVE LXC 200（10.168.1.11），库 `desk_kid_cloud`，账号 `desk_kid@10.168.1.66` |
| 公网入口 | APISIX 路由 `desk-kid-cloud`：`gw.qinghuan.fun` 的 `/deskid`、`/deskid/*`，priority 20 → `10.168.1.66:8787` |
| 管理后台 | `https://gw.qinghuan.fun/deskid/admin`（首次密码见部署时记录，登录后可改） |

### 更新代码

```bash
# 在仓库根目录
tar czf /tmp/dkcloud.tgz --exclude=node_modules server
scp /tmp/dkcloud.tgz root@10.168.1.66:/tmp/
ssh root@10.168.1.66 'cd /opt/desk-kid-cloud && tar xzf /tmp/dkcloud.tgz --strip-components=1 && systemctl restart desk-kid-cloud'
```

数据库迁移在启动时自动执行（`migrations/*.sql`，记录在 `schema_migrations`）。

### 存储

- 正常：在管理后台填 COS（region / bucket / SecretId / SecretKey / 可选前缀），点「测试连接」成功再保存。之后上传/下载都走 COS；每条数据记录存 `blob_bucket + blob_key`，换桶不会让旧数据失联。
- 桶权限：请把 COS 桶设为 **私有读写**。服务端只用 SecretId/SecretKey 走 SDK 调 `putObject` / `getObject` / `deleteObject`，不设置公开 ACL、不生成预签名 URL，也不向客户端暴露对象地址；不需要开 CORS。建议用专用子账号，只授予该桶（及前缀）的 PutObject / GetObject / DeleteObject 权限，不要用主账号密钥。
- 未配置 COS 时：若环境里有 `STORAGE_DIR`，新对象落本地磁盘（开发/测试用，`blob_bucket=''`）；否则上传返回 503 `storage-unavailable`，客户端保持 dirty 稍后重试。

## 环境变量

| 变量 | 说明 |
|---|---|
| `HOST` / `PORT` / `BASE_PATH` | 监听地址、端口（8787）、路径前缀（`/deskid`） |
| `PUBLIC_URL` | 对外地址（用于管理后台同源判断） |
| `MYSQL_HOST/PORT/DB/USER/PASSWORD` | MySQL 连接（`MYSQL_POOL` 连接池大小，默认 12） |
| `APP_SECRET` | 32 字节 hex，管理后台加密 COS 密钥的主密钥（丢了就要在后台重填 COS 密钥） |
| `STORAGE_DIR` | 可选：未配置 COS 时的本地对象目录 |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 首次启动创建管理员（之后可删掉 env 里的密码，用后台改密码） |

## API（前缀 `/deskid/v1`）

- `GET /health` — 数据库 / COS / 存储驱动状态
- `GET /auth/params?username=` — 取注册时生成的 salt（用于本地派生 authKey/encKey；未知用户返回随机占位防枚举）
- `POST /auth/register` — `{username, authKey, saltAuth, saltEnc, code?}`
- `POST /auth/login` — `{username, authKey, deviceId, deviceName}` → `{token, kid}`（token 只存 sha256，30 天滑动）
- `POST /auth/logout`
- `GET /kid` — 云端孩子摘要（含 `home`、`leaseEpoch`、`revision`、`meta`；不含密文）
- `GET /kid/home` — 轻量租约检查 `{home, revision, leaseEpoch}`（支持 ETag/304）
- `PUT /kid` — 上传密文 `{kidId, baseRevision, schemaVersion, blobSha, blob, meta}`；条件更新 revision；幂等重试；`403 not-home` 表示被别的设备接管
- `POST /kid/claim` — 新机接管 `{confirm:true}`（直接接管；旧机下次轮询自动退养）
- `GET /kid/snapshots`、`GET /kid/snapshots/:rev` — 历史快照列表与密文（仅住户）
- `POST /kid/replace` — 用本机孩子替换云端档案（冲突二选一时的「用本机替换云端」）
- `DELETE /kid`、`DELETE /account` — 删除云端档案 / 注销账号（`confirm:true`）

限流（内存固定窗口，单实例）：每 IP 注册 10/小时、登录 60/分、登录失败 12/10 分钟；每账号上传/认领等 120/分；请求体 1MB，blob ≤ 512KB。

## 管理后台

`/deskid/admin`：管理员本机账号密码（scrypt 哈希）。左侧菜单分「数据总览」和「设置」两项。

- **数据总览**（`/deskid/admin`，只读，每次打开实时从数据库统计；时间均为北京时间）
  - 8 个 KPI：账号总数、孩子档案、当前数据、快照占用、总占用、快照数量、有效会话、近 7 天新增账号（每个卡片带小字：已领养数、平均占用、7 天新增等）
  - 服务状态：数据库 / 存储驱动（cos、local、unconfigured）/ COS 是否配置 + 当前桶与前缀
  - 存储构成：当前数据 vs 快照占用的比例条与数值
  - 近 7 天增长：按北京时间自然日统计的「新增账号」「新增快照版本」柱状图（各 7 天）
  - 孩子档案（按最近备份排序，最多 20 条）：账号、孩子、版本、当前大小、快照数/占用、所在设备、存储位置（COS / 本地）、最近备份时间
  - 最近注册（最新 10 个账号）：账号、孩子、当前数据、最近活动、注册时间
  - 最近快照（最新 10 个版本）：孩子、账号、版本、类型（自动/手动/每日/换机前）、大小、时间
  - 管理操作记录（最近 10 条管理员审计）：时间、管理员、操作、详情、IP
- **设置**（`/deskid/admin/settings`）
  - 对象存储（腾讯云 COS）：region / bucket / SecretId / SecretKey / 前缀；「测试连接」会真实写/读/删一个探针对象；保存即时生效；SecretKey 用 `APP_SECRET` 加密入库，界面只显示尾号
  - 注册设置：开放注册开关 + 可选邀请码
  - 修改管理员密码（改后强制重新登录）
  - 保存成功 / 输入不完整会重定向回设置页并提示；「测试连接」结果与密码校验错误直接在设置页显示

`/deskid/admin` 没有任何配置表单；配置全部在「设置」菜单。外网入口：数据总览 `https://gw.qinghuan.fun/deskid/admin`，设置 `https://gw.qinghuan.fun/deskid/admin/settings`。

## 本地开发

```bash
cd server
npm install
DESK_KID_ENV_FILE=./dev.env node src/index.ts   # 需要 MySQL；可设 STORAGE_DIR=./blobs 用本地磁盘代替 COS
node --experimental-strip-types --test test/*.test.mjs
```
