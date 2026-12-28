# 形象与动作素材来源

本目录的动画素材来自开源项目 dsh-pet 0.4.14（PC2005-cloud，https://github.com/PC2005-cloud/dsh-pet）：

- `actions/*.webm`：原版 `assets/webm/` 全部 115 段透明 VP9 动画，原文件未修改、仅平铺复制。
- `actions/index.json`：由原版 `assets/config.jsonc` 的 `animations` 配置整理出的动作清单与分类（小动作 / 玩耍 / 吃什么 / 时节 / 文字）及权重，供随机动作与右键菜单使用。

按 dsh-pet 的素材许可：禁止商用；二创在公开渠道发布须署名原作者与项目链接。

## 关于已移除的 actions-yoyo/

曾经随仓库提供过一套从零手绘的第二形象（`assets/actions-yoyo/`，115 段，约 27MB）。为减小安装体积它已从仓库移除——画面全部为原创绘制、没有使用 dsh-pet 的任何像素。生成器仍保留在 `tools/kidkit/`（以及旧的换皮试验 `tools/restyle-yoyo.py`），如将来需要可重新生成并在 `lib/characters.js` 注册。
