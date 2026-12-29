/** Automatic LAN discovery: tiny UDP beacons + unicast signed heartbeats. No pairing codes. */

import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PROTOCOL_VERSION, randomNonce, signMessage, verifyMessage } from './crypto.js';
import { derivePeerKey } from './kx.js';

const execFileAsync = promisify(execFile);
const SKIP_BROADCAST_IFACE = /^(lo|docker|veth|br-|virbr|vmnet|VirtualBox|utun)/i;
const ADDRESS_RE = /^(?:\d+\.\d+\.\d+\.\d+|[a-z0-9.-]+):\d+$/i;

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, part) => ((acc << 8) + (Number(part) & 0xff)) >>> 0, 0) >>> 0;
}

function intToIpv4(n) {
  return [24, 16, 8, 0].map((shift) => (n >>> shift) & 0xff).join('.');
}

/** Addresses a discovery beacon is sent to: limited broadcast + each LAN's directed broadcast. */
export function broadcastTargets() {
  const out = new Set(['255.255.255.255']);
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (!list || SKIP_BROADCAST_IFACE.test(name)) continue;
    for (const item of list) {
      if (item.family !== 'IPv4' || item.internal || !item.netmask) continue;
      try {
        const address = ipv4ToInt(item.address);
        const mask = ipv4ToInt(item.netmask);
        const broadcast = (address | (~mask >>> 0)) >>> 0;
        if (broadcast !== address) out.add(intToIpv4(broadcast));
      } catch {
        /* ignore malformed interface data */
      }
    }
  }
  return [...out];
}

export function lanAddresses({ includeTailscale = true } = {}) {
  const out = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (!list) continue;
    if (/^(lo|docker|veth|br-|virbr|vmnet|VirtualBox)/i.test(name) && !(includeTailscale && /^utun/i.test(name))) continue;
    for (const item of list) {
      if (item.family !== 'IPv4' || item.internal) continue;
      if (item.address === '127.0.0.1' || item.address.startsWith('169.254.')) continue;
      if (!out.some((x) => x.address === item.address)) out.push({ name, address: item.address });
    }
  }
  return out;
}

