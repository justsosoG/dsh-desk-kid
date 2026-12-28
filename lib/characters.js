/**
 * Kid characters ("形象").
 *
 * A character is a whole animation pack, not a tint: every entry points at a directory
 * under `assets/` that holds the same 115 action clips under the same file names, so all
 * actions, props and timings are identical and only the artwork differs.
 *
 *  - `whale` — the original character shipped with the plugin (see assets/NOTICE.md).
 *  - `yoyo`  — "yoyo酱": a brand-new character drawn from scratch by `tools/kidkit/`
 *              (orange helmet-hair, blunt bangs, ivory bell cape with red polka dots, dot
 *              eyes, and a little purple ghost on top). Not one pixel of the original
 *              footage survives: only the clip names, lengths and frame rate are shared, so
 *              every action, prop and expression is re-authored as vector art.
 *
 * The look travels with the pet: `publicPet()` stamps `species` on every pet record, so a
 * yoyo visiting a whale household is still rendered from the yoyo pack.
 */
export const CHARACTERS = [
  { id: 'whale', name: '大肥鱼', hint: '原版 3D 动画 · 115 个动作', pack: 'actions', accent: '#7a8ddf', suggest: '大肥鱼' },
  { id: 'yoyo', name: 'yoyo酱', hint: '全新手绘角色 · 115 个动作', pack: 'actions-yoyo', accent: '#f08a2a', suggest: '悠悠' },
];

export const DEFAULT_CHARACTER = 'whale';

const BY_ID = new Map(CHARACTERS.map((c) => [c.id, c]));

/** Coerce anything from the wire or from state into a known character id. */
export function normalizeCharacter(value) {
  const id = String(value ?? '').trim().toLowerCase();
  return BY_ID.has(id) ? id : DEFAULT_CHARACTER;
}

export function characterById(value) {
  return BY_ID.get(normalizeCharacter(value));
}

/** Directory name (relative to `assets/`) holding this character's clips. */
export function characterPack(value) {
  return characterById(value).pack;
}
