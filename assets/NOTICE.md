# 形象与动作素材来源

本目录的动画素材来自开源项目 dsh-pet 0.4.14（PC2005-cloud，https://github.com/PC2005-cloud/dsh-pet）：

- `actions/*.webm`：原版 `assets/webm/` 全部 115 段透明 VP9 动画，原文件未修改、仅平铺复制。
- `actions/index.json`：由原版 `assets/config.jsonc` 的 `animations` 配置整理出的动作清单与分类（小动作 / 玩耍 / 吃什么 / 时节 / 文字）及权重，供随机动作与右键菜单使用。

按 dsh-pet 的素材许可：禁止商用；二创在公开渠道发布须署名原作者与项目链接。

## actions-yoyo/ — 全新手绘角色「yoyo酱」

`actions-yoyo/*.webm` 是**从零绘制的原创角色动画**，不是原片的换皮：`tools/kidkit/` 用
矢量形状画角色（橙色光头罩 + 奶白圆点斗篷 + 豆豆眼 + 头顶小紫幽灵），用动作模板
（蹦跳、摇摆、吃东西、打哈欠、睡觉、惊吓、转圈…）驱动姿态，再编码成带 alpha 的 VP9。

- 与原版共用的只有**动作名、时长与帧率**（这样随机动作、右键菜单、工作状态、串门等既有逻辑
  一行都不用改）；画面像素没有任何一处来自 `actions/`。
- 角色与动作设计为本仓库原创。动作清单与命名沿用 dsh-pet，仍按其许可要求署名：
  禁止商用；公开分发须署名原作者与项目链接 https://github.com/PC2005-cloud/dsh-pet
- 想做第三套形象：在 `tools/kidkit/character.py` 改造型、`motion.py` 加模板、
  `actions.py` 给 115 个名字分配动作，跑 `render.py` 生成新目录，再到
  `lib/characters.js` 注册一条即可。