export function createDiscovery({ identity, config, getHttpPort, localVersion = '', log = () => {} }) {
  let socket = null;
  let discoveryTimer = null;
  let probeTimer = null;
  let tailnetTimer = null;
  let stopped = false;
  let probing = false;

  const localPetCount = () => identity.availableLocalPets().length;
  const policy = () => ({
    allowIncoming: identity.state.allowIncoming !== false,
    allowOutgoing: identity.state.allowOutgoing !== false,
    dndEnabled: identity.state.dndEnabled === true,
    chatMaxRounds: Number(identity.state.chatMaxRounds) || 6,
    // The machine's own kid name, so neighbors can address/announce it.
    kidName: String(identity.state.localPets?.[0]?.name || '').slice(0, 24),
    // A household that has not adopted a kid yet cannot be visited; advertised so
    // neighbors grey it out instead of failing the visit.
    hasKid: identity.state.adopted !== false,
  });

  /** Build a signed protocol message with the pairwise HMAC key. */
  function signedBase(extra = {}, key = identity.state.sharedKey) {
    const port = getHttpPort();
    return signMessage({
      t: 'hello',
      v: PROTOCOL_VERSION,
      plugin: 'dsh-desk-kid',
      pluginVersion: localVersion || '0.2.0',
      appVersion: localVersion || '',
      instanceId: identity.state.instanceId,
      deviceName: identity.state.deviceName,
      platform: identity.state.platform,
      httpPort: port,
      addresses: port ? lanAddresses().map((a) => `${a.address}:${port}`) : [],
      keyId: identity.state.keyId,
      kxPub: identity.state.kxPub,
      away: Object.keys(identity.state.outgoingVisits || {}).length > 0,
      ...policy(),
      pets: localPetCount(),
      ts: Date.now(),
      nonce: randomNonce(),
      ...extra,
    }, key);
  }

  /** Unsigned, tiny UDP announcement. Integrity is established by the following ECDH-signed hello. */
  function makeBeacon() {
    const port = getHttpPort();
    return {
      t: 'beacon',
      v: 2,
      plugin: 'dsh-desk-kid',
      instanceId: identity.state.instanceId,
      deviceName: identity.state.deviceName,
      platform: identity.state.platform,
      httpPort: port,
      addresses: port ? lanAddresses().map((a) => `${a.address}:${port}`) : [],
      kxPub: identity.state.kxPub,
      appVersion: localVersion || '',
      ...policy(),
      pets: localPetCount(),
      ts: Date.now(),
    };
  }

  async function postHello(address, key) {
    const msg = signedBase({ t: 'hello' }, key);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(`http://${address}/roam/hello`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(msg),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const body = await res.json();
      if (!body || body.ok === false) return null;
      if (!verifyMessage(body, key, identity.seenNonces).ok) return null;
      return body;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Send a signed hello to an unknown static peer so it can derive the pairwise key via X25519. */
  async function firstContactHello(address) {
    // `intro` is the unverified first-contact bootstrap: it only publishes our
    // X25519 public key. The reply is signed with the derived ECDH key, so we
    // verify the peer before trusting or saving it.
    const msg = signedBase({ t: 'intro' });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(`http://${address}/roam/hello`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(msg),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function probePeer(peer) {
    if (!peer || stopped) return false;
    const key = identity.peerKey(peer.instanceId);
    if (!key) return false;
    const addresses = Array.isArray(peer.addresses) ? peer.addresses : [];
    let answered = null;
    let goodAddress = null;
    for (const address of addresses) {
      answered = await postHello(address, key);
      if (answered) {
        goodAddress = address;
        break;
      }
    }
    if (!answered) return false;
    identity.touchPeer(peer.instanceId, {
      deviceName: answered.deviceName || peer.deviceName,
      away: Boolean(answered.away),
      pets: Array.isArray(answered.pets) ? answered.pets : peer.pets,
      allowIncoming: answered.allowIncoming !== false,
      allowOutgoing: answered.allowOutgoing !== false,
      dndEnabled: answered.dndEnabled === true,
      chatMaxRounds: Number(answered.chatMaxRounds) || peer.chatMaxRounds || 0,
      kidName: String(answered.kidName || peer.kidName || '').slice(0, 24),
      hasKid: typeof answered.hasKid === 'boolean' ? answered.hasKid : peer.hasKid,
      version: String(answered.appVersion || answered.pluginVersion || peer.version || '').slice(0, 24),
      ...(goodAddress ? { lastAddress: goodAddress } : {}),
    });
    return true;
  }

  async function probePeers() {
    // Timer-driven heartbeats: a single failure must never become an unhandled rejection.
    if (probing) return;
    probing = true;
    try {
      // Cross-segment / VPN static peers: first-contact ECDH hello derives the shared key.
      for (const address of config.staticPeers || []) {
        if (stopped) return;
        let learned = false;
        try {
          const body = await firstContactHello(address);
          if (body && body.instanceId && body.kxPub) {
            let key;
            try {
              key = derivePeerKey(identity.state.kxPriv, body.kxPub);
            } catch {
              key = null;
            }
            if (key && verifyMessage(body, key, identity.seenNonces).ok) {
              identity.upsertPeer({
                instanceId: body.instanceId,
                deviceName: body.deviceName,
                platform: body.platform,
                addresses: Array.isArray(body.addresses) ? body.addresses : [address],
                away: Boolean(body.away),
                pets: Array.isArray(body.pets) ? body.pets : undefined,
              }, key, Date.now(), {
                kxPub: body.kxPub,
                allowIncoming: body.allowIncoming,
                allowOutgoing: body.allowOutgoing,
                dndEnabled: body.dndEnabled,
                chatMaxRounds: body.chatMaxRounds,
                kidName: body.kidName,
                hasKid: body.hasKid,
                version: body.appVersion || body.pluginVersion,
              });
              learned = true;
            }
          }
        } catch (error) {
          log('debug', `[dsh-desk-kid] static peer ${address} unreachable: ${error?.message || error}`);
        }
        if (!learned) {
          const known = Object.values(identity.state.peers).find(
            (p) => p.lastAddress === address || (Array.isArray(p.addresses) && p.addresses.includes(address)),
          );
          if (known) await probePeer(known);
        }
      }
      for (const peer of Object.values(identity.state.peers)) {
        if (stopped) return;
        await probePeer(peer);
      }
      if (typeof identity.flushPending === 'function') await identity.flushPending();
    } catch (error) {
      log('warn', `[dsh-desk-kid] heartbeat failed: ${error?.message || error}`);
    } finally {
      probing = false;
    }
  }

  /**
   * Process one received beacon: derive the pairwise key from X25519 keys,
   * remember the sender as a neighbor, then confirm reachability via unicast hello.
   */
  function handleBeacon(buf, rinfo) {
    let msg;
    try {
      msg = JSON.parse(buf.toString('utf8'));
    } catch {
      return false;
    }
    if (!msg || msg.t !== 'beacon' || msg.plugin !== 'dsh-desk-kid' || msg.v !== 2) return false;
    if (typeof msg.instanceId !== 'string' || !msg.instanceId || msg.instanceId.length > 100) return false;
    if (msg.instanceId === identity.state.instanceId) return false;
    const port = Number(msg.httpPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
    if (typeof msg.kxPub !== 'string' || msg.kxPub.length < 20 || msg.kxPub.length > 500) return false;
    const prev = identity.state.peers[msg.instanceId];
    // Trust-on-first-use: the instance id is pinned to its X25519 public key.
    if (prev && prev.kxPub && prev.kxPub !== msg.kxPub) return false;
    let key;
    try {
      key = prev && prev.kxPub === msg.kxPub && prev.key ? prev.key : derivePeerKey(identity.state.kxPriv, msg.kxPub);
    } catch {
      return false;
    }
    const addresses = Array.from(new Set([
      `${rinfo.address}:${port}`,
      ...(Array.isArray(msg.addresses) ? msg.addresses : []),
    ])).filter((a) => typeof a === 'string' && ADDRESS_RE.test(a));
    const peer = identity.upsertPeer({
      instanceId: msg.instanceId,
      deviceName: msg.deviceName,
      platform: msg.platform,
      addresses,
    }, key, Date.now(), {
      discoveredOnly: true,
      kxPub: msg.kxPub,
      allowIncoming: msg.allowIncoming !== false,
      allowOutgoing: msg.allowOutgoing !== false,
      dndEnabled: msg.dndEnabled === true,
      chatMaxRounds: msg.chatMaxRounds,
      kidName: msg.kidName,
      hasKid: msg.hasKid,
      version: msg.appVersion,
    });
    if (!peer) return false;
    void probePeer(peer);
    return true;
  }

  function broadcastBeacon() {
    if (!socket || stopped) return;
    if (!getHttpPort()) return; // HTTP server not ready yet.
    let payload;
    try {
      payload = Buffer.from(JSON.stringify(makeBeacon()));
    } catch {
      return;
    }
    for (const target of broadcastTargets()) {
      try {
        socket.send(payload, config.discoveryPort, target);
      } catch {
        /* ignore single interface failure */
      }
    }
  }

  async function refreshTailnetAddresses() {
    if (!config.tailnetImport) return;
    try {
      const { stdout } = await execFileAsync('tailscale', ['status', '--json'], { timeout: 3000 });
      const status = JSON.parse(stdout);
      const ips = new Map();
      for (const peer of Object.values(status.Peer || {})) {
        if (!peer || !peer.Online || !Array.isArray(peer.TailscaleIPs)) continue;
        const ip = peer.TailscaleIPs.find((x) => /^100\./.test(x));
        const dns = String(peer.DNSName || '').replace(/\.$/, '');
        if (ip) ips.set(String(peer.HostName || dns), ip);
      }
      for (const peer of Object.values(identity.state.peers)) {
        if (ips.has(peer.deviceName)) {
          const ip = ips.get(peer.deviceName);
          const port = peer.addresses?.[0]?.split(':').pop() || getHttpPort();
          const entry = `${ip}:${port}`;
          if (!peer.addresses.includes(entry)) {
            peer.addresses.unshift(entry);
            identity.save();
          }
        }
      }
    } catch {
      /* Tailscale not installed or not running: ignore. */
    }
  }

  function start() {
    if (!config.discoveryEnabled || stopped) return;
    try {
      socket = createSocket({ type: 'udp4', reuseAddr: true });
      socket.on('message', (buf, rinfo) => {
        try {
          handleBeacon(buf, rinfo);
        } catch (error) {
          log('warn', `[dsh-desk-kid] discovery packet failed: ${error?.message || error}`);
        }
      });
      socket.on('error', (error) => {
        log('warn', `[dsh-desk-kid] discovery socket error: ${error?.message || error}`);
      });
      socket.bind(config.discoveryPort, '0.0.0.0', () => {
        try {
          socket?.setBroadcast(true);
        } catch {
          /* ignore */
        }
        broadcastBeacon();
      });
      discoveryTimer = setInterval(broadcastBeacon, config.discoveryIntervalMs);
      discoveryTimer.unref?.();
    } catch (error) {
      log('warn', `[dsh-desk-kid] discovery bind failed: ${error?.message || error}`);
      socket = null;
    }
    probeTimer = setInterval(() => { void probePeers(); }, config.probeIntervalMs);
    probeTimer.unref?.();
    tailnetTimer = setInterval(() => { void refreshTailnetAddresses(); }, 30000);
    tailnetTimer.unref?.();
    void probePeers();
    void refreshTailnetAddresses();
  }

  function stop() {
    stopped = true;
    for (const timer of [discoveryTimer, probeTimer, tailnetTimer]) if (timer) clearInterval(timer);
    discoveryTimer = null;
    probeTimer = null;
    tailnetTimer = null;
    if (socket) {
      try {
        socket.close();
      } catch {
        /* ignore */
      }
      socket = null;
    }
  }

  return {
    start,
    stop,
    signedBase,
    makeBeacon,
    handleBeacon,
    probePeer,
    probePeers,
    appVersion: () => localVersion,
    getPort: () => (socket ? (() => { try { return socket.address().port; } catch { return 0; } })() : 0),
  };
}
