# 孩子数据的云端备份 · 设计文档

> 状态：**已实现并部署**（2026-12-28，v0.5.0）。实现：[server/](../server/README.md)（Node 24 + Fastify + MySQL 8 + 腾讯云 COS，管理后台 `/deskid/admin`）+ 插件端 [lib/cloud.js](../lib/cloud.js)。生产：PVE LXC 217（10.168.1.66）API，PVE 已有 MySQL（库 `desk_kid_cloud`），APISIX 路由 `gw.qinghuan.fun/deskid`。
> 与设计稿的差异：① 存储用 MySQL（不是 §5 早期草稿里的 SQLite）+ COS；② 上线时 COS 还没填之前，可用 `STORAGE_DIR` 本地磁盘兜底（配置 COS 后新对象走 COS）；③ 未做找回密码/搬家码（按已定决策）。

## 0. 已定的决策

| 项 | 决定 | 说明 |
|---|---|---|
| 账号 | **用户名 + 密码** | 注册即为该账号生成加密密钥材料；服务器只存验证值与密文 |
| 账号下孩子数 | **1 个** | 一个账号只有一个孩子槽位（与原「一家只一个孩子」一致） |
| 加密 | **端到端加密（E2EE）** | 密码派生两把钥匙：`authKey` 给服务器验证、`encKey` 只留在客户端；孩子内容服务端只见密文 |
| 换机后的旧机器 | **自动退养** | 新机接管租约后，旧机下一次上线即收到 `not-home`：清空孩子数据、`adopted=false`、提示「小豆 已经搬到新家了」，可再领养新孩子 |
| 形态 | **单写 + 云备份 + 搬家**，不是多端实时同步 | 云端从不主动改本地；同一时刻只有一台机器（住户 `homeDeviceId`）能上传 |
| 服务端 | **Node 24 + MySQL 8（InnoDB）+ 腾讯云 COS** | **PVE 上已有的 MySQL**（新建独立库 `desk_kid_cloud` + 专用账号）；API 跑在**新建的一台小 LXC**（不复用 216）；密文 blob 与快照放 COS（内容寻址） |
| 服务定位 | **公开多用户服务** | 开放注册；按**万级→十万级**用户设计；无状态 API 可横向扩 |
| COS 配置 | **在管理后台设置** | 后台填 region/bucket/SecretId/SecretKey，可「测试连接」；密钥加密入库、前端掩码显示；改配置不用重启 |
| 管理后台 | **本地管理员账号密码**；第一版**最小可用** | 独立管理员入口；v1 只做：COS 配置+测试连接、注册开关/邀请码、概览（账号数/存储/健康）、改后台密码；其余（用户管理/限流配额/审计查看）后续再加 |
| 公网入口 | **复用家庭网关子路径** | `https://gw.qinghuan.fun/deskid/` → 反代到新 LXC 的 API 端口；TLS 由家庭网关终止；插件里 baseUrl 可配 |
| 忘记密码 | **先不做找回** | 不提供恢复码/邮箱找回；只保留「记得旧密码的改密码」。忘记密码 = 云端密文解不开，需明确提示家长牢记密码 |
| 换机确认 | **新机直接接管** | 新机登录后点「搬到这台」并确认即可，无需旧机配合；旧机最迟约 60 秒自动退养 |
| 本机与云端都有孩子 | **弹窗二选一** | 「恢复云端的旧孩子」或「用当前孩子替换云端」；不悄悄覆盖 |
| 备份节奏 | **登录即开启自动备份** | 变更后 30 秒上传 + 每 10 分钟兜底；设置里可暂停 / 立即备份 |

## 1. 目标与非目标

**目标**
- 领养后，孩子数据在本地之外**定期备份**到自己的服务器。
- 换机器后**登录同一账号**，把云端孩子恢复过来（名字、形象/毛色、人格、家长称呼、记忆、画像、手账、亲密度、好友分数、token 统计）。
- 严格遵守「一个孩子只住一台机器」：同一时刻只有一个有效住户，其余设备被拒写并退养。

**非目标（本期不做）**
- 多台电脑实时共用/双向同步一个孩子（有房客租约就够，不做合并算法）。
- 手机端查看成长手账、跨家庭分享、微信/QQ 登录、多孩子。
- 云端向本地推送内容变更（除「恢复/接管」这一动作外）。

## 2. 三个身份，互不混淆

```
account  ── 用户名 + 密码；一个账号一个孩子槽位
   └── kid   kidId（领养时生成、永久不变）；homeDeviceId；revision；leaseEpoch
                 └── blob：可同步的孩子数据（白名单字段 + 加密）
device   ── 每台装插件的电脑：复用现有 instanceId 作为 deviceId；密钥/邻居/访客关系永不上云
```

- **kidId ≠ instanceId**：`instanceId` 是「这台机器」的身份（也是局域网发现用的），搬家后孩子还是同一个，机器不能混。
- 孩子记录里有 `homeDeviceId`（现在住哪台）+ `leaseEpoch`（每搬家一次 +1）；只有住户能上传。

## 3. 数据分层（白名单）

### 上云（`kidProjection(state)`，恢复时原样写回）

