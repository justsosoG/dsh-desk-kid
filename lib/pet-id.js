/** Mirrors dsh-pet's isValidPetId (src/host/config/constants.ts). */

const ID_FORBIDDEN = /[\\/:\x00-\x1f]/;

export function isValidPetId(value) {
  if (typeof value !== 'string' || value === '.' || value === '..') return false;
  return value !== '' && value.length <= 64 && !ID_FORBIDDEN.test(value);
}
