/**
 * dsh-desk-kid - browser half (standalone, no dsh-pet runtime).
 * 1) A draggable floating pet overlay (one built-in pet + visiting guests).
 * 2) A "桌宠串门" settings section: local name, two consent switches,
 *    automatically discovered neighbors, rename, pick one to visit, recall.
 * All data comes from the host's /dsh-desk-kid endpoints.
 */
window.__ModuleLoader__.load({
  id: 'dsh-desk-kid',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;

    const API = '/dsh-desk-kid';
    const FONT = 'inherit';
    const POSITIONS_KEY = 'dsh-desk-kid:positions:v2';
    // Smaller in-page fallback base; scaled by the same petSize setting as the
    // native desktop window (462 = original dsh-pet width, fallback is 300px).
    const PET_BASE_W = 300;
    const overlayDims = (size) => {
      const w = Math.round(PET_BASE_W * ((Number(size) || 462) / 462));
      const h = Math.round((w * 9) / 16);
      return { w, h, boxW: w, boxH: h + 24 + 4 };
    };
    const ASSET_URL = API + '/asset/';
    const INVITE_URL = 'https://github.com/justsosoG/dsh-desk-kid';
    // Copied to the clipboard when the family has no neighbour yet ("去邀请邻居").
    // Keep it short and self-contained enough to paste straight into a chat.
    const INVITE_TEXT = [
      '「谁家小孩」——在 DeepSeek Harness 里养一个会串门的小孩。',
      '安装方法（约 1 分钟）：',
      '1. 打开 DSH → 左侧「插件」页（或「设置 → 插件管理」）',
      '2. 点「添加插件」，包名或地址填：' + INVITE_URL,
      '3. 确认安装并启用，刷新页面/重开会话',
      '装好后点侧栏的「🍼 领养孩子」，我们两家的娃就能互相串门啦～',
      '（同一 Wi-Fi / 局域网会自动发现，不用配对码）',
    ].join('\n');
    const ANIM = {
      idle: 'pet-idle.webm',
      wave: 'pet-wave.webm',
      happy: 'pet-happy.webm',
      drag: 'pet-drag.webm',
      walk: '轻快摇摆舞.webm',
    };
    // Web-fallback right-click menu data (same catalogues as the native helper menu).
    const FOOD_MENU = [['fish', '小鱼干'], ['rice', '白米饭'], ['hotpot', '火锅'], ['crab', '大闸蟹'], ['icecream', '冰淇淋'], ['candied', '糖葫芦'], ['watermelon', '西瓜'], ['noodles', '长寿面']];
    const GIFT_MENU = [['tea', '奶茶'], ['fish', '小鱼干'], ['flower', '小红花'], ['grill', '烤鱼'], ['cheer', '夸夸']];
    const GAME_MENU = [['rock', '石头 ✊'], ['scissors', '剪刀 ✌️'], ['paper', '布 ✋']];
    const SIZE_MENU = [['小 320px', 320], ['中 462px', 462], ['大 560px', 560], ['超大 680px', 680]];
    const MENU_REASON = {
      'outgoing-disabled': '你关闭了「允许到别人家串门」',
      'incoming-disabled': '对方现在不接待访客',
      'host-away': 'TA 家的孩子不在家，去也碰不上，先不去啦',
      'guests-home': '家里有客人，得先陪客人玩，等 TA 回家再出门',
      dnd: '勿扰模式中',
      busy: '对方正在接待其他访客',
      full: '对方客厅已经坐满啦',
      unreachable: '连不上对方，可能离线或不在同一网络',
      'no-pets': '本机桌宠正在串门中',
      'no-address': '不知道对方地址，等下次心跳再试',
      'unknown-peer': '邻居信息已过期，请稍后再试',
      'bad-food': '没有这种食物',
      'bad-gift': '没有这种礼物',
    };

    async function api(path, method = 'GET', body) {
      const init = { method, headers: {}, credentials: 'same-origin' };
      if (body !== undefined) {
        init.headers['content-type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
      const res = await fetch(API + path, init);
      const text = await res.text();
      let json;
      try { json = text ? JSON.parse(text) : null; } catch { json = null; }
      if (!res.ok || !json || json.ok === false) {
        const err = new Error((json && (json.message || json.reason)) || ('HTTP ' + res.status));
        err.code = json && json.reason;
        throw err;
      }
      return json;
    }

    const S = {
      root: { display: 'flex', flexDirection: 'column', gap: '16px', padding: '4px 0 24px', color: 'inherit', fontSize: '14px', lineHeight: 1.55 },
      header: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' },
      title: { fontSize: '16px', fontWeight: 600, margin: 0 },
      subTitle: { fontWeight: 600, fontSize: '15px' },
      muted: { opacity: 0.68, fontSize: '12.5px' },
      card: { border: '1px solid var(--dsw-alias-border-primary, rgba(128,128,128,.28))', borderRadius: '12px', padding: '14px 16px', background: 'var(--dsw-alias-bg-secondary, rgba(128,128,128,.06))', display: 'flex', flexDirection: 'column', gap: '10px' },
      row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' },
      nameRow: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      actions: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' },
      name: { fontWeight: 600, fontSize: '15px' },
      badgeOn: { fontSize: '12px', padding: '1px 8px', borderRadius: '999px', background: 'rgba(46,158,79,.16)', color: '#1f8f4a' },
      badgeOff: { fontSize: '12px', padding: '1px 8px', borderRadius: '999px', background: 'rgba(128,128,128,.18)', opacity: 0.8 },
      badgeWarn: { fontSize: '12px', padding: '1px 8px', borderRadius: '999px', background: 'rgba(232,149,47,.16)', color: '#b26a12' },
      badgeGo: { fontSize: '12px', padding: '1px 8px', borderRadius: '999px', background: 'rgba(47,111,235,.14)', color: '#2f6feb' },
      btn: { font: FONT, fontSize: '13px', padding: '6px 12px', borderRadius: '8px', border: '1px solid var(--dsw-alias-border-primary, rgba(128,128,128,.35))', background: 'transparent', color: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap' },
      btnPrimary: { font: FONT, fontSize: '13px', padding: '6px 12px', borderRadius: '8px', border: '1px solid transparent', background: '#2f6feb', color: '#fff', cursor: 'pointer', whiteSpace: 'nowrap' },
      btnDisabled: { opacity: 0.45, cursor: 'not-allowed' },
      input: { font: FONT, fontSize: '13px', padding: '6px 10px', borderRadius: '8px', border: '1px solid var(--dsw-alias-border-primary, rgba(128,128,128,.35))', background: 'var(--dsw-alias-bg-primary, transparent)', color: 'inherit', minWidth: '140px' },
      ok: { color: '#1f8f4a', fontSize: '13px' },
      err: { color: '#d94f3d', fontSize: '13px' },
    };

    // ------------------------------------------------------------------ overlay

    const OVERLAY_CSS = [
      '@keyframes dpr-pop{0%{transform:translateY(8px) scale(.9);opacity:0}100%{transform:translateY(0) scale(1);opacity:1}}',
      '.dpr-video{width:100%;height:100%;object-fit:contain;display:block;pointer-events:none;background:transparent}',
      '.dpr-wmenu-backdrop{position:fixed;inset:0;z-index:1101;background:transparent}',
      '.dpr-wmenu{position:fixed;z-index:1102;min-width:188px;max-width:290px;max-height:calc(100vh - 16px);overflow-y:auto;padding:5px;border-radius:10px;border:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.16));background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1c1c1e);box-shadow:0 12px 32px rgba(0,0,0,.22);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB",sans-serif;font-size:13px;line-height:1.35;user-select:none;-webkit-user-select:none}',
      '.dpr-wmenu-head{display:flex;align-items:center;gap:8px;padding:5px 8px 6px;margin-bottom:3px;border-bottom:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));color:var(--dsw-alias-label-secondary,#666);font-size:12px}',
      '.dpr-wmenu-back{border:none;background:none;padding:0;color:var(--dsw-alias-label-secondary,#666);font:inherit;cursor:pointer;white-space:nowrap}',
      '.dpr-wmenu-back:hover{color:var(--dsw-alias-label-primary,#111)}',
      '.dpr-wmenu-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dpr-wmenu-item{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;box-sizing:border-box;padding:6px 9px;border:none;border-radius:7px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;white-space:nowrap}',
      '.dpr-wmenu-item:hover:not(:disabled){background:var(--dsw-alias-button-floating-hover,#eef0f3)}',
      '.dpr-wmenu-item:disabled{opacity:.45;cursor:not-allowed}',
      '.dpr-wmenu-label{min-width:0;overflow:hidden;text-overflow:ellipsis}',
      '.dpr-wmenu-arrow{flex:none;color:var(--dsw-alias-label-tertiary,#888);font-size:12px}',
      '.dpr-wmenu-sep{height:1px;margin:4px 6px;background:var(--dsw-alias-border-l1,rgba(0,0,0,.08))}',
      '.dpr-runtime-pill{position:fixed;left:24px;bottom:24px;z-index:990;font-size:12px;color:#fff;background:rgba(20,34,46,.62);padding:4px 10px;border-radius:999px;pointer-events:none;user-select:none;animation:dpr-pop .25s ease-out}',
    ].join('\n');

    /**
     * Original dsh-pet WebM uses VP9 alpha with a (0,0,0,1/255) background.
     * iPadOS / Safari decodes VP9-alpha as opaque black, so draw frames to a
     * canvas and key out the near-black background — transparent on every browser.
     */
    function PetCanvas(props) {
      const videoRef = useRef(null);
      const canvasRef = useRef(null);
      const [fallback, setFallback] = useState(false);
      const anim = props.anim;
      const coat = props.filter || 'none'; // skin tint from lib/skins.js
      const species = props.species || 'whale'; // animation pack from lib/characters.js
      useEffect(() => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!canvas || !video) return undefined;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        video.muted = true;
        let raf = 0;
        let stopped = false;
        let painted = false;
        const tryPlay = () => { try { video.play(); } catch { /* autoplay blocked until interaction */ } };
        video.addEventListener('loadeddata', tryPlay);
        video.addEventListener('canplay', tryPlay);
        video.addEventListener('playing', tryPlay);
        // iOS may defer autoplay until the first user gesture.
        window.addEventListener('touchend', tryPlay, { passive: true });
        window.addEventListener('pointerdown', tryPlay, { passive: true });
        video.src = ASSET_URL + encodeURIComponent(species) + '/' + encodeURIComponent(anim);
        try { video.load(); } catch { /* ignore */ }
        tryPlay();
        const draw = () => {
          if (stopped) return;
          if (video.readyState >= 2) {
            try {
              ctx.clearRect(0, 0, canvas.width, canvas.height);
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const data = image.data;
              for (let i = 0; i < data.length; i += 4) {
                const a = data[i + 3];
                if (a < 6 || (data[i] <= 12 && data[i + 1] <= 12 && data[i + 2] <= 12)) data[i + 3] = 0;
              }
              ctx.putImageData(image, 0, 0);
              painted = true;
            } catch {
              /* rare canvas read failure: keep last frame */
            }
          }
          raf = requestAnimationFrame(draw);
        };
        raf = requestAnimationFrame(draw);
        // On mobile Safari, canvas keying can fail or autoplay can be delayed;
        // if no frame was painted in 3.5s, show the <video> directly with screen blending.
        const check = setTimeout(() => { if (!painted && !stopped) setFallback(true); }, 3500);
        return () => {
          stopped = true;
          clearTimeout(check);
          cancelAnimationFrame(raf);
          video.removeEventListener('loadeddata', tryPlay);
          video.removeEventListener('canplay', tryPlay);
          video.removeEventListener('playing', tryPlay);
          window.removeEventListener('touchend', tryPlay);
          window.removeEventListener('pointerdown', tryPlay);
          try { video.pause(); video.removeAttribute('src'); video.load(); } catch { /* ignore */ }
        };
      }, [anim, species]);
      const layer = { width: '100%', height: '100%', objectFit: 'contain', display: 'block', pointerEvents: 'none', background: 'transparent', position: 'absolute', inset: 0 };
      return h('div', { style: { width: '100%', height: '100%', position: 'relative' } },
        h('video', {
          ref: videoRef, className: 'dpr-video', autoPlay: true, muted: true, loop: props.loop !== false, playsInline: true,
          onEnded: typeof props.onEnded === 'function' ? () => props.onEnded() : undefined,
          preload: 'auto', 'webkit-playsinline': 'true', 'x5-playsinline': 'true',
          style: { ...layer, filter: coat, opacity: fallback ? 1 : 0.01, ...(fallback ? { mixBlendMode: 'screen' } : {}) },
        }),
        h('canvas', {
          ref: canvasRef, className: 'dpr-video', width: 320, height: 180,
          style: { ...layer, filter: coat, opacity: fallback ? 0 : 1 },
        }));
    }

    function loadPositions() {
      try {
        let raw = window.localStorage.getItem(POSITIONS_KEY);
        // Fall back to the pre-rename key so saved pet positions survive the id change.
        if (!raw) raw = window.localStorage.getItem('dsh-pet-roam:positions:v2');
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    }

    function savePositions(positions) {
      try {
        window.localStorage.setItem(POSITIONS_KEY, JSON.stringify(positions));
      } catch {
        /* storage unavailable: positions last for this page only */
      }
    }

    function clampPosition(pos, width, height, dims) {
      const d = dims || overlayDims(462);
      const maxX = Math.max(4, width - d.boxW - 4);
      const maxY = Math.max(4, height - d.boxH - 4);
      const x = Number.isFinite(pos?.x) ? Math.min(maxX, Math.max(4, pos.x)) : 4;
      const y = Number.isFinite(pos?.y) ? Math.min(maxY, Math.max(4, pos.y)) : 4;
      return { x, y };
    }

    function PetOverlay() {
      const [data, setData] = useState(null);
      const [positions, setPositions] = useState(loadPositions);
      const [dragging, setDragging] = useState(null);
      const [clickedPet, setClickedPet] = useState(null);
      const [walkingPet, setWalkingPet] = useState(null);
      const [menu, setMenu] = useState(null); // { petId, x, y, path:[submenu item indexes] }
      const [action, setAction] = useState(null); // { petId, file, until } one-shot action clip
      const [notice, setNotice] = useState(null); // { petId, text, until } transient hint bubble
      const [actionsManifest, setActionsManifest] = useState(null);
      const alive = useRef(true);
      const dragRef = useRef(null);
      const clickTimer = useRef(null);
      const noticeTimer = useRef(null);
      const actionTimer = useRef(null);
      const lastForcedActionId = useRef('');
      const positionsRef = useRef(positions);
      positionsRef.current = positions;
      const dataRef = useRef(null);
      dataRef.current = data;

      const playClip = (petId, file) => {
        if (!petId || !file) return;
        const name = String(file);
        if (actionTimer.current) clearTimeout(actionTimer.current);
        setAction({ petId, file: name, until: Date.now() + 15000 });
        actionTimer.current = setTimeout(() => setAction((cur) => (cur && cur.file === name ? null : cur)), 15000);
      };
      const notifyPet = (petId, text, ms = 4500) => {
        if (!petId) return;
        const duration = Math.max(1200, Number(ms) || 4500);
        if (noticeTimer.current) clearTimeout(noticeTimer.current);
        setNotice({ petId, text: String(text || '').slice(0, 220), until: Date.now() + duration });
        noticeTimer.current = setTimeout(() => setNotice((cur) => (cur && cur.until <= Date.now() ? null : cur)), duration + 120);
      };
      const failText = (error) => {
        const code = error && error.code ? String(error.code) : '';
        const msg = error && error.message ? String(error.message) : String(error || '操作失败');
        return MENU_REASON[code] || MENU_REASON[msg] || msg || '操作失败';
      };
      const runAction = async (petId, fn, okText) => {
        try {
          const res = await fn();
          if (res && res.ok === false) throw Object.assign(new Error(res.message || res.reason || '失败'), { code: res.reason });
          if (okText) notifyPet(petId, typeof okText === 'function' ? okText(res) : okText);
          return res;
        } catch (error) {
          notifyPet(petId, '操作失败：' + failText(error));
          return null;
        }
      };

      useEffect(() => {
        alive.current = true;
        let stopped = false;
        const load = async () => {
          try {
            const r = await api('/display');
            if (alive.current && !stopped) setData(r);
          } catch { /* keep last known display; transient */ }
        };
        load();
        const timer = setInterval(load, 1200);
        return () => {
          alive.current = false;
          stopped = true;
          clearInterval(timer);
          if (clickTimer.current) clearTimeout(clickTimer.current);
          if (noticeTimer.current) clearTimeout(noticeTimer.current);
          if (actionTimer.current) clearTimeout(actionTimer.current);
        };
      }, []);

      // Action catalogue for the web-fallback right-click menu (categories + click reactions).
      useEffect(() => {
        let stopped = false;
        api('/actions').then((m) => { if (!stopped && m && m.ok !== false) setActionsManifest(m); }).catch(() => { /* menu still works without the catalogue */ });
        return () => { stopped = true; };
      }, []);

      // Chat commands (feed / rest / 点播) queue a one-shot action on the host; the web pet
      // plays it too, so the fallback isn't a silent downgrade.
      useEffect(() => {
        const fa = data && data.forcedAction;
        if (!fa || !fa.id || !fa.file || fa.id === lastForcedActionId.current) return;
        lastForcedActionId.current = fa.id;
        const local = data.localPets && data.localPets[0];
        if (local) playClip(local.id, fa.file);
      }, [data]);

      // Once the native helper takes over, the in-page pet disappears; drop any open menu too.
      useEffect(() => { if (data && data.desktopActive) setMenu(null); }, [data && data.desktopActive]);

      // Esc closes the in-page context menu.
      useEffect(() => {
        if (!menu) return undefined;
        const onKey = (ev) => { if (ev.key === 'Escape') setMenu(null); };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [menu]);

      // Give newly seen pets the original top-right default spot; keep dragged spots inside the window.
      useEffect(() => {
        if (!data) return;
        const dims = overlayDims(data.petSize);
        const width = window.innerWidth || 1440;
        const height = window.innerHeight || 900;
        setPositions((prev) => {
          const next = { ...prev };
          let changed = false;
          const locals = data.localPets || [];
          const guests = data.guests || [];
          const defaultY = Math.max(4, Math.min(120, height - dims.boxH - 8));
          const place = (pet, slot) => {
            let pos = next[pet.id];
            if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
              // Transparent canvas: visual character is centered; step left in ~190px increments per extra pet.
              pos = { x: Math.max(4, width - dims.boxW - 24 - slot * 190), y: defaultY };
              changed = true;
            }
            const clamped = clampPosition(pos, width, height, dims);
            if (!pos || clamped.x !== pos.x || clamped.y !== pos.y) changed = true;
            next[pet.id] = clamped;
          };
          locals.forEach((p, i) => place(p, i));
          guests.forEach((p, i) => place(p, locals.length ? locals.length + i : i));
          if (!changed) return prev;
          positionsRef.current = next;
          return next;
        });
      }, [data]);

      // Keep the pet inside the window when the window size changes.
      useEffect(() => {
        const onResize = () => {
          const dims = overlayDims(data?.petSize);
          const width = window.innerWidth || 1440;
          const height = window.innerHeight || 900;
          setPositions((prev) => {
            const next = {};
            let changed = false;
            for (const [id, pos] of Object.entries(prev)) {
              const clamped = clampPosition(pos, width, height, dims);
              next[id] = clamped;
              if (!pos || clamped.x !== pos.x || clamped.y !== pos.y) changed = true;
            }
            if (!changed) return prev;
            positionsRef.current = next;
            return next;
          });
        };
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
      }, [data?.petSize]);

      // Web fallback wandering: every 12–28s one visible kid strolls to a nearby
      // spot (same idea as the native helper's walk). Dragging interrupts it.
      useEffect(() => {
        if (data?.desktopActive) return undefined;
        let stopped = false;
        let timer = null;
        let raf = null;
        const livingPets = () => {
          const d = dataRef.current;
          if (!d || d.desktopActive || d.dndEnabled) return [];
          if (d.nightSleepEnabled !== false) {
            const hour = new Date().getHours();
            if (hour >= 23 || hour < 7) return [];
          }
          return [...(d.localPets || []), ...(d.guests || [])];
        };
        const schedule = () => {
          if (stopped) return;
          timer = setTimeout(() => {
            const pets = livingPets();
            if (!pets.length || dragRef.current) { schedule(); return; }
            const pet = pets[Math.floor(Math.random() * pets.length)];
            const dims = overlayDims(dataRef.current?.petSize);
            const width = window.innerWidth || 1440;
            const height = window.innerHeight || 900;
            const from = positionsRef.current[pet.id] || { x: 4, y: 4 };
            const maxX = Math.max(4, width - dims.boxW - 4);
            const maxY = Math.max(4, height - dims.boxH - 4);
            // Don't walk into a sibling: every other kid's box (where it stands now) is
            // an obstacle, and a path that would cross one is rejected.
            const others = pets.filter((p) => p.id !== pet.id).map((p) => ({ ...(positionsRef.current[p.id] || { x: 4, y: 4 }), w: dims.boxW, h: dims.boxH }));
            const overlap = (a, b, m) => a.x < b.x + b.w + m && a.x + a.w + m > b.x && a.y < b.y + b.h + m && a.y + a.h + m > b.y;
            const pathClear = (fx, fy, cx, cy) => {
              const steps = Math.max(3, Math.ceil(Math.hypot(cx - fx, cy - fy) / 30));
              for (let i = 0; i <= steps; i++) {
                const t = i / steps;
                const rect = { x: fx + (cx - fx) * t, y: fy + (cy - fy) * t, w: dims.boxW, h: dims.boxH };
                if (others.some((o) => overlap(rect, o, 6))) return false;
              }
              return true;
            };
            let target = null;
            for (let attempt = 0; attempt < 8 && !target; attempt++) {
              let cx = Math.max(4, Math.min(maxX, from.x + (Math.random() * 2 - 1) * Math.min(420, width * 0.4)));
              let cy = Math.max(4, Math.min(maxY, from.y + (Math.random() * 2 - 1) * 90));
              if (Math.abs(cx - from.x) + Math.abs(cy - from.y) < 60) {
                cx = Math.max(4, Math.min(maxX, from.x + (from.x < width / 2 ? 1 : -1) * 200));
              }
              if (pathClear(from.x, from.y, cx, cy)) target = { tx: cx, ty: cy };
            }
            if (!target) { schedule(); return; }
            const { tx, ty } = target;
            const dist = Math.hypot(tx - from.x, ty - from.y);
            const duration = Math.max(900, Math.min(6000, (dist / 0.15)));
            const startAt = performance.now();
            setWalkingPet(pet.id);
            const step = (now) => {
              if (stopped || dragRef.current?.petId === pet.id || dataRef.current?.desktopActive) {
                setWalkingPet((cur) => (cur === pet.id ? null : cur));
                schedule();
                return;
              }
              const t = Math.min(1, (now - startAt) / duration);
              const eased = 0.5 - 0.5 * Math.cos(Math.PI * t);
              const pos = { x: Math.round(from.x + (tx - from.x) * eased), y: Math.round(from.y + (ty - from.y) * eased) };
              setPositions((prev) => {
                const next = { ...prev, [pet.id]: pos };
                positionsRef.current = next;
                return next;
              });
              if (t < 1) {
                raf = requestAnimationFrame(step);
              } else {
                setWalkingPet((cur) => (cur === pet.id ? null : cur));
                savePositions(positionsRef.current);
                schedule();
              }
            };
            raf = requestAnimationFrame(step);
          }, 12000 + Math.random() * 16000);
        };
        schedule();
        return () => {
          stopped = true;
          if (timer) clearTimeout(timer);
          if (raf) cancelAnimationFrame(raf);
          setWalkingPet(null);
        };
      }, [data?.desktopActive]);

      // Departure ritual (web fallback): glide the leaving kid to viewport center.
      useEffect(() => {
        const dep = data && data.departing;
        if (!dep || !dep.petId || data.desktopActive) return undefined;
        const petId = dep.petId;
        const dims = overlayDims(data.petSize);
        const width = window.innerWidth || 1440;
        const height = window.innerHeight || 900;
        const from = positionsRef.current[petId] || { x: 4, y: 4 };
        const tx = Math.max(4, Math.round((width - dims.boxW) / 2));
        const ty = Math.max(4, Math.round((height - dims.boxH) / 2));
        const dist = Math.hypot(tx - from.x, ty - from.y);
        const duration = Math.max(500, Math.min(1600, dist / 0.36));
        const startAt = performance.now();
        let raf = 0;
        const step = (now) => {
          if (dragRef.current?.petId === petId) return;
          const t = Math.min(1, (now - startAt) / duration);
          const eased = 0.5 - 0.5 * Math.cos(Math.PI * t);
          const pos = { x: Math.round(from.x + (tx - from.x) * eased), y: Math.round(from.y + (ty - from.y) * eased) };
          setPositions((prev) => { const next = { ...prev, [petId]: pos }; positionsRef.current = next; return next; });
          if (t < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        return () => { if (raf) cancelAnimationFrame(raf); };
      }, [data?.departing?.petId, data?.desktopActive]);

      // Build the right-click menu tree for one pet from the latest /display data.
      const buildMenu = (pet) => {
        const neighbors = (data.neighbors || []).filter((n) => n && n.instanceId);
        const noNeighbor = [{ label: '附近还没有发现邻居', disabled: true }];
        const playback = () => {
          const allFiles = [];
          for (const c of (actionsManifest && actionsManifest.categories) || []) for (const f of c.actions || []) allFiles.push(f);
          for (const f of (actionsManifest && actionsManifest.clicks) || []) allFiles.push(f);
          const rows = [
            { label: '随机来一个', onClick: () => { if (!allFiles.length) { notifyPet(pet.id, '动作列表还没加载好，稍后再试～'); return; } playClip(pet.id, allFiles[Math.floor(Math.random() * allFiles.length)]); } },
            { label: '开心跃动', onClick: () => playClip(pet.id, '点击回应-开心跃动.webm') },
          ];
          if (actionsManifest) {
            rows.push({ separator: true });
            for (const c of actionsManifest.categories || []) {
              rows.push({ label: c.id, submenu: (c.actions || []).map((file) => ({ label: String(file).replace(/\.webm$/i, ''), onClick: () => playClip(pet.id, file) })) });
            }
            if (Array.isArray(actionsManifest.clicks) && actionsManifest.clicks.length) {
              rows.push({ separator: true });
              rows.push({ label: '点击回应', submenu: actionsManifest.clicks.map((file) => ({ label: String(file).replace(/^点击回应-/, '').replace(/\.webm$/i, ''), onClick: () => playClip(pet.id, file) })) });
            }
          }
          return rows;
        };
        if (pet.guest) {
          return [
            { label: '🏠 送 ' + (pet.name || '小客人') + ' 回家', onClick: () => { void runAction(pet.id, () => api('/guests/send-home', 'POST', { fromInstanceId: pet.fromInstanceId || '' }), (pet.name || '小客人') + ' 回家啦，路上小心～'); } },
            { separator: true },
            ...playback(),
          ];
        }
        const canGoOut = data.canGoOut !== false;
        const guestsHere = (data.guests || []).length > 0;
        const dnd = data.dndEnabled === true;
        const visitItems = neighbors.length ? neighbors.map((n) => {
          const blocked = !canGoOut || n.accepting === false || n.away === true;
          const reason = n.away ? '孩子不在家' : guestsHere ? '家里有客人' : dnd ? '勿扰中' : n.accepting === false ? '暂不接待' : '已停止出门';
          return {
            label: blocked ? n.name + '（' + reason + '）' : n.name,
            disabled: blocked,
            onClick: () => { void runAction(pet.id, () => api('/roam', 'POST', { instanceId: n.instanceId }), '出发去「' + n.name + '」家啦～'); },
          };
        }) : noNeighbor;
        if (neighbors.length && !canGoOut) {
          visitItems.push({ separator: true }, { label: guestsHere ? '家里有客人，先陪客人玩' : dnd ? '当前是勿扰模式' : '你已关闭「允许到别人家串门」', disabled: true });
        }
        return [
          { label: '出去玩', submenu: visitItems },
          { label: '投喂', submenu: FOOD_MENU.map(([key, label]) => ({ label, onClick: () => { void (async () => { const res = await runAction(pet.id, () => api('/feed', 'POST', { food: key }), null); if (res && res.anim) playClip(pet.id, res.anim); if (res && res.text) notifyPet(pet.id, res.text, 4500); })(); } })) },
          { label: '聊两句', submenu: neighbors.length ? neighbors.map((n) => ({ label: n.name, onClick: () => { void runAction(pet.id, () => api('/chat', 'POST', { instanceId: n.instanceId }), (r) => (r && r.model && r.model.available ? '已和「' + n.name + '」聊起来啦（用 ' + r.model.provider + '/' + r.model.model + '）～' : '已和「' + n.name + '」聊起来啦（未配置模型，用内置台词）～')); } })) : noNeighbor },
          { label: '送个小礼物', submenu: neighbors.length ? neighbors.map((n) => ({ label: n.name, submenu: GIFT_MENU.map(([key, label]) => ({ label, onClick: () => { void runAction(pet.id, () => api('/gift', 'POST', { instanceId: n.instanceId, gift: key }), '已把' + label + '送给「' + n.name + '」，等 TA 回礼吧～'); } })) })) : noNeighbor },
          { label: '玩游戏', submenu: neighbors.length ? neighbors.map((n) => ({ label: n.name, submenu: GAME_MENU.map(([key, label]) => ({ label, onClick: () => { void runAction(pet.id, () => api('/game', 'POST', { instanceId: n.instanceId, move: key }), null); } })) })) : noNeighbor },
          { label: '休息一下', onClick: () => { playClip(pet.id, '超大伸懒腰.webm'); notifyPet(pet.id, '起来活动活动吧～'); } },
          { label: '大小', submenu: SIZE_MENU.map(([label, size]) => ({ label, onClick: () => { void runAction(pet.id, () => api('/appearance', 'POST', { petSize: size }), '大小已经调成 ' + label + ' 啦～'); } })) },
          { separator: true },
          ...playback(),
        ];
      };

      const startDrag = (petId) => (ev) => {
        if (ev.button !== undefined && ev.button !== 0) return;
        ev.preventDefault();
        const start = positionsRef.current[petId] || { x: 4, y: 4 };
        dragRef.current = { petId, offsetX: ev.clientX - start.x, offsetY: ev.clientY - start.y, startClientX: ev.clientX, startClientY: ev.clientY, moved: false };
        try { ev.currentTarget.setPointerCapture?.(ev.pointerId); } catch { /* ignore */ }
        setDragging(petId);
      };
      const moveDrag = (ev) => {
        const drag = dragRef.current;
        if (!drag) return;
        ev.preventDefault();
        const dx = ev.clientX - drag.startClientX;
        const dy = ev.clientY - drag.startClientY;
        if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
        const width = window.innerWidth || 1440;
        const height = window.innerHeight || 900;
        const pos = clampPosition({ x: ev.clientX - drag.offsetX, y: ev.clientY - drag.offsetY }, width, height, overlayDims(data?.petSize));
        setPositions((prev) => {
          const next = { ...prev, [drag.petId]: pos };
          positionsRef.current = next;
          return next;
        });
      };
      const endDrag = (ev) => {
        const drag = dragRef.current;
        if (!drag) return;
        dragRef.current = null;
        setDragging(null);
        try { ev.currentTarget.releasePointerCapture?.(ev.pointerId); } catch { /* ignore */ }
        savePositions(positionsRef.current);
        if (!drag.moved) {
          // A plain click plays the original dsh-pet response animation briefly.
          setClickedPet(drag.petId);
          if (clickTimer.current) clearTimeout(clickTimer.current);
          clickTimer.current = setTimeout(() => {
            setClickedPet((cur) => (cur === drag.petId ? null : cur));
          }, 3200);
        }
      };

      if (!data) return null;
      // The native transparent desktop helper owns the visuals while it is running.
      if (data.desktopActive) return null;
      const now = Date.now();
      const pets = [
        ...(data.localPets || []).map((p) => ({ ...p, guest: false })),
        ...(data.guests || []).map((p) => ({ ...p, guest: true })),
      ];
      const visibleIds = new Set(pets.map((p) => p.id));
      const bubbles = (data.bubbles || []).filter((b) => b.expiresAt > now && visibleIds.has(b.petId));
      const nodes = [];
      if (pets.length === 0) {
        const away = (data.away || [])[0];
        if (away) {
          nodes.push(h('div', { key: 'away', style: { position: 'fixed', right: '24px', bottom: '24px', zIndex: 990, fontSize: '12px', color: '#fff', background: 'rgba(20,34,46,.62)', padding: '4px 10px', borderRadius: '999px', animation: 'dpr-pop .25s ease-out', pointerEvents: 'none', userSelect: 'none' } }, '去「' + away.peerName + '」家串门啦'));
        }
      }
      if (data.desktopRuntime && data.desktopRuntime.downloading) {
        nodes.push(h('div', { key: 'runtime-pill', className: 'dpr-runtime-pill' }, '桌面小人下载中…（网页模式可先用）'));
      }
      const dims = overlayDims(data.petSize);
      for (const p of pets) {
        const mine = bubbles.filter((b) => b.petId === p.id).sort((a, b) => a.createdAt - b.createdAt);
        const bubble = mine.length ? mine[mine.length - 1] : null;
        const noticeHere = notice && notice.petId === p.id && notice.until > now ? notice.text : '';
        const shownBubble = noticeHere ? { text: noticeHere, kind: 'notice' } : bubble;
        const isAction = Boolean(action && action.petId === p.id && action.until > now);
        const pos = positions[p.id] || { x: 4, y: 4 };
        const isDragging = dragging === p.id;
        let anim = ANIM.idle;
        if (isDragging) anim = ANIM.drag;
        else if (isAction) anim = action.file;
        else if (clickedPet === p.id || (shownBubble && (shownBubble.kind === 'greet' || shownBubble.kind === 'note' || shownBubble.kind === 'farewell' || shownBubble.kind === 'notice'))) anim = ANIM.wave;
        else if (shownBubble && shownBubble.kind === 'reply') anim = ANIM.happy;
        else if (walkingPet === p.id) anim = ANIM.walk;
        const labelStyle = { fontSize: '12px', fontWeight: 600, color: '#fff', background: 'rgba(20,34,46,.78)', padding: '2px 9px', borderRadius: '999px', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '5px', pointerEvents: 'none', marginTop: '-4px' };
        const bubbleStyle = { maxWidth: '340px', background: '#fff', color: '#16324a', borderRadius: '12px', padding: '9px 13px', fontSize: '16px', lineHeight: 1.5, boxShadow: '0 4px 14px rgba(0,0,0,.18)', marginBottom: '4px', animation: 'dpr-pop .25s ease-out', wordBreak: 'break-word', pointerEvents: 'none' };
        nodes.push(h('div', {
          key: p.id,
          'data-pet-id': p.id,
          style: {
            position: 'fixed', left: pos.x + 'px', top: pos.y + 'px', zIndex: isDragging ? 1001 : 990,
            width: dims.w + 'px', display: 'flex', flexDirection: 'column', alignItems: 'center',
            pointerEvents: 'auto', cursor: isDragging ? 'grabbing' : 'grab', userSelect: 'none', touchAction: 'none',
            animation: 'dpr-pop .25s ease-out',
          },
          onPointerDown: startDrag(p.id),
          onPointerMove: moveDrag,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
          onContextMenu: (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            setMenu({ petId: p.id, x: Number(ev.clientX) || 0, y: Number(ev.clientY) || 0, path: [] });
          },
          title: '按住拖动，可以放到任意位置；右键打开菜单',
        },
        shownBubble ? h('div', { style: bubbleStyle }, shownBubble.text) : null,
        h('div', { style: { width: dims.w + 'px', height: dims.h + 'px', pointerEvents: 'none', flex: 'none' } }, h(PetCanvas, {
          key: `${p.id}:${p.species || 'whale'}`,
          anim,
          filter: p.skinFilter,
          species: p.species || 'whale',
          loop: !isAction,
          onEnded: isAction ? () => setAction((cur) => (cur && cur.petId === p.id && cur.file === action.file ? null : cur)) : undefined,
        })),
        h('div', { style: labelStyle }, p.name)));
      }

      // Web-fallback right-click menu: same capabilities as the native helper menu where
      // possible (playback categories, feeding, visiting, gifts, rock-paper-scissors, chat,
      // rest, size, sending a guest home). Desktop-only items (play area) stay native-only.
      const menuPet = menu ? pets.find((p) => p.id === menu.petId) : null;
      if (menu && menuPet) {
        let items = buildMenu(menuPet);
        const trail = [];
        for (const idx of menu.path || []) {
          const node = items[idx];
          if (!node || !node.submenu) break;
          trail.push(node.label);
          items = node.submenu;
        }
        const width = window.innerWidth || 1440;
        const height = window.innerHeight || 900;
        const left = Math.max(8, Math.min(menu.x, width - 210));
        const nearBottom = menu.y > height / 2;
        const panelStyle = nearBottom
          ? { left: left + 'px', bottom: Math.max(8, height - menu.y) + 'px' }
          : { left: left + 'px', top: Math.max(8, menu.y) + 'px' };
        nodes.push(
          h('div', {
            key: 'dpr-wmenu-backdrop', className: 'dpr-wmenu-backdrop',
            onPointerDown: (ev) => { ev.preventDefault(); setMenu(null); },
            onContextMenu: (ev) => { ev.preventDefault(); ev.stopPropagation(); setMenu(null); },
          }),
          h('div', {
            key: 'dpr-wmenu', className: 'dpr-wmenu', role: 'menu', 'aria-label': '桌宠菜单', style: panelStyle,
            onPointerDown: (ev) => ev.stopPropagation(),
            onContextMenu: (ev) => { ev.preventDefault(); ev.stopPropagation(); },
          },
          trail.length ? h('div', { className: 'dpr-wmenu-head' },
            h('button', { type: 'button', className: 'dpr-wmenu-back', onClick: () => setMenu((m) => (m ? { ...m, path: (m.path || []).slice(0, -1) } : m)) }, '← 返回'),
            h('span', { className: 'dpr-wmenu-title' }, trail[trail.length - 1])) : null,
          items.map((it, idx) => (it && it.separator
            ? h('div', { key: 'sep-' + idx, className: 'dpr-wmenu-sep', role: 'separator' })
            : h('button', {
                key: 'item-' + idx, type: 'button', role: 'menuitem',
                className: 'dpr-wmenu-item', disabled: Boolean(it.disabled), title: it.disabled ? it.label : undefined,
                onClick: () => {
                  if (it.submenu) { setMenu((m) => (m ? { ...m, path: [...(m.path || []), idx] } : m)); return; }
                  setMenu(null);
                  if (typeof it.onClick === 'function') it.onClick();
                },
              }, h('span', { className: 'dpr-wmenu-label' }, it.label), it.submenu ? h('span', { className: 'dpr-wmenu-arrow', 'aria-hidden': 'true' }, '›') : null)))));
      }
      return h(React.Fragment, null, h('style', { key: 'dpr-style' }, OVERLAY_CSS), nodes);
    }

    // ------------------------------------------------------------------ settings

    function Toggle(props) {
      const { checked, disabled, onChange, label } = props;
      const track = {
        position: 'relative', width: '40px', height: '22px', padding: 0, borderRadius: '11px', border: 'none', flex: 'none',
        background: checked ? '#2f6feb' : 'rgba(128,128,128,.4)', opacity: disabled ? 0.5 : 1, cursor: disabled ? 'not-allowed' : 'pointer',
        transition: 'background .15s ease',
      };
      const knob = { position: 'absolute', top: '3px', left: '0', width: '16px', height: '16px', borderRadius: '50%', background: '#fff', transform: checked ? 'translateX(21px)' : 'translateX(3px)', transition: 'transform .15s ease', boxShadow: '0 1px 3px rgba(0,0,0,.25)' };
      return h('button', { type: 'button', role: 'switch', 'aria-checked': checked ? 'true' : 'false', 'aria-label': label, style: track, disabled, onClick: onChange }, h('span', { style: knob }));
    }

    // Coat picker CSS, injected wherever it is used (the sidebar row and the settings
    // section are mounted independently of each other).
    const ADOPT_CSS = [
      '.dpr-adopt-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.dpr-swatch{width:30px;height:30px;border-radius:50%;border:2px solid transparent;cursor:pointer;color:#fff;font-size:13px;font-weight:700;line-height:1;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,.22)}',
      '.dpr-swatch:hover{transform:scale(1.08)}',
      '.dpr-swatch.is-on{border-color:var(--dsw-alias-label-primary,#222)}',
      '.dpr-swatch:disabled{opacity:.5;cursor:not-allowed}',
    ].join('\n');


    // ---- New-device start panel -------------------------------------------------
    // A fresh install has no kid. Clicking 「领养孩子」 opens a modal with two ways in:
    //   1) 领养新孩子   — optionally register a cloud account in the same step (auto-backup on)
    //   2) 已有孩子搬到新家 — log in to the old account and claim the kid (old device auto-unadopts)
    // The same panel is rendered inline inside the settings card on such devices.
    const ADOPT_START_CSS = [
      '.dpr-modal{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:18px;box-sizing:border-box;background:rgba(12,17,25,.5);overflow-y:auto}',
      '.dpr-modal-card{width:100%;max-width:480px;max-height:calc(100vh - 36px);max-height:calc(100dvh - 36px);overflow-y:auto;box-sizing:border-box;padding:18px 18px 16px;border-radius:16px;border:.5px solid var(--dsw-alias-border-l2,rgba(128,128,128,.35));background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1c1c1e);box-shadow:0 24px 64px rgba(0,0,0,.3);font:inherit;font-size:14px;line-height:1.55}',
      '.dpr-modal-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}',
      '.dpr-modal-title{margin:0;font-size:16px;font-weight:600;line-height:1.4}',
      '.dpr-modal-sub{margin-top:3px;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#666)}',
      '.dpr-modal-x{flex:none;width:28px;height:28px;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-tertiary,#888);font:inherit;font-size:20px;line-height:1;cursor:pointer}',
      '.dpr-modal-x:hover{background:var(--dsw-alias-bg-secondary,rgba(128,128,128,.1));color:var(--dsw-alias-label-primary,#111)}',
      '.dpr-start-tabs{display:flex;gap:4px;margin:0 0 14px;padding:3px;border-radius:10px;background:var(--dsw-alias-bg-secondary,rgba(128,128,128,.08))}',
      '.dpr-modal .dpr-start-tabs{margin-top:14px}',
      '.dpr-start-tab{flex:1 1 0;min-width:0;padding:7px 8px;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#666);font:inherit;font-size:13px;line-height:1.4;cursor:pointer;white-space:nowrap}',
      '.dpr-start-tab.is-on{background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#111);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.12)}',
      '.dpr-start-tab:disabled{opacity:.6;cursor:default}',
      '.dpr-start-hint{margin:0 0 12px;font-size:12.5px;line-height:1.65;color:var(--dsw-alias-label-secondary,#666)}',
      '.dpr-start-field{display:flex;flex-direction:column;gap:5px;margin-bottom:10px;font-size:12.5px;color:var(--dsw-alias-label-secondary,#666)}',
      '.dpr-start-field input{display:block;width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--dsw-alias-border-primary,rgba(128,128,128,.35));border-radius:8px;background:var(--dsw-alias-bg-primary,transparent);color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:14px;line-height:1.4;outline:none}',
      '.dpr-start-field input:focus{border-color:#4d6bfe;box-shadow:0 0 0 2px rgba(77,107,254,.16)}',
      '.dpr-start-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:12px}',
      '.dpr-start-btn{font:inherit;font-size:13.5px;line-height:1.2;padding:8px 16px;border-radius:8px;border:1px solid var(--dsw-alias-border-primary,rgba(128,128,128,.35));background:transparent;color:inherit;cursor:pointer;white-space:nowrap}',
      '.dpr-start-btn:hover:not(:disabled){background:var(--dsw-alias-bg-secondary,rgba(128,128,128,.08))}',
      '.dpr-start-btn.primary{border-color:#2f6feb;background:#2f6feb;color:#fff}',
      '.dpr-start-btn.primary:hover:not(:disabled){border-color:#245bd0;background:#245bd0}',
      '.dpr-start-btn:disabled{opacity:.45;cursor:not-allowed}',
      '.dpr-start-link{border:none;background:none;padding:0;font:inherit;font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary,#666);text-decoration:underline;text-underline-offset:2px;cursor:pointer}',
      '.dpr-start-link:hover:not(:disabled){color:var(--dsw-alias-label-primary,#111)}',
      '.dpr-start-link:disabled{opacity:.5;cursor:not-allowed}',
      '.dpr-start-msg{margin:0 0 10px;padding:8px 10px;border-radius:8px;font-size:12.5px;line-height:1.6}',
      '.dpr-start-msg.err{background:rgba(217,79,61,.1);color:#d94f3d}',
      '.dpr-start-msg.ok{background:rgba(31,143,74,.1);color:#1f8f4a}',
      '.dpr-start-cloud{margin:0 0 12px;padding:9px 11px;border-radius:8px;background:var(--dsw-alias-bg-secondary,rgba(128,128,128,.07));font-size:12.5px;line-height:1.7;color:var(--dsw-alias-label-secondary,#666)}',
      '.dpr-start-cloud b{color:var(--dsw-alias-label-primary,#111);font-weight:600}',
      '.dpr-start :focus-visible{outline:2px solid #4d6bfe;outline-offset:2px}',
      '.dpr-start-field input:focus-visible{outline:none}',
    ].join('\n');

    function AdoptStart(props) {
      const modal = props.variant === 'modal';
      const [mode, setMode] = useState(props.initialMode === 'move' ? 'move' : 'adopt');
      const [status, setStatus] = useState(null); // /cloud/status payload; null while loading
      const [name, setName] = useState('');
      const [username, setUsername] = useState('');
      const [password, setPassword] = useState('');
      const [code, setCode] = useState('');
      const [busy, setBusy] = useState('');
      const [err, setErr] = useState('');
      const [note, setNote] = useState('');
      const alive = useRef(true);

      const refreshStatus = useCallback(async () => {
        try {
          const next = await api('/cloud/status');
          if (alive.current) setStatus(next);
          return next;
        } catch (e) {
          const fallback = { ok: true, loggedIn: false, username: '', cloud: null, local: { adopted: false } };
          if (alive.current) setStatus(fallback);
          return fallback;
        }
      }, []);

      useEffect(() => {
        alive.current = true;
        refreshStatus();
        return () => { alive.current = false; };
      }, [refreshStatus]);

      // Escape closes the popup (inline settings panel ignores it).
      useEffect(() => {
        if (!modal || typeof props.onClose !== 'function') return undefined;
        const onKey = (ev) => { if (ev.key === 'Escape') props.onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [modal, props.onClose]);

      const s = status || { ok: true, loggedIn: false, username: '', cloud: null, local: { adopted: false } };
      const statusLoading = status === null;
      const loggedIn = Boolean(s.loggedIn);
      const cloudKid = s.cloud || null;
      const cloudFmtTime = (ms) => (Number(ms) > 0 ? new Date(Number(ms)).toLocaleString('zh-CN', { hour12: false }) : '—');

      const switchMode = (next) => {
        if (busy) return;
        setMode(next === 'move' ? 'move' : 'adopt');
        setErr(''); setNote('');
      };
      const done = (result) => { if (typeof props.onDone === 'function') props.onDone(result); };
      const fail = (e) => setErr((e && e.message) || String(e));

      // 领养新孩子. Without registration it still works offline; with registration the
      // account is created first so a taken username / wrong invite code changes nothing locally.
      const submitAdopt = async (withRegister) => {
        if (busy || statusLoading) return;
        setErr(''); setNote('');
        if (cloudKid) { setErr('这个账号的云端已经有孩子了，请用「已有孩子搬到新家」把 TA 接回来'); return; }
        const cleanName = name.trim();
        if (cleanName.length > 24) { setErr('名字最多 24 个字符'); return; }
        if (withRegister) {
          const u = username.trim();
          if (!/^[A-Za-z0-9_]{3,32}$/.test(u)) { setErr('用户名需为 3–32 位字母、数字或下划线'); return; }
          if (password.length < 8) { setErr('密码至少 8 位'); return; }
        }
        setBusy(withRegister ? 'register' : 'adopt');
        let registered = false;
        try {
          let usedName = s.username || '';
          if (withRegister) {
            await api('/cloud/register', 'POST', { username: username.trim(), password, code: code.trim() });
            registered = true;
            usedName = username.trim();
          }
          let r;
          try {
            r = await api('/adopt', 'POST', cleanName ? { name: cleanName } : {});
          } catch (e) {
            // Account created but the name was refused: say so, keep the form usable.
            if (registered && alive.current) {
              setBusy('');
              fail({ message: '已注册并登录云端账号，但领养没成功：' + ((e && e.message) || e) });
              refreshStatus();
              return;
            }
            throw e;
          }
          const kidName = (r && r.kidName) || cleanName || '大肥鱼';
          await refreshStatus();
          if (!alive.current) return;
          setBusy('');
          const onCloud = registered || loggedIn;
          done({ message: onCloud
            ? '「' + kidName + '」到家啦，已登录云端账号「' + usedName + '」，稍后会自动备份到云端。'
            : '「' + kidName + '」到家啦。之后可以在「设置 → 谁家小孩 → 云端备份」里注册账号，开启自动备份。' });
        } catch (e) {
          if (!alive.current) return;
          setBusy('');
          fail(e);
          refreshStatus();
        }
      };

      // 已有孩子搬到新家: log in if needed, then claim + download + decrypt the cloud kid.
      const submitLoginRestore = async () => {
        if (busy || statusLoading) return;
        setErr(''); setNote('');
        if (loggedIn) {
          if (!cloudKid) { setMode('adopt'); setNote('这个账号的云端还没有孩子档案，可以直接领养一个新孩子，之后会自动备份。'); return; }
          setBusy('restore');
          try {
            const r = await api('/cloud/restore', 'POST', {});
            const st = await refreshStatus();
            if (!alive.current) return;
            setBusy('');
            const kidName = (st && st.local && st.local.kidName) || '';
            done({ message: (r && r.message) || (kidName ? '「' + kidName + '」已经到家啦' : '孩子已经搬回来了') });
          } catch (e) {
            if (!alive.current) return;
            setBusy('');
            fail(e);
            refreshStatus();
          }
          return;
        }
        const u = username.trim();
        if (!u || !password) { setErr('请输入用户名和密码'); return; }
        setBusy('login');
        try {
          await api('/cloud/login', 'POST', { username: u, password });
          const st = await refreshStatus();
          if (!alive.current) return;
          if (!st || !st.cloud) {
            setBusy('');
            setMode('adopt');
            setNote('登录成功，但这个账号的云端还没有孩子档案。可以在这里直接领养一个新孩子，之后会自动备份。');
            return;
          }
          setBusy('restore');
          const r = await api('/cloud/restore', 'POST', {});
          const st2 = await refreshStatus();
          if (!alive.current) return;
          setBusy('');
          const kidName = (st2 && st2.local && st2.local.kidName) || '';
          done({ message: (r && r.message) || (kidName ? '「' + kidName + '」已经到家啦' : '孩子已经搬回来了') });
        } catch (e) {
          if (!alive.current) return;
          setBusy('');
          fail(e);
          refreshStatus();
        }
      };

      const blockedAdopt = Boolean(cloudKid); // a logged-in account that already owns a kid would conflict with a second one
      const busyAdopt = busy === 'adopt' || busy === 'register';
      const busyMove = busy === 'login' || busy === 'restore';

      const errBox = err ? h('div', { className: 'dpr-start-msg err', role: 'alert' }, err) : null;
      const noteBox = note ? h('div', { className: 'dpr-start-msg ok', role: 'status' }, note) : null;

      const adoptPane = h('div', { className: 'dpr-start-pane' },
        blockedAdopt
          ? h(React.Fragment, null,
              h('p', { className: 'dpr-start-hint' }, '你登录的云端账号「' + (s.username || '') + '」里已经有一个孩子，新的孩子会和云端档案冲突，所以不能直接领养。'),
              h('div', { className: 'dpr-start-cloud' },
                h('div', null, h('b', null, '云端孩子：'), (cloudKid.meta && cloudKid.meta.kidName) || '—'),
                h('div', null, '版本 ' + cloudKid.revision + (cloudKid.homeDeviceName ? ' · 住在「' + cloudKid.homeDeviceName + '」' : '') + ' · 更新于 ' + cloudFmtTime(cloudKid.updatedAt))),
              h('p', { className: 'dpr-start-hint' }, '把孩子接回来最省事；如果确实想重新养一个，可以稍后在「设置 → 谁家小孩 → 云端备份」里退出登录或删除云端档案后再领养。'),
              h('div', { className: 'dpr-start-row' },
                h('button', { type: 'button', className: 'dpr-start-btn primary', disabled: Boolean(busy), onClick: () => switchMode('move') }, '去把云端的孩子接回来')))
          : h(React.Fragment, null,
              h('p', { className: 'dpr-start-hint' }, loggedIn
                ? '已登录云端账号「' + (s.username || '') + '」，领养后会自动把 TA 备份到云端（端到端加密，服务器只见密文）。'
                : '第一次用？给孩子起个名字，再注册一个云端备份账号：孩子数据端到端加密，服务器只见密文；换电脑时登录同一账号就能把 TA 接回来。忘记密码无法找回，请牢记。'),
              h('label', { className: 'dpr-start-field' }, h('span', null, '孩子的名字（可留空）'),
                h('input', { type: 'text', maxLength: 24, placeholder: '留空就叫「大肥鱼」', value: name, autoFocus: true, onChange: (ev) => setName(ev.target.value) })),
              loggedIn ? null : h(React.Fragment, null,
                h('label', { className: 'dpr-start-field' }, h('span', null, '云端备份用户名'),
                  h('input', { type: 'text', placeholder: '3–32 位字母、数字或下划线', autoComplete: 'username', maxLength: 32, value: username, onChange: (ev) => setUsername(ev.target.value) })),
                h('label', { className: 'dpr-start-field' }, h('span', null, '云端备份密码（至少 8 位）'),
                  h('input', { type: 'password', placeholder: '至少 8 位，忘记无法找回', autoComplete: 'new-password', maxLength: 128, value: password, onChange: (ev) => setPassword(ev.target.value), onKeyDown: (ev) => { if (ev.key === 'Enter') submitAdopt(true); } })),
                h('label', { className: 'dpr-start-field' }, h('span', null, '邀请码（可选，管理员开启时需要）'),
                  h('input', { type: 'text', placeholder: '没有可不填', maxLength: 64, value: code, onChange: (ev) => setCode(ev.target.value) }))),
              errBox, noteBox,
              h('div', { className: 'dpr-start-row' },
                h('button', { type: 'button', className: 'dpr-start-btn primary', disabled: busyAdopt || Boolean(busy) || statusLoading, onClick: () => submitAdopt(!loggedIn) },
                  busy === 'register' ? '正在注册并领养…' : busy === 'adopt' ? '正在领养…' : (loggedIn ? '领养孩子' : '注册并领养')),
                loggedIn ? null : h('button', { type: 'button', className: 'dpr-start-link', disabled: Boolean(busy) || statusLoading, onClick: () => submitAdopt(false) }, '暂不注册，先领养'))));

      const movePane = h('div', { className: 'dpr-start-pane' },
        h('p', { className: 'dpr-start-hint' }, loggedIn
          ? '已登录云端账号「' + (s.username || '') + '」。' + (cloudKid ? '点下面的按钮，把孩子和 TA 的记忆一起搬到这台电脑；旧电脑最迟约 1 分钟自动退养。' : '这个账号的云端还没有孩子档案。')
          : '之前在其他电脑上养过孩子？登录旧电脑用的云端备份账号，把孩子和 TA 的记忆一起搬过来。孩子一次只住一台电脑：旧电脑最迟约 1 分钟自动退养、清理屏幕，不用手动处理。忘记密码无法找回。'),
        loggedIn ? null : h(React.Fragment, null,
          h('label', { className: 'dpr-start-field' }, h('span', null, '云端备份用户名'),
            h('input', { type: 'text', placeholder: '旧电脑上注册的用户名', autoComplete: 'username', maxLength: 32, value: username, autoFocus: true, onChange: (ev) => setUsername(ev.target.value) })),
          h('label', { className: 'dpr-start-field' }, h('span', null, '密码'),
            h('input', { type: 'password', placeholder: '旧电脑上设的密码', autoComplete: 'current-password', maxLength: 128, value: password, onChange: (ev) => setPassword(ev.target.value), onKeyDown: (ev) => { if (ev.key === 'Enter') submitLoginRestore(); } }))),
        loggedIn && cloudKid ? h('div', { className: 'dpr-start-cloud' },
          h('div', null, h('b', null, '云端孩子：'), (cloudKid.meta && cloudKid.meta.kidName) || '—'),
          h('div', null, '版本 ' + cloudKid.revision + ' · ' + (Number(cloudKid.size) > 1024 ? (Number(cloudKid.size) / 1024).toFixed(1) + ' KB' : (Number(cloudKid.size) || 0) + ' B') + (cloudKid.homeDeviceName ? ' · 住在「' + cloudKid.homeDeviceName + '」' : '') + ' · 更新于 ' + cloudFmtTime(cloudKid.updatedAt))) : null,
        errBox, noteBox,
        h('div', { className: 'dpr-start-row' },
          loggedIn && !cloudKid
            ? h('button', { type: 'button', className: 'dpr-start-btn primary', disabled: Boolean(busy), onClick: () => switchMode('adopt') }, '去领养一个新孩子')
            : h('button', { type: 'button', className: 'dpr-start-btn primary', disabled: busyMove || Boolean(busy) || statusLoading || (!loggedIn && (!username.trim() || !password)), onClick: submitLoginRestore },
                busy === 'login' ? '正在登录…' : busy === 'restore' ? '正在搬孩子回来…' : (loggedIn ? '从云端恢复（搬到这台）' : '登录并接回孩子')),
          loggedIn ? null : h('button', { type: 'button', className: 'dpr-start-link', disabled: Boolean(busy), onClick: () => switchMode('adopt') }, '还没有账号？去领养新孩子')));

      const inner = h('div', { className: 'dpr-start' },
        h('div', { className: 'dpr-start-tabs', role: 'tablist', 'aria-label': '开始方式' },
          h('button', { type: 'button', role: 'tab', 'aria-selected': mode === 'adopt' ? 'true' : 'false', className: 'dpr-start-tab' + (mode === 'adopt' ? ' is-on' : ''), disabled: Boolean(busy), onClick: () => switchMode('adopt') }, '领养新孩子'),
          h('button', { type: 'button', role: 'tab', 'aria-selected': mode === 'move' ? 'true' : 'false', className: 'dpr-start-tab' + (mode === 'move' ? ' is-on' : ''), disabled: Boolean(busy), onClick: () => switchMode('move') }, '已有孩子搬到新家')),
        mode === 'adopt' ? adoptPane : movePane);

      if (!modal) return inner;
      return h('div', {
        className: 'dpr-modal',
        onMouseDown: (ev) => { if (ev.target === ev.currentTarget && typeof props.onClose === 'function') props.onClose(); },
      }, h('div', { className: 'dpr-modal-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dpr-start-title' },
        h('div', { className: 'dpr-modal-head' },
          h('div', null,
            h('div', { className: 'dpr-modal-title', id: 'dpr-start-title' }, '家里还没有小孩'),
            h('div', { className: 'dpr-modal-sub' }, '领养一个新孩子，或把旧电脑上的孩子搬到这台电脑。')),
          h('button', { type: 'button', className: 'dpr-modal-x', 'aria-label': '关闭', onClick: () => { if (typeof props.onClose === 'function') props.onClose(); } }, '×')),
        inner));
    }

    function RoamSettings() {      const [data, setData] = useState(null);
      const [error, setError] = useState('');
      const [message, setMessage] = useState('');
      const [editing, setEditing] = useState(null); // neighbor rename { instanceId, draft }
      const [editingSelf, setEditingSelf] = useState(null); // { draft }
      const [editingPet, setEditingPet] = useState(null); // { draft }
      const [busy, setBusy] = useState('');
      const [personaDraft, setPersonaDraft] = useState('');
      const [modelDraft, setModelDraft] = useState('');
      const [portraitDraft, setPortraitDraft] = useState('');
      const [portraitDays, setPortraitDays] = useState(7);
      const [sizeDraft, setSizeDraft] = useState(462);
      const [parentTitleDraft, setParentTitleDraft] = useState('家长');
      const [adoptOpen, setAdoptOpen] = useState(false);
      const [adoptMode, setAdoptMode] = useState('adopt');
      const [cloudUser, setCloudUser] = useState('');
      const [cloudPass, setCloudPass] = useState('');
      const [cloudCode, setCloudCode] = useState('');
      const [skinDraft, setSkinDraft] = useState('');
      const [skinList, setSkinList] = useState([]);
      const [speciesDraft, setSpeciesDraft] = useState('whale');
      const [speciesList, setSpeciesList] = useState([]);
      const [personaInit, setPersonaInit] = useState(false);
      const alive = useRef(true);

      const load = useCallback(async () => {
        try {
          const next = await api('/neighbors');
          if (!alive.current) return;
          setData(next);
          setError('');
        } catch (e) {
          if (alive.current) setError(e.message || String(e));
        }
      }, []);


      useEffect(() => {
        alive.current = true;
        load();
        const timer = setInterval(load, 4000);
        return () => { alive.current = false; clearInterval(timer); };
      }, [load]);

      // Seed the personality/model/portrait drafts once, then leave them alone so
      // the 4s poll cannot overwrite what the user is typing.
      useEffect(() => {
        if (personaInit || !data || !data.personaSettings) return;
        const ps = data.personaSettings;
        setPersonaDraft(ps.personality || '');
        setModelDraft(ps.favoriteModel && ps.favoriteModel.provider ? ps.favoriteModel.provider + '/' + ps.favoriteModel.model : '');
        setPortraitDraft(ps.portrait?.text || '');
        setPortraitDays(Number(ps.portrait?.summarizeEveryDays) || 7);
        setSizeDraft(Number(data.appearance?.petSize) || 462);
        setSkinDraft(data.self?.skin || 'azure');
        if (Array.isArray(data.skins)) setSkinList(data.skins);
        setSpeciesDraft(data.self?.species || 'whale');
        if (Array.isArray(data.characters)) setSpeciesList(data.characters);
        setParentTitleDraft(ps.parentTitle || data.self?.parentTitle || '家长');
        setPersonaInit(true);
      }, [data, personaInit]);

      // Once a kid is in the house (adopted or restored elsewhere), fold the start panel away.
      useEffect(() => {
        if (adoptOpen && data && data.self && data.self.adopted !== false) setAdoptOpen(false);
      }, [data, adoptOpen]);

      const applySkin = async (id) => {
        setBusy('skin:' + id); setError(''); setMessage('');
        try {
          const r = await api('/pet/skin', 'POST', { skin: id });
          setSkinDraft(r.skin);
          setMessage('毛色换好了，看看我～');
          await load();
        } catch (e) { setError(e.message || String(e)); } finally { setBusy(''); }
      };

      const applySpecies = async (id) => {
        setBusy('species:' + id); setError(''); setMessage('');
        try {
          const r = await api('/pet/species', 'POST', { species: id });
          setSpeciesDraft(r.species);
          setMessage('形象换好了，115 个动作都换成这套啦～');
          await load();
        } catch (e) { setError(e.message || String(e)); } finally { setBusy(''); }
      };

      // ---- cloud backup actions (all via the host; the password only passes through once)
      const cloudAct = async (label, fn, okFallback) => {
        setBusy('cloud:' + label); setError(''); setMessage('');
        try {
          const r = await fn();
          if (r && r.ok) {
            if (label === 'login' || label === 'register') setCloudPass('');
            setMessage((r && r.message) || okFallback || '操作成功');
          } else {
            setError((r && r.message) || '操作失败');
          }
        } catch (e) {
          setError(String((e && e.message) || e));
        } finally {
          setBusy(''); await load();
        }
      };
      const cloudLogin = () => cloudAct('login', () => api('/cloud/login', 'POST', { username: cloudUser.trim(), password: cloudPass }), '登录成功');
      const cloudRegister = () => cloudAct('register', () => api('/cloud/register', 'POST', { username: cloudUser.trim(), password: cloudPass, code: cloudCode.trim() }), '注册并登录成功');
      const cloudLogout = () => cloudAct('logout', () => api('/cloud/logout', 'POST', {}), '已退出登录');
      const cloudBackup = () => cloudAct('backup', () => api('/cloud/backup', 'POST', {}), '备份完成');
      const cloudRestore = () => cloudAct('restore', () => api('/cloud/restore', 'POST', {}), '已从云端恢复');
      const cloudReplace = () => cloudAct('replace', () => api('/cloud/replace', 'POST', {}), '已替换云端档案');
      const cloudPause = () => cloudAct('pause', () => api('/cloud/pause', 'POST', { paused: !(data.cloud && data.cloud.paused) }), '已更新');
      const cloudDelete = () => {
        if (typeof window !== 'undefined' && window.confirm && !window.confirm('确定删除云端档案？本地孩子会保留，自动备份会暂停。')) return;
        cloudAct('delete', () => api('/cloud/delete', 'POST', {}), '云端档案已删除');
      };

      const togglePolicy = async (key) => {
        if (!data) return;
        const value = !data.policy[key];
        setBusy('policy:' + key);
        setMessage('');
        setError('');
        try {
          const r = await api('/policy', 'POST', { [key]: value });
          const msgs = {
            allowOutgoing: value ? '已允许本机桌宠去别人家串门' : '已关闭：本机桌宠会留在家里',
            allowIncoming: value ? '已允许别人来我们家串门' : '已关闭：不再接待新的访客',
            autoRoam: value ? '已开启自动放风：空闲后会自己去邻居家玩' : '已关闭自动放风',
            dndEnabled: value ? '已进入勿扰模式：不做随机动作、不接待访客、不自动出门' : '已退出勿扰模式',
            workLinkEnabled: value ? '已开启：桌宠会跟随 DSH 工作状态做动作' : '已关闭工作状态联动',
          };
          setMessage(msgs[key] || '已保存');
          if (r.ok) setData((prev) => (prev ? { ...prev, policy: r.policy || prev.policy } : prev));
          await load();
        } catch (e) { setError(e.message || String(e)); } finally { setBusy(''); }
      };

      const adjustPolicy = async (key, delta, min, max) => {
        if (!data) return;
        const next = Math.min(max, Math.max(min, (Number(data.policy[key]) || min) + delta));
        setBusy('policy:' + key);
        setError('');
        try {
          const r = await api('/policy', 'POST', { [key]: next });
          if (r.ok) setData((prev) => (prev ? { ...prev, policy: r.policy || prev.policy } : prev));
          await load();
        } catch (e) { setError(e.message || String(e)); } finally { setBusy(''); }
      };

      const saveSelfName = async (draft) => {
        setBusy('rename:self');
        setMessage('');
        setError('');
        try {
          const r = await api('/self/rename', 'POST', { name: draft });
          setMessage('本机名字已保存：' + r.renamed.deviceName);
          setEditingSelf(null);
          await load();
        } catch (e) { setError(e.message || String(e)); } finally { setBusy(''); }
      };

      const savePetName = async (draft) => {
        setBusy('rename:pet');
        setMessage('');
        setError('');
        try {
          const r = await api('/pet/rename', 'POST', { name: draft });
          setMessage('桌宠名字已保存：' + r.petName);
          setEditingPet(null);
          await load();
        } catch (e) { setError(e.message || String(e)); } finally { setBusy(''); }
      };

      const parseModel = (value) => {
        const raw = String(value || '');
        const idx = raw.indexOf('/');
        if (idx <= 0) return { provider: '', model: '' };
        return { provider: raw.slice(0, idx), model: raw.slice(idx + 1) };
      };

      const savePersona = async () => {
        setBusy('persona');
        setMessage('');
        setError('');
        try {
          await api('/persona', 'POST', { personality: personaDraft, model: parseModel(modelDraft), parentTitle: parentTitleDraft });
          setMessage('人格设定已保存');
          await load();
        } catch (e) { setError('保存失败：' + (e.message || String(e))); } finally { setBusy(''); }
      };

      const savePortrait = async () => {
        setBusy('portrait');
        setMessage('');
        setError('');
        try {
          await api('/persona', 'POST', { portrait: { text: portraitDraft, summarizeEveryDays: portraitDays } });
          setMessage('家长画像已保存');
          await load();
        } catch (e) { setError('保存失败：' + (e.message || String(e))); } finally { setBusy(''); }
      };

      const saveSize = async () => {
        setBusy('size');
        setMessage('');
        setError('');
        try {
          const r = await api('/appearance', 'POST', { petSize: sizeDraft });
          setSizeDraft(r.petSize || sizeDraft);
          setMessage('形象大小已保存：' + (r.petSize || sizeDraft) + 'px');
          await load();
        } catch (e) { setError('保存失败：' + (e.message || String(e))); } finally { setBusy(''); }
      };

      const summarizeNow = async () => {
        setBusy('summarize');
        setMessage('');
        setError('');
        try {
          const r = await api('/portrait/summarize', 'POST', {});
          if (r.ok) {
            setPortraitDraft(r.text || '');
            setMessage('已总结 ' + (r.messageCount || 0) + ' 条对话（' + (r.model || '') + '）');
          } else {
            setError(r.message || ('总结失败：' + (r.reason || '')));
          }
          await load();
        } catch (e) { setError('总结失败：' + (e.message || String(e))); } finally { setBusy(''); }
      };

      const saveName = async (instanceId, draft) => {
        setBusy('rename:' + instanceId);
        setMessage('');
        setError('');
        try {
          const r = await api('/neighbors/rename', 'POST', { instanceId, name: draft });
          setMessage('已保存名字：' + r.renamed.name);
          setEditing(null);
          await load();
        } catch (e) { setError(e.message || String(e)); } finally { setBusy(''); }
      };

      const visit = async (neighbor) => {
        if (data.incoming && data.incoming.active) { setError('家里有客人，先陪客人玩，等 TA 回家再出门'); return; }
        if (data.policy.dndEnabled) { setError('勿扰模式中，桌宠不会出门'); return; }
        if (!data.policy.allowOutgoing) { setError('你已关闭「允许到别人家串门」，桌宠会留在家里'); return; }
        if (!neighbor.accepting) { setError('「' + neighbor.name + '」现在不接待访客'); return; }
        setBusy('visit:' + neighbor.instanceId);
        setMessage('');
        setError('');
        try {
          const r = await api('/roam', 'POST', { instanceId: neighbor.instanceId });
          setMessage('已送 ' + (r.guestIds ? r.guestIds.length : 0) + ' 只桌宠去「' + neighbor.name + '」家串门');
          await load();
        } catch (e) {
          const map = {
            'outgoing-disabled': '你已关闭「允许到别人家串门」',
            'incoming-disabled': '对方现在不接待访客',
            'host-away': 'TA 家的孩子不在家，去也碰不上，先不去啦',
            'guest-here': 'TA 家的孩子正在你家做客，先送 TA 回家再去',
            'guests-home': '家里有客人，先陪客人玩，等 TA 回家再出门',
            'no-kid': '那家还没领养孩子，等 TA 领养了再去',
            dnd: '当前是勿扰模式，桌宠不会出门',
            full: '对方客厅已经坐满啦（最多 6 只）',
            'unknown-peer': '邻居信息已过期，请稍候重试',
            unreachable: '连不上对方，可能离线或不在同一网络',
            'no-pets': '本机桌宠正在串门中，没有可出门的桌宠',
          };
          setError(map[e.message] || ('串门失败：' + (e.message || String(e))));
        } finally { setBusy(''); }
      };

      const chatWith = async (neighbor) => {
        setBusy('chat:' + neighbor.instanceId);
        setMessage('');
        setError('');
        try {
          const r = await api('/chat', 'POST', { instanceId: neighbor.instanceId });
          setMessage(r.model && r.model.available
            ? '已和「' + neighbor.name + '」聊起来啦（模型：' + r.model.provider + '/' + r.model.model + '）'
            : '已和「' + neighbor.name + '」聊起来啦（未配置模型，使用内置台词）');
        } catch (e) {
          setError('聊天发起失败：' + (e.message || String(e)));
        } finally { setBusy(''); }
      };

      const recall = async (visit) => {
        setBusy('recall:' + visit.migrationId);
        setMessage('');
        setError('');
        try {
          const r = await api('/recall', 'POST', { instanceId: visit.peerInstanceId, migrationId: visit.migrationId });
          setMessage(r.ok ? '访客已回家' : '召回失败：' + (r.reason || ''));
          await load();
        } catch (e) { setError(e.message || String(e)); } finally { setBusy(''); }
      };

      if (!data) {
        return h('div', { style: S.root },
          error ? h('div', { style: S.err }, '读取邻居失败：' + error) : h('div', { style: S.muted }, '正在读取邻居…'),
          error ? h('button', { style: S.btn, onClick: load }, '重试') : null);
      }

      const neighbors = data.neighbors || [];
      const outgoing = data.outgoing || [];
      const policy = data.policy || { allowOutgoing: true, allowIncoming: true };
      const neighborName = (id) => (neighbors.find((n) => n.instanceId === id) || {}).name || '邻居';

      // ---- local machine card
      const renderSelfEdit = () => {
        if (!editingSelf) return null;
        const input = h('input', {
          style: S.input, type: 'text', maxLength: 32, autoFocus: true,
          placeholder: '留空则用电脑名 ' + data.self.systemName,
          value: editingSelf.draft,
          onChange: (ev) => setEditingSelf({ draft: ev.target.value }),
          onKeyDown: (ev) => {
            if (ev.key === 'Enter') saveSelfName(editingSelf.draft);
            if (ev.key === 'Escape') setEditingSelf(null);
          },
        });
        return h('div', { style: S.row }, input, h('div', { style: S.actions },
          h('button', { style: S.btnPrimary, disabled: busy === 'rename:self', onClick: () => saveSelfName(editingSelf.draft) }, '保存'),
          h('button', { style: S.btn, onClick: () => setEditingSelf(null) }, '取消')));
      };
      const selfCard = h('div', { style: S.card },
        h('div', { style: S.row },
          h('div', { style: S.nameRow },
            h('span', { style: S.subTitle }, '这个家'),
            h('span', { style: S.name }, data.self.deviceName),
            data.self.customName ? h('span', { style: S.muted }, '电脑名：' + data.self.systemName) : null),
          editingSelf ? null : h('button', {
            style: S.btn,
            onClick: () => setEditingSelf({ draft: data.self.customName ? data.self.deviceName : '' }),
          }, '改名')),
        h('div', { style: S.muted }, '本机名字默认取电脑名，邻居看到的就是它；也可以改成你喜欢的名字（留空保存恢复电脑名）。'),
        h('div', { style: S.row },
          h('div', { style: S.nameRow },
            h('span', { style: S.name }, '桌宠名字：' + (data.self.petName || '大肥鱼')),
            h('span', { style: S.muted }, '来访客人会带上来源机器的名字，不会重名')),
          editingPet ? null : h('button', {
            style: S.btn,
            onClick: () => setEditingPet({ draft: data.self.petName || '大肥鱼' }),
          }, '改名')),
        h('div', { style: S.muted }, '亲密度：❤️ ' + ((data.self.stats && data.self.stats.affection) || 0) + ' · 已投喂 ' + ((data.self.stats && data.self.stats.feedCount) || 0) + ' 次（投喂请在她身上点右键）'),
        renderSelfEdit(),
        editingPet
          ? h('div', { style: S.row },
              h('input', {
                style: S.input, type: 'text', maxLength: 24, autoFocus: true, placeholder: '给桌宠起个名字',
                value: editingPet.draft,
                onChange: (ev) => setEditingPet({ draft: ev.target.value }),
                onKeyDown: (ev) => {
                  if (ev.key === 'Enter') savePetName(editingPet.draft);
                  if (ev.key === 'Escape') setEditingPet(null);
                },
              }),
              h('div', { style: S.actions },
                h('button', { style: S.btnPrimary, disabled: busy === 'rename:pet', onClick: () => savePetName(editingPet.draft) }, '保存'),
                h('button', { style: S.btn, onClick: () => setEditingPet(null) }, '取消')))
          : null);

      // ---- personality / model / owner portrait
      const ps = data.personaSettings || {};
      const modelOptions = [{ value: '', label: '跟随当前对话模型' + (ps.currentModel ? '（' + ps.currentModel.provider + '/' + ps.currentModel.model + '）' : '') }]
        .concat((data.availableModels || []).map((m) => ({ value: m.provider + '/' + m.model, label: m.provider + ' / ' + m.name })));
      const modelSelect = h('select', {
        style: { ...S.input, minWidth: '220px' },
        value: modelDraft,
        onChange: (ev) => setModelDraft(ev.target.value),
      }, modelOptions.map((opt) => h('option', { key: opt.value || 'follow', value: opt.value }, opt.label)));
      const portrait = ps.portrait || {};
      const portraitUpdated = Number(portrait.updatedAt) > 0
        ? new Date(Number(portrait.updatedAt)).toLocaleString()
        : '还没总结过';
      const personaCard = h('div', { style: S.card },
        h('div', { style: S.row },
          h('span', { style: S.subTitle }, '崽的设定'),
          h('span', { style: S.muted }, '聊天用：' + (data.modelInfo && data.modelInfo.available
            ? data.modelInfo.provider + '/' + data.modelInfo.model
            : '当前没有可用模型'))),
        h('div', { style: S.muted }, '这台电脑是大肥鱼的家，你是她的家长，她是你的孩子。性格设定会写进她聊天的系统提示词，让两只桌宠聊天时更像“你的那只”。'),
        h('div', { style: S.row },
          h('div', { style: S.nameRow },
            h('span', { style: S.name }, '孩子怎么称呼你'),
            h('input', {
              style: { ...S.input, width: '96px', minWidth: '96px', textAlign: 'center' }, type: 'text', maxLength: 8,
              placeholder: '家长', value: parentTitleDraft,
              onChange: (ev) => setParentTitleDraft(ev.target.value),
            }),
            ['家长', '爸爸', '妈妈'].map((k) => h('button', { key: k, style: { ...S.btn, ...(parentTitleDraft === k ? { borderColor: '#2f6feb', color: '#2f6feb' } : {}) }, onClick: () => setParentTitleDraft(k) }, k))),
          h('span', { style: S.muted }, '孩子聊天、画像和记忆都会用这个称呼')),
        h('textarea', {
          style: { ...S.input, width: '100%', minHeight: '72px', resize: 'vertical', fontFamily: 'inherit' },
          maxLength: 2000,
          placeholder: '例如：有点傲娇、爱吐槽，喜欢奶茶和晒太阳，说话简短带点小脾气。',
          value: personaDraft,
          onChange: (ev) => setPersonaDraft(ev.target.value),
        }),
        h('div', { style: S.row },
          h('div', { style: S.nameRow },
            h('span', { style: S.name }, '聊天模型'),
            h('span', { style: S.muted }, '选择她聊天时使用的模型')),
          modelSelect),
        h('div', { style: S.actions },
          h('button', { style: S.btnPrimary, disabled: busy === 'persona', onClick: savePersona }, busy === 'persona' ? '保存中…' : '保存人格与模型')),
        h('div', { style: S.nameRow },
          h('span', { style: S.name }, '形象'),
          h('span', { style: S.muted }, '换一整个孩子：每套形象都是同一批 115 段动作，只是画得不一样')),
        h('div', { style: S.nameRow }, speciesList.map((x) => h('button', {
          key: x.id,
          type: 'button',
          style: { ...S.btn, ...(x.id === speciesDraft ? { borderColor: '#2f6feb', color: '#2f6feb', fontWeight: 600 } : {}) },
          title: x.hint,
          disabled: busy.indexOf('species:') === 0,
          onClick: () => applySpecies(x.id),
        }, (x.id === speciesDraft ? '✓ ' : '') + x.name))),
        h('div', { style: S.nameRow },
          h('span', { style: S.name }, '毛色'),
          h('span', { style: S.muted }, '给她换一身颜色，115 个动作全都跟着变色')),
        h('div', { style: S.nameRow }, skinList.map((x) => h('button', {
          key: x.id,
          type: 'button',
          className: 'dpr-swatch' + (x.id === skinDraft ? ' is-on' : ''),
          style: { background: x.accent },
          title: x.name + ' · ' + x.hint,
          'aria-label': x.name,
          disabled: busy.indexOf('skin:') === 0,
          onClick: () => applySkin(x.id),
        }, x.id === skinDraft ? '✓' : ''))),
        h('div', { style: S.row },
          h('div', { style: S.nameRow },
            h('span', { style: S.name }, '形象大小'),
            h('span', { style: S.muted }, '拖动滑块调整孩子在桌面 / 网页里的显示大小')),
          h('div', { style: S.actions },
            h('input', {
              type: 'range', min: 260, max: 720, step: 20, value: sizeDraft,
              style: { width: '160px' },
              onChange: (ev) => setSizeDraft(Number(ev.target.value) || 462),
            }),
            h('span', { style: S.muted }, sizeDraft + 'px'),
            h('button', { style: S.btnPrimary, disabled: busy === 'size', onClick: saveSize }, busy === 'size' ? '保存中…' : '应用'))),
        h('div', { style: { height: '1px', background: 'var(--dsw-alias-border-primary, rgba(128,128,128,.2))', margin: '4px 0' } }),
        h('div', { style: S.row },
          h('div', { style: S.nameRow },
            h('span', { style: S.name }, '家长画像'),
            h('span', { style: S.muted }, '上次总结：' + portraitUpdated)),
          h('div', { style: S.actions },
            h('span', { style: S.muted }, '每'),
            h('input', {
              style: { ...S.input, width: '64px', minWidth: '64px' }, type: 'number', min: 1, max: 90,
              value: portraitDays,
              onChange: (ev) => setPortraitDays(Math.min(90, Math.max(1, Number(ev.target.value) || 1))),
            }),
            h('span', { style: S.muted }, '天自动总结一次'))),
        h('div', { style: S.muted }, '她会从你最近发给 DSH 的真实消息里总结“我的家长是什么样的人”——只写性格、偏好和相处方式，不涉及具体任务或项目；两只桌宠聊到各自家长时就用这份画像，不会编造。'),
        h('textarea', {
          style: { ...S.input, width: '100%', minHeight: '80px', resize: 'vertical', fontFamily: 'inherit' },
          maxLength: 1500,
          placeholder: '点「立即总结」让她根据最近的对话生成，也可以手动修改。',
          value: portraitDraft,
          onChange: (ev) => setPortraitDraft(ev.target.value),
        }),
        h('div', { style: S.actions },
          h('button', { style: S.btnPrimary, disabled: busy === 'portrait', onClick: savePortrait }, busy === 'portrait' ? '保存中…' : '保存画像与频率'),
          h('button', { style: S.btn, disabled: busy === 'summarize', onClick: summarizeNow }, busy === 'summarize' ? '总结中…' : '立即总结')));

      // ---- token usage helpers (per-neighbor shown in 我的邻居, totals in 旅行手账)
      const ts = data.tokenStats || { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, last: null, peers: [], portrait: {} };
      const fmtN = (n) => Number(n || 0).toLocaleString();
      const fmtTime = (t) => (Number(t) > 0 ? new Date(Number(t)).toLocaleString() : '—');
      const tokenByPeer = new Map((ts.peers || []).map((p) => [p.instanceId, p]));

      // ---- consent switches
      const policyRow = (key, title, hint) => h('div', { style: S.row },
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 220px' } },
          h('span', { style: S.name }, title),
          h('span', { style: S.muted }, hint)),
        h(Toggle, { checked: Boolean(policy[key]), disabled: busy === 'policy:' + key, label: title, onChange: () => togglePolicy(key) }));
      const stepBtn = (label, key, delta, min, max, disabled) => h('button', {
        style: { ...S.btn, padding: '3px 9px', ...(disabled ? S.btnDisabled : {}) },
        disabled,
        onClick: () => adjustPolicy(key, delta, min, max),
      }, label);
      const numberRow = (key, title, hint, unit, step, min, max) => h('div', { style: S.row },
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 220px' } },
          h('span', { style: S.name }, title),
          h('span', { style: S.muted }, hint)),
        h('div', { style: S.actions },
          stepBtn('－', key, -step, min, max, busy === 'policy:' + key || (Number(policy[key]) || min) <= min),
          h('span', { style: { minWidth: '54px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' } }, (policy[key] || min) + ' ' + unit),
          stepBtn('＋', key, step, min, max, busy === 'policy:' + key || (Number(policy[key]) || min) >= max)));
      const switchesCard = h('div', { style: S.card },
        h('div', { style: S.subTitle }, '日常与串门'),
        policyRow('allowOutgoing', '允许到别人家串门', '开启后，本机桌宠可以去邻居家；关闭后它只留在家里。'),
        policyRow('allowIncoming', '允许别人来我们家串门', '开启后，邻居可以把桌宠送到本机做客；关闭后不再接待新访客。'),
        h('div', { style: { height: '1px', background: 'var(--dsw-alias-border-primary, rgba(128,128,128,.22))' } }),
        policyRow('autoRoam', '自动放风', '开启后，空闲达到设定时间、且没有正在忙的工作时，桌宠会自己挑一位在线邻居去玩，到时间自动回家。'),
        numberRow('autoRoamAfterMinutes', '空闲多久后自动出门', '在 DSH 没有进行中的任务、且没有互动达到这个时间后触发。', '分钟', 5, 5, 240),
        numberRow('autoVisitMinutes', '出门多久后自动回家', '自动放风的串门到点后由本机自动召回。', '分钟', 5, 5, 240),
        numberRow('chatMaxRounds', '每次对话最多几轮', '每轮 = 双方各说一句。你和邻居各自设置上限时，整体以较小的那个为准；到上限前会让大肥鱼自然收尾。', '轮', 1, 1, 20),
        numberRow('visitPlayMinutes', '串门多久玩一次小游戏', '客人留在家里时，每隔这么久两只孩子玩一局猜拳（接待方发起；1–60 分钟）。', '分钟', 1, 1, 60),
        policyRow('dndEnabled', '勿扰 / 专注模式', '开启后桌宠乖乖待机：不做随机动作、不跟随工作状态、不接待访客、也不自动出门。手动点播动作仍可使用。'),
        policyRow('workLinkEnabled', '跟随 DSH 工作状态做动作', 'Agent 思考、调用工具、等待批准、完成、出错时，桌宠会切换原版对应的工作状态动画。'));

      // ---- incoming / outgoing status
      const sendGuestHome = async (migrationId) => {
        setBusy('sendhome:' + migrationId); setError(''); setMessage('');
        try {
          await api('/guests/send-home', 'POST', migrationId ? { migrationId } : {});
          setMessage('已经通知对方来接孩子回家啦～');
          await load();
        } catch (e) { setError(e.message || String(e)); } finally { setBusy(''); }
      };
      const incomingCard = data.incoming
        ? h('div', { style: S.card },
            h('div', { style: S.nameRow },
              h('span', { style: S.name }, '有客人在家'),
              h('span', { style: S.badgeOn }, (data.incoming.from || '邻居') + ' 的 ' + (data.incoming.petCount || 0) + ' 只桌宠')),
            h('div', { style: S.muted }, '客人是别人家的孩子。玩够了可以送 TA 回家——由对方自己把 TA 接回去，进度和数据都不会丢。'),
            ...(data.incoming.visitors || []).map((v) => h('div', { key: v.migrationId, style: S.row },
              h('span', null, (v.guestNames || []).join('、') || '小客人', ' 正在你家做客'),
              h('button', {
                style: S.btn,
                disabled: busy === 'sendhome:' + v.migrationId,
                onClick: () => sendGuestHome(v.migrationId),
              }, busy === 'sendhome:' + v.migrationId ? '正在送…' : '🏠 送 TA 回家'))))
          : null;
      const outgoingCard = outgoing.length
        ? h('div', { style: S.card }, h('div', { style: S.subTitle }, '在外面玩'),
            ...outgoing.map((v) => {
              const btn = h('button', { style: S.btn, disabled: busy === 'recall:' + v.migrationId, onClick: () => recall(v) }, '召回');
              return h('div', { key: v.migrationId, style: S.row },
                h('span', null, '你的 ' + (v.petIds ? v.petIds.length : 0) + ' 只桌宠在「' + neighborName(v.peerInstanceId) + '」家做客' + (v.auto && v.autoReturnAt ? '（约 ' + new Date(v.autoReturnAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) + ' 自动回家）' : '')),
                btn);
            }))
        : null;

      // ---- neighbor card
      const renderEditRow = (n) => {
        if (!editing || editing.instanceId !== n.instanceId) return null;
        const input = h('input', {
          style: S.input, type: 'text', maxLength: 32, autoFocus: true,
          placeholder: '留空则用机器名 ' + n.deviceName,
          value: editing.draft,
          onChange: (ev) => setEditing({ instanceId: n.instanceId, draft: ev.target.value }),
          onKeyDown: (ev) => {
            if (ev.key === 'Enter') saveName(n.instanceId, editing.draft);
            if (ev.key === 'Escape') setEditing(null);
          },
        });
        return h('div', { style: S.row }, input, h('div', { style: S.actions },
          h('button', { style: S.btnPrimary, disabled: busy === 'rename:' + n.instanceId, onClick: () => saveName(n.instanceId, editing.draft) }, '保存'),
          h('button', { style: S.btn, onClick: () => setEditing(null) }, '取消')));
      };

      const renderNeighbor = (n) => {
        const isEditing = Boolean(editing && editing.instanceId === n.instanceId);
        const visiting = busy === 'visit:' + n.instanceId;
        const guestsHome = Boolean(data.incoming && data.incoming.active);
        const blocked = !n.online || !n.accepting || !policy.allowOutgoing || policy.dndEnabled || guestsHome;
        const renameBtn = isEditing ? null : h('button', {
          style: S.btn,
          onClick: () => setEditing({ instanceId: n.instanceId, draft: n.customName ? n.name : '' }),
        }, '改名');
        const goLabel = visiting ? '出发中…' : guestsHome ? '家里有客人' : !n.online ? '离线' : n.hasKid === false ? '还没领养' : n.away ? '孩子不在家' : !n.accepting ? '暂不接待' : policy.dndEnabled ? '勿扰中' : !policy.allowOutgoing ? '已停止出门' : '去 TA 家串门';
        const goTitle = guestsHome ? '家里有客人，先陪客人玩，等 TA 回家再出门' : !n.online ? '对方离线，等 TA 上线后再串门'
          : n.hasKid === false ? '那家还没有领养孩子，等 TA 领养了再去'
          : n.away ? 'TA 家的孩子也不在家，去了碰不上，等 TA 回来再去'
            : !n.accepting ? '对方关闭了「允许别人来我们家串门」'
              : policy.dndEnabled ? '勿扰模式中，不会出门' : !policy.allowOutgoing ? '你关闭了「允许到别人家串门」' : '带本机桌宠去这一家';
        const goBtn = h('button', {
          style: { ...S.btnPrimary, ...((blocked || visiting) ? S.btnDisabled : {}) },
          disabled: blocked || visiting,
          title: goTitle,
          onClick: () => visit(n),
        }, goLabel);
        const tk = tokenByPeer.get(n.instanceId);
        const tokenLine = h('div', { style: S.muted },
          tk
            ? 'Token：共 ' + fmtN(tk.totalTokens) + '（入 ' + fmtN(tk.inputTokens) + ' / 出 ' + fmtN(tk.outputTokens) + '）· ' + fmtN(tk.calls) + ' 次 · 上一次 ' + fmtTime(tk.lastAt)
            : 'Token：还没和 TA 聊过天');
        const fm = n.friendMemory && Array.isArray(n.friendMemory.facts) && n.friendMemory.facts.length ? n.friendMemory : null;
        const memoryLine = fm
          ? h('div', { style: S.muted, title: '孩子和「' + n.name + '」一起经历过的小事；下次见面聊天时会自然想起（不会编造）' },
              '共同回忆：' + fm.facts.slice(-3).map((x) => x.text).join('；'))
          : null;
        return h('div', { key: n.instanceId, style: S.card },
          h('div', { style: S.row },
            h('div', { style: S.nameRow },
              h('span', { style: S.name }, n.name),
              h('span', { style: n.online ? S.badgeOn : S.badgeOff }, n.online ? '在线' : '离线'),
              n.online && n.away ? h('span', { style: S.badgeWarn }, '孩子不在家') : null,
              n.online && !n.away && !n.accepting ? h('span', { style: S.badgeWarn }, '暂不接待') : null,
              n.friendship ? h('span', { style: S.badgeGo, title: '一起玩过 ' + n.friendship.visits + ' 次串门 · 收到 ' + n.friendship.giftsReceived + ' 份礼物 · 玩过 ' + n.friendship.games + ' 次游戏' }, n.friendship.title + ' · 好感 ' + n.friendship.score) : null,
              n.chatMaxRounds ? h('span', { style: S.muted, title: '对方设置的每次对话最多几轮；整体上限取双方较小值' }, '对话上限 ' + n.chatMaxRounds + ' 轮') : null,
              n.customName ? h('span', { style: S.muted }, '机器名：' + n.deviceName) : null,
              n.petCount ? h('span', { style: S.muted }, n.petCount + ' 只桌宠') : null,
              n.hasKid === false ? h('span', { style: S.muted }, '这家还没领养孩子') : null,
              n.hosting ? h('span', { style: S.badgeGo }, (n.hostingName || 'TA') + ' 正在你家做客') : null),
            h('div', { style: S.actions }, renameBtn,
              n.online ? h('button', { style: S.btn, disabled: busy === 'chat:' + n.instanceId, onClick: () => chatWith(n) }, busy === 'chat:' + n.instanceId ? '发起中…' : '聊两句') : null,
              goBtn)),
          renderEditRow(n),
          tokenLine,
          memoryLine);
      };

      const neighborCard = h('div', { style: S.card },
        h('div', { style: S.row },
          h('span', { style: S.subTitle }, '邻居家'),
          h('span', { style: S.muted }, neighbors.length ? '点「去 TA 家串门」选择一家' : '等待发现邻居')),
        h('div', { style: S.muted }, '同一 Wi-Fi 下也装了本插件的电脑会自动出现在这里，不需要配对码。'),
        h('div', { style: S.muted }, 'Token 消耗按邻居统计；总量与上一次在「旅行手账」里看。'),
        neighbors.length === 0
          ? h('div', { style: S.muted }, '还没有发现邻居：请确认另一台机器也安装并启用了 dsh-desk-kid，且两台机器在同一局域网。')
          : neighbors.map(renderNeighbor));

      // Startup update check (host: /neighbors.update): show a notice card + version when
      // the repository's package.json is newer than this installed copy.
      const updateInfo = data.update && typeof data.update === 'object' ? data.update : null;
      const versionText = data.version || (updateInfo && updateInfo.current) || '';
      const updateCard = updateInfo && updateInfo.hasUpdate
        ? h('div', { style: S.card },
            h('div', { style: S.row },
              h('span', { style: S.subTitle }, '发现新版本'),
              h('span', { style: S.badgeWarn }, 'v' + updateInfo.current + ' → v' + updateInfo.latest)),
            h('div', { style: S.muted }, '在 DSH 的「插件」页把「谁家小孩」更新（或重新安装）一次即可；也可以让 agent 执行：用 plugin_manager 重新安装 github:justsosoG/dsh-desk-kid。'),
            h('div', { style: S.muted }, '更新只替换插件代码，不会动孩子：名字、记忆、手账都在本机文件里。'))
        : null;

      // ---- cloud backup card
      const c = data.cloud && typeof data.cloud === 'object' ? data.cloud : null;
      const cloudFmtTime = (ms) => (Number(ms) > 0 ? new Date(Number(ms)).toLocaleString('zh-CN', { hour12: false }) : '—');
      const fmtSize = (n) => (Number(n) > 1024 ? (Number(n) / 1024).toFixed(1) + ' KB' : (Number(n) || 0) + ' B');
      const cloudStateText = {
        synced: '已自动备份', dirty: '有改动，稍后自动备份', paused: '自动备份已暂停',
        'cloud-only': '云端有这个孩子，本机还没有', conflict: '本机与云端的孩子不是同一个',
        elsewhere: '孩子现在住在另一台电脑上', 'moved-away': '孩子已经搬到新家，这台电脑已退养',
        'auth-expired': '登录已过期，请重新登录', error: '同步出现问题',
      };
      let cloudCard = null;
      if (c) {
        const busyCloud = busy.indexOf('cloud:') === 0;
        if (!c.loggedIn) {
          cloudCard = h('div', { style: S.card },
            h('div', { style: S.row }, h('span', { style: S.subTitle }, '云端备份'), h('span', { style: S.muted }, c.baseUrl)),
            h('div', { style: S.muted }, '登录后孩子会自动备份到云端（端到端加密，服务器只见密文）；换电脑时登录同一账号即可把孩子接回来。会保存：孩子档案、性格与称呼、亲子/朋友记忆、家长画像、成长手账、好感与 token 统计、偏好设置（大小/毛色/串门/自动放风/勿扰/工作联动/收藏模型等）。不上云：密钥、登录令牌、邻居地址、设备身份和串门中的临时状态。忘记密码无法找回，请牢记。'),
            h('div', { style: S.actions },
              h('input', { style: S.input, type: 'text', placeholder: '用户名（3–32 位字母/数字/下划线）', value: cloudUser, autoComplete: 'username', maxLength: 32, onChange: (ev) => setCloudUser(ev.target.value) }),
              h('input', { style: S.input, type: 'password', placeholder: '密码（至少 8 位）', value: cloudPass, autoComplete: 'current-password', maxLength: 128, onChange: (ev) => setCloudPass(ev.target.value) }),
              h('input', { style: { ...S.input, width: '150px', minWidth: '110px' }, type: 'text', placeholder: '邀请码（可选）', value: cloudCode, maxLength: 64, onChange: (ev) => setCloudCode(ev.target.value) })),
            h('div', { style: S.actions },
              h('button', { style: S.btnPrimary, disabled: busyCloud || !cloudUser.trim() || !cloudPass, onClick: cloudLogin }, busy === 'cloud:login' ? '登录中…' : '登录'),
              h('button', { style: S.btn, disabled: busyCloud || !cloudUser.trim() || cloudPass.length < 8, onClick: cloudRegister }, busy === 'cloud:register' ? '注册中…' : '注册并登录')),
            h('div', { style: S.muted }, '注册时如果管理员设置了邀请码，请一并填写。'));
        } else {
          const k = c.cloud;
          const showRestore = Boolean(k && (!c.local.adopted || k.kidId !== c.local.kidId || !k.home));
          const showReplace = Boolean(c.local.adopted && k && k.kidId !== c.local.kidId);
          const showBackup = Boolean(c.local.adopted && (!k || k.kidId === c.local.kidId));
          let stateLine = cloudStateText[c.state] || c.state || '';
          if (c.state === 'synced') stateLine += '（上次同步 ' + cloudFmtTime(c.lastSyncedAt) + '）';
          if (c.state === 'elsewhere' && k) stateLine = '孩子现在住在「' + (k.homeDeviceName || '另一台电脑') + '」，要在这台电脑上用请点「搬到这台」';
          const localName = c.local.adopted ? c.local.kidName : '';
          cloudCard = h('div', { style: S.card },
            h('div', { style: S.row },
              h('span', { style: S.subTitle }, '云端备份'),
              h('span', { style: c.state === 'synced' ? S.badgeOn : (c.state === 'error' || c.state === 'auth-expired' || c.state === 'moved-away' ? S.badgeWarn : S.badgeGo) }, stateLine),
              h('span', { style: S.muted }, c.username + ' · ' + c.baseUrl)),
            k ? h('div', { style: S.muted }, '云端孩子：' + ((k.meta && k.meta.kidName) || '—') + ' · 版本 ' + k.revision + ' · ' + fmtSize(k.size) + ' · 住在「' + (k.homeDeviceName || '未知设备') + '」' + (k.home ? '（就是这台）' : '') + ' · 更新于 ' + cloudFmtTime(k.updatedAt)) : h('div', { style: S.muted }, '云端还没有孩子档案：领养孩子后会自动创建并备份。'),
            c.local.adopted ? h('div', { style: S.muted }, '本机孩子：' + localName + (k && k.kidId === c.local.kidId ? '（与云端同一个孩子）' : '')) : null,
            c.conflict ? h('div', { style: S.warn || S.muted }, '本机孩子和云端的孩子不是同一个。请选择：恢复云端的孩子（替换本机），或用本机孩子替换云端（会删掉云端旧档案）。') : null,
            c.lastError ? h('div', { style: S.err }, '云端：' + c.lastError) : null,
            h('div', { style: S.actions },
              showRestore ? h('button', { style: S.btnPrimary, disabled: busyCloud, onClick: cloudRestore }, busy === 'cloud:restore' ? '正在搬…' : (c.conflict ? '恢复云端的孩子（替换本机）' : '从云端恢复（搬到这台）')) : null,
              showReplace ? h('button', { style: S.btn, disabled: busyCloud, onClick: cloudReplace }, busy === 'cloud:replace' ? '正在替换…' : '用本机孩子替换云端') : null,
              showBackup ? h('button', { style: S.btn, disabled: busyCloud, onClick: cloudBackup }, busy === 'cloud:backup' ? '备份中…' : '立即备份') : null,
              showBackup ? h('button', { style: S.btn, disabled: busyCloud, onClick: cloudPause }, c.paused ? '恢复自动备份' : '暂停自动备份') : null,
              c.cloud ? h('button', { style: S.btn, disabled: busyCloud, onClick: cloudDelete }, busy === 'cloud:delete' ? '删除中…' : '删除云端档案') : null,
              h('button', { style: S.btn, disabled: busyCloud, onClick: cloudLogout }, '退出登录')),
            h('div', { style: S.muted }, '自动备份：登录即开启，内容变化后约 30 秒上传；端到端加密。保存孩子档案、记忆与画像、朋友共同回忆、成长手账、好感与 token 统计和偏好设置；不上云：密钥、令牌、邻居地址、设备身份与串门中的临时状态。忘记密码无法找回。'));
        }
      }

      const header = h('div', { style: S.header },
        h('h2', { style: S.title }, '谁家小孩'),
        h('span', { style: S.badgeGo }, '共 ' + data.total + ' 位邻居 · ' + data.onlineCount + ' 位在线'),
        versionText ? h('span', { style: S.muted }, 'v' + versionText) : null);

      // Nothing to configure until there is a kid in the house.
      if (data.self && data.self.adopted === false) {
        const adoptCard = h('div', { style: S.card },
          h('div', { style: S.row }, h('span', { style: S.subTitle }, '领养一个孩子')),
          h('div', { style: S.muted }, '这台电脑上还没有孩子。第一次养，可以领养一个新孩子并顺手注册云端备份；之前在别的电脑上养过，就登录旧账号把孩子搬过来。'),
          adoptOpen
            ? h(React.Fragment, null,
                h(AdoptStart, {
                  variant: 'inline', initialMode: adoptMode,
                  onDone: (result) => { setAdoptOpen(false); if (result && result.message) setMessage(result.message); load(); },
                }),
                h('div', { style: S.actions },
                  h('button', { type: 'button', style: S.btn, onClick: () => setAdoptOpen(false) }, '收起')))
            : h('div', { style: S.actions },
                h('button', { type: 'button', style: S.btnPrimary, onClick: () => { setAdoptMode('adopt'); setAdoptOpen(true); setError(''); setMessage(''); } }, '🍼 领养新孩子'),
                h('button', { type: 'button', style: S.btn, onClick: () => { setAdoptMode('move'); setAdoptOpen(true); setError(''); setMessage(''); } }, '🏠 已有孩子搬到新家')));
        return h('div', { style: S.root },
          h('style', { key: 'dpr-adopt-css' }, ADOPT_CSS + '\n' + ADOPT_START_CSS),
          header,
          message ? h('div', { style: S.ok }, message) : null,
          error ? h('div', { style: S.err }, error) : null,
          updateCard,
          adoptCard,
          cloudCard,
          neighborCard);
      }

      return h('div', { style: S.root },
        h('style', { key: 'dpr-adopt-css' }, ADOPT_CSS + '\n' + ADOPT_START_CSS),
        header,
        message ? h('div', { style: S.ok }, message) : null,
        error ? h('div', { style: S.err }, error) : null,
        updateCard,
        cloudCard,
        selfCard,
        personaCard,
        switchesCard,
        incomingCard,
        outgoingCard,
        neighborCard);
    }

    function JournalSettings() {
      const [data, setData] = useState(null);
      const [error, setError] = useState('');
      const alive = useRef(true);
      useEffect(() => {
        alive.current = true;
        const load = async () => {
          try {
            const r = await api('/journal');
            if (alive.current) { setData(r); setError(''); }
          } catch (e) { if (alive.current) setError(e.message || String(e)); }
        };
        load();
        const timer = setInterval(load, 5000);
        return () => { alive.current = false; clearInterval(timer); };
      }, []);
      if (!data) return h('div', { style: S.root }, h('div', { style: error ? S.err : S.muted }, error ? '读取旅行手账失败：' + error : '正在翻看旅行手账…'));
      const stats = data.stats || {};
      const tokens = data.tokens || {};
      const fmtN = (n) => Number(n || 0).toLocaleString();
      const lastTok = tokens.last || null;
      const fmt = (at) => { try { return new Date(at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
      const statCard = (label, value, hint) => h('div', { key: label, style: { ...S.card, flex: '1 1 140px', minWidth: '140px', gap: '2px' } },
        h('span', { style: S.muted }, label),
        h('span', { style: { fontSize: '22px', fontWeight: 700, lineHeight: 1.3 } }, value),
        hint ? h('span', { style: S.muted }, hint) : null);
      const info = {
        departure: { icon: '🚪', title: (e) => '去「' + (e.to || '邻居') + '」家串门' },
        visit: { icon: '🛬', title: (e) => '「' + (e.from || '邻居') + '」来家里做客' },
        farewell: { icon: '🏠', title: (e) => '「' + (e.from || '邻居') + '」的桌宠回家了' },
        return: { icon: '🚪↩️', title: (e) => '去「' + (e.to || '邻居') + '」家，扑了个空' },
        gift: { icon: '🎁', title: (e) => '收到「' + (e.from || '邻居') + '」的礼物' },
        game: { icon: '🎮', title: (e) => '和「' + (e.from || '邻居') + '」猜拳' },
      };
      const entries = (data.entries || []).filter((e) => info[e.kind]);
      return h('div', { style: S.root },
        h('div', { style: S.header }, h('h2', { style: S.title }, '成长手账'), h('span', { style: S.badgeGo }, '串门足迹与明信片')),
        h('div', { style: S.muted }, '每次出门、做客、回家、收到礼物和猜拳都会自动记成一页手账。'),
        h('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap' } },
          statCard('出门次数', stats.totalTrips || 0, stats.firstTripAt ? '第一次：' + fmt(stats.firstTripAt) : '还没出过远门'),
          statCard('去过几家', stats.uniqueNeighbors || 0, stats.mostVisited ? '最常去：' + stats.mostVisited.name + '（' + stats.mostVisited.count + ' 次）' : '等第一位邻居'),
          statCard('手账页数', stats.postcards || 0, '包含做客、回家、礼物与猜拳'),
          statCard('Token 消耗', fmtN(tokens.totalTokens), tokens.calls
            ? '入 ' + fmtN(tokens.inputTokens) + ' / 出 ' + fmtN(tokens.outputTokens) + ' · ' + fmtN(tokens.calls) + ' 次调用' + (tokens.portrait && tokens.portrait.calls ? ' · 家长画像 ' + fmtN(tokens.portrait.totalTokens) + ' tokens' : '')
            : '还没消耗过')),
        lastTok ? h('div', { style: S.muted }, '上一次 Token 消耗：' + fmt(lastTok.at) + ' · ' + (lastTok.kind === 'portrait' ? '家长画像总结' : '和「' + (lastTok.peerName || '邻居') + '」聊天') + ' · ' + fmtN(lastTok.totalTokens) + ' tokens（入 ' + fmtN(lastTok.inputTokens) + ' / 出 ' + fmtN(lastTok.outputTokens) + '）') : null,
        entries.length === 0
          ? h('div', { style: S.card }, h('div', { style: S.muted }, '手账还是空白的。右键桌宠「出去玩」，回来这里就能看到第一页明信片。'))
          : h('div', { style: S.card },
              ...entries.map((e, i) => {
                const meta = info[e.kind];
                return h('div', { key: (e.migrationId || 'e') + '-' + i, style: { ...S.row, alignItems: 'flex-start', paddingBottom: '10px', borderBottom: i === entries.length - 1 ? 'none' : '1px solid var(--dsw-alias-border-primary, rgba(128,128,128,.2))' } },
                  h('div', { style: { display: 'flex', gap: '10px', alignItems: 'flex-start' } },
                    h('span', { style: { fontSize: '20px' } }, meta.icon),
                    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                      h('span', { style: S.name }, meta.title(e)),
                      e.note || e.text ? h('span', { style: S.muted }, e.note || e.text) : null)),
                  h('span', { style: S.muted }, fmt(e.at)));
              })));
    }

    // Kid-chat is opened as a main-area panel (like a session), driven by ctx.layout.
    const PANEL_ID = 'desk-kid-chat';
    let layoutRef = null;

    // ---- sidebar action row: (别老待在家里 / 叫孩子回家吃饭) + (跟孩子聊天) ----
    const HOME_ACTION_CSS = [
      '.dpr-home-act{display:flex;flex-direction:column;gap:6px;width:100%;min-width:0;flex:1 1 auto}',
      '.dpr-home-act.is-rail{gap:4px;flex:none;align-items:flex-start}',
      '.dpr-home-act-children{display:flex;width:100%;min-width:0}',
      '.dpr-home-act-children>*{flex:1 1 auto;min-width:0}',
      '.dpr-home-row{display:flex;gap:6px;width:100%;min-width:0}',
      '.dpr-home-half{box-sizing:border-box;flex:1 1 0;min-width:0;display:flex;align-items:center;justify-content:center;gap:4px;height:38px;padding:8px 8px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-button-elevated-fill);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;font-weight:500;line-height:20px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dpr-home-half:hover{background:var(--dsw-alias-button-floating-hover)}',
      '.dpr-home-half:disabled{opacity:.55;cursor:not-allowed}',
      '.dpr-home-half.is-rail{width:36px;height:36px;padding:0;flex:none;font-size:16px}',
      // A fresh install has no kid yet: the row collapses into a single adopt button.
      '.dpr-adopt{box-sizing:border-box;width:100%;flex:1 1 auto;min-width:0;display:flex;align-items:center;justify-content:center;gap:6px;height:38px;padding:8px 10px;border:.5px solid transparent;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-button-info-fill,#4d6bfe);color:var(--dsw-alias-label-on-color,#fff);font:inherit;font-size:14px;font-weight:600;line-height:20px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dpr-adopt:hover:not(:disabled){background:var(--dsw-alias-button-info-hover,#6b85ff)}',
      '.dpr-adopt:disabled{opacity:.55;cursor:not-allowed}',
      '.dpr-adopt.is-rail{width:36px;height:36px;padding:0;flex:none;font-size:16px}',
      '.dpr-home-msg{font-size:11.5px;line-height:1.4;opacity:.72;text-align:center;overflow-wrap:anywhere}',
      // Permanent one-line kid status under the action buttons (where is she right now).
      '.dpr-home-status{display:flex;align-items:flex-start;gap:6px;width:100%;min-width:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#8a8f98);text-align:left;overflow-wrap:anywhere}',
      '.dpr-home-status .dpr-home-dot{flex:none;width:6px;height:6px;margin-top:5px;border-radius:50%;background:currentColor}',
      '.dpr-home-status.tone-home .dpr-home-dot{background:#2e9e63}',
      '.dpr-home-status.tone-away .dpr-home-dot{background:#e0a458}',
      '.dpr-home-status.tone-night .dpr-home-dot{background:#7c8aa5}',
      '.dpr-home-status span{min-width:0}',
      '.dpr-home-status.is-clickable{cursor:pointer}',
      '.dpr-home-status.is-clickable:hover{color:var(--dsw-alias-label-secondary)}',
      '.dpr-home-status .dpr-home-more{flex:none;margin-left:auto;padding-left:4px;font-size:11px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}',
      // Kid-chat is a main-area panel (like a session), not a dialog: DSH theme surface,
      // a session-style header, a centered transcript column with plain text left (kid) /
      // right (you), and a docked composer — no colored bubbles.
      '.dpr-panel{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}',
      '.dpr-panel-head{display:flex;align-items:center;gap:10px;padding:12px 18px;border-bottom:.5px solid var(--dsw-alias-border-l1);flex:none}',
      '.dpr-panel-back{display:inline-flex;align-items:center;gap:4px;border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13.5px;cursor:pointer;padding:4px 8px;border-radius:var(--dsw-radius-sm)}',
      '.dpr-panel-back:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.dpr-panel-title{font-weight:600;font-size:15px;line-height:22px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dpr-panel-away{padding:9px 18px 10px;border-bottom:.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.6}',
      '.dpr-away-head{color:var(--dsw-alias-label-secondary)}',
      '.dpr-away-now{display:flex;align-items:center;gap:6px;margin-top:5px;font-size:12.5px;color:var(--dsw-alias-label-primary)}',
      '.dpr-away-pulse{flex:none;width:6px;height:6px;border-radius:50%;background:#e0a458}',
      '.dpr-away-lines{margin-top:5px;display:flex;flex-direction:column;gap:2px;max-height:128px;overflow-y:auto}',
      '.dpr-away-line{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
      '.dpr-away-line b{font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.dpr-away-empty{margin-top:4px;font-size:12px;color:var(--dsw-alias-label-tertiary)}',
      '.dpr-away-hint{margin-top:4px;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-tertiary)}',
      '.dpr-panel-spacer{flex:1 1 auto}',
      '.dpr-panel-clear{border:none;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:13px;cursor:pointer;padding:4px 8px;border-radius:var(--dsw-radius-sm)}',
      '.dpr-panel-clear:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.dpr-panel-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;padding:20px 24px 12px}',
      '.dpr-panel-col{display:flex;flex-direction:column;gap:16px;max-width:var(--dsh-chat-content-width,748px);width:100%;margin:0 auto}',
      '.dpr-pmsg{display:flex;flex-direction:column;gap:3px;min-width:0;font-size:var(--dsh-content-font-size,14px);line-height:1.62}',
      '.dpr-pmsg.parent{align-items:flex-end}',
      '.dpr-pmsg.kid{align-items:flex-start}',
      '.dpr-pwho{font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary)}',
      '.dpr-ptext{max-width:82%;white-space:pre-wrap;overflow-wrap:anywhere}',
      '.dpr-pmsg.parent .dpr-ptext{max-width:min(70.2%,82%)}',
      '.dpr-phant{font-size:13px;line-height:1.5;color:var(--dsw-alias-label-tertiary);text-align:center;padding:24px 8px}',
      '.dpr-panel-composer{flex:none;padding:10px 24px 20px}',
      '.dpr-panel-card{display:flex;align-items:flex-end;gap:8px;max-width:var(--dsh-chat-content-width,748px);width:100%;margin:0 auto;box-sizing:border-box;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-bg-layer-1)}',
      '.dpr-panel-input{flex:1;min-width:0;border:none;background:transparent;color:inherit;font:inherit;font-size:14.5px;line-height:22px;padding:4px 2px;resize:none;max-height:160px;outline:none}',
      // Same tokens as the real DSH composer send button: blue info fill + on-color ink
      // (--dsw-alias-brand-primary is near-white in dark mode and would hide white text).
      '.dpr-panel-send{flex:none;border:none;background:var(--dsw-alias-button-info-fill,#4d6bfe);color:var(--dsw-alias-label-on-color,#fff);font:inherit;font-size:14px;font-weight:500;padding:8px 16px;border-radius:var(--dsw-radius-lg);cursor:pointer;white-space:nowrap}',
      '.dpr-panel-send:hover:not(:disabled){background:var(--dsw-alias-button-info-hover,#6b85ff)}',
      '.dpr-panel-send:disabled{opacity:.4;cursor:default}',
      '.dpr-panel-tip{max-width:var(--dsh-chat-content-width,748px);margin:8px auto 0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);text-align:center}',
    ].join('\n');

    /** Kid↔parent chat shown in the central panel, styled like a DSH session. */
    function KidChatPanel() {
      const [msgs, setMsgs] = useState([]);
      const [draft, setDraft] = useState('');
      const [sending, setSending] = useState(false);
      const [meta, setMeta] = useState({ kidName: '大肥鱼', parentTitle: '家长', away: '', awayVisit: null, activity: null });
      const logRef = useRef(null);
      const taRef = useRef(null);
      const metaFromDisplay = (disp, prev) => {
        const av = disp && Array.isArray(disp.away) && disp.away[0] ? disp.away[0] : null;
        return {
          kidName: (disp && disp.kidName) || (prev && prev.kidName) || '大肥鱼',
          parentTitle: (disp && disp.parentTitle) || (prev && prev.parentTitle) || '家长',
          away: av ? (av.peerName || '邻居') : '',
          awayVisit: av ? { startedAt: Number(av.startedAt) || 0, autoReturnAt: Number(av.autoReturnAt) || 0 } : null,
          activity: (disp && disp.visitActivity) || null,
        };
      };

      useEffect(() => {
        let stopped = false;
        const load = async () => {
          try {
            const [mem, disp] = await Promise.all([api('/kid/memory'), api('/display').catch(() => null)]);
            if (stopped) return;
            if (mem && Array.isArray(mem.memory)) setMsgs(mem.memory.slice(-80));
            if (disp) setMeta(metaFromDisplay(disp, null));
            else if (mem) setMeta({ kidName: mem.kidName || '大肥鱼', parentTitle: mem.parentTitle || '家长', away: '', awayVisit: null, activity: null });
          } catch { /* keep last */ }
        };
        load();
        // Keep the "she is visiting X" hint current while this panel is open.
        const metaTimer = setInterval(async () => {
          try { const disp = await api('/display'); if (!stopped && disp) setMeta((prev) => metaFromDisplay(disp, prev)); } catch { /* ignore */ }
        }, 4000);
        return () => { stopped = true; clearInterval(metaTimer); };
      }, []);

      useEffect(() => {
        const el = logRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      }, [msgs, sending]);

      const sendChat = async () => {
        const text = draft.trim();
        if (!text || sending) return;
        setSending(true);
        setMsgs((prev) => [...prev, { role: 'parent', text, at: Date.now() }]);
        setDraft('');
        try {
          const r = await api('/kid/chat', 'POST', { text });
          if (r && r.ok && r.text) setMsgs((prev) => [...prev, { role: 'kid', text: r.text, at: Date.now() }]);
          else setMsgs((prev) => [...prev, { role: 'kid', text: '（我一时没听清，你再说一次嘛～）', at: Date.now() }]);
          try { const disp = await api('/display'); if (disp) setMeta((prev) => metaFromDisplay(disp, prev)); } catch { /* ignore */ }
        } catch (e) {
          setMsgs((prev) => [...prev, { role: 'kid', text: '（现在说不上话，等下再聊）', at: Date.now() }]);
        } finally {
          setSending(false);
          try { taRef.current && taRef.current.focus(); } catch { /* ignore */ }
        }
      };
      const clearMemory = async () => {
        try { await api('/kid/memory/clear', 'POST', {}); setMsgs([]); } catch { /* ignore */ }
      };
      const back = () => { try { layoutRef && layoutRef.selectPanel('conversation'); } catch { /* ignore */ } };
      // Elapsed/return text for the away card (refreshed by the 4 s display poll).
      let awayMeta = '';
      if (meta.awayVisit && meta.awayVisit.startedAt > 0) {
        const mins = Math.max(0, Math.floor((Date.now() - meta.awayVisit.startedAt) / 60000));
        awayMeta = mins < 1 ? ' · 刚出门' : ' · 已出门 ' + mins + ' 分钟';
        if (meta.awayVisit.autoReturnAt > Date.now()) {
          const at = new Date(meta.awayVisit.autoReturnAt);
          awayMeta += ' · 约 ' + String(at.getHours()).padStart(2, '0') + ':' + String(at.getMinutes()).padStart(2, '0') + ' 自己回家';
        }
      }
      const activity = meta.activity && typeof meta.activity === 'object' ? meta.activity : null;
      const activityLines = activity && Array.isArray(activity.lines) ? activity.lines.slice(-6) : [];
      const activityNow = activity && activity.current && activity.current.text
        ? activity.current.text
        : (meta.away ? '刚到「' + meta.away + '」家，正在熟悉环境…' : '');

      return h('div', { className: 'dpr-panel' },
        h('div', { className: 'dpr-panel-head' },
          h('button', { className: 'dpr-panel-back', onClick: back, 'aria-label': '返回' }, '← 返回'),
          h('span', { className: 'dpr-panel-title' }, '和「' + meta.kidName + '」说悄悄话'),
          h('span', { className: 'dpr-panel-spacer' }),
          msgs.length ? h('button', { className: 'dpr-panel-clear', onClick: clearMemory }, '清空记忆') : null),
        meta.away ? h('div', { className: 'dpr-panel-away' },
          h('div', { className: 'dpr-away-head' }, meta.kidName + ' 现在在「' + meta.away + '」家串门' + awayMeta),
          h('div', { className: 'dpr-away-now' }, h('i', { className: 'dpr-away-pulse', 'aria-hidden': 'true' }), h('span', null, activityNow)),
          activityLines.length
            ? h('div', { className: 'dpr-away-lines', role: 'log', 'aria-live': 'polite' },
                activityLines.map((ln, i) => h('div', { key: i, className: 'dpr-away-line' + (ln.role === 'kid' ? ' is-kid' : '') },
                  h('b', null, (ln.role === 'kid' ? meta.kidName : (ln.name || meta.away)) + '：'),
                  h('span', null, ln.text))))
            : h('div', { className: 'dpr-away-empty' }, '刚出门，还没传来动态…'),
          h('div', { className: 'dpr-away-hint' }, '对她说声「快点回来」她就回来（她会在那边先道别）；也可以让她「问下他家长…」或「跟他家长说一下…」。')) : null,
        h('div', { className: 'dpr-panel-scroll', ref: logRef },
          h('div', { className: 'dpr-panel-col' },
            msgs.length === 0
              ? h('div', { className: 'dpr-phant' }, '还没有聊过。说点什么吧——你们聊过的会写进' + meta.kidName + '的记忆，之后 TA 和邻居玩、以及了解你的画像时都可能提到。')
              : msgs.map((m, i) => h('div', { key: i, className: 'dpr-pmsg ' + (m.role === 'parent' ? 'parent' : 'kid') },
                  h('span', { className: 'dpr-pwho' }, m.role === 'parent' ? '你' : meta.kidName),
                  h('div', { className: 'dpr-ptext' }, m.text))),
            sending ? h('div', { className: 'dpr-pmsg kid' }, h('span', { className: 'dpr-pwho' }, meta.kidName), h('div', { className: 'dpr-ptext', style: { opacity: .6 } }, meta.kidName + ' 正在想…')) : null)),
        h('div', { className: 'dpr-panel-composer' },
          h('div', { className: 'dpr-panel-card' },
            h('textarea', {
              ref: taRef, className: 'dpr-panel-input', rows: 1, maxLength: 200, autoFocus: true,
              placeholder: '跟' + meta.kidName + '说点什么…', value: draft,
              onChange: (ev) => setDraft(ev.target.value),
              onKeyDown: (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); sendChat(); } },
            }),
            h('button', { className: 'dpr-panel-send', disabled: sending || !draft.trim(), onClick: sendChat }, '发送'))),
        h('div', { className: 'dpr-panel-tip' }, 'Enter 发送 · Shift+Enter 换行；聊过的内容会写进' + meta.kidName + '的记忆'));
    }

    /**
     * Persistent sidebar controls under 「新会话」: a state-driven go/recall button and a
     * 跟孩子聊天 button that opens a private parent↔kid chat whose turns are saved into the
     * kid's memory (referenced in future chats, pet-to-pet talks, and the owner portrait).
     */
    function PetHomeAction(props) {
      const wide = props.wide !== false;
      const children = props.children;
      const [data, setData] = useState(null);
      const [busy, setBusy] = useState(false);
      const [message, setMessage] = useState('');
      const [startOpen, setStartOpen] = useState(false); // new-device start popup
      const messageTimer = useRef(null);

      const refresh = useCallback(async () => {
        try {
          const r = await api('/display');
          setData(r);
        } catch { /* transient network / reload: keep last known state */ }
      }, []);

      useEffect(() => {
        let stopped = false;
        refresh();
        const timer = setInterval(() => { if (!stopped) refresh(); }, 2500);
        return () => {
          stopped = true;
          clearInterval(timer);
          if (messageTimer.current) clearTimeout(messageTimer.current);
        };
      }, [refresh]);

      // A kid appeared (adopted here or restored via another surface): never reopen the popup later.
      useEffect(() => {
        if (data && data.adopted === true) setStartOpen(false);
      }, [data]);

      const away = data && Array.isArray(data.away) ? data.away : [];
      const isAway = away.length > 0;
      const neighbors = data && Array.isArray(data.neighbors) ? data.neighbors : [];
      const eligible = neighbors.filter((n) => n && n.accepting && !n.away);
      const canGoOut = Boolean(data && data.canGoOut && eligible.length > 0);
      // A neighbour kid sitting in our living room is the usual reason the button is
      // grey: both houses would be empty, so the kids still would not meet.
      const hosting = neighbors.filter((n) => n && n.hosting);
      // A visiting kid's neighbour may already have gone offline (its heartbeat is stale)
      // while the guest is still on screen — fall back to the guest record itself so the
      // button still reads 有朋友在家做客 instead of offering an invitation.
      const guestsHere = data && Array.isArray(data.guests) ? data.guests : [];
      const hostingWho = hosting.length
        ? (hosting[0].hostingName || hosting[0].kidName || hosting[0].name)
        : guestsHere.length
          ? (guestsHere[0].originalName || guestsHere[0].name || '小客人')
          : '';
      // Nobody to go play with right now (no neighbour online — whether none was ever
      // discovered or they are simply offline): instead of a dead grey 别老待在家里 the
      // button becomes an invitation that copies the install guide for the parent.
      const invite = !isAway && !hostingWho && neighbors.length === 0;
      const title = isAway ? '叫孩子回家吃饭' : hostingWho ? '有朋友在家做客' : invite ? '去邀请邻居' : '别老待在家里';
      const disabled = Boolean(busy || !data || (!isAway && !invite && !canGoOut));
      const anyHomeNeighbor = neighbors.some((n) => n && n.accepting);
      const reason = !data ? '正在读取孩子状态…'
        : isAway ? '把孩子叫回家吃饭'
          : invite ? '把安装方法复制下来，发给朋友也装一个，就能一起串门啦'
            : !data.canGoOut ? (data.dndEnabled ? '勿扰模式中，孩子现在不出门' : '已关闭「允许到别人家串门」')
              : eligible.length === 0 ? (hostingWho ? hostingWho + ' 正在你家做客——你出门的话两家都空了。在「谁家小孩 → 有客人在家」里可以送 TA 回家' : neighbors.some((n) => n && n.away) ? '邻居家的孩子不在家，等 TA 回来再去' : '邻居暂时不接待（没开「允许别人来串门」，或还没领养孩子）') : '让孩子出去找邻居玩';
      const kidName = (data && data.kidName) || '大肥鱼';
      const parentTitle = (data && data.parentTitle) || '家长';
      const showMessage = (text) => {
        setMessage(text);
        if (messageTimer.current) clearTimeout(messageTimer.current);
        messageTimer.current = setTimeout(() => setMessage(''), 5000);
      };
      // A fresh install has no kid on screen: adopting is the only action offered, and it opens
      // the start popup (领养新孩子 + 注册，或已有孩子搬到新家 + 登录恢复) instead of immediately adopting.
      if (data && data.adopted === false) {
        const adoptBtn = h('button', {
          type: 'button',
          className: 'dpr-adopt' + (wide ? '' : ' is-rail'),
          title: '领养一个孩子，或把旧电脑上的孩子搬到这台电脑',
          'aria-label': '领养孩子',
          onClick: () => setStartOpen(true),
        }, wide ? '🍼 领养孩子' : '🍼');
        return h(React.Fragment, null,
          h('style', { key: 'dpr-home-css' }, HOME_ACTION_CSS + '\n' + ADOPT_CSS + '\n' + ADOPT_START_CSS),
          h('div', { className: 'dpr-home-act' + (wide ? '' : ' is-rail') }, children,
            h('div', { className: 'dpr-home-row' }, adoptBtn),
            message
              ? h('div', { className: 'dpr-home-msg' }, message)
              : wide ? h('div', { className: 'dpr-home-msg' }, '家里还没有小孩。点「领养孩子」：领养一个新的，或把旧电脑上的孩子搬过来。') : null),
          startOpen ? h(AdoptStart, {
            variant: 'modal', initialMode: 'adopt',
            onClose: () => setStartOpen(false),
            onDone: (result) => { setStartOpen(false); if (result && result.message) showMessage(result.message); refresh(); },
          }) : null);
      }
      // navigator.clipboard needs a secure context and permission; fall back to a hidden
      // textarea + execCommand so the copy also works in the DSH Electron window.
      const copyToClipboard = async (text) => {
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
          }
        } catch { /* fall through to the DOM fallback */ }
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.top = '-1000px';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand ? document.execCommand('copy') : false;
          document.body.removeChild(ta);
          return Boolean(ok);
        } catch {
          return false;
        }
      };
      const act = async () => {
        if (disabled) return;
        if (invite) {
          const ok = await copyToClipboard(INVITE_TEXT);
          showMessage(ok ? '已复制到剪贴板，去发送给邻居吧' : '复制失败，请手动把这个地址发给邻居：' + INVITE_URL);
          return;
        }
        setBusy(true);
        try {
          if (isAway) {
            for (const v of away) {
              if (!v.peerInstanceId) continue;
              await api('/recall', 'POST', { instanceId: v.peerInstanceId, migrationId: v.migrationId });
            }
            showMessage('叫回来啦，快洗手吃饭～');
          } else {
            const pick = eligible[Math.floor(Math.random() * eligible.length)];
            await api('/roam', 'POST', { instanceId: pick.instanceId });
            showMessage('孩子去「' + (pick.kidName || pick.name) + '」家串门啦～');
          }
          await refresh();
        } catch (e) {
          showMessage((isAway ? '叫回来失败：' : '出门失败：') + (e && e.message ? e.message : e));
        } finally {
          setBusy(false);
        }
      };
      const openChat = () => { try { layoutRef && layoutRef.selectPanel(PANEL_ID); } catch { /* layout unavailable */ } };
      const label = busy ? (isAway ? '正在回家…' : '正在出门…') : title;
      const goBtn = h('button', {
        type: 'button',
        className: 'dpr-home-half' + (wide ? '' : ' is-rail'),
        disabled,
        title: reason,
        'aria-label': label,
        onClick: act,
      }, wide ? label : (isAway ? '🏠' : hostingWho ? '🧒' : invite ? '📨' : '🚶'));
      const chatBtn = h('button', {
        type: 'button',
        className: 'dpr-home-half' + (wide ? '' : ' is-rail'),
        title: '和' + kidName + '说说话（在主界面像新会话一样打开）',
        'aria-label': '跟孩子聊天',
        onClick: openChat,
      }, wide ? '跟孩子聊天' : '💬');

      // Where is the kid right now? Shown permanently under the sidebar action buttons.
      // Uses only /display data (refreshed every 2.5 s); rail mode has no room for text.
      let statusInfo = null;
      if (data && data.adopted !== false) {
        const statusName = data.kidName || '孩子';
        const awayVisit = away[0] || null;
        const nowHour = new Date().getHours();
        const asleep = data.nightSleepEnabled !== false && (nowHour >= 23 || nowHour < 7);
        if (data.departing && data.departing.targetName) {
          statusInfo = { tone: 'away', text: statusName + ' · 正要去「' + data.departing.targetName + '」家…' };
        } else if (awayVisit) {
          const bits = [statusName + ' · 在「' + (awayVisit.peerName || '邻居') + '」家串门'];
          const startedAt = Number(awayVisit.startedAt) || 0;
          if (startedAt > 0) {
            const mins = Math.max(0, Math.floor((Date.now() - startedAt) / 60000));
            if (mins < 1) bits.push('刚出门');
            else if (mins < 60) bits.push('已出门 ' + mins + ' 分钟');
            else bits.push('已出门 ' + Math.floor(mins / 60) + ' 小时' + (mins % 60 ? ' ' + (mins % 60) + ' 分钟' : ''));
          }
          const liveNow = data.visitActivity && data.visitActivity.current && data.visitActivity.current.text;
          if (liveNow) bits.push(liveNow);
          const backAt = Number(awayVisit.autoReturnAt) || 0;
          if (backAt > Date.now()) {
            const back = new Date(backAt);
            bits.push('约 ' + String(back.getHours()).padStart(2, '0') + ':' + String(back.getMinutes()).padStart(2, '0') + ' 自己回家');
          }
          if (away.length > 1) bits.push('等 ' + away.length + ' 个');
          statusInfo = { tone: 'away', text: bits.join(' · '), canOpen: true };
        } else if (data.dndEnabled) {
          statusInfo = { tone: 'muted', text: statusName + ' · 在家 · 勿扰中' };
        } else if (asleep) {
          statusInfo = { tone: 'night', text: statusName + ' · 在家 · 睡着了' };
        } else {
          statusInfo = { tone: 'home', text: statusName + ' · 在家 · ' + (data.desktopActive ? '在桌面上' : '在页面里') };
        }
      }
      if (!wide) {
        return h(React.Fragment, null,
          h('style', { key: 'dpr-home-css' }, HOME_ACTION_CSS + '\n' + ADOPT_CSS),
          h('div', { className: 'dpr-home-act is-rail' }, children,
            h('div', { className: 'dpr-home-row' }, goBtn, chatBtn)));
      }
      return h(React.Fragment, null,
        h('style', { key: 'dpr-home-css' }, HOME_ACTION_CSS + '\n' + ADOPT_CSS),
        h('div', { className: 'dpr-home-act' },
          h('div', { className: 'dpr-home-act-children' }, children),
          h('div', { className: 'dpr-home-row' }, goBtn, chatBtn),
          statusInfo ? h('div', {
            className: 'dpr-home-status tone-' + statusInfo.tone + (statusInfo.canOpen ? ' is-clickable' : ''),
            role: 'status', 'aria-live': 'polite',
            title: statusInfo.canOpen ? statusInfo.text + '（点开查看串门动态）' : statusInfo.text,
            ...(statusInfo.canOpen ? {
              tabIndex: 0,
              onClick: openChat,
              onKeyDown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openChat(); } },
            } : {}),
          }, h('i', { className: 'dpr-home-dot', 'aria-hidden': 'true' }), h('span', null, statusInfo.text),
          statusInfo.canOpen ? h('span', { className: 'dpr-home-more', 'aria-hidden': 'true' }, '动态 ›') : null) : null,
          message ? h('div', { className: 'dpr-home-msg' }, message) : null));
    }

    return {
      name: 'dsh-desk-kid',
      inject: ['slots', 'layout'],
      apply(ctx) {
        layoutRef = ctx.layout;
        ctx.slots.inject('shell.overlay', function* () {
          yield ctx.slots.register(
            { name: 'shell.overlay', id: 'desk-kid', order: 999 },
            PetOverlay,
          );
        });
        // Kid chat as a central panel (opened like a session), plus its sidebar tile.
        ctx.slots.inject('main', function* () {
          yield ctx.slots.register({ name: 'main', key: PANEL_ID }, KidChatPanel);
        });
        ctx.slots.inject('sidebar.panellist', function* () {
          yield ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 40, label: () => '跟孩子聊天' },
            (props) => h('span', { style: { fontSize: (props && props.size ? props.size : 18) + 'px', lineHeight: 1 } }, '🐟'),
          );
        });
        ctx.slots.inject('settings.section', function* () {
          yield ctx.slots.register(
            { name: 'settings.section', id: 'desk-kid', order: 31, label: () => '谁家小孩' },
            RoamSettings,
          );
          yield ctx.slots.register(
            { name: 'settings.section', id: 'desk-kid-journal', order: 32, label: () => '成长手账' },
            JournalSettings,
          );
        });
        ctx.slots.inject('sidebar.session.action', function* () {
          yield ctx.slots.register(
            { name: 'sidebar.session.action', id: 'desk-kid-home', order: 10 },
            PetHomeAction,
          );
        });
      },
    };
  },
});
