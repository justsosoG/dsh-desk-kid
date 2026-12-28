/**
 * Kid characters ("形象").
 *
 * A character is a whole animation pack, not a tint: every entry points at a directory
 * under `assets/` that holds the same 115 action clips under the same file names, so all
 * actions, props and timings are identical and only the artwork differs.
 *
 * Only the original character ships today:
 *  - `whale` — the original character (see assets/NOTICE.md).
 *
 * The look travels with the pet record: `publicPet()` stamps `species`/`pack` on every
 * pet, so the same routing will keep working if another pack is ever added to `assets/`
 * and registered here.
 */
export const CHARACTERS = [
  { id: 'whale', name: '大肥鱼', hint: '原版 3D 动画 · 115 个动作', pack: 'actions', accent: '#7a8ddf', suggest: '大肥鱼' },
];

export const DEFAULT_CHARACTER = 'whale';

const BY_ID = new Map(CHARACTERS.map((c) => [c.id, c]));

/** Coerce anything from the wire or from state into a usable character id. */
export function normalizeCharacter(value) {
  const id = String(value ?? '').trim().toLowerCase();
  return BY_ID.has(id) ? id : DEFAULT_CHARACTER;
}

/** Characters the picker may offer. */
export function enabledCharacters() {
  return CHARACTERS;
}

export function characterById(value) {
  return BY_ID.get(normalizeCharacter(value));
}

/** Directory name (relative to `assets/`) holding this character's clips. */
export function characterPack(value) {
  return characterById(value).pack;
}
