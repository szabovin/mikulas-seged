/* Mikulás Segéd – offline PWA. Minden adat csak a készüléken (localStorage). */
'use strict';
(() => {
  const LS_CHILDREN = 'mikulas.children.v1';
  const LS_SETTINGS = 'mikulas.settings.v1';
  const LS_CURRENT = 'mikulas.current.v1'; // a legutóbb bemondott gyerek
  const DEFAULT_SETTINGS = {
    voiceURI: '', rate: 1, pitch: 1, volume: 1,
    ageTemplate: '{age} éves', // számmal megadott kornál; szöveges kort szó szerint mond
    keepScreenOn: true,
  };
  const DOUBLE_TAP_MS = 600;
  const LONG_PRESS_MS = 550;
  const SAMPLE_CSV = '﻿name;age;funfact;ttsname\n' +
    'Anna;6;Idén született kistestvére, Bence;\n' +
    'Máté;8;Jövőre megy iskolába;\n';

  const $ = (s, r = document) => r.querySelector(s);
  const collator = new Intl.Collator('hu', { sensitivity: 'base', numeric: true });

  let children = [];
  let settings = { ...DEFAULT_SETTINGS };
  const ui = { editMode: false, filter: 'all', search: '', expanded: new Set() };
  let currentId = null; // amíg ő az aktuális gyerek, a sora nem halványodik el

  // ---------- Segédek ----------
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fold(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }
  let toastTimer = 0;
  function toast(msg, isErr = false, ms = 3200) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('err', isErr);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }
  function today() { return new Date().toISOString().slice(0, 10); }
  function download(filename, text, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // ---------- Tárolás ----------
  function sanitizeChild(c, i) {
    const age = parseAge(c && c.age);
    return {
      id: (c && typeof c.id === 'string' && c.id) || uuid(),
      name: String((c && c.name) || '').trim(),
      ttsName: String((c && c.ttsName) || '').trim(),
      age, // szám, szöveg vagy null (nem kötelező)
      funFact: String((c && c.funFact) || '').trim(),
      called: !!(c && c.called),
      namePlayed: !!(c && c.namePlayed),
      agePlayed: !!(c && c.agePlayed),
      factPlayed: !!(c && c.factPlayed),
      order: Number.isFinite(c && c.order) ? c.order : i,
    };
  }
  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(LS_CHILDREN) || '[]');
      children = Array.isArray(raw) ? raw.map(sanitizeChild).filter(c => c.name) : [];
    } catch (e) { children = []; }
    try {
      settings = { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}') };
    } catch (e) { settings = { ...DEFAULT_SETTINGS }; }
    try { currentId = localStorage.getItem(LS_CURRENT) || null; } catch (e) { currentId = null; }
    normalizeOrder();
  }
  function saveChildren() {
    try { localStorage.setItem(LS_CHILDREN, JSON.stringify(children)); }
    catch (e) { toast('Nem sikerült menteni: ' + e.message, true, 6000); }
  }
  function saveSettings() {
    try { localStorage.setItem(LS_SETTINGS, JSON.stringify(settings)); }
    catch (e) { toast('Nem sikerült menteni a beállításokat.', true); }
  }
  function sorted() { return [...children].sort((a, b) => a.order - b.order); }
  function normalizeOrder() { sorted().forEach((c, i) => { c.order = i; }); }
  function byId(id) { return children.find(c => c.id === id); }

  // ---------- Felolvasás (TTS) – sorban állással ----------
  // Minden gombnyomás a sor végére kerül; a hangok egymás után szólnak, nem vágják el egymást.
  // A ⏹ Csend gomb (vagy hosszú nyomás) a sort is kiüríti.
  const synth = window.speechSynthesis || null;
  let voices = [];
  let voicesChecked = false;
  const queue = [];        // várakozó elemek: { text, key }
  let playing = null;      // az éppen szóló elem: { text, key, u, started, timers: [] }

  function loadVoices() {
    if (!synth) return;
    voices = synth.getVoices() || [];
    updateVoiceUI();
    updateBanners();
  }
  function huVoices() { return voices.filter(v => /^hu([-_]|$)/i.test(v.lang)); }
  function getVoice() {
    if (settings.voiceURI) {
      const v = voices.find(x => x.voiceURI === settings.voiceURI);
      if (v) return v;
    }
    const hu = huVoices();
    return hu.find(v => v.localService) || hu[0] || null;
  }
  function makeUtt(text) {
    const u = new SpeechSynthesisUtterance(text);
    const v = getVoice();
    if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = 'hu-HU'; }
    u.rate = +settings.rate || 1;
    u.pitch = +settings.pitch || 1;
    u.volume = +settings.volume;
    return u;
  }
  function isBusy() { return !!playing || queue.length > 0; }
  function queuedKeys() { return [playing && playing.key, ...queue.map(q => q.key)].filter(Boolean); }
  // Gombok állapota: szól / sorban áll (sorszámmal)
  function updateQueueUI() {
    document.querySelectorAll('.speak.speaking, .speak.queued').forEach(b => {
      b.classList.remove('speaking', 'queued'); b.removeAttribute('data-pos');
    });
    if (playing) {
      const b = document.querySelector(`.speak[data-key="${CSS.escape(playing.key)}"]`);
      if (b) b.classList.add('speaking');
    }
    queue.forEach((q, i) => {
      const b = document.querySelector(`.speak[data-key="${CSS.escape(q.key)}"]`);
      if (b) { b.classList.add('queued'); b.setAttribute('data-pos', String(i + 1)); }
    });
    $('#btnStop').classList.toggle('active', isBusy());
    const badge = $('#qBadge');
    badge.hidden = !queue.length;
    badge.textContent = queue.length ? '+' + queue.length : '';
    $('#btnStop').setAttribute('aria-label', queue.length ? `Csend (${queue.length} vár)` : 'Csend');
  }
  function enqueue(text, key) {
    if (!synth) { toast('Ez a böngésző nem tud felolvasni.', true, 5000); return false; }
    text = String(text || '').trim();
    if (!text) { toast('Nincs mit felolvasni.'); return false; }
    if (queuedKeys().includes(key)) return false; // ugyanaz már szól vagy vár
    if (voices.length && !huVoices().length && !settings.voiceURI) {
      toast('Nincs magyar hang telepítve, idegen kiejtéssel szól!', true, 5000);
    }
    queue.push({ text, key });
    updateQueueUI();
    playNext();
    return true;
  }
  function finish(item) {
    if (playing !== item) return;
    item.timers.forEach(clearTimeout);
    clearInterval(item.poll);
    playing = null;
    updateQueueUI();
    // Androidon a közvetlenül egymás utáni speak() néha elnyelődik, ezért egy hajszálnyi szünet.
    setTimeout(playNext, 30);
  }
  function startUtt(item) {
    const u = makeUtt(item.text);
    item.u = u;
    // Csak az aktuális utterance eseményei számítanak (egy újrapróbálás után a régié már nem).
    u.onstart = () => { if (item.u === u) item.started = true; };
    u.onend = () => { if (item.u === u) finish(item); };
    u.onerror = (e) => {
      if (item.u !== u) return;
      const err = e && e.error;
      if (err && err !== 'interrupted' && err !== 'canceled') {
        toast(err === 'not-allowed' ? 'A böngésző letiltotta a hangot. Koppints újra!' : 'Felolvasási hiba: ' + err, true, 5000);
      }
      finish(item);
    };
    if (synth.paused) synth.resume();
    synth.speak(u);
  }
  function playNext() {
    if (playing || !queue.length || !synth) return;
    const item = queue.shift();
    item.started = false; item.timers = [];
    playing = item;
    startUtt(item);
    updateQueueUI();
    // Android Chrome néha „elfelejti” a TTS-t: ha nem indul el, egyszer újrapróbáljuk, aztán továbblépünk.
    item.timers.push(setTimeout(() => {
      if (playing !== item || item.started || synth.speaking) return;
      item.u = null; synth.cancel();
      setTimeout(() => { if (playing === item) startUtt(item); }, 40);
      item.timers.push(setTimeout(() => {
        if (playing !== item || item.started || synth.speaking) return;
        toast('A hang nem indult el. Nézd meg a hangerőt és a magyar hangot (Beállítások → Teszt).', true, 6000);
        item.u = null; synth.cancel();
        finish(item);
      }, 1500));
    }, 1200));
    // Ha az onend elmarad (ismert Chrome-hiba), a motor állapotából vesszük észre a végét.
    let idle = 0;
    item.poll = setInterval(() => {
      if (playing !== item) return;
      if (item.started && !synth.speaking && !synth.pending) { if (++idle >= 3) finish(item); }
      else idle = 0;
    }, 300);
    // Végső biztosíték: túl hosszú „szólás” után továbblépünk.
    const maxMs = 6000 + item.text.length * 180 / (+settings.rate || 1);
    item.timers.push(setTimeout(() => { if (playing === item) { item.u = null; synth.cancel(); finish(item); } }, maxMs));
  }
  function stopSpeech() {
    queue.length = 0;
    if (playing) { playing.timers.forEach(clearTimeout); clearInterval(playing.poll); playing = null; }
    if (synth) { synth.cancel(); if (synth.paused) synth.resume(); }
    updateQueueUI();
  }
  // Teszt- és próbagombok: a sort kiürítik, és csak a saját szövegüket játsszák.
  function speakNow(texts) {
    stopSpeech();
    texts.filter(Boolean).forEach((t, i) => enqueue(t, 'test' + i));
  }
  function warmUp() {
    if (!synth || synth.speaking || synth.pending || isBusy()) return;
    try {
      const u = makeUtt(' ');
      u.volume = 0;
      u.onerror = () => {};
      synth.speak(u);
    } catch (e) { /* nem baj */ }
  }
  function nameText(c) { return c.ttsName || c.name; }
  // A kor lehet szám („6” → „6 éves”) vagy szöveg (szó szerint: „másfél éves”, „ovis”)
  function hasAge(c) { return c.age !== null && c.age !== undefined && c.age !== ''; }
  function ageText(c) {
    if (!hasAge(c)) return '';
    if (typeof c.age === 'number') {
      const tpl = settings.ageTemplate || DEFAULT_SETTINGS.ageTemplate;
      return tpl.includes('{age}') ? tpl.replace(/\{age\}/g, String(c.age)) : `${c.age} ${tpl}`;
    }
    return String(c.age);
  }
  function ageLabel(c) { return typeof c.age === 'number' ? `${c.age} év` : String(c.age); }

  // ---------- Képernyő ébren tartása ----------
  let wakeLock = null;
  let wakeState = 'off'; // on | off | unsupported | error
  async function applyWakeLock() {
    if (!settings.keepScreenOn) {
      if (wakeLock) { try { await wakeLock.release(); } catch (e) {} wakeLock = null; }
      wakeState = 'off'; updateBanners(); return;
    }
    if (!('wakeLock' in navigator)) { wakeState = 'unsupported'; updateBanners(); return; }
    if (document.visibilityState !== 'visible' || wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeState = 'on';
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
        if (settings.keepScreenOn) wakeState = 'error';
        updateBanners();
      });
    } catch (e) { wakeState = 'error'; }
    updateBanners();
  }

  // ---------- Figyelmeztető sávok ----------
  const dismissedBanners = new Set();
  function updateBanners() {
    const b = [];
    if (!synth) {
      b.push(['', 'Ez a böngésző nem tud felolvasni. Használj Chrome-ot (Android) vagy Safarit (iPhone).']);
    } else if (voices.length && !huVoices().length) {
      b.push(['', '⚠️ Nincs magyar felolvasó hang! Telepíts magyar hangot: Android beállítások → Szövegfelolvasás (Google beszédszolgáltatás → Hangadatok telepítése → magyar). iPhone: Beállítások → Kisegítő lehetőségek → Felolvasott tartalom → Hangok → Magyar.']);
    } else if (!voices.length && voicesChecked) {
      b.push(['info', 'Nem látom a telepített hangokat. Próbáld ki a Beállítások → Teszt gombbal, hogy magyarul szól-e.']);
    }
    if (settings.keepScreenOn && wakeState === 'unsupported') {
      b.push(['info', 'A képernyő ébren tartása itt nem érhető el. Állítsd a képernyőzárat 30 percre, különben a hang leállhat.']);
    } else if (settings.keepScreenOn && wakeState === 'error') {
      b.push(['info', 'Nem sikerült ébren tartani a képernyőt. Koppints bárhová, vagy állítsd hosszabbra a képernyőzárat.']);
    }
    const html = b.filter(([, t]) => !dismissedBanners.has(t)).map(([cls, t]) =>
      `<div class="banner ${cls}"><span>${esc(t)}</span><button class="banner-x" data-text="${esc(t)}" aria-label="Bezárás">✕</button></div>`).join('');
    const box = $('#banners');
    if (box.innerHTML !== html) box.innerHTML = html;
  }

  // ---------- Lista megjelenítése ----------
  function visibleList() {
    const q = fold(ui.search).trim();
    return sorted().filter(c =>
      (ui.filter === 'all' || !c.called || c.id === currentId) &&
      (!q || fold(c.name).includes(q) || fold(c.ttsName).includes(q)));
  }
  function rowHtml(c) {
    const kN = 'n:' + c.id, kA = 'a:' + c.id, kF = 'f:' + c.id;
    const cls = (k, played) => (played ? ' played' : '') + (playing && playing.key === k ? ' speaking' : '');
    const pos = k => { const i = queue.findIndex(q => q.key === k); return i < 0 ? '' : ` data-pos="${i + 1}"`; };
    const qcls = k => queue.some(q => q.key === k) ? ' queued' : '';
    // Ha nincs érdekesség, a sor sincs: annyival alacsonyabb a kártya.
    const fact = c.funFact
      ? `<div class="fact${ui.expanded.has(c.id) ? ' open' : ''}" data-act="expand">${esc(c.funFact)}</div>`
      : '';
    const edit = ui.editMode ? `
      <div class="row-edit">
        <span class="handle" aria-label="Áthúzás">☰</span>
        <button class="mini" data-act="up" aria-label="Fel">▲</button>
        <button class="mini" data-act="down" aria-label="Le">▼</button>
        <button class="mini" data-act="edit" aria-label="Szerkesztés">✏️</button>
        <button class="mini del" data-act="del" aria-label="Törlés">🗑️</button>
      </div>` : '';
    return `<li class="row${faded(c) ? ' called' : ''}" data-id="${esc(c.id)}">
      <div class="info">
        <div class="name">${esc(c.name)}${hasAge(c) ? `<span class="age">${esc(ageLabel(c))}</span>` : ''}</div>
        ${fact}
      </div>
      <div class="row-btns">
        <button class="check" data-act="toggle" aria-pressed="${c.called}" aria-label="Kihívva">✓</button>
        <button class="speak speak-name${cls(kN, c.namePlayed)}${qcls(kN)}"${pos(kN)} data-act="sayName" data-key="${esc(kN)}">🔊 Név</button>
        <button class="speak speak-age${cls(kA, c.agePlayed)}${qcls(kA)}"${pos(kA)} data-act="sayAge" data-key="${esc(kA)}"${hasAge(c) ? '' : ' disabled'}>🔊 Kor</button>
        <button class="speak speak-fact${cls(kF, c.factPlayed)}${qcls(kF)}"${pos(kF)} data-act="sayFact" data-key="${esc(kF)}"${c.funFact ? '' : ' disabled'}>🔊 Infó</button>
      </div>${edit}
    </li>`;
  }
  function updateCounter() {
    const n = children.length, k = children.filter(c => c.called).length;
    $('#counter b').textContent = `${k} / ${n}`;
  }
  function render() {
    const vis = visibleList();
    $('#list').innerHTML = vis.map(rowHtml).join('');
    $('#empty').hidden = children.length > 0;
    $('#noMatch').hidden = !(children.length > 0 && vis.length === 0);
    updateCounter();
  }
  // A kihívott gyerek sora csak akkor halványul el, ha már másik gyereket mondtunk be.
  function faded(c) { return c.called && c.id !== currentId; }
  function updateRow(c) {
    if (!c) return;
    const li = document.querySelector(`.row[data-id="${CSS.escape(c.id)}"]`);
    if (!li) return;
    li.classList.toggle('called', faded(c));
    li.querySelector('.check').setAttribute('aria-pressed', String(c.called));
    li.querySelector('.speak-name').classList.toggle('played', c.namePlayed);
    li.querySelector('.speak-age').classList.toggle('played', c.agePlayed);
    li.querySelector('.speak-fact').classList.toggle('played', c.factPlayed);
  }
  function setCurrent(c) {
    const prev = currentId;
    currentId = c ? c.id : null;
    try { if (currentId) localStorage.setItem(LS_CURRENT, currentId); else localStorage.removeItem(LS_CURRENT); } catch (e) {}
    if (prev && prev !== currentId) updateRow(byId(prev));
  }
  function setCalled(c, val) {
    c.called = val;
    // Pipa kivételekor minden újra aktív lesz.
    if (!val) { c.namePlayed = false; c.agePlayed = false; c.factPlayed = false; }
    saveChildren();
    // Szándékosan nem rajzoljuk újra: „Még nincs” szűrőnél se tűnjön el a sor,
    // amíg az érdekességet is be nem játszották. Szűrőváltáskor frissül.
    updateRow(c);
    updateCounter();
  }

  // ---------- Sorrend ----------
  // A látható (szűrt) elemek új sorrendjét a saját helyeikre írja vissza.
  function commitVisibleOrder(ids) {
    const items = ids.map(byId).filter(Boolean);
    const slots = items.map(c => c.order).sort((a, b) => a - b);
    items.forEach((c, i) => { c.order = slots[i]; });
    normalizeOrder();
    saveChildren();
  }
  function move(id, dir) {
    const ids = visibleList().map(c => c.id);
    const i = ids.indexOf(id), j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    commitVisibleOrder(ids);
    render();
    const li = document.querySelector(`.row[data-id="${CSS.escape(id)}"]`);
    if (li) li.scrollIntoView({ block: 'nearest' });
  }
  function sortBy(kind) {
    const arr = sorted();
    if (kind === 'name') arr.sort((a, b) => collator.compare(a.name, b.name));
    else if (kind === 'age') {
      // számok növekvőben, utánuk a szöveges korok, a végén akiknek nincs
      const rank = c => typeof c.age === 'number' ? 0 : hasAge(c) ? 1 : 2;
      arr.sort((a, b) => rank(a) - rank(b) ||
        (rank(a) === 0 ? a.age - b.age : rank(a) === 1 ? collator.compare(String(a.age), String(b.age)) : 0) ||
        collator.compare(a.name, b.name));
    }
    else if (kind === 'called') arr.sort((a, b) => (a.called - b.called) || (a.order - b.order));
    arr.forEach((c, i) => { c.order = i; });
    saveChildren();
    render();
    toast({ name: 'Névsorba rendezve', age: 'Kor szerint rendezve', called: 'Kihívatlanok előre' }[kind]);
  }

  // Áthúzás (érintésre is), csak szerkesztő módban, a ☰ fogantyúval.
  let drag = null;
  function onDragStart(e) {
    const h = e.target.closest('.handle');
    if (!h || !ui.editMode) return;
    e.preventDefault();
    const li = h.closest('.row');
    drag = { li, handle: h, id: e.pointerId, lastY: e.clientY, raf: 0 };
    li.classList.add('dragging');
    try { h.setPointerCapture(e.pointerId); } catch (err) {}
  }
  function onDragMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    drag.lastY = e.clientY;
    const list = $('#list');
    const rows = [...list.children];
    const idx = rows.indexOf(drag.li);
    for (let i = 0; i < rows.length; i++) {
      if (rows[i] === drag.li) continue;
      const r = rows[i].getBoundingClientRect();
      if (e.clientY > r.top && e.clientY < r.bottom) {
        const mid = r.top + r.height / 2;
        if (i < idx && e.clientY < mid) list.insertBefore(drag.li, rows[i]);
        else if (i > idx && e.clientY > mid) list.insertBefore(drag.li, rows[i].nextSibling);
        break;
      }
    }
    // automatikus görgetés a széleken
    const edge = 90, h = window.innerHeight;
    if (!drag.raf && (e.clientY < edge + 120 || e.clientY > h - edge)) {
      const step = () => {
        if (!drag) return;
        const y = drag.lastY;
        const d = y < edge + 120 ? -12 : y > h - edge ? 12 : 0;
        if (!d) { drag.raf = 0; return; }
        window.scrollBy(0, d);
        drag.raf = requestAnimationFrame(step);
      };
      drag.raf = requestAnimationFrame(step);
    }
  }
  function onDragEnd(e) {
    if (!drag || e.pointerId !== drag.id) return;
    cancelAnimationFrame(drag.raf);
    drag.li.classList.remove('dragging');
    drag = null;
    commitVisibleOrder([...$('#list').children].map(li => li.dataset.id));
    render();
  }

  // ---------- Lista események ----------
  const lastTap = new Map();
  let longTimer = 0, longFired = false;
  function guardDouble(key) {
    const now = performance.now();
    const prev = lastTap.get(key);
    if (prev !== undefined && now - prev < DOUBLE_TAP_MS) return false;
    lastTap.set(key, now);
    return true;
  }
  function bindList() {
    const list = $('#list');
    list.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el) return;
      const li = el.closest('.row');
      const c = li && byId(li.dataset.id);
      if (!c) return;
      const act = el.dataset.act;
      if (act === 'sayName' || act === 'sayAge' || act === 'sayFact') {
        if (longFired) { longFired = false; return; }
        if (!guardDouble(act + c.id)) return;
        if (act === 'sayName') {
          enqueue(nameText(c), 'n:' + c.id);
          c.namePlayed = true;
          // név újrajátszásakor a kor és az infó gomb is újra aktív
          c.agePlayed = false;
          c.factPlayed = false;
          setCurrent(c);
          setCalled(c, true);
        } else if (act === 'sayAge') {
          enqueue(ageText(c), 'a:' + c.id);
          c.agePlayed = true;
          saveChildren();
          updateRow(c);
        } else {
          enqueue(c.funFact, 'f:' + c.id);
          c.factPlayed = true;
          saveChildren();
          updateRow(c);
        }
      } else if (act === 'toggle') {
        if (!guardDouble('t' + c.id)) return;
        setCalled(c, !c.called);
      } else if (act === 'expand') {
        if (ui.expanded.has(c.id)) ui.expanded.delete(c.id); else ui.expanded.add(c.id);
        el.classList.toggle('open');
      } else if (act === 'up') move(c.id, -1);
      else if (act === 'down') move(c.id, 1);
      else if (act === 'edit') openEdit(c);
      else if (act === 'del') deleteChild(c);
    });
    // Hosszú nyomás egy hang gombon: azonnali csend.
    list.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.handle')) { onDragStart(e); return; }
      const b = e.target.closest('.speak');
      if (!b) return;
      longFired = false;
      clearTimeout(longTimer);
      longTimer = setTimeout(() => { longFired = true; stopSpeech(); toast('Elnémítva'); }, LONG_PRESS_MS);
    });
    const clearLong = () => clearTimeout(longTimer);
    list.addEventListener('pointerup', (e) => { clearLong(); onDragEnd(e); });
    list.addEventListener('pointercancel', (e) => { clearLong(); onDragEnd(e); });
    list.addEventListener('pointermove', onDragMove);
    list.addEventListener('contextmenu', (e) => { if (e.target.closest('button,.handle')) e.preventDefault(); });
  }

  // ---------- Megerősítő ablak ----------
  function confirmBox({ title, message, ok = 'Igen', cancel = 'Mégse', danger = false }) {
    return new Promise((resolve) => {
      const d = $('#dlgConfirm');
      $('#confirmTitle').textContent = title;
      $('#confirmMsg').textContent = message;
      const okBtn = $('#confirmOk');
      okBtn.textContent = ok;
      okBtn.className = 'btn ' + (danger ? 'danger-fill' : 'primary');
      $('#confirmCancel').textContent = cancel;
      d.returnValue = '';
      d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true });
      d.showModal();
      $('#confirmCancel').focus();
    });
  }

  // ---------- Szerkesztés ----------
  let editing = null; // null = új
  function openEdit(c) {
    editing = c || null;
    const f = $('#formEdit');
    $('#editTitle').textContent = c ? 'Gyerek szerkesztése' : 'Új gyerek';
    f.name.value = c ? c.name : '';
    f.age.value = c && c.age !== null ? String(c.age) : '';
    f.funFact.value = c ? c.funFact : '';
    f.ttsName.value = c ? c.ttsName : '';
    $('#editErr').textContent = '';
    $('#dlgEdit').showModal();
    if (!c) f.name.focus();
  }
  function readEditForm() {
    const f = $('#formEdit');
    const name = f.name.value.trim();
    const ageRaw = f.age.value.trim();
    const age = parseAge(ageRaw);
    if (!name) return { err: 'Add meg a nevet.' };
    return { name, age, funFact: f.funFact.value.trim(), ttsName: f.ttsName.value.trim() };
  }
  function bindEdit() {
    const d = $('#dlgEdit');
    $('#editSave').addEventListener('click', (e) => {
      const v = readEditForm();
      if (v.err) { e.preventDefault(); $('#editErr').textContent = v.err; return; }
      if (editing) Object.assign(editing, v);
      else {
        const maxOrder = children.reduce((m, c) => Math.max(m, c.order), -1);
        children.push(sanitizeChild({ ...v, id: uuid(), called: false, order: maxOrder + 1 }, children.length));
      }
      const id = editing ? editing.id : children[children.length - 1].id;
      saveChildren();
      render();
      const li = document.querySelector(`.row[data-id="${CSS.escape(id)}"]`);
      if (li) li.scrollIntoView({ block: 'center' });
      toast(editing ? 'Mentve' : 'Hozzáadva');
    });
    $('#editTest').addEventListener('click', () => {
      const v = readEditForm();
      if (v.err) { $('#editErr').textContent = v.err; return; }
      speakNow([nameText(v), ageText(v)]);
    });
    d.addEventListener('close', () => { editing = null; });
  }
  // ---------- Testvérek összevonása (nem visszavonható) ----------
  function splitName(n) {
    const parts = String(n || '').trim().split(/\s+/);
    return { sur: parts[0] || '', given: parts.slice(1).join(' ') };
  }
  function joinHu(arr) {
    return arr.length <= 1 ? arr.join('') : arr.slice(0, -1).join(', ') + ' és ' + arr[arr.length - 1];
  }
  function familyGroups() {
    const map = new Map();
    sorted().forEach(c => {
      const k = fold(splitName(c.name).sur);
      if (!k) return;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(c);
    });
    return [...map.values()].filter(g => g.length >= 2);
  }
  // Az összevont sor: idősebbek elöl (számmal megadott kor szerint), a többiek listasorrendben.
  function mergedOf(members) {
    const ordered = [...members].sort((a, b) => {
      const na = typeof a.age === 'number', nb = typeof b.age === 'number';
      if (na && nb) return b.age - a.age || a.order - b.order;
      if (na !== nb) return na ? -1 : 1;
      return a.order - b.order;
    });
    const given = c => splitName(c.name).given || c.name;
    const name = splitName(ordered[0].name).sur + ' ' + joinHu(ordered.map(given));
    const withAge = ordered.filter(hasAge);
    let age = null;
    if (withAge.length === 1) age = withAge[0].age;
    else if (withAge.length > 1) {
      if (withAge.every(c => typeof c.age === 'number')) {
        const tpl = settings.ageTemplate || DEFAULT_SETTINGS.ageTemplate;
        const nums = joinHu(withAge.map(c => String(c.age)));
        age = tpl.includes('{age}') ? tpl.replace(/\{age\}/g, nums) : `${nums} ${tpl}`;
      } else age = joinHu(withAge.map(ageText));
    }
    const facts = ordered.filter(c => c.funFact).map(c => {
      const f = c.funFact.trim();
      return `${given(c)}: ${/[.!?…]$/.test(f) ? f : f + '.'}`;
    });
    let ttsName = '';
    if (ordered.some(c => c.ttsName)) {
      const t = ordered.map(c => splitName(c.ttsName || c.name));
      ttsName = t[0].sur + ' ' + joinHu(t.map(x => x.given || x.sur));
    }
    return {
      id: uuid(), name, age, funFact: facts.join(' '), ttsName,
      called: ordered.every(c => c.called),
      namePlayed: false, agePlayed: false, factPlayed: false,
      order: Math.min(...ordered.map(c => c.order)),
      members: ordered,
    };
  }
  function openMerge() {
    const groups = familyGroups();
    $('#mergeGroups').innerHTML = groups.length ? groups.map(g => `
      <fieldset class="mgroup">
        <legend>${esc(splitName(g[0].name).sur)}</legend>
        ${g.map(c => `<label class="mrow"><input type="checkbox" data-id="${esc(c.id)}">
          <span class="mname">${esc(c.name)}</span>${hasAge(c) ? `<small>${esc(ageLabel(c))}</small>` : ''}</label>`).join('')}
      </fieldset>`).join('')
      : '<p class="empty">Nincs két azonos szóval kezdődő név a listán.</p>';
    updateMergeBtn();
    $('#dlgMerge').showModal();
  }
  function mergePlans() {
    const checked = new Set([...document.querySelectorAll('#mergeGroups input:checked')].map(i => i.dataset.id));
    return familyGroups().map(g => g.filter(c => checked.has(c.id))).filter(m => m.length >= 2).map(mergedOf);
  }
  function updateMergeBtn() {
    const plans = mergePlans();
    const n = plans.reduce((k, p) => k + p.members.length, 0);
    const b = $('#btnDoMerge');
    b.disabled = !plans.length;
    b.textContent = plans.length ? `Összevonás (${n} → ${plans.length})` : 'Összevonás';
  }
  async function doMerge() {
    const plans = mergePlans();
    if (!plans.length) return;
    const removed = plans.reduce((k, p) => k + p.members.length, 0);
    const preview = plans.map(p => '• ' + p.name + (hasAge(p) ? ' · ' + ageLabel(p) : '') +
      (p.funFact ? '\n   ' + p.funFact : '')).join('\n');
    const ok = await confirmBox({
      title: 'Biztosan összevonod?',
      message: `Ez lesz belőle:\n${preview}\n\nA(z) ${removed} külön sor törlődik. Ez nem vonható vissza.`,
      ok: 'Összevonás', danger: true,
    });
    if (!ok) return;
    const gone = new Set(plans.flatMap(p => p.members.map(c => c.id)));
    children = children.filter(c => !gone.has(c.id));
    plans.forEach(p => { const { members, ...rest } = p; children.push(sanitizeChild(rest, rest.order)); });
    if (currentId && gone.has(currentId)) setCurrent(null);
    normalizeOrder(); saveChildren();
    $('#dlgMerge').close(); render();
    toast(plans.length === 1 ? 'Összevonva: ' + plans[0].name : `${plans.length} család összevonva`);
  }

  async function deleteChild(c) {
    const ok = await confirmBox({ title: 'Törlés', message: `Biztosan törlöd: ${c.name}?`, ok: 'Törlés', danger: true });
    if (!ok) return;
    children = children.filter(x => x.id !== c.id);
    normalizeOrder(); saveChildren(); render();
    toast('Törölve: ' + c.name);
  }

  // ---------- CSV ----------
  // Kor: „6”, „6 éves” → 6 (szám); bármi más szöveg marad szövegnek; üres → null
  function parseAge(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!s) return null;
    const m = s.match(/^(\d{1,3})(?:[.,]0+)?\s*(?:éves|év|eves|ev)?\.?$/i);
    return m ? parseInt(m[1], 10) : s;
  }
  function parseBool(v) {
    return /^(1|true|igen|i|x|yes|y|✓|✔|kihívva|kihivva)$/i.test(String(v || '').trim());
  }
  function stripBom(t) { return t.charCodeAt(0) === 0xFEFF ? t.slice(1) : t; }
  async function decodeFile(file) {
    const buf = new Uint8Array(await file.arrayBuffer());
    return decodeBytes(buf);
  }
  function decodeBytes(buf) {
    if (buf[0] === 0xFF && buf[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf.subarray(2));
    if (buf[0] === 0xFE && buf[1] === 0xFF) return new TextDecoder('utf-16be').decode(buf.subarray(2));
    let t = new TextDecoder('utf-8').decode(buf);
    // A magyar Excel „CSV (pontosvesszővel tagolt)” mentése gyakran windows-1250 kódolású.
    if (t.includes('�')) {
      try { t = new TextDecoder('windows-1250').decode(buf); } catch (e) {}
    }
    return stripBom(t);
  }
  function detectDelimiter(text) {
    const counts = { ';': 0, '\t': 0, ',': 0 };
    let inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') { inQ = !inQ; continue; }
      if (inQ) continue;
      if (ch === '\n' || ch === '\r') {
        if (counts[';'] + counts['\t'] + counts[','] > 0) break;
        continue;
      }
      if (ch in counts) counts[ch]++;
    }
    let best = ';', max = 0;
    for (const d of ['\t', ';', ',']) if (counts[d] > max) { max = counts[d]; best = d; }
    return best;
  }
  function parseCSV(text) {
    text = stripBom(String(text || ''));
    let delim = null;
    const sep = text.match(/^\s*"?sep=(.)"?\s*\r?\n/i);
    if (sep) { delim = sep[1]; text = text.slice(sep[0].length); }
    if (!delim) delim = detectDelimiter(text);
    const rows = [];
    let row = [], field = '', inQ = false, i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQ = false; i++; continue;
        }
        field += ch; i++; continue;
      }
      if (ch === '"' && field.trim() === '') { field = ''; inQ = true; i++; continue; }
      if (ch === delim) { row.push(field); field = ''; i++; continue; }
      if (ch === '\r' || ch === '\n') {
        row.push(field); rows.push(row); row = []; field = '';
        if (ch === '\r' && text[i + 1] === '\n') i++;
        i++; continue;
      }
      field += ch; i++;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return { delim, rows: rows.filter(r => r.some(f => f.trim() !== '')) };
  }
  const HEADER_MAP = {
    name: 'name', nev: 'name', gyerek: 'name', gyereknev: 'name', keresztnev: 'name',
    age: 'age', kor: 'age', eletkor: 'age', ev: 'age', eves: 'age',
    funfact: 'funFact', fact: 'funFact', info: 'funFact', infok: 'funFact', informacio: 'funFact', erdekesseg: 'funFact', erdekessegek: 'funFact', megjegyzes: 'funFact',
    ttsname: 'ttsName', kiejtes: 'ttsName', tts: 'ttsName', fonetikus: 'ttsName',
    called: 'called', kihivva: 'called', kihivtam: 'called',
  };
  function normHeader(h) { return fold(h).replace(/[^a-z0-9]/g, ''); }
  // Eredmény: [{ name, age, funFact, ttsName, called, errors: [] , raw }]
  function interpretRows(rows) {
    if (!rows.length) return { items: [], headerFound: false };
    const header = rows[0].map(h => HEADER_MAP[normHeader(h)] || null);
    const headerFound = header.includes('name');
    let map, data;
    if (headerFound) { map = header; data = rows.slice(1); }
    else { map = ['name', 'age', 'funFact', 'ttsName', 'called']; data = rows; }
    const items = data.map((r, idx) => {
      const o = { name: '', ageRaw: '', funFact: '', ttsName: '', called: false, errors: [], line: idx + (headerFound ? 2 : 1) };
      map.forEach((key, i) => {
        const v = (r[i] || '').trim();
        if (!key) return;
        if (key === 'age') o.ageRaw = v;
        else if (key === 'called') o.called = parseBool(v);
        else if (!o[key]) o[key] = v.replace(/\s*\r?\n\s*/g, ' ');
      });
      o.age = parseAge(o.ageRaw);
      if (!o.name) o.errors.push('Hiányzó név');
      return o;
    });
    return { items, headerFound };
  }

  // ---------- Import ablak ----------
  let pending = null;
  function openImport() {
    pending = null;
    $('#importStep1').hidden = false;
    $('#importStep2').hidden = true;
    $('#importErr').textContent = '';
    $('#fileCsv').value = '';
    $('#dlgImport').showModal();
  }
  // Ha egy UTF-8 fájlt valami (pl. a Google Táblázatok mobilapp) Latin-1-ként nyitott meg és úgy
  // mentett vissza, „KovÃ¡cs” lesz a „Kovács”-ból. Ezt visszafordítjuk, ha egyértelműen ilyen.
  const CP1252_HI = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ';
  function fixMojibake(text) {
    return text.split('\n').map(fixMojibakeLine).join('\n');
  }
  function fixMojibakeLine(text) {
    if (!/Ã[\u0080-\u00BF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]|Å[\u0080-\u00BF‘’“”]|ï»¿/.test(text)) return text;
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code < 0x80 || (code >= 0xA0 && code <= 0xFF)) bytes[i] = code;
      else {
        const j = CP1252_HI.indexOf(text[i]);
        if (j < 0) return text; // nem ilyen hiba: hagyjuk
        bytes[i] = 0x80 + j;
      }
    }
    try { return stripBom(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch (e) { return text; }
  }
  function showPreview(text, sourceName) {
    text = stripBom(fixMojibake(stripBom(String(text || ''))));
    $('#importErr').textContent = '';
    const { rows, delim } = parseCSV(text);
    const { items, headerFound } = interpretRows(rows);
    if (!items.length) { $('#importErr').textContent = 'Nem találtam adatsort.'; return; }
    pending = items;
    const good = items.filter(i => !i.errors.length).length;
    const bad = items.length - good;
    const dname = { ';': 'pontosvessző', ',': 'vessző', '\t': 'tabulátor' }[delim] || delim;
    $('#importSummary').innerHTML =
      `${sourceName ? '<strong>' + esc(sourceName) + '</strong> · ' : ''}Elválasztó: ${esc(dname)} · ` +
      `${headerFound ? 'fejléc felismerve' : '<strong>nincs felismert fejléc</strong>, oszlopsorrend: név, kor, érdekesség, kiejtés'}<br>` +
      `<strong>${good}</strong> jó sor` + (bad ? `, <strong style="color:var(--danger)">${bad} hibás</strong> (ezek kimaradnak)` : '');
    $('#previewTable').innerHTML =
      '<thead><tr><th>#</th><th>Név</th><th>Kor</th><th>Érdekesség</th><th>Kiejtés</th><th></th></tr></thead><tbody>' +
      items.map(i => `<tr class="${i.errors.length ? 'bad' : ''}"><td>${i.line}</td><td>${esc(i.name)}</td><td>${esc(i.ageRaw)}</td>` +
        `<td>${esc(i.funFact)}</td><td>${esc(i.ttsName)}</td><td class="msg">${esc(i.errors.join(', '))}</td></tr>`).join('') +
      '</tbody>';
    $('#btnAppend').disabled = $('#btnReplace').disabled = good === 0;
    $('#importStep1').hidden = true;
    $('#importStep2').hidden = false;
  }
  function goodItems() {
    return pending.filter(i => !i.errors.length).map(i => ({
      name: i.name, age: i.age, funFact: i.funFact, ttsName: i.ttsName, called: i.called,
    }));
  }
  function bindImport() {
    $('#fileCsv').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try { showPreview(await decodeFile(f), f.name); }
      catch (err) { $('#importErr').textContent = 'Nem sikerült beolvasni a fájlt: ' + err.message; }
    });
    $('#btnPreview').addEventListener('click', () => {
      const t = $('#pasteCsv').value;
      if (!t.trim()) { $('#importErr').textContent = 'Illessz be szöveget, vagy válassz fájlt.'; return; }
      showPreview(t, '');
    });
    $('#btnBack').addEventListener('click', () => {
      $('#importStep1').hidden = false; $('#importStep2').hidden = true; $('#fileCsv').value = '';
    });
    $('#btnAppend').addEventListener('click', () => {
      const items = goodItems();
      const base = children.reduce((m, c) => Math.max(m, c.order), -1) + 1;
      items.forEach((it, i) => children.push(sanitizeChild({ ...it, id: uuid(), order: base + i }, 0)));
      normalizeOrder(); saveChildren();
      $('#dlgImport').close(); render();
      toast(`${items.length} gyerek hozzáadva`);
    });
    $('#btnReplace').addEventListener('click', async () => {
      const items = goodItems();
      if (children.length) {
        const ok = await confirmBox({
          title: 'Lista cseréje',
          message: `A jelenlegi ${children.length} gyerek helyére ${items.length} új kerül. Folytatod?`,
          ok: 'Csere', danger: true,
        });
        if (!ok) return;
      }
      children = items.map((it, i) => sanitizeChild({ ...it, id: uuid(), order: i }, i));
      ui.expanded.clear(); saveChildren();
      $('#dlgImport').close(); render();
      toast(`Új lista: ${items.length} gyerek`);
    });
  }

  // ---------- Export / mentés ----------
  function csvField(v) {
    const s = String(v == null ? '' : v);
    return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  // ---------- XLSX export (kézzel, könyvtár nélkül: tömörítetlen ZIP + XML) ----------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(buf) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function zipStore(files) { // files: [{ name, data: string }]
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    const DOS_TIME = 0, DOS_DATE = (2020 - 1980) << 9 | 1 << 5 | 1;
    for (const f of files) {
      const name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true); lh.setUint16(10, DOS_TIME, true); lh.setUint16(12, DOS_DATE, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true); ch.setUint16(12, DOS_TIME, true); ch.setUint16(14, DOS_DATE, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((n, a) => n + a.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  function xmlEsc(s) {
    return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  }
  function exportXlsx() {
    const header = ['name', 'age', 'funfact', 'ttsname', 'called'];
    const rows = [header, ...sorted().map(c => [c.name, c.age, c.funFact, c.ttsName, c.called ? 1 : 0])];
    const col = i => String.fromCharCode(65 + i);
    const sheetRows = rows.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => {
      const ref = col(ci) + (ri + 1);
      if (v === null || v === '') return '';
      if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
    }).join('') + '</row>').join('');
    const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    const blob = zipStore([
      { name: '[Content_Types].xml', data: X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '</Types>' },
      { name: '_rels/.rels', data: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>' },
      { name: 'xl/workbook.xml', data: X + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="Gyerekek" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '</Relationships>' },
      { name: 'xl/worksheets/sheet1.xml', data: X + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<cols><col min="1" max="1" width="28" customWidth="1"/><col min="2" max="2" width="6" customWidth="1"/>' +
        '<col min="3" max="3" width="60" customWidth="1"/><col min="4" max="4" width="20" customWidth="1"/><col min="5" max="5" width="8" customWidth="1"/></cols>' +
        `<sheetData>${sheetRows}</sheetData></worksheet>` },
    ]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `mikulas-lista-${today()}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // ---------- Verziójelzés: a gyorsítótárban lévő app.js „Last-Modified” fejléce = telepítés ideje ----------
  async function showVersion() {
    const el = $('#versionInfo');
    if (!el) return;
    let ver = '', when = null;
    try {
      const keys = await caches.keys();
      const k = keys.find(x => x.startsWith('mikulas-app-'));
      if (k) {
        ver = k.replace('mikulas-app-', '');
        const res = await (await caches.open(k)).match('app.js');
        const lm = res && res.headers.get('last-modified');
        if (lm) when = new Date(lm);
      }
    } catch (e) {}
    if (!when) {
      try {
        const r = await fetch('app.js', { method: 'HEAD', cache: 'no-store' });
        const lm = r.headers.get('last-modified');
        if (lm) when = new Date(lm);
      } catch (e) {}
    }
    const fmt = when && !isNaN(when) ? when.toLocaleString('hu-HU', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'ismeretlen';
    el.textContent = `Verzió: ${ver || '–'} · kiadva: ${fmt}`;
  }

  function exportCsv() {
    const lines = ['name;age;funfact;ttsname;called'];
    sorted().forEach(c => lines.push([c.name, hasAge(c) ? c.age : '', c.funFact, c.ttsName, c.called ? 1 : 0].map(csvField).join(';')));
    download(`mikulas-lista-${today()}.csv`, '﻿' + lines.join('\r\n') + '\r\n', 'text/csv;charset=utf-8');
  }
  function backupJson() {
    const data = { app: 'mikulas-seged', version: 1, exportedAt: new Date().toISOString(), children: sorted(), settings };
    download(`mikulas-mentes-${today()}.json`, JSON.stringify(data, null, 2), 'application/json');
  }
  async function restoreJson(file) {
    try {
      const data = JSON.parse(await file.text());
      const list = Array.isArray(data) ? data : data && data.children;
      if (!Array.isArray(list)) throw new Error('nem Mikulás Segéd mentés');
      const items = list.map(sanitizeChild).filter(c => c.name);
      const ok = await confirmBox({
        title: 'Visszatöltés',
        message: `A mentésben ${items.length} gyerek van. A jelenlegi lista (${children.length}) helyére kerülnek. Folytatod?`,
        ok: 'Visszatöltés', danger: children.length > 0,
      });
      if (!ok) return;
      children = items;
      if (data.settings && typeof data.settings === 'object') { settings = { ...DEFAULT_SETTINGS, ...data.settings }; saveSettings(); }
      normalizeOrder(); saveChildren(); render(); applyWakeLock();
      toast('Visszatöltve');
    } catch (e) {
      toast('Hibás mentésfájl: ' + e.message, true, 5000);
    }
  }

  // ---------- Tömeges műveletek ----------
  async function resetCalled() {
    const n = children.filter(c => c.called).length;
    if (!n) { toast('Nincs pipa, amit törölni kellene.'); return; }
    const ok = await confirmBox({ title: 'Pipák törlése', message: `Biztosan törlöd mind a ${n} pipát?`, ok: 'Igen, törlöm', danger: true });
    if (!ok) return;
    children.forEach(c => { c.called = false; c.namePlayed = false; c.agePlayed = false; c.factPlayed = false; });
    setCurrent(null);
    saveChildren(); render();
    toast('Minden gyerek visszaállítva');
  }
  async function wipeAll() {
    const ok1 = await confirmBox({
      title: 'Összes adat törlése',
      message: `Minden gyerek (${children.length}) és beállítás törlődik erről a készülékről. Folytatod?`,
      ok: 'Tovább', danger: true,
    });
    if (!ok1) return;
    const ok2 = await confirmBox({
      title: 'Utolsó megerősítés',
      message: 'Ezt nem lehet visszacsinálni. Ha kell, előbb készíts biztonsági mentést. Végleg törlöd?',
      ok: 'Végleg törlöm', danger: true,
    });
    if (!ok2) return;
    children = []; settings = { ...DEFAULT_SETTINGS }; setCurrent(null);
    try { localStorage.removeItem(LS_CHILDREN); localStorage.removeItem(LS_SETTINGS); } catch (e) {}
    ui.expanded.clear();
    render(); applyWakeLock(); updateVoiceUI();
    toast('Minden adat törölve');
  }

  // ---------- Beállítások ablak ----------
  function updateVoiceUI() {
    const sel = $('#setVoice');
    if (!sel) return;
    const hu = huVoices();
    const other = voices.filter(v => !hu.includes(v));
    const opt = v => `<option value="${esc(v.voiceURI)}">${esc(v.name)} (${esc(v.lang)})${v.localService ? '' : ' – online'}</option>`;
    sel.innerHTML = '<option value="">Automatikus (magyar)</option>' +
      (hu.length ? `<optgroup label="Magyar">${hu.map(opt).join('')}</optgroup>` : '') +
      (other.length ? `<optgroup label="Egyéb">${other.map(opt).join('')}</optgroup>` : '');
    sel.value = voices.some(v => v.voiceURI === settings.voiceURI) ? settings.voiceURI : '';
    const v = getVoice();
    $('#voiceInfo').textContent = !synth ? 'A böngésző nem támogatja a felolvasást.'
      : v ? `Most ez szól: ${v.name} (${v.lang})${v.localService ? ', offline is megy' : ', internet kellhet hozzá!'}`
        : voices.length ? 'Nincs magyar hang telepítve!' : 'A hangok listája még nem érhető el.';
  }
  function fillSettings() {
    $('#setRate').value = settings.rate; $('#outRate').textContent = (+settings.rate).toFixed(2);
    $('#setPitch').value = settings.pitch; $('#outPitch').textContent = (+settings.pitch).toFixed(2);
    $('#setVolume').value = settings.volume; $('#outVolume').textContent = Math.round(settings.volume * 100) + '%';
    $('#setTemplate').value = settings.ageTemplate;
    $('#setWake').checked = !!settings.keepScreenOn;
    $('#wakeInfo').textContent = !('wakeLock' in navigator)
      ? 'Ez a böngésző nem tudja ébren tartani a képernyőt. Állítsd hosszabbra a képernyőzárat.'
      : wakeState === 'on' ? 'A képernyő most ébren van tartva.' : '';
    updateVoiceUI();
  }
  function bindSettings() {
    const num = (id, key, out, fmt) => $(id).addEventListener('input', (e) => {
      settings[key] = parseFloat(e.target.value); $(out).textContent = fmt(settings[key]); saveSettings();
    });
    num('#setRate', 'rate', '#outRate', v => v.toFixed(2));
    num('#setPitch', 'pitch', '#outPitch', v => v.toFixed(2));
    num('#setVolume', 'volume', '#outVolume', v => Math.round(v * 100) + '%');
    $('#setVoice').addEventListener('change', (e) => { settings.voiceURI = e.target.value; saveSettings(); updateVoiceUI(); updateBanners(); });
    $('#setTemplate').addEventListener('input', (e) => {
      settings.ageTemplate = e.target.value || DEFAULT_SETTINGS.ageTemplate; saveSettings();
    });
    $('#setWake').addEventListener('change', async (e) => {
      settings.keepScreenOn = e.target.checked; saveSettings(); await applyWakeLock(); fillSettings();
    });
    $('#btnTest').addEventListener('click', () => speakNow(['Szia! Én vagyok a Mikulás. Hó-hó-hó! Jól hallasz engem?']));
    $('#btnTestName').addEventListener('click', () => { const c = { name: 'Árvíztűrő Zsófi', ttsName: '', age: 6 }; speakNow([nameText(c), ageText(c)]); });
  }

  // ---------- Megosztás (share_target) ----------
  async function checkShared() {
    const params = new URLSearchParams(location.search);
    if (!params.has('shared')) return;
    history.replaceState(null, '', location.pathname);
    try {
      const cache = await caches.open('mikulas-share');
      const key = new URL('shared-file', location.href).href;
      const res = await cache.match(key);
      if (!res) { toast('Nem érkezett fájl a megosztásból.', true); return; }
      const name = decodeURIComponent(res.headers.get('X-File-Name') || '');
      const text = decodeBytes(new Uint8Array(await res.arrayBuffer()));
      await cache.delete(key);
      openImport();
      showPreview(text, name || 'megosztott fájl');
    } catch (e) { toast('Hiba a megosztott fájl beolvasásakor: ' + e.message, true); }
  }

  // ---------- Fő gombok ----------
  function setEditMode(on) {
    ui.editMode = on;
    $('#btnEdit').setAttribute('aria-pressed', String(on));
    $('#editBar').hidden = !on;
    $('#btnAdd').hidden = !on;
    render();
  }
  function bindMain() {
    $('#btnEdit').addEventListener('click', () => setEditMode(!ui.editMode));
    $('#btnStop').addEventListener('click', stopSpeech);
    $('#banners').addEventListener('click', (e) => {
      const x = e.target.closest('.banner-x');
      if (x) { dismissedBanners.add(x.dataset.text); updateBanners(); }
    });
    $('#btnAdd').addEventListener('click', () => openEdit(null));
    $('#emptyImport').addEventListener('click', openImport);
    $('#emptyAdd').addEventListener('click', () => { if (!ui.editMode) setEditMode(true); openEdit(null); });
    $('#search').addEventListener('input', (e) => {
      ui.search = e.target.value;
      $('#btnSearch').classList.toggle('on', !!ui.search.trim());
      render();
    });
    const closeSearch = () => {
      $('#search').value = ''; ui.search = '';
      $('#searchBar').hidden = true;
      $('#btnSearch').classList.remove('on');
      render();
    };
    $('#btnSearch').addEventListener('click', () => {
      if ($('#searchBar').hidden) { $('#searchBar').hidden = false; $('#search').focus(); window.scrollTo(0, 0); }
      else closeSearch();
    });
    $('#searchClose').addEventListener('click', closeSearch);
    $('#search').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') closeSearch(); });
    document.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => {
      ui.filter = b.dataset.filter;
      document.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b));
      render();
    }));
    document.querySelectorAll('#editBar [data-sort]').forEach(b => b.addEventListener('click', () => sortBy(b.dataset.sort)));
    $('#btnMerge').addEventListener('click', openMerge);
    $('#mergeGroups').addEventListener('change', updateMergeBtn);
    $('#btnDoMerge').addEventListener('click', doMerge);
    $('#btnMenu').addEventListener('click', () => { $('#dlgMenu').returnValue = ''; showVersion(); $('#dlgMenu').showModal(); });
    $('#dlgMenu').addEventListener('close', () => {
      const v = $('#dlgMenu').returnValue;
      if (v === 'import') openImport();
      else if (v === 'exportCsv') { if (!children.length) toast('A lista üres.'); else exportCsv(); }
      else if (v === 'exportXlsx') { if (!children.length) toast('A lista üres.'); else exportXlsx(); }
      else if (v === 'backup') backupJson();
      else if (v === 'restore') $('#fileJson').click();
      else if (v === 'sample') download('pelda.csv', SAMPLE_CSV, 'text/csv;charset=utf-8');
      else if (v === 'settings') { fillSettings(); $('#dlgSettings').showModal(); }
      else if (v === 'resetCalled') resetCalled();
      else if (v === 'wipe') wipeAll();
    });
    $('#fileJson').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) restoreJson(f);
    });
    // Az első érintés: bemelegítő néma felolvasás + wake lock (egyes böngészők gesztust várnak).
    let warmed = false;
    document.addEventListener('pointerdown', () => {
      if (!warmed) { warmed = true; warmUp(); }
    }, { capture: true, passive: true });
    // A wake lock újrapróbálása csak a koppintás UTÁN: ha közben egy sáv megjelenik/eltűnik,
    // az ne csúsztassa el a gombot az ujj alól.
    document.addEventListener('click', () => {
      if (settings.keepScreenOn && !wakeLock && wakeState !== 'unsupported') setTimeout(applyWakeLock, 0);
    }, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        if (synth && !synth.speaking) { synth.cancel(); synth.resume(); }
        applyWakeLock();
      }
    });
    // Másik fülről / ablakból érkező változás
    window.addEventListener('storage', (e) => { if (e.key === LS_CHILDREN || e.key === LS_SETTINGS) { load(); render(); } });
  }

  // ---------- Indítás ----------
  function init() {
    load();
    bindMain(); bindList(); bindEdit(); bindImport(); bindSettings();
    render();
    if (synth) {
      loadVoices();
      if ('onvoiceschanged' in synth) synth.onvoiceschanged = loadVoices;
      [250, 1000, 2500].forEach(ms => setTimeout(loadVoices, ms));
      setTimeout(() => { voicesChecked = true; loadVoices(); }, 3000);
      warmUp();
      // Hosszú tétlenség ellen: időnként „felébresztjük” a motort.
      setInterval(() => { if (!synth.speaking && synth.paused) synth.resume(); }, 20000);
    }
    updateBanners();
    applyWakeLock();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    checkShared();
  }
  // Tesztekhez
  window.__mikulas = { parseCSV, interpretRows, parseAge, decodeBytes, fixMojibake, ageText, mergedOf };
  init();
})();
