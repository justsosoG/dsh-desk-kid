/**
 * Kid looks ("形象").
 *
 * The package ships exactly one character — the 115 original action clips credited in
 * assets/NOTICE.md — so a look is that same character in a different coat: a CSS filter
 * applied to the clip in the native window *and* in the in-page fallback, plus an accent
 * colour for the name badge and a name the adoption form suggests.
 *
 * The hue offsets were measured against a decoded idle frame (mean colour of the
 * character pixels), so the swatch in the picker matches what the kid really renders as
 * instead of guessing what hue-rotate() does to this particular blue.
 */
export const SKINS = [
  { id: 'azure', name: '蓝鲸', hint: '原版清凉蓝', filter: 'none', accent: '#7a8ddf', suggest: '大肥鱼' },
  { id: 'matcha', name: '抹茶', hint: '青草绿', filter: 'hue-rotate(-115deg) saturate(1.2)', accent: '#6abf69', suggest: '抹茶' },
  { id: 'peach', name: '蜜桃', hint: '粉橘甜心', filter: 'hue-rotate(80deg) saturate(1.5)', accent: '#ed829d', suggest: '蜜桃' },
  { id: 'maple', name: '枫糖', hint: '焦糖橘', filter: 'hue-rotate(95deg) saturate(1.35)', accent: '#ec997a', suggest: '枫糖' },
  { id: 'butter', name: '奶黄', hint: '奶油黄', filter: 'hue-rotate(165deg) saturate(1.1)', accent: '#c8af38', suggest: '奶黄' },
  { id: 'grape', name: '葡萄', hint: '紫罗兰', filter: 'hue-rotate(55deg) saturate(1.4)', accent: '#d08afb', suggest: '葡萄' },
  { id: 'ink', name: '墨玉', hint: '低调石墨', filter: 'saturate(0.35) brightness(0.8)', accent: '#546f98', suggest: '墨玉' },
];

export const DEFAULT_SKIN = 'azure';

const BY_ID = new Map(SKINS.map((skin) => [skin.id, skin]));

/** Coerce anything the wire/state throws at us into a known skin id. */
export function normalizeSkin(value) {
  const id = String(value ?? '').trim().toLowerCase();
  return BY_ID.has(id) ? id : DEFAULT_SKIN;
}

export function skinById(value) {
  return BY_ID.get(normalizeSkin(value));
}

/** The CSS filter for a look; a fixed vocabulary, safe to inline into a style attribute. */
export function skinFilter(value) {
  return skinById(value).filter;
}

export function skinAccent(value) {
  return skinById(value).accent;
}