| 字段 | 说明 |
|---|---|
| `localPets[0]` 的 `name`、`species`、`skin`、`kind`、`color` | 孩子是谁：名字、形象包、毛色 |
| `adopted`、`adoptedAt`、`kidId` | 领养状态与孩子 ID |
| `personality`、`parentTitle` | 人格设定、家长称呼 |
| `kidMemory` | 亲子悄悄话（最多 80 条） |
| `portrait` | 家长画像（`text`/`updatedAt`/`summarizedThrough`/`summarizeEveryDays`/`enabled`） |
| `petStats` | 亲密度、投喂次数、上次投喂 |
| `friendships` | 每个邻居的分数/次数（按邻居 `instanceId` 记账，**随孩子走**，换机后老邻居分数还在） |
| `travelLog` | 成长手账（现在 200 条上限，约 35KB） |
| `tokenStats` | 累计 token 统计 |

### 留本机（绝不进 blob）

- **密钥/身份**：`instanceId`、`kxPriv`、`kxPub`、`sharedKey`、`keyId`、`pairingCode`、`pairingExpiresAt`
- **邻居/访客/网络**：`peers`、`guests`、`incomingVisits`、`outgoingVisits`、`bubbles`、`pendingMessages`（含邻居地址、昵称）
- **设备偏好**：`petSize`、`autoRoam*`、`autoVisitMinutes`、`dndEnabled`、`workLinkEnabled`、`chatMaxRounds`、`allowIncoming`、`allowOutgoing`、`favoriteModel`、`deviceName`、`deviceNameCustom`、`platform`

理由：密钥泄露等于别人能冒充你串门；设备偏好不该跨屏；`peers` 里是局域网地址，带到新机没意义。

> 数据量：现状整份 state 62KB，孩子部分约 36KB（其中手账 35KB）。**整包快照即可，不做增量**；单份上限 512KB。

## 4. 加密设计

零依赖，用 Node 内置 `node:crypto`（`scrypt` + `AES-256-GCM`）。

### 4.1 注册

客户端本地随机生成 `saltAuth`、`saltEnc`（各 16B）：

```
authKey = scrypt(password, saltAuth, N=16384, r=8, p=1, dkLen=32)   → 发给服务器（相当于口令证明）
encKey  = scrypt(password, saltEnc,  N=16384, r=8, p=1, dkLen=32)   → 永不离开客户端
```

服务器存：`salt_auth`、`verifier = HMAC-SHA256(server_salt, authKey)`、`server_salt`、`salt_enc`。**不存密码、不存 encKey**。
- 慢 KDF（scrypt）只在**客户端**算：服务端只做一次 HMAC 比对（微秒级），登录不会成为公开服务的 CPU 瓶颈（否则用 scrypt 做 verifier，高峰登录能打满 CPU）。
- 拿到数据库的攻击者仍要每个候选密码跑一次 scrypt（16MB 内存 / 数十毫秒），离线破解成本不降。

### 4.2 登录

`POST /v1/auth/login {username, authKey, deviceId, deviceName}` → 校验 verifier → 返回会话 `token`（32B 随机，库里只存 sha256(token)）。客户端用 `encKey` 解密 blob。

### 4.3 上传加密

- 算法：AES-256-GCM；每条消息随机 nonce（12B）；tag 16B。
- **AAD** = `deskid:v1|<kidId>|<revision>|<schemaVersion>` —— 绑定孩子、版本号与 schema，防止服务端把 A 的密文塞给 B、或重放旧快照充数。
- 密文包结构（全部存进 `blob`）：

```json
{ "v": 1, "kidId": "...", "schemaVersion": 1, "revision": 12,
  "nonce": "base64", "ciphertext": "base64", "tag": "base64" }
```

- 明文（解密后）就是第 3 节的孩子投影 JSON（含各字段更新时间）。
- 服务器仍然存一份**极简明文元数据**用于列表展示：`kidName、species、skin、memoryCount、journalCount、updatedAt`（不存记忆正文/画像/人格）. 如果连昵称都不想暴露，可以留空显示「云端孩子」——默认存。
- 纯本地状态永远不加密进云？不——本地状态文件本身明文（现有行为），云上一定是密文。

### 4.4 版本号（revision）

- 服务器持有当前 `revision`；上传时客户端带 `baseRevision = 当前 revision`，服务器校验相等后写为 `baseRevision + 1`。
- 不相等 → `409 {reason:'stale-revision', revision}`（单写场景下只可能是同一设备重试/时钟乱序，见 §7.4）。
- **回滚快照由客户端做**：拉旧快照 → 用它的 `revision` 当 AAD 解密 → 用新 `revision+1` 当 AAD 重新加密上传。服务端不需要也不应该做“搬密文”。

### 4.5 改密码 / 忘记密码

- 改密码（记得旧密码）：客户端用旧密钥解密当前 blob → 用新密码派生新 `authKey'`/`encKey'`、新 salt → **原子替换**：`POST /v1/auth/password`（带旧 authKey 或会话）提交 `{newAuthKey, newSaltAuth, newSaltEnc, newBlob}`，服务器一次事务更新。
- **忘记密码**（本期不做找回）：云端密文无法解开（E2EE 的代价），也没有恢复码/邮箱途径。注册页与设置页要写明「请牢记密码」。唯一的补救是：只要还有一台存着这个孩子的电脑，可以用「重新绑定/替换云端档案」把本地孩子用新账号（或新密码）重新加密上传。**本地和云端都丢 = 数据永失**。

## 5. 服务端数据模型（MySQL 8 + 腾讯云 COS）

### 5.1 MySQL（InnoDB，utf8mb4，时间统一 BIGINT 毫秒）

