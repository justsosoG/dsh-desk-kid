/**
 * "Is there a newer version?" — checked once when the plugin boots.
 *
 * The source of truth is the `version` field of package.json on the repository's main
 * branch (raw.githubusercontent.com), fetched with a short timeout and never blocking
 * startup. Failures (offline, GitHub blocked, rate limited) are recorded and ignored.
 *
 * Tests inject `fetchImpl`; a mirror can be selected with DSH_DESK_KID_UPDATE_FEED.
 */
export const REPO_URL = 'https://github.com/justsosoG/dsh-desk-kid';
export const DEFAULT_UPDATE_FEED = 'https://raw.githubusercontent.com/justsosoG/dsh-desk-kid/main/package.json';

/** Parse `1.2.3`, `v1.2.3`, `1.2.3-rc.1`; null for anything else. */
export function parseVersion(value) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(value ?? '').trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), prerelease: m[4] || '' };
}

/** semver precedence for a prerelease suffix: a release outranks its prereleases. */
function comparePrerelease(a, b) {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const pa = a.split('.');
  const pb = b.split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    const na = /^\d+$/.test(pa[i]) ? Number(pa[i]) : null;
    const nb = /^\d+$/.test(pb[i]) ? Number(pb[i]) : null;
    if (na !== null && nb !== null) {
      if (na !== nb) return na > nb ? 1 : -1;
    } else if (na !== null) return -1; // numeric identifiers sort before alphanumeric
    else if (nb !== null) return 1;
    else if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

/** True only when `latest` is strictly newer than `current`. */
export function isNewerVersion(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] > b[key];
  }
  return comparePrerelease(a.prerelease, b.prerelease) > 0;
}

/**
 * @param {{currentVersion:string, feedUrl?:string, fetchImpl?:Function, timeoutMs?:number,
 *          enabled?:boolean, log?:Function}} options
 */
export function createUpdater(options = {}) {
  const currentVersion = String(options.currentVersion || '0.0.0');
  const feedUrl = String(options.feedUrl || DEFAULT_UPDATE_FEED);
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : fetch;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 8000;
  const log = typeof options.log === 'function' ? options.log : () => {};
  const enabled = options.enabled !== false;
  let state = { current: currentVersion, latest: '', hasUpdate: false, checkedAt: 0, error: '' };

  const info = () => ({ ...state });

  async function check() {
    if (!enabled) return info();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const res = await fetchImpl(feedUrl, {
        headers: { accept: 'application/json', 'user-agent': 'dsh-desk-kid-updater' },
        signal: controller.signal,
      });
      if (!res || !res.ok) throw new Error(`http-${res ? res.status : 'no-response'}`);
      const data = await res.json();
      const latest = String((data && data.version) || '').trim();
      if (!parseVersion(latest)) throw new Error('bad-version');
      state = {
        current: currentVersion,
        latest,
        hasUpdate: isNewerVersion(latest, currentVersion),
        checkedAt: Date.now(),
        error: '',
      };
      return info();
    } catch (error) {
      const message = error && error.name === 'AbortError' ? 'timeout' : String((error && error.message) || error);
      state = { ...state, checkedAt: Date.now(), error: message.slice(0, 160) };
      log('warn', `[dsh-desk-kid] update check failed: ${message}`);
      return info();
    } finally {
      clearTimeout(timer);
    }
  }

  return { check, info, currentVersion, feedUrl };
}
