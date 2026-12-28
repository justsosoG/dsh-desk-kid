/**
 * Kid characters ("形象").
 *
 * A character is a whole animation pack, not a tint: every entry points at a directory
 * under `assets/` that holds the same 115 action clips under the same file names, so all
 * actions, props and timings are identical and only the artwork differs.
 *
 *  - `whale` — the original character shipped with the plugin (see assets/NOTICE.md).
 *
 * Only the original pack ships. A second hand-drawn character ("yoyo酱", a 27MB pack in
 * `assets/actions-yoyo/`) was removed from the repository to keep installs light; its
 * generator is still in `tools/kidkit/` if a second look is ever wanted again.
 *
 * The look travels with the pet: `publicPet()` stamps `species` on every pet record, so a
 * guest of another species renders from its own pack (only the default exists today).
 */
export const CHARACTERS = [
  { id: 'whale', name: '大肥鱼', hint: '原版 3D 动画 · 115 个动作', pack: 'actions', accent: '#7a8ddf', suggest: '大肥鱼' },
];

export const DEFAULT_CHARACTER = 'whale';

const BY_ID = new Map(CHARACTERS.map((c) => [c.id, c]));

/** Coerce anything from the wire or from state into a usable character id. */
export function normalizeCharacter(value) {
  const id = String(value ?? '').trim().toLowerCase();
  const entry = BY_ID.get(id);
  return entry && entry.enabled !== false ? id : DEFAULT_CHARACTER;
}

/** Characters the picker may offer; disabled ones are hidden entirely. */
export function enabledCharacters() {
  return CHARACTERS.filter((c) => c.enabled !== false);
}

export function characterById(value) {
  return BY_ID.get(normalizeCharacter(value));
}

/** Directory name (relative to `assets/`) holding this character's clips. */
export function characterPack(value) {
  return characterById(value).pack;
}
