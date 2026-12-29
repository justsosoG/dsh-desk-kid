/** Normalized configuration for dsh-desk-kid. */

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  desktopEnabled: true,
  // Download Electron into $DSH_HOME/electron in the background when the native helper needs it.
  autoDownloadElectron: true,
  discoveryEnabled: true,
  discoveryPort: 7341,
  lanPort: 0,
  discoveryIntervalMs: 10000,
  probeIntervalMs: 30000,
  peerTtlMs: 90000,
  tailnetImport: true,
  chatEnabled: true,
  autoReply: true,
  staticPeers: [],
  workLinkEnabled: true,
  updateCheckEnabled: true,
  // Cloud backup service base URL (the plugin talks to it for account + encrypted backups).
  cloudBaseUrl: 'https://gw.qinghuan.fun/deskid',
  breakReminderMinutes: 45,
  nightSleepEnabled: true,
  maxChatChars: 80,
  minReplyIntervalMs: 60000,
  maxBundleBytes: 2097152,
});

function intIn(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

export function normalizeConfig(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const staticPeers = Array.isArray(c.staticPeers)
    ? c.staticPeers.filter((x) => typeof x === 'string' && /^\d+\.\d+\.\d+\.\d+:\d+$|^[a-z0-9.-]+:\d+$/i.test(x.trim())).map((x) => x.trim()).slice(0, 32)
    : typeof c.staticPeers === 'string' && c.staticPeers.trim()
      ? c.staticPeers.split(/[\s,;]+/).filter((x) => /^\d+\.\d+\.\d+\.\d+:\d+$|^[a-z0-9.-]+:\d+$/i.test(x))
      : [];
  return {
    enabled: bool(c.enabled, DEFAULT_CONFIG.enabled),
    desktopEnabled: bool(c.desktopEnabled, DEFAULT_CONFIG.desktopEnabled),
    autoDownloadElectron: bool(c.autoDownloadElectron, DEFAULT_CONFIG.autoDownloadElectron),
    discoveryEnabled: bool(c.discoveryEnabled, DEFAULT_CONFIG.discoveryEnabled),
    // `pairingPort` is accepted as a legacy alias from earlier configs.
    discoveryPort: intIn(c.discoveryPort ?? c.pairingPort, DEFAULT_CONFIG.discoveryPort, 1024, 65535),
    // Fixed LAN migration port (0 = OS-assigned). Set a fixed port for cross-segment staticPeers.
    lanPort: c.lanPort === undefined || c.lanPort === null || c.lanPort === 0
      ? 0
      : intIn(c.lanPort, 0, 1024, 65535),
    discoveryIntervalMs: intIn(c.discoveryIntervalMs, DEFAULT_CONFIG.discoveryIntervalMs, 2000, 60000),
    probeIntervalMs: intIn(c.probeIntervalMs, DEFAULT_CONFIG.probeIntervalMs, 5000, 300000),
    peerTtlMs: intIn(c.peerTtlMs, DEFAULT_CONFIG.peerTtlMs, 15000, 600000),
    tailnetImport: bool(c.tailnetImport, DEFAULT_CONFIG.tailnetImport),
    chatEnabled: bool(c.chatEnabled, DEFAULT_CONFIG.chatEnabled),
    autoReply: bool(c.autoReply, DEFAULT_CONFIG.autoReply),
    // Cross-segment / VPN unicast peers: e.g. ["10.168.1.65:43819"].
    // Discovery still uses ECDH + signed hello; no pairing code is needed.
    staticPeers,
    workLinkEnabled: bool(c.workLinkEnabled, DEFAULT_CONFIG.workLinkEnabled),
    // Startup update check against the repository's package.json (see lib/updates.js).
    updateCheckEnabled: bool(c.updateCheckEnabled, DEFAULT_CONFIG.updateCheckEnabled),
    cloudBaseUrl: typeof c.cloudBaseUrl === 'string' && c.cloudBaseUrl.trim() ? c.cloudBaseUrl.trim().replace(/\/+$/, '') : DEFAULT_CONFIG.cloudBaseUrl,
    breakReminderMinutes: intIn(c.breakReminderMinutes, DEFAULT_CONFIG.breakReminderMinutes, 0, 480),
    nightSleepEnabled: bool(c.nightSleepEnabled, DEFAULT_CONFIG.nightSleepEnabled),
    maxChatChars: intIn(c.maxChatChars, DEFAULT_CONFIG.maxChatChars, 10, 200),
    minReplyIntervalMs: intIn(c.minReplyIntervalMs, DEFAULT_CONFIG.minReplyIntervalMs, 0, 3600000),
    maxBundleBytes: intIn(c.maxBundleBytes, DEFAULT_CONFIG.maxBundleBytes, 65536, 16777216),
  };
}