```sql
CREATE TABLE accounts (
  id CHAR(36) PRIMARY KEY,
  username VARCHAR(32) NOT NULL,               -- 展示名（原样）
  username_lc VARCHAR(32) NOT NULL,            -- 唯一约束用的规范化名（小写）
  salt_auth VARBINARY(32) NOT NULL,
  verifier VARBINARY(32) NOT NULL,             -- HMAC-SHA256(server_salt, authKey)
  server_salt VARBINARY(32) NOT NULL,
  salt_enc VARBINARY(32) NOT NULL,
  created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL,
  UNIQUE KEY uq_username (username_lc)
) ENGINE=InnoDB;

CREATE TABLE sessions (
  token_hash BINARY(32) PRIMARY KEY,           -- sha256(token)，不存明文 token
  account_id CHAR(36) NOT NULL,
  device_id VARCHAR(64) NOT NULL, device_name VARCHAR(128) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL, last_seen_at BIGINT NOT NULL, expires_at BIGINT NOT NULL,
  KEY idx_sessions_account (account_id), KEY idx_sessions_expiry (expires_at),
  CONSTRAINT fk_sessions_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE kids (
  kid_id CHAR(36) PRIMARY KEY,
  account_id CHAR(36) NOT NULL,                -- 一个账号只有一个孩子
  home_device_id VARCHAR(64) NOT NULL, home_device_name VARCHAR(128) NOT NULL DEFAULT '',
  home_since BIGINT NOT NULL, lease_epoch INT NOT NULL DEFAULT 0,
  revision INT NOT NULL, schema_version INT NOT NULL,
  meta_json JSON NOT NULL,                     -- 极简展示元数据（孩子名/形象/条目数/时间/大小）
  blob_sha CHAR(64) NOT NULL,                  -- 当前密文的 sha256 → COS key: kids/<kid_id>/<sha>.bin
  blob_enc_size INT NOT NULL,
  updated_at BIGINT NOT NULL, created_at BIGINT NOT NULL,
  UNIQUE KEY uq_kids_account (account_id), KEY idx_kids_home (home_device_id),
  CONSTRAINT fk_kids_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE snapshots (
  id CHAR(36) PRIMARY KEY,
  kid_id CHAR(36) NOT NULL,
  revision INT NOT NULL, schema_version INT NOT NULL,
  meta_json JSON NOT NULL,
  blob_sha CHAR(64) NOT NULL, blob_enc_size INT NOT NULL,
  kind ENUM('periodic','manual','daily','pre-claim') NOT NULL DEFAULT 'periodic',
  created_at BIGINT NOT NULL,
  UNIQUE KEY uq_snap_kid_rev (kid_id, revision),
  KEY idx_snap_kid_time (kid_id, created_at),
  CONSTRAINT fk_snapshots_kid FOREIGN KEY (kid_id) REFERENCES kids(kid_id) ON DELETE CASCADE
) ENGINE=InnoDB;
```

> 若同一份密文同时是当前版本和某个快照，`blob_sha` 相同 → **同一份 COS 对象**，自然去重；快照只多一行。

### 5.2 腾讯云 COS

- **对象路径**：`kids/<kidId>/<sha256>.bin`（内容寻址）。当前 blob 与快照都引用同一个 `sha`。
- **桶**：私有读写（不能公开读）；用 CAM 子账号只授权该桶前缀的 `Put/Get/Delete/List`，密钥只放服务器环境变量/密钥管理，**绝不下发到插件**。
- **服务端加密**：COS 侧可开 SSE（额外一层，可选；内容本身已是 E2EE 密文）。
- **版本控制 + 生命周期规则**：开启版本/或定期对未引用对象做清理（无 DB 引用的对象 7 天后过期）防孤儿；每日快照由 API 的 batch job 剪枝后同步删除多余对象。
- **上传路径（先用简单方案）**：客户端 → API（HTTPS）→ API 写入 COS。单份压缩后 ~10–20KB，万级规模带宽很小（见 §16）。
- **后续优化（带宽大时）**：API 只发 **短时效预签名 PUT URL**，客户端直传 COS、再回调 API 确认 `sha256` —— 把上传流量从家里 PVE 挪到腾讯云；E2EE 下 COS 只看到密文，安全没问题。
- 选离 PVE 最近的 COS 地域；SDK 用长连接并设置超时/重试。

### 5.3 保存策略

- 每孩子保留：**当前 1 份 + 最近 10 次上传快照 + 最近 7 天每日 1 份**（`daily`）+ 搬家前一份（`pre-claim`）。
- 剪枝用**后台批量任务**（每小时/每天一次，按 kid 分批），不要每次上传都扫。
- MySQL 每日 `mysqldump`（或其定时备份）→ 压缩存到 COS（或本地备份盘）+ PVE 备份兜底；binlog 可做 PITR。

## 6. API 一览（前缀 `/v1`，HTTPS + Bearer token）

