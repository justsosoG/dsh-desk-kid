'use strict';
(function () {
  const bridge = window.petDesktop;
  if (!bridge) return;

  const petEl = document.getElementById('pet');
  const videoEls = [document.getElementById('videoA'), document.getElementById('videoB')];
  const bubbleEl = document.getElementById('bubble');
  const nameEl = document.getElementById('petName');
  const guestEl = document.getElementById('guestBadge');

  const ANIM = {
    idle: '待机呼吸休闲.webm',
    wave: '点击回应-元气挥手.webm',
    happy: '点击回应-开心跃动.webm',
    drag: '被鼠标拖拽悬空反馈.webm',
    walk: '轻快摇摆舞.webm',
    sleep: '睡觉-循环.webm',
    sleepStart: '睡觉-开始.webm',
    sleepEnd: '睡觉-起来.webm',
    gameLose: '玩游戏气急败坏.webm',
  };
  const WORK_ANIMS = {
    thinking: '工作状态-思考冒泡.webm',
    working: '工作状态-忙碌点按.webm',
    result: '工作状态-清点归档.webm',
    waiting: '工作状态-原地踱步张望.webm',
    success: '工作状态-雀跃庆祝.webm',
    error: '工作状态-垂头叹气冒汗.webm',
  };
  const ACTION_MS = 10050; // original webm clips are ~10.04s


  let videoBase = '';
  // One directory per character pack (see lib/characters.js); the kid's own `species`
  // picks which one its clips come from.
  let videoBases = {};
  let manifest = null;
  let currentAnim = '';
  let currentBase = '';
  let pet = null;
  let bubble = null;
  let bubbleVisible = false;
  let bubbleTimer = null;
  let notice = null;
  let noticeTimer = null;
  let clicked = false;
  let clickedAnim = null;
  let clickTimer = null;
  let dragging = null;
  let actionPlaying = null;
  let actionForced = false;
  let actionTimer = null;
  let randomTimer = null;
  let randomScheduled = false;
  let lastHitsKey = '';
  let activeVideo = 0;
  let animToken = 0;
  let petSize = 462;
  let walking = false;
  // Stage geometry, sent by the main process (see LAYOUT in main.cjs): the window has a
  // dedicated bubble strip above the kid, so hit boxes and the bubble fit use charY.
  let layout = { w: 462, h: 560, head: 180, charX: 150, charY: 318, charW: 162, charH: 204 };

  // Host-provided state flags
  let workState = 'idle';
  let workLinkEnabled = true;
  let dndEnabled = false;
  let nightSleepEnabled = true;
  let wasNight = false;
  let breakReminderMinutes = 45;
  let reminderTimer = null;

  function isNight() {
    const hour = new Date().getHours();
    return hour >= 23 || hour < 7;
  }
  function sleepingNow() {
    return nightSleepEnabled && isNight();
  }

  function setAnim(name) {
    const base = videoBases[(pet && pet.species) || 'whale'] || videoBase;
    if (!name || !base) return;
    // Same clip but a different pack (the parent swapped the kid's look) still has to
    // reload, otherwise the old artwork would stay on screen.
    if (currentAnim === name && base === currentBase) return;
    currentAnim = name;
    currentBase = base;
    // Double-buffered <video>: load the next clip on the hidden player, then
    // cross-fade (opacity .18s) once it has a frame — the old frame never blanks.
    const nextIndex = activeVideo === 0 ? 1 : 0;
    const next = videoEls[nextIndex];
    const prev = videoEls[activeVideo];
    const token = ++animToken;
    next.src = base + '/' + encodeURIComponent(name);
    try { next.load(); } catch { /* ignore */ }
    const reveal = () => {
      if (token !== animToken) return;
      try { next.currentTime = 0; } catch { /* ignore */ }
      next.classList.add('is-active');
      prev.classList.remove('is-active');
      activeVideo = nextIndex;
      const play = next.play();
      if (play && typeof play.catch === 'function') play.catch(() => { /* ignore */ });
      setTimeout(() => {
        if (token !== animToken) return;
        try { if (!prev.classList.contains('is-active')) prev.pause(); } catch { /* ignore */ }
      }, 240);
    };
    if (next.readyState >= 2) {
      reveal();
    } else {
      const onReady = () => {
        next.removeEventListener('loadeddata', onReady);
        next.removeEventListener('error', onError);
        reveal();
      };
      const onError = () => {
        next.removeEventListener('loadeddata', onReady);
        next.removeEventListener('error', onError);
      };
      next.addEventListener('loadeddata', onReady);
      next.addEventListener('error', onError);
    }
  }

  function workAnim() {
    // Only our own kid mirrors DSH work states; visiting guests never do.
    if (!workLinkEnabled || dndEnabled || (pet && pet.guest)) return null;
    return WORK_ANIMS[workState] || null;
  }

  function updateAnim() {
    if (!pet) return;
    let anim = ANIM.idle;
    if (dragging && dragging.moved) anim = ANIM.drag;
    else if (clicked && clickedAnim) anim = clickedAnim;
    else if (actionPlaying && actionForced) anim = actionPlaying;
    else if (workAnim()) anim = workAnim();
    else if (notice) anim = ANIM.wave;
    else if (bubbleVisible && bubble) {
      const k = bubble.kind;
      if (k === 'reply' || k === 'game-win') anim = ANIM.happy;
      else if (k === 'game-lose') anim = ANIM.gameLose;
      else anim = ANIM.wave;
    } else if (actionPlaying) anim = actionPlaying;
    else if (walking) anim = ANIM.walk;
    else if (sleepingNow()) anim = ANIM.sleep;
    setAnim(anim);
  }

  /** Counter-scale factor for the speech bubble: never shrink, enlarge small pets only. */
  function bubbleScale(size) {
    const s = Math.max(0.01, (Number(size) || 462) / 462);
    return Math.min(1.4, Math.max(1, 1 / s));
  }

  // Bubble sits just above the kid's head (in #pet's unscaled stage units) instead of
  // being pinned to the top of the window. The gap and top margin stay small on screen
  // at every pet size; a tall bubble is scaled down enough to fit above the head.
  const BUBBLE_GAP = 10; // stage px between the bubble bottom and the kid's visual top
  const BUBBLE_TOP_MARGIN = 6; // stage px kept free below the top window edge

  /**
   * Measure the bubble's actual height, shrink it only when it would not fit in the
   * strip above the kid's head, then anchor its bottom edge `BUBBLE_GAP` above the kid.
   * The bubble lives in #pet's scaled coordinate space, so on-screen its height is
   * offsetHeight * (petSize/462) * --bs while the strip is charY * (petSize/462);
   * cancelling the pet scale, fitting means offsetHeight * --bs <= charY - gap - margin.
   * Short bubbles therefore sit right above the head (no huge empty gap) and tall ones
   * never get clipped by the top of the window or covered by the kid.
   */
  function applyBubbleScale() {
    const base = bubbleScale(petSize);
    const gap = BUBBLE_GAP;
    const topMargin = BUBBLE_TOP_MARGIN;
    const room = Math.max(40, layout.charY - gap - topMargin);
    let bs = base;
    let h = 0;
    if (bubbleEl.style.display !== 'none') {
      h = bubbleEl.offsetHeight || 0;
      if (h > 0 && h * bs > room) bs = Math.max(0.35, room / h);
    }
    bubbleEl.style.setProperty('--bs', String(bs));
    bubbleEl.dataset.bs = String(bs);
    // `top` is in the unscaled stage coordinate space; the parent #pet applies petSize/462.
    const top = h > 0 ? Math.max(topMargin, layout.charY - gap - h * bs) : topMargin;
    bubbleEl.style.top = top + 'px';
    bubbleEl.dataset.gap = String(gap);
    bubbleEl.dataset.top = String(Math.round(top));
  }

  function applyPetSize(size) {
    const next = Math.min(720, Math.max(260, Number(size) || 462));
    if (next === petSize) return;
    petSize = next;
    petEl.style.transform = 'scale(' + (petSize / 462) + ')';
    applyBubbleScale();
    lastHitsKey = '';
  }

  function showNotice(text, ms) {
    if (!text) return;
    notice = { text: String(text) };
    bubbleEl.textContent = notice.text;
    bubbleEl.style.display = 'block';
    applyBubbleScale();
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice = null;
      noticeTimer = null;
      if (bubbleVisible && bubble) {
        bubbleEl.textContent = bubble.text;
        bubbleEl.style.display = 'block';
        applyBubbleScale();
      } else {
        bubbleEl.style.display = 'none';
      }
      updateAnim();
    }, typeof ms === 'number' ? ms : 6000);
    updateAnim();
  }

  function weightedPickAction() {
    if (!manifest || !Array.isArray(manifest.categories) || manifest.categories.length === 0) return null;
    const cats = manifest.categories.filter((c) => c && Array.isArray(c.actions) && c.actions.length);
    if (!cats.length) return null;
    const total = cats.reduce((sum, c) => sum + (Number(c.weight) || 10), 0);
    let roll = Math.random() * total;
    for (const c of cats) {
      roll -= Number(c.weight) || 10;
      if (roll <= 0) return c.actions[Math.floor(Math.random() * c.actions.length)];
    }
    const last = cats[cats.length - 1];
    return last.actions[Math.floor(Math.random() * last.actions.length)];
  }

  function pickClickResponse() {
    if (manifest && Array.isArray(manifest.clicks) && manifest.clicks.length) {
      return manifest.clicks[Math.floor(Math.random() * manifest.clicks.length)];
    }
    return ANIM.wave;
  }

  function canAutoPlay() {
    return !dragging && !bubbleVisible && !clicked && !actionPlaying && !notice && !workAnim() && !dndEnabled && !sleepingNow();
  }

  function scheduleRandom(delay) {
    if (randomTimer) { clearTimeout(randomTimer); randomTimer = null; }
    const wait = typeof delay === 'number' ? delay : 15000 + Math.random() * 20000; // every 15–35s
    randomTimer = setTimeout(() => {
      randomTimer = null;
      if (!pet) { scheduleRandom(); return; }
      if (canAutoPlay()) {
        playAction('__random__', { force: false });
      } else {
        scheduleRandom(6000 + Math.random() * 5000);
      }
    }, wait);
  }

  function playAction(file, options) {
    if (!file) return;
    let chosen = file;
    if (file === '__random__') {
      chosen = weightedPickAction();
      if (!chosen) return;
    }
    const force = Boolean(options && options.force);
    if (actionTimer) { clearTimeout(actionTimer); actionTimer = null; }
    if (randomTimer) { clearTimeout(randomTimer); randomTimer = null; }
    actionForced = force;
    actionPlaying = chosen;
    if (bridge.logAction) bridge.logAction(chosen);
    updateAnim();
    actionTimer = setTimeout(() => {
      actionTimer = null;
      actionPlaying = null;
      actionForced = false;
      updateAnim();
      scheduleRandom();
    }, ACTION_MS);
  }

  function setupBreakReminder(minutes) {
    if (reminderTimer) { clearInterval(reminderTimer); reminderTimer = null; }
    if (!(minutes > 0)) return;
    reminderTimer = setInterval(() => {
      if (dragging) return;
      playAction('超大伸懒腰.webm', { force: true });
      showNotice(`已经工作 ${minutes} 分钟啦，起来伸个懒腰、喝口水吧～`, 9000);
    }, minutes * 60000);
  }

  function checkDayNight() {
    if (!pet) return;
    const nextNight = nightSleepEnabled && isNight();
    if (nextNight === wasNight) return;
    wasNight = nextNight;
    if (nextNight) {
      playAction(ANIM.sleepStart, { force: true });
      showNotice('夜深啦，我先睡一会儿，晚安～', 7000);
    } else {
      playAction(ANIM.sleepEnd, { force: true });
      showNotice('早安～新的一天开始啦！', 7000);
    }
  }

  function reportHits() {
    // Visible character bbox inside the (possibly scaled) stage + name label; everything
    // else stays click-through (including the bubble strip above the kid).
    const stage = petEl.getBoundingClientRect();
    const rects = [{
      x: stage.left + stage.width * (layout.charX / layout.w),
      y: stage.top + stage.height * (layout.charY / layout.h),
      w: stage.width * (layout.charW / layout.w),
      h: stage.height * (layout.charH / layout.h),
    }];
    const labelRect = document.getElementById('label').getBoundingClientRect();
    if (labelRect.width > 0) rects.push({ x: labelRect.left, y: labelRect.top, w: labelRect.width, h: labelRect.height });
    const key = rects.map((r) => [Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h)].join(',')).join('|');
    if (key === lastHitsKey) return;
    lastHitsKey = key;
    bridge.setHits(rects);
  }

  bridge.onState(function (state) {
    if (!state || !state.pet) return;
    if (state.petSize !== undefined) applyPetSize(state.petSize);
    // Coat colour (lib/skins.js) tints the clip itself.
    petEl.style.setProperty('--skin-filter', state.pet.skinFilter || 'none');
    if (state.layout && typeof state.layout === 'object') {
      layout = { ...layout, ...state.layout };
      lastHitsKey = '';
    }
    if (state.videoBase) videoBase = state.videoBase;
    if (state.videoBases && typeof state.videoBases === 'object') videoBases = state.videoBases;
    if (state.manifest) manifest = state.manifest;
    const prevSpecies = pet && pet.species;
    pet = state.pet;
    // A look swap has to repaint the running clip immediately, not wait for the next one.
    if (pet && pet.species !== prevSpecies) setAnim(currentAnim || ANIM.idle);
    const prevWork = workState;
    workState = typeof state.workState === 'string' ? state.workState : 'idle';
    if (typeof state.workLinkEnabled === 'boolean') workLinkEnabled = state.workLinkEnabled;
    if (typeof state.dndEnabled === 'boolean') dndEnabled = state.dndEnabled;
    if (typeof state.nightSleepEnabled === 'boolean') {
      nightSleepEnabled = state.nightSleepEnabled;
      wasNight = nightSleepEnabled && isNight();
    }
    const mins = Number(state.breakReminderMinutes);
    if (Number.isFinite(mins) && mins !== breakReminderMinutes) {
      breakReminderMinutes = mins;
      setupBreakReminder(mins);
    } else if (!reminderTimer && mins > 0) {
      breakReminderMinutes = mins;
      setupBreakReminder(mins);
    }
    if (prevWork !== workState && workState !== 'idle' && actionPlaying && !actionForced) {
      if (actionTimer) { clearTimeout(actionTimer); actionTimer = null; }
      actionPlaying = null;
    }
    nameEl.textContent = pet.name || '桌宠';
    guestEl.textContent = pet.guest ? '· 来做客' : '';
    const next = state.bubble || null;
    const nextId = next ? next.id : null;
    if (nextId !== (bubble && bubble.id) || (next && !bubbleVisible)) {
      bubble = next;
      if (bubbleTimer) { clearTimeout(bubbleTimer); bubbleTimer = null; }
      if (bubble) {
        if (!notice) {
          bubbleEl.textContent = bubble.text;
          bubbleEl.style.display = 'block';
          applyBubbleScale();
        }
        bubbleVisible = true;
        const ttl = Math.max(600, Math.min(30000, Number(bubble.expiresAt) - Date.now() || 8000));
        bubbleTimer = setTimeout(() => {
          bubbleVisible = false;
          if (!notice) bubbleEl.style.display = 'none';
          bubbleTimer = null;
          updateAnim();
        }, ttl);
      } else {
        bubbleVisible = false;
        if (!notice) bubbleEl.style.display = 'none';
      }
    }
    if (!randomScheduled) {
      randomScheduled = true;
      scheduleRandom();
    }
    updateAnim();
    reportHits();
  });

  bridge.onPlayAction((file) => { playAction(file, { force: true }); });
  bridge.onNotice((text) => showNotice(text, 6000));
  bridge.onForcedAction((payload) => {
    if (!payload) return;
    if (payload.text) showNotice(payload.text, 7000);
    if (payload.file) playAction(payload.file, { force: true });
  });
  bridge.onWalk((payload) => {
    walking = Boolean(payload && payload.walking);
    petEl.classList.toggle('walking', walking);
    updateAnim();
  });

  petEl.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    dragging = {
      moved: false, startX: ev.screenX, startY: ev.screenY,
      clientX: ev.clientX, clientY: ev.clientY, pointerId: ev.pointerId,
    };
    try { petEl.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
  });
  petEl.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    const dx = ev.screenX - dragging.startX;
    const dy = ev.screenY - dragging.startY;
    if (!dragging.moved) {
      // A click only becomes a drag after moving beyond a small threshold; until then keep the current animation.
      if (Math.abs(dx) + Math.abs(dy) <= 4) return;
      dragging.moved = true;
      petEl.classList.add('dragging');
      bridge.dragStart({ dx: dragging.clientX, dy: dragging.clientY });
      updateAnim();
    }
    bridge.dragMove({ screenX: ev.screenX, screenY: ev.screenY });
  });
  function endDrag() {
    if (!dragging) return;
    const wasClick = !dragging.moved;
    const pointerId = dragging.pointerId;
    dragging = null;
    try { petEl.releasePointerCapture(pointerId); } catch { /* ignore */ }
    petEl.classList.remove('dragging');
    if (!wasClick) bridge.dragEnd();
    updateAnim();
    if (wasClick) {
      clicked = true;
      clickedAnim = pickClickResponse();
      updateAnim();
      if (clickTimer) clearTimeout(clickTimer);
      clickTimer = setTimeout(() => { clicked = false; clickedAnim = null; clickTimer = null; updateAnim(); }, ACTION_MS);
    }
  }
  petEl.addEventListener('pointerup', endDrag);
  petEl.addEventListener('pointercancel', endDrag);
  petEl.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    bridge.openActionMenu();
  });

  // Periodically check the 23:00–07:00 night window for sleep/start/wake transitions.
  setInterval(checkDayNight, 30000);
})();
