# 孩子数据的云端备份 · 设计文档

> 状态：设计稿（待评审），**尚未实现**。适用范围：`dsh-desk-kid` 插件 + 自建小服务（家庭 PVE 上的小 VM/LXC，经家庭网关 HTTPS 暴露）。

## 0. 已定的决策

| 项 | 决定 | 说明 |
|---|---|---|
| 账号 | **用户名 + 密码** | 注册即为该账号生成加密密钥材料；服务器只存验证值与密文 |
| 账号下孩子数 | **1 个** | 一个账号只有一个孩子槽位（与原「一家只一个孩子」一致） |
| 加密 | **端到端加密（E2EE）** | 密码派生两把钥匙：`authKey` 给服务器验证、`encKey` 只留在客户端；孩子内容服务端只见密文 |
| 换机后的旧机器 | **自动退养** | 新机接管租约后，旧机下一次上线即收到 `not-home`：清空孩子数据、`adopted=false`、提示「小豆 已经搬到新家了」，可再领养新孩子 |
| 形态 | **单写 + 云备份 + 搬家**，不是多端实时同步 | 云端从不主动改本地；同一时刻只有一台机器（住户 `homeDeviceId`）能上传 |
| 服务端 | Node（零依赖，沿用插件技术栈）+ SQLite | 新建一台小 LXC（不复用 216 测试机），经家庭网关 HTTPS 反代 |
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

服务器存：`salt_auth`、`verifier = scrypt(authKey, server_salt)`、`server_salt`、`salt_enc`。**不存密码、不存 encKey**。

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

## 5. 服务端数据模型（SQLite 单文件）

```sql
accounts(id TEXT PK, username TEXT UNIQUE, salt_auth BLOB, verifier BLOB, server_salt BLOB,
         salt_enc BLOB, created_at INT, updated_at INT)

sessions(token_hash TEXT PK, account_id TEXT, device_id TEXT, device_name TEXT,
         created_at INT, last_seen_at INT, expires_at INT)

kids(kid_id TEXT PK, account_id TEXT UNIQUE,          -- 一个账号只有一个孩子
     home_device_id TEXT, home_device_name TEXT, home_since INT, lease_epoch INT DEFAULT 0,
     revision INT, schema_version INT, meta_json TEXT, blob TEXT, blob_size INT,
     updated_at INT, created_at INT)

snapshots(id TEXT PK, kid_id TEXT, revision INT, schema_version INT, meta_json TEXT,
          blob TEXT, blob_size INT, kind TEXT, created_at INT)   -- kind: periodic|manual|daily|pre-claim

```

- 每个孩子只保留**最近 1 个当前 blob + 快照**：最近 10 次（每备份一次生成）+ 最近 7 天每天各 1 份 + 搬家前一份自动快照。
- SQLite 放 `/var/lib/desk-kid-cloud/data.sqlite`；开 WAL；纳入 PVE 备份。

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

## 11. 服务端部署（家庭 PVE）

- **新建一台小 LXC**（不复用 216 串门测试机）跑 `desk-kid-cloud`：Node 24、零第三方依赖、`systemd` 自启。建议规格：1 vCPU / 512MB RAM / 4GB 磁盘、Debian 13 模板、固定内网 IP（待定）。
- 监听 `127.0.0.1:8787`，**不直接暴露公网**；家庭网关反代 `https://<你的网关域名>/deskid/`（或独立子域）→ 该端口；TLS 终止在网关。
- 数据库 `SQLite` 单文件；每日 copy 一份到备份目录；PVE 备份任务兜底。
- 健康检查 `GET /v1/health`；日志走 journald，不含密文与口令。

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
| 注册开放策略 | 开放注册 + 速率限制 | 任何人可注册；每个账号很小（<1MB）。可选 `REGISTRATION_CODE` 环境变量做邀请码 |
| 网关路由 | 若网关支持子路径：`https://<网关>/deskid/`；否则独立子域 | 待看家庭网关实际配置再定，不影响客户端设计（baseUrl 可配） |
| 备份字段范围 | 全部「跟着孩子走」字段（含 tokenStats） | 若不想云端存 token 统计，可从白名单剔除（只是少一项） |
| 快照保留 | 最近 10 次 + 每日 7 份 | 用于误删/回滚；更久可调 |
| 多端登录 | 允许多台同时登录同一账号 | 但只有住户 `homeDeviceId` 能写；非住户登录后只能看云端摘要并「搬到这台」 |
| 退出登录 | 退出只删本机 token，不删云端 | 云端档案由「删除云端档案」单独管理；本地孩子不受影响 |

## 15. 安全边界（再说一次，避免误会）

- 孩子数据是**端到端加密**的：服务器管理员（也就是你自己）也只能看到密文，以及极简元数据（孩子名/形象/条目数/时间/大小）。
- **忘记密码无法找回**（本期）：密码丢了 → 云端密文永远打不开；只要还有一台存着孩子的电脑，可以用新账号重新加密上传。
- 搬运期间旧机离线照常玩，只是上传会被拒；旧机联网后最迟约 60 秒自动退养（`adopted=false`，孩子数据清空）。这是「一个孩子只住一台机器」的诚实边界。