| 方法/路径 | 作用 | 备注 |
|---|---|---|
| `POST /v1/auth/register` | 注册 | `{username, authKey, saltAuth, saltEnc}` → 建账号；用户名 3–32 位；密码强度前端校验 |
| `POST /v1/auth/login` | 登录 | `{username, authKey, deviceId, deviceName}` → `{token, expiresAt, kid: {...或null}}` |
| `POST /v1/auth/logout` | 退出当前会话 | |
| `POST /v1/auth/password` | 改密码（客户端已重加密） | 旧会话 + 旧 authKey 验证 |
| `GET /v1/kid` | 摘要 + 我是否住户 | 不给 blob |
| `PUT /v1/kid` | 上传快照 | 仅 `homeDeviceId`；`{kidId?, baseRevision, schemaVersion, blob, meta}`；无孩子时创建（领养后首次绑定） |
| `POST /v1/kid/claim` | 接管/恢复 | `{kidId?, mode:'restore'|'move', code?, leaseEpoch?}` → `{revision, blob, meta}`；设 `homeDeviceId=我`、`leaseEpoch+1` |
| `GET /v1/kid/home` | 轮询：我是否仍是住户 | 旧机每 60s 查一次；返回 `{home:boolean, revision, leaseEpoch}` |
| `GET /v1/kid/snapshots` | 列快照 | `{revision,size,createdAt,kind}` |
| `GET /v1/kid/snapshots/:rev` | 取旧快照 blob | 客户端解密后重上传 = 回滚 |
| `DELETE /v1/kid` | 删云端档案 | 二次确认 |
| `DELETE /v1/account` | 注销账号并删所有数据 | 二次确认 |

统一错误：`401 unauthorized`；`403 {reason:'not-home'|'no-kid'|'bad-code'}`；`409 {reason:'stale-revision', revision}`；`413 too-large`；`429 rate-limited`。

限制/防护：body ≤ 1MB（blob ≤ 512KB）；登录失败按 `用户名+IP` 指数退避（5 次起锁 1 分钟→…）；上传限流；**日志只记事件与体积，不记 body**；token 只存哈希；会话滑动 30 天有效。

## 7. 客户端设计

### 7.1 新增本地文件 `~/.dsh/dsh-desk-kid/cloud.json`（0600，不进 state.json、不进 blob）

```json
{ "username": "yourname", "token": "…", "kidId": "uuid",
  "deviceId": "本机 instanceId", "lastRevision": 12, "lastHash": "sha256:…",
  "lastSyncedAt": 1798…, "lastAttemptAt": 1798…, "lastError": "", "state": "idle" }
```

- `state.json` 里**只**加一个 `kidId`（领养时生成，属于孩子）。
- token 与会话绝不写日志、不进备份。

### 7.2 同步引擎（宿主进程内的小模块 `lib/cloud.js`）

1. **投影**：`kidProjection(state)` 只取第 3 节白名单 → 规范化 JSON → `sha256`。
2. **脏检测**：每次 `identity.save()` 后 debounce 1s 比较 hash → 不同则标 `dirty`。
3. **上传时机**：脏后 30s；每 10 分钟兜底（有人改过也最多 10 分钟落云）；插件启动 15s 后；设置里「立即备份」。失败：指数退避 5s→15s→1m→5m，只补最新一份完整快照（幂等，没有队列堆积）。
4. **登录即开启自动备份**（默认开启；设置里可暂停/恢复，暂停时只记 dirty 不上传）。
5. **状态机**：`idle / dirty / syncing / error / not-home`；错误信息只留最后一条（`lastError`），设置页显示「上次备份：12:30（3 分钟前）/ 待上传 / 失败：超时」。
5. 不阻塞主流程：上传在后台异步，失败绝不影响桌宠、串门、聊天。

### 7.3 退养（收到 `not-home`）

旧机在下次上传或 60s 轮询时发现不再是住户：

1. 清空孩子数据：`localPets`（回默认占位但 `adopted=false`）、`kidMemory`、`portrait`、`petStats`、`friendships`、`travelLog`、`tokenStats`、`personality`、`parentTitle`、`adopted/adoptedAt`；停止该孩子的气泡/定时任务；
2. 保留设备本身：密钥、`peers`、设备偏好、登录态（可继续看云端状态）；
3. 弹一次提示并写日志：「小豆 已经搬到新家了（已在新电脑上恢复），这台电脑已退养」；之后可以领养新孩子。
4. 不保留只读副本（遵守「一个孩子只住一台机器」）；以后可另做「导出纪念」。

### 7.4 并发与 409

单写模型下正常不会 409。若出现（同设备并发重试/时钟异常）：重新 `GET /v1/kid` 拿到最新 `revision` → 用 `revision+1` 重新加密上传。若 `403 not-home` → 走 7.3。若 `leaseEpoch` 变了但 `home` 仍是我（几乎不可能）→ 以服务器为准重新上传。

## 8. 关键流程

### 8.1 领养 + 首次绑定

1. 未登录也能领养：本地生成 `kidId`，`adopted=true`，一切照旧。
2. 登录并确认开启云端备份 → 生成投影 → 加密（AAD 用 `revision=1`）→ `PUT /v1/kid` → 服务器创建孩子（`homeDeviceId=我`, `leaseEpoch=0`, `revision=1`）。
3. 设置页显示「云端备份：已同步」。

### 8.2 换机恢复（新机器）

1. 新机器装好插件（首次领养界面有「登录账号，从云端恢复」入口；设置里也能进）。
2. 登录 → `GET /v1/kid`：返回 `{kidName, species, memoryCount, journalCount, updatedAt, homeDeviceId, homeDeviceName}`。
3. 弹出确认：**「小豆 现在住在『MacBook』（上次备份 12:30）。恢复到这台电脑，会把 小豆 从那台电脑搬过来（那台会自动退养）。」** → 确认。
4. `POST /v1/kid/claim {mode:'restore', leaseEpoch}` → 返回 blob；客户端用 `encKey` 解密，校验 AAD（kidId/revision/schemaVersion），跑 schema 迁移 → 写入本地（第 3 节字段）；`cloud.json` 记录 `kidId, lastRevision`。
5. 新机从此是住户，开始正常备份。恢复失败（解密失败/格式迁移异常）→ 本地不做任何修改，报错。

