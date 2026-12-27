/** Minimal pet roaming transactions: snapshot local pets, host guests, recall. */

import { randomUUID } from 'node:crypto';
import { isValidPetId } from './pet-id.js';
import { publicPet } from './identity.js';

export function guestIdOf(sourceInstanceId, petId) {
  return `guest-${String(sourceInstanceId).slice(0, 8)}-${petId}`;
}

export function createTransfer({ identity, config, log = () => {} }) {
  let writeChain = Promise.resolve();

  function withWriteLock(fn) {
    const next = writeChain.then(fn, fn);
    writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** What travels with a pet: its small profile plus the most recent postcards. */
  async function snapshot(petIds) {
    const available = identity.availableLocalPets();
    const unique = [...new Set(Array.isArray(petIds) ? petIds : [])];
    const pets = unique.map((id) => available.find((p) => p.id === id)).filter(Boolean);
    if (!pets.length) throw new Error('no matching pets to migrate');
    return {
      migrationId: randomUUID(),
      createdAt: Date.now(),
      from: {
        instanceId: identity.state.instanceId,
        deviceName: identity.state.deviceName,
        platform: identity.state.platform,
      },
      petIds: pets.map((p) => p.id),
      pets,
      postcards: identity.state.travelLog.slice(0, 5),
    };
  }

  async function commitBundle(bundle) {
    return withWriteLock(async () => {
      if (!bundle || !Array.isArray(bundle.pets) || !bundle.pets.length) {
        throw new Error('empty migration bundle');
      }
      if (JSON.stringify(bundle).length > config.maxBundleBytes) {
        throw new Error('migration bundle too large');
      }
      if (bundle.pets.length > 8) throw new Error('too many pets in bundle');
      if ((identity.state.guests?.length || 0) + bundle.pets.length > 6) throw new Error('living room is full');
      const sourceId = String(bundle.from?.instanceId || 'unknown').slice(0, 64);
      const sourceName = String(bundle.from?.deviceName || '邻居').slice(0, 64);
      // If the receiver renamed this neighbor, use that nickname verbatim for
      // the visiting pet; otherwise fall back to "<machine name>的<pet name>".
      const customAlias = String(identity.state.peers?.[sourceId]?.alias || '').trim().slice(0, 32);
      const sourceAlias = customAlias || sourceName;
      const guests = [];
      for (let i = 0; i < bundle.pets.length; i++) {
        const raw = publicPet(bundle.pets[i]);
        if (!raw || !isValidPetId(raw.id)) throw new Error('invalid pet in bundle');
        const newId = guestIdOf(sourceId, raw.id);
        if (!isValidPetId(newId)) throw new Error('invalid guest id');
        if ([...identity.state.guests, ...identity.state.localPets].some((p) => p.id === newId)) {
          throw new Error('guest id conflict');
        }
        // Include the source machine's display name so two pets both named "大肥鱼"
        // are never confused on the host machine.
        guests.push({
          ...raw,
          id: newId,
          originalId: raw.id,
          originalName: raw.name,
          name: customAlias || `${sourceName}的${raw.name}`.slice(0, 40),
          fromInstanceId: sourceId,
          fromName: sourceName,
        });
      }

      // Single in-memory mutation + atomic save: either every guest is recorded or none is.
      identity.state.guests.push(...guests);
      if (!identity.state.incomingVisits?.visits) identity.state.incomingVisits = { visits: {} };
      const visit = {
        migrationId: bundle.migrationId,
        sourceInstanceId: sourceId,
        sourceName,
        guestIds: guests.map((g) => g.id),
        petIds: guests.map((g) => g.originalId || g.id),
        startedAt: Date.now(),
      };
      identity.state.incomingVisits.visits[bundle.migrationId] = visit;
      identity.refreshIncomingVisits();
      identity.state.travelLog.unshift({
        kind: 'visit',
        from: sourceName,
        fromInstance: sourceId,
        to: identity.state.deviceName,
        pets: bundle.petIds,
        note: `${guests.length} 只桌宠来串门了`,
        migrationId: bundle.migrationId,
        at: Date.now(),
      });
      identity.state.travelLog = identity.state.travelLog.slice(0, 200);
      identity.save();
      identity.bumpFriendship(sourceId, { score: 2, visits: 1 });

      for (const guest of guests) {
        identity.pushBubble({
          petId: guest.id,
          kind: 'greet',
          text: `从 ${sourceAlias} 来啦，我是${guest.originalName}～`,
          durationMs: 9000,
        });
      }
      log('info', `[dsh-desk-kid] accepted visit ${bundle.migrationId} from ${sourceName}: ${guests.map((g) => g.id).join(', ')}`);
      return { ok: true, migrationId: bundle.migrationId, guestIds: guests.map((g) => g.id) };
    });
  }

  async function endVisit({ sourceInstanceId, migrationId, homecoming = false }) {
    return withWriteLock(async () => {
      const visits = identity.state.incomingVisits?.visits || {};
      let targetId = null;
      if (migrationId && visits[migrationId]) {
        if (sourceInstanceId && visits[migrationId].sourceInstanceId !== sourceInstanceId) return { ok: false, reason: 'source-mismatch' };
        targetId = migrationId;
      } else {
        const match = Object.values(visits).find((v) => !sourceInstanceId || v.sourceInstanceId === sourceInstanceId);
        if (match) targetId = match.migrationId;
      }
      if (!targetId) return { ok: false, reason: 'no-active-visit' };
      const visit = visits[targetId];
      delete visits[targetId];
      identity.removeGuests(visit.guestIds || []);
      identity.refreshIncomingVisits();
      identity.state.travelLog.unshift({
        kind: 'farewell',
        from: visit.sourceName,
        pets: visit.guestIds || [],
        note: `${visit.sourceName} 的 ${visit.guestIds?.length || 0} 只桌宠回家了`,
        migrationId: visit.migrationId,
        at: Date.now(),
      });
      identity.state.travelLog = identity.state.travelLog.slice(0, 200);
      identity.save();
      log('info', `[dsh-desk-kid] visit ended: ${visit.migrationId}`);
      return { ok: true, migrationId: visit.migrationId, homecoming };
    });
  }

  return { snapshot, commitBundle, endVisit, withWriteLock };
}
