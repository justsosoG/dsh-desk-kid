/** LAN HTTP server for roam protocol endpoints. */

import { createServer } from 'node:http';
import { randomNonce, signMessage, verifyMessage } from './crypto.js';
import { derivePeerKey } from './kx.js';

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

function readJson(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('payload too large'), { code: 'body-too-large' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(Object.assign(new Error('invalid json'), { code: 'bad-json' }));
      }
    });
    req.on('error', reject);
  });
}

export function createRoamServer({ identity, config, discovery, transfer, chat, getLocalPetIds, localToken = '', localDisplay = null, localVisit = null, localFeed = null, localGift = null, localGame = null, localChat = null, localAppearance = null, localSendHome = null, onVisitAccepted = null, onVisitEnded = null, onSendHome = null, log = () => {} }) {
  let port = 0;
  let server = null;

  function signedReply(payload, key) {
    return signMessage({
      ...payload,
      v: 1,
      instanceId: identity.state.instanceId,
      kxPub: identity.state.kxPub,
      allowIncoming: identity.state.allowIncoming !== false,
      allowOutgoing: identity.state.allowOutgoing !== false,
      dndEnabled: identity.state.dndEnabled === true,
      chatMaxRounds: Number(identity.state.chatMaxRounds) || 6,
      kidName: String(identity.state.localPets?.[0]?.name || '').slice(0, 24),
      hasKid: identity.state.adopted !== false,
      ts: Date.now(),
      nonce: randomNonce(),
    }, key);
  }

  function verifyIncoming(body, fallbackKey = null) {
    const peerId = body?.instanceId || body?.from?.instanceId;
    const key = (peerId && identity.peerKey(peerId)) || fallbackKey || identity.state.sharedKey;
    const check = verifyMessage(body, key, identity.seenNonces);
    if (!check.ok || !peerId || peerId === identity.state.instanceId) return { ok: false, key, check };
    return { ok: true, key, peerId };
  }

  async function handle(req, res) {
    const url = new URL(req.url || '/', 'http://localhost');
    const path = url.pathname;
    // Loopback helper endpoint: read-only display state for the native desktop pet, guarded by a per-launch token.
    if (path === '/local/display') {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, reason: 'method-not-allowed' });
      const token = req.headers?.['x-dsh-desk-kid-token'];
      if (!localToken || typeof token !== 'string' || token !== localToken) {
        return sendJson(res, 401, { ok: false, reason: 'unauthorized' });
      }
      try {
        return sendJson(res, 200, localDisplay ? localDisplay() : { ok: false, reason: 'not-configured' });
      } catch (error) {
        log('warn', `[dsh-desk-kid] local display failed: ${error?.message || error}`);
        return sendJson(res, 500, { ok: false, reason: 'internal-error' });
      }
    }
    // Loopback helper action: the native pet's right-click "出去玩" entry asks the host to start a visit.
    if (path === '/local/roam') {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, reason: 'method-not-allowed' });
      const token = req.headers?.['x-dsh-desk-kid-token'];
      if (!localToken || typeof token !== 'string' || token !== localToken) {
        return sendJson(res, 401, { ok: false, reason: 'unauthorized' });
      }
      let body;
      try {
        body = await readJson(req, 65536);
      } catch (error) {
        return sendJson(res, error.code === 'body-too-large' ? 413 : 400, { ok: false, reason: error.code });
      }
      try {
        const result = typeof localVisit === 'function' ? await localVisit(body) : { ok: false, reason: 'not-configured' };
        return sendJson(res, 200, result || { ok: false, reason: 'internal-error' });
      } catch (error) {
        log('warn', `[dsh-desk-kid] local roam failed: ${error?.message || error}`);
        return sendJson(res, 500, { ok: false, reason: 'internal-error' });
      }
    }
    // Loopback helper actions: feeding, gifts and rock-paper-scissors from the desktop pet's context menu.
    const localActions = { '/local/feed': localFeed, '/local/gift': localGift, '/local/game': localGame, '/local/chat': localChat, '/local/appearance': localAppearance, '/local/send-home': localSendHome };
    if (Object.prototype.hasOwnProperty.call(localActions, path)) {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, reason: 'method-not-allowed' });
      const token = req.headers?.['x-dsh-desk-kid-token'];
      if (!localToken || typeof token !== 'string' || token !== localToken) {
        return sendJson(res, 401, { ok: false, reason: 'unauthorized' });
      }
      let body;
      try {
        body = await readJson(req, 65536);
      } catch (error) {
        return sendJson(res, error.code === 'body-too-large' ? 413 : 400, { ok: false, reason: error.code });
      }
      try {
        const handler = localActions[path];
        const result = typeof handler === 'function' ? await handler(body) : { ok: false, reason: 'not-configured' };
        return sendJson(res, 200, result || { ok: false, reason: 'internal-error' });
      } catch (error) {
        log('warn', `[dsh-desk-kid] ${path} failed: ${error?.message || error}`);
        return sendJson(res, 500, { ok: false, reason: 'internal-error' });
      }
    }
    if (!path.startsWith('/roam/')) return sendJson(res, 404, { ok: false, reason: 'not-found' });
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, reason: 'method-not-allowed' });

    let body;
    try {
      body = await readJson(req, config.maxBundleBytes);
    } catch (error) {
      return sendJson(res, error.code === 'body-too-large' ? 413 : 400, { ok: false, reason: error.code });
    }

    try {
      let auth;
      if (path === '/roam/hello') {
        // First contact needs no pairing: the hello carries the sender's X25519
        // public key and is signed with the pairwise key derived from it.
        const peerId = body?.instanceId;
        const prev = peerId && peerId !== identity.state.instanceId ? identity.state.peers[peerId] : undefined;
        if (body?.t === 'intro' && !prev && typeof body.kxPub === 'string' && body.kxPub) {
          let key;
          try {
            key = derivePeerKey(identity.state.kxPriv, body.kxPub);
          } catch {
            return sendJson(res, 200, { ok: false, reason: 'bad-identity-key' });
          }
          if (body.v !== 1 || typeof body.ts !== 'number' || Math.abs(Date.now() - body.ts) > 30000) {
            return sendJson(res, 200, { ok: false, reason: 'stale-message' });
          }
          if (typeof body.nonce !== 'string' || body.nonce.length < 8) {
            return sendJson(res, 200, { ok: false, reason: 'bad-nonce' });
          }
          identity.seenNonces.add(body.nonce);
          identity.upsertPeer({
            instanceId: peerId,
            deviceName: body.deviceName || peerId,
            platform: body.platform || '',
            addresses: Array.isArray(body.addresses) ? body.addresses : [],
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
          return sendJson(res, 200, signedReply({
            ok: true,
            t: 'hello-ack',
            deviceName: identity.state.deviceName,
            platform: identity.state.platform,
            appVersion: discovery.appVersion ? discovery.appVersion() : '',
            addresses: discovery.signedBase().addresses,
            away: Object.keys(identity.state.outgoingVisits || {}).length > 0,
            pets: [...(identity.state.incomingVisits?.guestIds || []), ...getLocalPetIds()],
          }, key));
        }
        let key = prev?.key;
        if (typeof body.kxPub === 'string' && body.kxPub) {
          if (prev?.kxPub && prev.kxPub !== body.kxPub) {
            return sendJson(res, 200, { ok: false, reason: 'identity-key-changed' });
          }
          try {
            key = derivePeerKey(identity.state.kxPriv, body.kxPub);
          } catch {
            return sendJson(res, 200, { ok: false, reason: 'bad-identity-key' });
          }
        }
        const check = key ? verifyMessage(body, key, identity.seenNonces) : { ok: false, reason: 'unknown-peer' };
        auth = !check.ok || !peerId || peerId === identity.state.instanceId
          ? { ok: false, check }
          : { ok: true, key, peerId };
      } else {
        auth = verifyIncoming(body);
      }
      if (!auth.ok) return sendJson(res, 200, { ok: false, reason: auth.check.reason });
      const peer = identity.state.peers[auth.peerId];

      if (path === '/roam/hello') {
        identity.upsertPeer({
          instanceId: auth.peerId,
          deviceName: body.deviceName || peer?.deviceName || auth.peerId,
          platform: body.platform || peer?.platform || '',
          addresses: Array.isArray(body.addresses) ? body.addresses : peer?.addresses || [],
          away: Boolean(body.away),
          pets: Array.isArray(body.pets) ? body.pets : peer?.pets,
        }, auth.key, Date.now(), {
          kxPub: typeof body.kxPub === 'string' ? body.kxPub : peer?.kxPub,
          allowIncoming: typeof body.allowIncoming === 'boolean' ? body.allowIncoming : peer?.allowIncoming,
          allowOutgoing: typeof body.allowOutgoing === 'boolean' ? body.allowOutgoing : peer?.allowOutgoing,
          dndEnabled: typeof body.dndEnabled === 'boolean' ? body.dndEnabled : peer?.dndEnabled,
          chatMaxRounds: Number.isFinite(Number(body.chatMaxRounds)) ? Number(body.chatMaxRounds) : peer?.chatMaxRounds,
          kidName: String(body.kidName || peer?.kidName || '').slice(0, 24),
          hasKid: typeof body.hasKid === 'boolean' ? body.hasKid : peer?.hasKid,
          version: body.appVersion || body.pluginVersion || peer?.version,
        });
        return sendJson(res, 200, signedReply({
          ok: true,
          t: 'hello-ack',
          deviceName: identity.state.deviceName,
          platform: identity.state.platform,
          appVersion: discovery.appVersion ? discovery.appVersion() : '',
          addresses: discovery.signedBase().addresses,
          away: Object.keys(identity.state.outgoingVisits).length > 0,
          pets: [...(identity.state.incomingVisits?.guestIds || []), ...getLocalPetIds()],
        }, auth.key));
      }

      if (path === '/roam/offer') {
        const allowIncoming = identity.state.allowIncoming !== false;
        const dnd = identity.state.dndEnabled === true;
        const full = (identity.state.guests?.length || 0) >= 6;
        // Nothing to host before the family adopts a kid.
        const noKid = identity.state.adopted === false;
        // The point of a visit is for the kids to meet; if the host's own kid is out
        // (no available local pets home), refuse so the visitor never leaves home.
        const hostAway = ((identity.state.localPets?.length || 0) > 0) && getLocalPetIds().length === 0;
        const accepted = Boolean(peer && allowIncoming && !dnd && !full && !hostAway && !noKid);
        if (!accepted) {
          const reason = noKid ? 'no-kid' : hostAway ? 'host-away' : dnd ? 'dnd' : !allowIncoming ? 'incoming-disabled' : !peer ? 'unknown-peer' : 'full';
          return sendJson(res, 200, { ok: false, reason });
        }
        return sendJson(res, 200, {
          ok: true,
          accepted: true,
          migrationId: body.migrationId,
          petIds: body.petIds,
        });
      }

      if (path === '/roam/transfer') {
        if (identity.state.adopted === false) {
          return sendJson(res, 200, { ok: false, reason: 'no-kid' });
        }
        // Re-check on arrival: the host's kid may have left between offer and transfer.
        if (((identity.state.localPets?.length || 0) > 0) && getLocalPetIds().length === 0) {
          return sendJson(res, 200, { ok: false, reason: 'host-away' });
        }
        const result = await transfer.commitBundle(body.bundle);
        if (result?.ok === true && typeof onVisitAccepted === 'function') {
          try {
            onVisitAccepted({
              migrationId: result.migrationId,
              sourceInstanceId: body.bundle?.from?.instanceId || '',
              sourceName: body.bundle?.from?.deviceName || '',
              petNames: Array.isArray(body.bundle?.pets) ? body.bundle.pets.map((p) => p.name || p.id) : [],
            });
          } catch { /* starting a welcome chat must never fail the visit */ }
        }
        return sendJson(res, 200, { ok: true, ...result });
      }

      // A host may politely ask a neighbour to fetch its own kid back. The visitor runs
      // its normal recall (which posts /roam/recall here), so pet data always travels
      // through the existing, verified transfer path instead of being dropped here.
      if (path === '/roam/send-home') {
        if (typeof onSendHome !== 'function') return sendJson(res, 200, { ok: false, reason: 'not-configured' });
        const result = await onSendHome({
          migrationId: typeof body.migrationId === 'string' ? body.migrationId : '',
          hostInstanceId: auth.peerId,
        });
        return sendJson(res, 200, result || { ok: true });
      }
      if (path === '/roam/recall') {
        const visits = identity.state.incomingVisits?.visits || {};
        const match = (typeof body.migrationId === 'string' && visits[body.migrationId])
          || Object.values(visits).find((v) => v.sourceInstanceId === auth.peerId);
        const guestKid = (identity.state.guests || []).find((g) => g.fromInstanceId === auth.peerId);
        const result = await transfer.endVisit({
          sourceInstanceId: auth.peerId,
          migrationId: typeof body.migrationId === 'string' ? body.migrationId : undefined,
          homecoming: true,
        });
        if (result?.ok === true && typeof onVisitEnded === 'function') {
          try {
            onVisitEnded({
              sourceInstanceId: auth.peerId,
              migrationId: result.migrationId,
              sourceName: match?.sourceName || '',
              guestKidName: guestKid?.name || '',
            });
          } catch { /* memory bookkeeping must not fail the recall */ }
        }
        return sendJson(res, 200, result);
      }

      if (path === '/roam/talk') {
        const result = await chat.receive(body, auth.key, { alreadyVerified: true });
        return sendJson(res, 200, result);
      }

      return sendJson(res, 404, { ok: false, reason: 'not-found' });
    } catch (error) {
      log('warn', `[dsh-desk-kid] ${path} failed: ${error?.message || error}`);
      return sendJson(res, 200, { ok: false, reason: 'internal-error', message: 'roam request failed' });
    }
  }

  async function start() {
    server = createServer((req, res) => {
      void handle(req, res);
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.lanPort || 0, '0.0.0.0', resolve);
    });
    port = server.address()?.port || 0;
    log('info', `[dsh-desk-kid] LAN server listening on 0.0.0.0:${port}`);
    return port;
  }

  async function stop() {
    if (!server) return;
    await new Promise((resolve) => server.close(() => resolve()));
    server = null;
    port = 0;
  }

  return { start, stop, getPort: () => port, handle };
}