### 8.3 旧机器被接管

- 旧机下一次 60s 轮询 / 上传时 `GET /v1/kid` → `home=false`，或 `PUT` 返回 `403 not-home` → 按 7.3 自动退养。
- **诚实说明**：旧机离线期间它还以为自己是住户（本地照常玩），只是上传会被拒；等联网后才退养。强一致要求在线，这是「单写」模型下可接受且必须写明的边界。

### 8.4 搬家码（先不做）

已知的「手滑点错会把孩子从旧机搬走」风险，本期用「恢复确认弹窗 + 写明会从哪台机器搬过来」来防；旧机生成一次性搬家码的双保险方案留作以后可加。

### 8.5 账号已有孩子时又在本机领养

登录状态下领养 → 若云端已有孩子，先弹窗：
- 「把云端的 小豆 恢复到这台」（= claim，接管）
- 「不恢复，我要领养新孩子」→ 本地可先领养，但**不自动覆盖云端**；要替换云端档案需二次确认（替换会删掉旧孩子的云备份）。

### 8.6 恢复后好友/邻居

- `friendships`（分数/次数）随孩子恢复；`peers`（邻居地址、昵称）不恢复，新机重新发现邻居后自动补上（`instanceId` 相同，分数能接上）。
- 访客/做客状态不恢复（本来就瞬态）。

## 9. 边界情况

| 场景 | 行为 |
|---|---|
| 上传中电脑断网/关机 | 本地继续玩；下次联网补传最新快照 |
| 服务器挂了 | 本地不受影响；设置里显示「上次备份 12:30 · 失败：连不上服务器」 |
| 新机未登录就领养了新孩子，之后才登录（账号云端已有旧孩子） | 弹窗二选一：恢复（放弃本地新孩子）/ 替换云端（确认） |
| 两台新机同时点恢复 | 服务器按先到者接管（`leaseEpoch+1`）；后到者发现 `revision` 变了 → 以最新为准再接管（旧机退养一次） |
| 回滚到旧快照 | 客户端拉旧快照 → 解密 → 以 `revision+1` 重新加密上传 |
| schemaVersion 升级 | 恢复时按迁移表升级；迁移失败→不动本地并报错；服务端只存 `schema_version` 与密文 |
| 密码错误 | 登录退避，不泄露账号是否存在（统一「用户名或密码不对」） |
| 用户名被抢注 | 3–32 位字母数字下划线；不区分大小写的唯一约束 |
| 注销/删除云端 | 删 `kids`+`snapshots`+`sessions`；本地孩子不受影响（仅断开云备份） |
| 时区/时钟偏差 | `revision` 由服务端分配；`updatedAt` 以客户端时间为准，仅展示用 |
| blob 损坏/解密失败 | 拒绝写入，报「云端数据损坏」，可让服务器回滚到上一个快照 |

## 10. UI 触点

- **首次领养入口**：「🍼 领养孩子」+ 次级入口「已有账号？登录，从云端恢复孩子」。
- **设置 → 谁家小孩 → 一张「云端备份」卡片**：注册/登录/退出账号；状态行（已同步·上次时间 / 待上传 / 失败原因）；「立即备份」；「暂停自动备份」；「云端快照」（列表 + 恢复）；「删除云端档案」；「搬到这台」（见 8.2）；「旧电脑接管提醒」；「忘记密码无法找回」的提示。
- 恢复时二次确认弹窗（写明会从哪台电脑搬走）。
- 旧机被搬走：一次性气泡/通知「小豆 已经搬到新家了」。

## 11. 服务端部署（家里 PVE，公网暴露）

> 服务仍是公开的、很多人用：**API 必须无状态**，以后才能挂多实例；MySQL / COS 都是外部依赖，API 本身可随时重启/扩容。

- **新建一台小 LXC**（不复用 216 串门测试机）跑 **Node 24 API**（`desk-kid-cloud`，`systemd` 自启）。规格：1–2 vCPU / 512MB–1GB RAM 足够（MySQL 不在它上面）。
  - `mysql2` 连接池（每 API 实例 10–20 个连接）
- **MySQL：复用 PVE 上已有的一台 MySQL 实例**（不在 LXC 里另起）：
  - 新建**独立数据库** `desk_kid_cloud`（utf8mb4）与**专用账号**（例如 `desk_kid`@`<新LXC IP>`），只授该库的 SELECT/INSERT/UPDATE/DELETE + 建表权限（迁移时）；不要用 root。
  - MySQL 只对 LAN 开放（bind 到内网 IP 或防火墙仅放行新 LXC 的 IP），不对公网开放。
  - API 连接串放在 LXC 的 `/etc/desk-kid-cloud/env`（0600，不入库、不入日志）。
  - 备份纳入这台 MySQL 现有备份策略，另加 `desk_kid_cloud` 库的每日 `mysqldump` 落到备份盘/COS。
- **公网接入：复用家庭网关子路径** `https://gw.qinghuan.fun/deskid/`（TLS 在网关终止）→ 网关把 `/deskid/*` 反代到新 LXC API 端口（例如 `http://<LXC-IP>:8787` 或 LXC 上只绑内网）。
  - API 路由天然带 `/deskid` 前缀（或网关做路径去除）；`/deskid/admin` 是管理后台；插件 `baseUrl = https://gw.qinghuan.fun/deskid`。
  - 只经网关暴露；LXC 本身不开公网端口（除 SSH/LAN）；MySQL 不对公网开放。
  - 备选/后续：若网关带宽或稳定性不足，可换独立域名 + Cloudflare 代理/Tunnel（客户端 baseUrl 可配，无需改代码）。
  - 家里宽带上行有限：看 §16 的容量估算；密文上传目前走 API（压缩后 ~10–20KB × 稀疏），量大了就切 COS 预签名直传（§5.2）或把 API 迁云。
- **MySQL**：`bind-address=127.0.0.1`；`innodb_buffer_pool_size` 按内存给（1–2G 机器给 256–512M）；utf8mb4；长连接/KEEPALIVE 由 mysql2 池管；`wait_timeout` 适当放大。
- **COS**：私有桶 + CAM 子账号最小权限；开启版本控制/生命周期；密钥放 `/etc/desk-kid-cloud/env`（0600）。
- **备份**：MySQL 每日 dump → COS 单独前缀或本地备份盘；COS 开版本控制；PVE 备份兜底；半年做一次恢复演练。
- **监控**：`GET /v1/health`（服务+DB+COS 连通性）、请求量/延迟/5xx、登录失败、上传成功率、DB 连接数、COS 错误率；日志走 journald，**不记 body / token / 密文**。
- **安全**：HTTPS 强制、HSTS；反代限流（连接数/速率/请求体大小）；请求超时；只保留必要日志；敏感操作（删账号/删云端）二次确认。

### 公开部署的额外注意

- **家宽可能没有固定公网 IP** → 用 DDNS 或 Cloudflare Tunnel；最好确认上行带宽与是否被运营商封 80/443（可选非标端口或 Tunnel）。
- **机器挂了你家的网也挂**：云端服务与家里网络相互影响 → 备份要异机（COS/另一台），并接受「家宽掉线时云端不可用」的事实。若以后用户量变大，可把 API 迁到云服务器，代码无需改（无状态）。
- 服务端现在有依赖了：`mysql2`、`cos-nodejs-sdk-v5`（或 S3 兼容 SDK）——只装在服务器，插件端仍零依赖。

## 12. 分期与验收

**Phase A — 账号 + 备份（无恢复界面）**
- 服务端：注册/登录/会话；`GET/PUT /v1/kid`；revision 校验；快照；
- 客户端：密钥派生、加解密、投影白名单、脏检测、定时上传、状态显示、立即备份；
- 验收：注册→领养→等 30s → 服务器上有密文且服务端看不到明文内容（测试断言）；改记忆后再次上传 revision+1；断网恢复后补传；`npm test` 全绿。

**Phase B — 恢复 / 搬家 / 退养**
- `claim`（恢复）、`GET /v1/kid/home` 轮询、旧机自动退养、恢复确认弹窗、新机领养入口、快照列表/回滚；
- 验收：两台模拟主机 A/B：A 领养并备份 → B 登录并 `claim` → B 显示同一孩子（名字/形象/记忆/手账/亲密度一致）→ A 轮询到 `not-home` 自动退养、`adopted=false`、不再上传；A 的 `kxPriv` 等不在 blob 中。

**Phase C — 打磨**
- 改密码/重新加密、会话/设备管理（踢下线）、删除云端档案/注销、快照展示。

## 13. 以后可加（本期明确不做）

- 恢复码/邮箱找回（本期不做，E2EE 下找回密码的途径）；
- 搬家码（旧机生成一次性码，防手滑）；
- 服务端推送 / 多端实时同步（真·同步需要合并算法，成本高）；
- 手机端查看成长手账；
- 导出孩子档案文件（加密 JSON）给家长自己存一份。

## 14. 待确认（下一轮讨论）

| 项 | 建议默认 | 说明 |
|---|---|---|
| 注册开放策略 | **已定：开放注册 + 限流** | 任何人可注册；每个账号很小。限流/验证码可选；`REGISTRATION_CODE` 环境变量可临时收紧 |
| MySQL | **已定：PVE 已有 MySQL 实例** | 新建独立库 `desk_kid_cloud` + 专用账号；连接信息待部署时给 |
| 网关路由 | **已定：复用家庭网关子路径** `https://gw.qinghuan.fun/deskid/` | 网关反代到新 LXC API；baseUrl 可配 |
| 管理后台认证 | **已定：本地管理员账号密码** | 首次引导创建；独立于用户账号 |
| 管理后台 v1 范围 | **已定：最小可用** | COS 配置+测试连接、注册开关/邀请码、概览、改后台密码 |
| 备份字段范围 | 全部「跟着孩子走」字段（含 tokenStats） | 若不想云端存 token 统计，可从白名单剔除（只是少一项） |
| 快照保留 | 最近 10 次 + 每日 7 份 | 用于误删/回滚；更久可调 |
| 多端登录 | 允许多台同时登录同一账号 | 但只有住户 `homeDeviceId` 能写；非住户登录后只能看云端摘要并「搬到这台」 |
| 退出登录 | 退出只删本机 token，不删云端 | 云端档案由「删除云端档案」单独管理；本地孩子不受影响 |

## 15. 安全边界（再说一次，避免误会）

- 孩子数据是**端到端加密**的：服务器管理员（也就是你自己）也只能看到密文，以及极简元数据（孩子名/形象/条目数/时间/大小）。
- **忘记密码无法找回**（本期）：密码丢了 → 云端密文永远打不开；只要还有一台存着孩子的电脑，可以用新账号重新加密上传。
- 搬运期间旧机离线照常玩，只是上传会被拒；旧机联网后最迟约 60 秒自动退养（`adopted=false`，孩子数据清空）。这是「一个孩子只住一台机器」的诚实边界。


## 16. 公开多用户 · 性能与并发设计

### 16.1 并发正确性（MySQL 事务 + 条件更新）

| 场景 | 做法 |
|---|---|
| 同一孩子并发上传 | `UPDATE kids SET revision = revision + 1, blob_sha=?, … WHERE kid_id=? AND home_device_id=? AND revision=?`；`affectedRows === 0` → 重读判断：同 hash 同版本=幂等成功，否则 `409 {revision}` |
| 两台新机同时「搬到这台」 | 事务 `BEGIN; SELECT … FROM kids WHERE kid_id=? FOR UPDATE;` 校验 `lease_epoch` → `UPDATE home_device_id=我, lease_epoch=lease_epoch+1; COMMIT`；后到者拿到最新 epoch 后以「最新为准」重试 |
| 上传超时但其实已写入 | 幂等键 `Idempotency-Key: <kidId>:<baseRevision>:<blobSha>`；若当前已是 `baseRevision+1` 且 sha 相同 → 返回成功（当前 revision），不报 409 |
| 上传 + 快照 | 一个事务：`UPDATE kids …` + `INSERT snapshots …`；COS 对象先写（失败不影响 DB）；提交后旧对象按引用清理 |
| 注册并发同名 | `UNIQUE(username_lc)`；重复 → 409；不存在则建号 |
| 旧机退养 | 仍按原设计：60s 轮询 / 上传 403 `not-home` → 清空本地孩子数据 |

### 16.2 性能要点

- **客户端慢 KDF**：scrypt 在客户端；服务端只做 HMAC 校验（微秒级）。登录/注册的 CPU 瓶颈被去掉了。
- **轮询轻量化**：`GET /v1/kid/home` 只返回 `{home, revision, leaseEpoch}`（<200B）并支持 `ETag`/304；客户端 60s ± 随机抖动（避免整点雪崩）；只在家有孩子时轮询。
- **上传稀疏化**：dirty 后 30s debounce（+抖动）；「10 分钟兜底」只是客户端比对本地 hash，**dirty 才真正上传**；启动时同样先比 hash。空闲用户零上传。
- **先 gzip 再加密**：明文的 JSON（手账/记忆）压缩率高（36KB → 个位数 KB），密文不可压。服务端存压缩后的密文；解密端先解密再解压。响应支持 gzip。
- **快照去重**：内容寻址（`sha`）；未变化不产生新对象；`snapshots` 只多一行引用；批量剪枝 + COS 生命周期清孤儿。
- **连接**：客户端 keep-alive（undici 默认池）；API 每实例 MySQL 池 10–20；idle 超时合理；Node keep-alive 超时大于反代。
- **缓存/限流（可选 Redis）**：单实例时内存令牌桶 + MySQL 登录失败计数即可；多实例后把限流计数放 Redis（或先不做，靠反代层限流）。

### 16.3 抗滥用（公开服务必做）

- 分层限流：按 IP（连接/请求速率）、按账号（上传频率、登录失败）、全局并发；超限 `429 + Retry-After`；反代层先挡一道（Cloudflare/Nginx `limit_req`）。
- 配额：每账号存储上限（例如当前数据 ≤512KB、快照 ≤17 份）；超限 403/413，不影响本地孩子。
- 请求体上限 512KB（`client_max_body_size` + 服务端检查，超了 413/400 并提前断开）；处理超时（DB 查询/整体请求）。
- 注册限流（按 IP）；可选 `REGISTRATION_CODE` 邀请码 / 验证码。
- 日志只记事件/体积/耗时；不回显内部错误细节；账号枚举统一提示「用户名或密码不对」；登录失败指数退避。
- 定期清理：过期会话、空壳账号（无孩子且长期未登录）、孤儿 COS 对象。

### 16.4 容量粗算（按 36KB JSON → 加密后 ~10–20KB；17 份快照）

| 用户量 | 存储（估） | 上传写 QPS（人均 2 次/小时） | 60s 轮询 QPS |
|---|---|---|---|
| 1 万 | ~0.2–0.5 GB | ~6 | ~167 |
| 10 万 | ~2–5 GB | ~56 | ~1,670 |

- 1 万级：1 台 2–4 核 LXC + MySQL + COS 足够；
- 10 万级：API × 2–3 实例（无状态）+ MySQL 主从/云数据库 + Redis（限流/缓存）+ COS；家宽上行成为瓶颈时改 COS 预签名直传或把 API 迁云。
- 以上是估算，落地后用指标校准。

### 16.5 可观测与运维

- Prometheus 指标或简单 `/v1/metrics`：请求数/延迟 P95/5xx、登录失败、上传成功率、DB 连接数、COS 错误、存储占用。
- 告警：5xx 比例、DB 连接耗尽、COS 失败率、磁盘/内存、证书到期。
- 发布：DB 迁移用版本化 SQL（`migrations/`）；新实例健康检查通过再切流量；保留上一版可回滚。

## 17. 服务端新增依赖

- `mysql2`（MySQL 驱动，连接池/参数化查询；防 SQL 注入）
- `cos-nodejs-sdk-v5`（腾讯云 COS，或 S3 兼容协议 SDK）
- 可选：`redis`（多实例限流/缓存）、`fastify` + `zod`（路由与校验）——也可以先用 `node:http` 手写。
- 管理后台前端：可以直接用服务器渲染的简单 HTML/模板（无需打包）；或一个小型 SPA。**不暴露到插件**。
- 插件客户端仍**零依赖**（只用 `node:crypto` + 内置 `fetch`）。


## 18. 管理后台（含 COS 配置）

### 18.1 入口与权限

- 地址：`https://<域名>/admin`（网页）与 `/v1/admin/*`（JSON API）；和普通用户 API（`/v1/auth/*`、`/v1/kid/*`）使用**不同的会话/令牌**，普通用户 token 不能访问任何 admin 路由。
- **管理员账号**：初始化时通过环境变量 `ADMIN_USERNAME` + `ADMIN_PASSWORD`（只在首次启动时用于创建，之后改后台密码并清掉环境变量）或一个一次性的 `ADMIN_SETUP_TOKEN` 引导；密码同样只存慢哈希（scrypt/argon2），失败登录按 IP 退避、可锁定。
- 可选加固：后台路径/子域单独走 Cloudflare Access 或内网 IP 白名单；HTTPS 强制；CSRF 校验（同源 + 非 GET 请求校验）。
- 审计日志表 `admin_audit(id, admin_id, action, target, detail_json, ip, at)`：登录、改配置、禁用用户、删除数据等全部记录（**不记密钥明文**）。

### 18.2 配置存储

新增表（与业务表放同一个 MySQL）：

```sql
CREATE TABLE settings (
  k VARCHAR(64) PRIMARY KEY,           -- 如 'cos.region' / 'cos.bucket' / 'cos.secret_id' / 'cos.secret_key' / 'registration.open'
  v TEXT NOT NULL,                      -- JSON 值；敏感字段存的是密文（AES-256-GCM）
  is_secret TINYINT NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL, updated_by CHAR(36) NOT NULL DEFAULT ''
) ENGINE=InnoDB;
```

- **敏感配置加密落库**：`cos.secret_key`（以及 `cos.secret_id` 若也算敏感）用服务端主密钥加密后存 DB。主密钥来自环境变量 `APP_SECRET`（32B，只在服务器 `/etc/desk-kid-cloud/env`，0600）——**主密钥 + DB 同时泄露才会暴露 COS 密钥**。加密用 AES-256-GCM，AAD 绑定配置 key 防调包。
- 非敏感项（region、bucket、前缀、注册开关、限流阈值、配额、保留策略）明文 JSON 存即可。
- 读取：API 进程启动后从 DB 读入内存缓存（60s 或后台保存时通知/失效）；**改 COS 配置不需要重启服务**。
- 后台界面：密钥字段只显示「已配置（••••1234）/ 未配置」，**不回传明文**；保存时可留空表示「不修改」。

### 18.3 后台可配置项

| 分组 | 配置 | 说明 |
|---|---|---|
| 存储（COS） | `cos.region`、`cos.bucket`、`cos.secret_id`、`cos.secret_key`、`cos.prefix`（可选）、`cos.accelerate` | 点「**测试连接**」：服务端用当前表单值做一次 `HeadBucket`/小对象读写校验，返回成功/具体错误（如签名错误、桶不存在、权限不足）；保存后生效 |
| 存储行为 | 快照保留份数/天数、上传大小上限 | 对应 §5.3 / §16 |
| 注册 | `registration.open`（开/关）、`registration.code`（可选邀请码） | 已定默认开放注册；可临时收紧或关闭 |
| 限流/配额 | 每 IP 注册/登录速率、每账号上传频率、存储配额 | §16.3；后台改了即时生效 |
| 用户 | 账号列表（用户名、设备、孩子名、数据大小、最后同步时间）、禁用、删除账号/云端档案 | 处理滥用；删除走二次确认并写审计日志 |
| 概览 | 账号数、在线设备、存储占用、今日请求/上传/失败、DB/COS 健康 | 简单仪表盘；详细监控走 Prometheus 亦可 |
| 维护 | 公告、是否允许新上传（只读模式）、触发快照清理、备份状态 | 运维用 |

### 18.4 更换 COS 桶/密钥的影响（要处理干净）

- 密文对象按 `sha` 寻址。**若后台改了 bucket**，旧对象还在旧桶里 → 不能只改全局配置。做法：每条 blob 引用记录**位置**（`cos_bucket` + `blob_sha`；或完整 `s3://bucket/key`），读当前版本/快照时用记录里的 bucket 去取；新上传用后台当前配置。这样换桶不会让旧孩子数据失联；后台提供「把旧桶对象迁移到新桶」的工具或提示。
- 改 SecretId/SecretKey 只是换访问凭证，不影响对象位置。
- 未配置 COS 时：服务照常启动，/v1/health 标「COS 未配置」；上传接口返回 503 + 明确提示；客户端把数据标记 dirty、退避重试，本地孩子不受影响，后台页顶部显示「COS 尚未配置」。

### 18.5 首次部署顺序

1. 部署 LXC（Node API + MySQL），配置文件只放 MySQL 连接与 `APP_SECRET`。
2. 打开 `/admin` → 首次引导创建管理员账号。
3. 在后台填 COS（region/bucket/密钥）→「测试连接」→ 保存。
4. 开放注册（默认开）；插件端在设置里用用户名+密码注册/登录即可开始备份。
