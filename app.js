/* FlixNet Hisense VIDAA — app web autocontenida. Misma base que la app de
   Samsung Tizen (que a su vez viene de LG webOS, port de Roku b62; URLs
   Xtream directas, sin transcodificador). Diferencias VIDAA: Back = keyCode 8,
   salir con Hisense_Exit()/window.close(), sin registro de teclas (las
   multimedia llegan solas con los códigos VK estándar 415/19/413). */
'use strict';

// Tecla Back de VIDAA (8). Se conservan 461/10009/27 para poder probar el
// mismo código en navegador, webOS o Tizen sin tocar nada.
var KEY_BACK = 8;

function exitApp() {
  // Requisito de VIDAA: Back en la raíz cierra la app con window.close().
  try { if (window.Hisense_Exit) { window.Hisense_Exit(); return; } } catch (e) {}
  try { window.close(); } catch (e) {}
}

// ===== Xtream client (idéntico a xtream.ts: URLs directas) ==================
var SERVER = 'https://lotv.plus:2096'; // HTTPS para hosting VIDAA (GitHub Pages) — evita mixed-content
var SES_KEY = 'flixnet.session';
var PIN_KEY = 'flixnet.pin';

function getSession() { try { return JSON.parse(localStorage.getItem(SES_KEY)); } catch (e) { return null; } }
function setSession(s) { localStorage.setItem(SES_KEY, JSON.stringify(s)); }
function signOut() { localStorage.removeItem(SES_KEY); }

function apiUrl(action, extra) {
  var s = state.creds;
  return SERVER + '/player_api.php?username=' + encodeURIComponent(s.username) +
    '&password=' + encodeURIComponent(s.password) + (action ? '&action=' + action : '') + (extra || '');
}

function fetchJson(url, timeoutMs) {
  var ctrl = new AbortController();
  var t = setTimeout(function () { ctrl.abort(); }, timeoutMs || 20000);
  return fetch(url, { signal: ctrl.signal }).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.text();
  }).then(function (txt) { return txt ? JSON.parse(txt) : null; })
    .finally(function () { clearTimeout(t); });
}

function login(username, password) {
  var url = SERVER + '/player_api.php?username=' + encodeURIComponent(username) +
    '&password=' + encodeURIComponent(password);
  return fetchJson(url, 15000); // devuelve la respuesta completa (auth + exp_date + status)
}

// ===== TV Guide (EPG): programa actual del canal (igual que Roku b59) =======
// Títulos en base64 → UTF-8 a mano. Canal sin guía o error → '' (silencio).
function b64Utf8(s) {
  try {
    var bin = atob(s), out = '', i = 0;
    while (i < bin.length) {
      var c1 = bin.charCodeAt(i++);
      if (c1 < 128) out += String.fromCharCode(c1);
      else if (c1 > 191 && c1 < 224) out += String.fromCharCode(((c1 & 31) << 6) | (bin.charCodeAt(i++) & 63));
      else out += String.fromCharCode(((c1 & 15) << 12) | ((bin.charCodeAt(i++) & 63) << 6) | (bin.charCodeAt(i++) & 63));
    }
    return out;
  } catch (e) { return ''; }
}

function nowPlaying(chId) {
  return fetchJson(apiUrl('get_short_epg', '&stream_id=' + chId + '&limit=2'), 10000)
    .then(function (d) {
      var l = (d && d.epg_listings) || [];
      var t = l[0] && l[0].title ? b64Utf8(String(l[0].title)) : '';
      if (!t) return '';
      var t2 = l[1] && l[1].title ? b64Utf8(String(l[1].title)) : '';
      return 'Ahora: ' + t + (t2 ? '  ·  Siguiente: ' + t2 : '');
    })
    .catch(function () { return ''; });
}

function isAdultName(name) {
  var n = (name || '').toLowerCase();
  return ['adult', 'xxx', 'porn', '+18', '18+', 'for adults', 'para adultos']
    .some(function (k) { return n.indexOf(k) >= 0; });
}

var cats = function (a, e) {
  return fetchJson(apiUrl(a, e)).then(function (d) {
    return (d || []).map(function (c) { return { id: String(c.category_id), name: c.category_name || 'Sin nombre' }; });
  });
};
var getMovieCats = function () { return cats('get_vod_categories'); };
var getSeriesCats = function () { return cats('get_series_categories'); };
var getLiveCats = function () { return cats('get_live_categories'); };

function getMovies(catId, timeoutMs) {
  // Sin catId = catálogo completo: se cachea (patrón Roku SearchTask) para que la 2ª búsqueda sea instantánea.
  if (!catId && state.allMovies) return Promise.resolve(state.allMovies);
  return fetchJson(apiUrl('get_vod_streams', catId ? '&category_id=' + catId : ''), timeoutMs).then(function (d) {
    var list = (d || []).map(function (it) {
      return { id: String(it.stream_id), name: it.name || '', poster: it.stream_icon || '',
        ext: it.container_extension || 'mp4', rating: it.rating };
    });
    if (!catId) state.allMovies = list;
    return list;
  });
}
function getSeries(catId, timeoutMs) {
  if (!catId && state.allSeries) return Promise.resolve(state.allSeries);
  return fetchJson(apiUrl('get_series', catId ? '&category_id=' + catId : ''), timeoutMs).then(function (d) {
    var list = (d || []).map(function (it) {
      return { id: String(it.series_id), name: it.name || '', poster: it.cover || '', plot: it.plot, rating: it.rating };
    });
    if (!catId) state.allSeries = list;
    return list;
  });
}
function getChannels(catId) {
  return fetchJson(apiUrl('get_live_streams', catId ? '&category_id=' + catId : '')).then(function (d) {
    return (d || []).map(function (it) {
      return { id: String(it.stream_id), name: it.name || '', logo: it.stream_icon || '' };
    });
  });
}
function getMovieInfo(id) {
  return fetchJson(apiUrl('get_vod_info', '&vod_id=' + id)).then(function (d) {
    var info = (d && d.info) || {}, md = (d && d.movie_data) || {};
    return { name: md.name || info.name || '', ext: md.container_extension || 'mp4',
      poster: info.movie_image || info.cover_big || '', plot: info.plot || info.description,
      rating: info.rating, duration: info.duration, genre: info.genre, releaseDate: info.releasedate };
  });
}
function getSeriesInfo(id) {
  return fetchJson(apiUrl('get_series_info', '&series_id=' + id)).then(function (d) {
    var map = {}, eps = (d && d.episodes) || {};
    Object.keys(eps).forEach(function (sk) {
      (eps[sk] || []).forEach(function (ep) {
        var sn = parseInt(sk, 10) || 1;
        (map[sn] = map[sn] || []).push({ id: String(ep.id), title: ep.title || ('Episodio ' + ep.episode_num),
          ext: ep.container_extension || 'mp4', season: sn, episodeNum: parseInt(ep.episode_num, 10) || 0,
          poster: ep.info && ep.info.movie_image });
      });
    });
    var seasons = Object.keys(map).map(Number).sort(function (a, b) { return a - b; }).map(function (n) {
      return { number: n, episodes: map[n].sort(function (a, b) { return a.episodeNum - b.episodeNum; }) };
    });
    return { plot: d && d.info && d.info.plot, seasons: seasons };
  });
}
function movieUrl(id, ext) { var c = state.creds; return SERVER + '/movie/' + c.username + '/' + c.password + '/' + id + '.' + ext; }
function episodeUrl(id, ext) { var c = state.creds; return SERVER + '/series/' + c.username + '/' + c.password + '/' + id + '.' + ext; }
function channelUrl(id) { var c = state.creds; return SERVER + '/live/' + c.username + '/' + c.password + '/' + id + '.m3u8'; }
function toHlsUrl(u) { var d = u.lastIndexOf('.'); return d > 0 ? u.slice(0, d) + '.m3u8' : u + '.m3u8'; }

// ===== App state ============================================================
var state = { creds: null, view: 'movies', tabCats: [], selCat: null, unlocked: {}, hls: null, lastFocus: null };
var $ = function (id) { return document.getElementById(id); };
var content = $('content');

function show(id) { ['login', 'main', 'player'].forEach(function (s) { $(s).classList.toggle('hidden', s !== id); }); }

// ===== Spatial D-pad navigation =============================================
// ponytail: nearest-in-direction by geometry — generic, no per-screen wiring.
// Si hay un overlay abierto (PIN, cajón de categorías, controles del reproductor)
// la navegación se queda atrapada dentro de él.
function activeScope() {
  if (!$('linkModal').classList.contains('hidden')) return $('linkModal');
  if (!$('ccModal').classList.contains('hidden')) return $('ccModal');
  if (!$('expModal').classList.contains('hidden')) return $('expModal');
  if (!$('confirmModal').classList.contains('hidden')) return $('confirmModal');
  if (!$('pinModal').classList.contains('hidden')) return $('pinModal');
  if (!$('accPanel').classList.contains('hidden')) return $('accPanel');
  if (!$('avPanel').classList.contains('hidden')) return $('avPanel');
  if (!$('drawer').classList.contains('hidden')) return $('drawer');
  if (!$('player').classList.contains('hidden') && !$('controls').classList.contains('hidden')) return $('controls');
  return document;
}
function visibleFocusables() {
  return Array.prototype.filter.call(activeScope().querySelectorAll('.focusable'),
    function (el) { return el.offsetParent !== null; });
}
function currentFocus() { return document.querySelector('.focusable.focus'); }
function setFocus(el) {
  if (!el) return;
  var p = currentFocus(); if (p) p.classList.remove('focus');
  el.classList.add('focus');
  if (el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (el.tagName === 'INPUT') el.focus();
}
function refocus() { var els = visibleFocusables(); if (els.length && !currentFocus()) setFocus(els[0]); }

function move(dir) {
  var cur = currentFocus(); var els = visibleFocusables();
  if (!cur) { setFocus(els[0]); return; }
  var a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  var best = null, bestScore = Infinity;
  els.forEach(function (el) {
    if (el === cur) return;
    var b = el.getBoundingClientRect(), bx = b.left + b.width / 2, by = b.top + b.height / 2;
    var dx = bx - ax, dy = by - ay;
    var ok = dir === 'left' ? dx < -4 : dir === 'right' ? dx > 4 : dir === 'up' ? dy < -4 : dy > 4;
    if (!ok) return;
    // cross-axis offset penalized so we stay on a row/column
    var primary = (dir === 'left' || dir === 'right') ? Math.abs(dx) : Math.abs(dy);
    var cross = (dir === 'left' || dir === 'right') ? Math.abs(dy) : Math.abs(dx);
    var score = primary + cross * 2;
    if (score < bestScore) { bestScore = score; best = el; }
  });
  if (best) setFocus(best);
}

document.addEventListener('keydown', function (e) {
  var k = e.keyCode;
  if (!$('pinModal').classList.contains('hidden')) return; // PIN input handles its own keys

  // --- Reproductor: el control remoto maneja barra/seek/play ---
  if (!$('player').classList.contains('hidden')) {
    var avOpen = !$('avPanel').classList.contains('hidden');
    var accOpen = !$('accPanel').classList.contains('hidden');
    var ccOpen = !$('ccModal').classList.contains('hidden');
    if (k === KEY_BACK || k === 461 || k === 27 || (k === 8 && e.target.tagName !== 'INPUT')) {
      if (ccOpen) $('ccCancel').click();
      else if (accOpen) closeAcc();
      else if (avOpen) closeAv();
      else stopPlayer();
      e.preventDefault(); return;
    }
    // Teclas multimedia del control (códigos VK estándar)
    if (k === 10252 || k === 415 || k === 19) { togglePlay(); bumpControls(); e.preventDefault(); return; } // playpause/play/pausa
    if (k === 413) { stopPlayer(); e.preventDefault(); return; } // stop
    if (avOpen || accOpen || ccOpen) { // navegar el panel/modal abierto
      if (k === 37) move('left'); else if (k === 39) move('right');
      else if (k === 38) move('up'); else if (k === 40) move('down');
      else if (k === 13) {
        var af = currentFocus();
        if (af && af.tagName === 'INPUT') move('down'); // del input al botón Guardar
        else if (af) af.click();
      }
      else return; // letras del teclado hacia el input (crear categoría)
      e.preventDefault(); return;
    }
    // En vivo: ARRIBA/ABAJO = canal siguiente/anterior (con o sin barra visible)
    if (video._isLive && (k === 38 || k === 40)) { zapChannel(k === 38 ? 1 : -1); e.preventDefault(); return; }
    if ($('controls').classList.contains('hidden')) { showControls(); e.preventDefault(); return; } // 1er toque: muestra barra
    bumpControls();
    if (k === 37) { move('left'); e.preventDefault(); return; }   // navega entre botones de la barra
    if (k === 39) { move('right'); e.preventDefault(); return; }
    if (k === 13) { var fc = currentFocus(); if (fc) fc.click(); else togglePlay(); e.preventDefault(); return; }
    if (k === 38 || k === 40) { e.preventDefault(); return; } // una sola fila: arriba/abajo no hace nada
    return;
  }

  if (k === 37) { move('left'); e.preventDefault(); }
  else if (k === 38) { move('up'); e.preventDefault(); }
  else if (k === 39) { move('right'); e.preventDefault(); }
  else if (k === 40) { move('down'); e.preventDefault(); }
  else if (k === 13) { var f = currentFocus(); if (f && f.tagName !== 'INPUT') { f.click(); e.preventDefault(); } }
  else if (k === KEY_BACK || k === 461 || k === 10009 || k === 27) { // Back (VIDAA 8 / webOS 461 / Tizen 10009 / Esc)
    if (e.target.tagName === 'INPUT' && k === 8) return;
    goBack(); e.preventDefault();
  }
});

function goBack() {
  if (!$('linkModal').classList.contains('hidden')) { $('linkCancel').click(); return; }
  if (!$('ccModal').classList.contains('hidden')) { $('ccCancel').click(); return; }
  if (!$('expModal').classList.contains('hidden')) { closeExpiry(); return; }
  if (!$('confirmModal').classList.contains('hidden')) { $('confirmNo').click(); return; }
  if (!$('drawer').classList.contains('hidden')) { closeDrawer(); return; }
  if (!$('player').classList.contains('hidden')) { stopPlayer(); return; }
  if (state.view === 'detail') { renderTab(state.detailFrom || 'movies'); return; }
  if (!$('login').classList.contains('hidden')) { exitApp(); return; }
  // Raíz de Main: en VIDAA la app debe cerrarse a sí misma con Back
  // (requisito de la tienda VIDAA: window.close() en la homepage).
  exitApp();
}

// ===== Login ================================================================
function doLogin() {
  var u = $('user').value.trim(), p = $('pass').value.trim();
  if (!u || !p) { $('loginMsg').textContent = 'Escribe usuario y contraseña.'; return; }
  $('loginMsg').textContent = 'Conectando…';
  login(u, p).then(function (d) {
    var ok = !!(d && d.user_info && d.user_info.auth === 1);
    if (!ok) {
      // Cuenta vencida: el panel responde status "Expired" (no es error de datos)
      var st = d && d.user_info ? String(d.user_info.status || '').toLowerCase() : '';
      $('loginMsg').textContent = st === 'expired'
        ? 'Tu servicio ha vencido. Renueva por WhatsApp.'
        : 'Usuario o contraseña incorrectos.';
      return;
    }
    state.creds = { username: u, password: p };
    state.allMovies = null; state.allSeries = null; // limpiar caché de catálogo por si cambió de cuenta
    setSession(state.creds);
    offerPinThen(enterMain); // ofrecer crear PIN como en Roku
  }).catch(function () { $('loginMsg').textContent = 'No se pudo conectar con el servidor.'; });
}

// Diálogo Sí/No genérico.
function showConfirm(title, msg, cb) {
  $('confirmTitle').textContent = title;
  $('confirmMsg').textContent = msg;
  var m = $('confirmModal'); m.classList.remove('hidden');
  function close(v) { m.classList.add('hidden'); $('confirmYes').onclick = null; $('confirmNo').onclick = null; cb(v); }
  $('confirmYes').onclick = function () { close(true); };
  $('confirmNo').onclick = function () { close(false); };
  setFocus($('confirmYes'));
}

// Al iniciar sesión, si no hay PIN, preguntar si desea agregar control parental (Roku).
function offerPinThen(done) {
  if (hasPin()) { done(); return; }
  showConfirm('Control parental',
    '¿Deseas agregar un PIN para bloquear el contenido para adultos (+18)?',
    function (yes) { if (yes) askNewPin(done); else done(); });
}

// ===== Aviso de vencimiento (igual que Roku b62) ============================
// Si a la cuenta le quedan 3 días o menos, al entrar se muestra (máx. una vez
// al día) un aviso con el QR de WhatsApp para renovar. exp_date viene del panel.
var EXPWARN_KEY = 'flixnet.expwarn';
function checkExpiry() {
  fetchJson(apiUrl(''), 15000).then(function (d) {
    var ui = d && d.user_info;
    if (!ui || !ui.exp_date) return; // sin fecha = cuenta ilimitada
    var exp = parseInt(ui.exp_date, 10) * 1000;
    if (!(exp > 0)) return;
    var resta = exp - Date.now();
    if (resta > 3 * 86400000) return;
    var hoy = new Date().toISOString().slice(0, 10);
    if (localStorage.getItem(EXPWARN_KEY) === hoy) return; // ya se mostró hoy
    localStorage.setItem(EXPWARN_KEY, hoy);
    // Días de CALENDARIO (no bloques de 24 h)
    var d0 = new Date(); d0.setHours(0, 0, 0, 0);
    var d1 = new Date(exp); d1.setHours(0, 0, 0, 0);
    var dias = Math.round((d1 - d0) / 86400000);
    var meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
      'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    var f = new Date(exp);
    var fecha = f.getDate() + ' de ' + meses[f.getMonth()];
    var msg = resta < 0 ? 'Tu servicio ha vencido.'
      : dias <= 0 ? 'Tu servicio vence HOY, ' + fecha + '.'
      : dias === 1 ? 'Tu servicio vence MAÑANA, ' + fecha + '.'
      : 'Tu servicio vence en ' + dias + ' días (' + fecha + ').';
    $('expMsg').textContent = msg + ' Renueva por WhatsApp escaneando el código.';
    $('expModal').classList.remove('hidden');
    setFocus($('expOk'));
  }).catch(function () {});
}
function closeExpiry() {
  $('expModal').classList.add('hidden');
  refocus();
}

// ===== Categorías personalizadas de canales (igual que Roku b63) =============
// El cliente crea sus categorías (p.ej. "Infantil") y les agrega canales con el
// botón + del reproductor. localStorage 'flixnet.custcats':
// [{ n: nombre, ch: [{id,name,logo}] }] — la más nueva primero.
var CC_KEY = 'flixnet.custcats';
function ccList() { try { return JSON.parse(localStorage.getItem(CC_KEY)) || []; } catch (e) { return []; } }
function ccSave(l) { localStorage.setItem(CC_KEY, JSON.stringify(l)); }
function ccFind(name) {
  var l = ccList(), n = name.toLowerCase();
  for (var i = 0; i < l.length; i++) if (l[i].n.toLowerCase() === n) return i;
  return -1;
}
function ccCreate(name) { ccSave([{ n: name, ch: [] }].concat(ccList())); }
function ccHas(cat, id) { return cat.ch.some(function (c) { return c.id === id; }); }
// Agrega el canal a la categoría idx; si ya estaba, lo quita (toggle).
function ccToggle(idx, ch) {
  var l = ccList();
  if (idx < 0 || idx >= l.length) return;
  var out = l[idx].ch.filter(function (c) { return c.id !== ch.id; });
  if (out.length === l[idx].ch.length) out.push(ch);
  l[idx].ch = out;
  ccSave(l);
}

// Modal para nombrar una categoría nueva. cb(nombre) o cb(null) si cancela.
function promptNewCat(cb) {
  var m = $('ccModal'); $('ccMsg').textContent = ''; $('ccInput').value = '';
  m.classList.remove('hidden');
  function close(v) { m.classList.add('hidden'); $('ccSave').onclick = null; $('ccCancel').onclick = null; cb(v); }
  $('ccSave').onclick = function () {
    var nm = ($('ccInput').value || '').trim();
    if (!nm) { $('ccMsg').textContent = 'Escribe un nombre.'; return; }
    if (ccFind(nm) >= 0) { $('ccMsg').textContent = 'Ya existe esa categoría.'; return; }
    ccCreate(nm); close(nm);
  };
  $('ccCancel').onclick = function () { close(null); };
  setFocus($('ccInput'));
}


// Reproducir por link (igual que Roku b64): abre un recuadro, se pega el enlace
// directo de un video y se reproduce. NO extrae video de páginas web.
function promptLink() {
  var m = $('linkModal'); $('linkMsg').textContent = ''; $('linkInput').value = '';
  m.classList.remove('hidden');
  function close() { m.classList.add('hidden'); $('linkPlay').onclick = null; $('linkCancel').onclick = null; refocus(); }
  $('linkPlay').onclick = function () {
    var u = ($('linkInput').value || '').trim();
    if (!u) { $('linkMsg').textContent = 'Pega un enlace.'; return; }
    m.classList.add('hidden'); $('linkPlay').onclick = null; $('linkCancel').onclick = null;
    playUrl(u, 'Reproduciendo link', false);
  };
  $('linkCancel').onclick = function () { close(); };
  setFocus($('linkInput'));
}

// ===== Main / tabs ==========================================================
function enterMain() {
  show('main');
  renderTab('movies');
  checkExpiry();
}

function setActiveTab(view) {
  Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (t) {
    t.classList.toggle('active', t.dataset.view === view);
  });
}

function renderTab(view) {
  state.view = view;
  setActiveTab(view);
  if (view === 'settings') return renderSettings();
  if (view === 'search') return renderSearch();
  content.innerHTML = '<p class="state">Cargando…</p>';
  var loader = view === 'movies' ? getMovieCats : view === 'series' ? getSeriesCats : getLiveCats;
  loader().then(function (list) {
    state.tabCats = list;
    state.selCat = list[0] ? list[0].id : null;
    renderCatScreen(view);
  }).catch(function () { content.innerHTML = '<p class="state">No se pudieron cargar las categorías.</p>'; });
}

function catNameById(id) {
  var c = state.tabCats.find(function (x) { return x.id === id; });
  return c ? c.name : '';
}

function renderCatScreen(view) {
  // Una sola "CATEGORIAS" que despliega la lista; debajo, solo la categoría elegida.
  content.innerHTML =
    '<div class="cats"><button id="catBtn" class="catbtn focusable">CATEGORIAS ▾</button>' +
    '<span id="catName" class="catname"></span></div>' +
    '<div id="items" class="grid"></div>';
  $('catBtn').onclick = function () { openDrawer(view); };

  // Auto-cargar la primera categoría (si es de adultos con PIN, no precargar).
  var first = state.tabCats[0];
  if (first && !(hasPin() && isAdultName(first.name) && !state.unlocked[first.id])) {
    state.selCat = first.id;
    $('catName').textContent = first.name;
    loadItems(view, first.id);
  } else {
    state.selCat = null;
    $('catName').textContent = '';
    $('items').innerHTML = '<p class="state">Abre CATEGORIAS y elige una.</p>';
  }
  refocus();
}

function openDrawer(view) {
  var box = $('catlist'); box.innerHTML = '';
  if (view === 'live') {
    // Canales: "+ Crear categoría" SIEMPRE primero, luego las del cliente.
    var nb = document.createElement('button');
    nb.className = 'catrow focusable';
    nb.textContent = '+ Crear categoría';
    nb.onclick = function () {
      closeDrawer();
      promptNewCat(function () { openDrawer(view); });
    };
    box.appendChild(nb);
    ccList().forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'catrow focusable' + ('cc:' + c.n === state.selCat ? ' active' : '');
      b.textContent = c.n;
      b.onclick = function () { pickCustomCat(view, c.n); };
      box.appendChild(b);
    });
  }
  state.tabCats.forEach(function (c) {
    var lock = (hasPin() && isAdultName(c.name) && !state.unlocked[c.id]) ? '  🔒' : '';
    var b = document.createElement('button');
    b.className = 'catrow focusable' + (c.id === state.selCat ? ' active' : '');
    b.textContent = c.name + lock;
    b.onclick = function () {
      if (hasPin() && isAdultName(c.name) && !state.unlocked[c.id]) {
        askPin('Categoría para adultos', function () { state.unlocked[c.id] = true; pickCat(view, c.id); });
        return;
      }
      pickCat(view, c.id);
    };
    box.appendChild(b);
  });
  $('drawer').classList.remove('hidden');
  var els = visibleFocusables(); if (els.length) setFocus(els[0]);
}
function closeDrawer() {
  $('drawer').classList.add('hidden');
  var btn = $('catBtn'); if (btn) setFocus(btn);
}
function pickCat(view, id) {
  state.selCat = id;
  $('catName').textContent = catNameById(id);
  closeDrawer();
  loadItems(view, id);
}

// Categoría personalizada: canales guardados en localStorage, sin red.
function pickCustomCat(view, name) {
  state.selCat = 'cc:' + name;
  $('catName').textContent = name;
  closeDrawer();
  var box = $('items'); if (!box) return;
  var i = ccFind(name);
  var chans = i >= 0 ? ccList()[i].ch : [];
  state.liveItems = chans; // el zapping queda SOLO entre estos canales
  box.innerHTML = '';
  if (!chans.length) {
    box.innerHTML = '<p class="state">Esta categoría está vacía. Reproduce un canal y agrégalo con el botón + del reproductor.</p>';
    return;
  }
  chans.forEach(function (it) { box.appendChild(card(view, it)); });
}

function loadItems(view, catId) {
  var box = $('items'); if (!box) return;
  box.innerHTML = '<p class="state">Cargando…</p>';
  var loader = view === 'movies' ? getMovies : view === 'series' ? getSeries : getChannels;
  loader(catId).then(function (items) {
    if (!items.length) { box.innerHTML = '<p class="state">Sin contenido.</p>'; return; }
    if (view === 'live') state.liveItems = items; // lista para el zapping
    box.innerHTML = '';
    items.forEach(function (it) { box.appendChild(card(view, it)); });
  }).catch(function () { box.innerHTML = '<p class="state">Error al cargar.</p>'; });
}

function card(view, it) {
  var el = document.createElement('div');
  el.className = 'card focusable' + (view === 'live' ? ' chan' : '');
  var img = view === 'live' ? it.logo : it.poster;
  el.innerHTML = '<img src="' + esc(img) + '" onerror="this.style.visibility=\'hidden\'">' +
    '<div class="cap">' + esc(it.name) + '</div>';
  el.onclick = function () {
    if (view === 'movies') openMovie(it);
    else if (view === 'series') openSeries(it);
    else {
      // Zapping: recordar la lista de la categoría y la posición del canal
      state.zapList = state.liveItems || [it];
      state.zapIdx = state.zapList.indexOf(it);
      playUrl(channelUrl(it.id), it.name, true, it.id);
    }
  };
  return el;
}

// Canal anterior (-1) / siguiente (+1) de la categoría en reproducción, con vuelta.
function zapChannel(dir) {
  var l = state.zapList || [];
  if (!video._isLive || l.length < 2 || state.zapIdx < 0) return;
  var i = state.zapIdx + dir;
  if (i < 0) i = l.length - 1;
  if (i >= l.length) i = 0;
  state.zapIdx = i;
  var ch = l[i];
  playUrl(channelUrl(ch.id), ch.name, true, ch.id);
}

// ===== Detail screens =======================================================
function openMovie(m) {
  state.view = 'detail'; state.detailFrom = 'movies';
  content.innerHTML = '<p class="state">Cargando…</p>';
  getMovieInfo(m.id).then(function (info) {
    var ext = info.ext || m.ext || 'mp4';
    var sub = [info.releaseDate, info.duration, info.genre, info.rating && '★ ' + info.rating]
      .filter(Boolean).join('  ·  ');
    content.innerHTML =
      '<div class="detail"><img class="poster" src="' + esc(info.poster || m.poster) + '">' +
      '<div class="meta"><h2>' + esc(info.name || m.name) + '</h2>' +
      '<p class="sub">' + esc(sub) + '</p>' +
      '<button class="btn primary focusable" id="playBtn" style="width:240px">▶  Reproducir</button>' +
      '<p class="plot">' + esc(info.plot || '') + '</p></div></div>';
    $('playBtn').onclick = function () { playUrl(movieUrl(m.id, ext), info.name || m.name, false); };
    refocus();
  });
}

function openSeries(s) {
  state.view = 'detail'; state.detailFrom = 'series';
  content.innerHTML = '<p class="state">Cargando…</p>';
  getSeriesInfo(s.id).then(function (data) {
    var seasons = data.seasons;
    var html = '<div class="detail"><img class="poster" src="' + esc(s.poster) + '">' +
      '<div class="meta"><h2>' + esc(s.name) + '</h2>' +
      '<p class="plot">' + esc(data.plot || s.plot || '') + '</p>' +
      '<div class="seasonbar" id="seasonbar"></div><div class="eplist" id="eplist"></div>' +
      '</div></div>';
    content.innerHTML = html;
    var bar = $('seasonbar');
    seasons.forEach(function (se, i) {
      var b = document.createElement('button');
      b.className = 'cat focusable' + (i === 0 ? ' active' : '');
      b.textContent = 'Temporada ' + se.number;
      b.onclick = function () {
        Array.prototype.forEach.call(bar.children, function (c) { c.classList.remove('active'); });
        b.classList.add('active'); renderEpisodes(se);
      };
      bar.appendChild(b);
    });
    if (seasons[0]) renderEpisodes(seasons[0]);
    refocus();
  });
}

function renderEpisodes(season) {
  var box = $('eplist'); box.innerHTML = '';
  season.episodes.forEach(function (ep) {
    var el = document.createElement('div');
    el.className = 'ep focusable';
    el.innerHTML = '<img src="' + esc(ep.poster || '') + '" onerror="this.style.visibility=\'hidden\'">' +
      '<div class="eptitle">S' + ep.season + ':E' + ep.episodeNum + '  ' + esc(ep.title) + '</div>';
    el.onclick = function () { playUrl(episodeUrl(ep.id, ep.ext), ep.title, false); };
    box.appendChild(el);
  });
}

// ===== Search ===============================================================
function renderSearch() {
  state.view = 'search';
  content.innerHTML =
    '<div class="cats"><input id="q" class="field focusable" placeholder="Buscar películas y series…" style="width:520px;margin:0">' +
    '<button class="btn primary focusable" id="qBtn" style="width:160px">Buscar</button></div>' +
    '<div id="items" class="grid"></div>';
  $('qBtn').onclick = runSearch;
  $('q').addEventListener('keydown', function (e) { if (e.keyCode === 13) runSearch(); });
  refocus();
}
function runSearch() {
  var term = ($('q').value || '').trim().toLowerCase();
  if (term.length < 2) return;
  var box = $('items');
  // El catálogo VOD son ~50 MB: la 1ª vez tarda en bajar (timeout largo, como Roku); luego queda cacheado e instantáneo.
  var cached = state.allMovies && state.allSeries;
  box.innerHTML = '<p class="state">' + (cached ? 'Buscando…' : 'Cargando catálogo… (solo la primera vez, puede tardar ~1 min)') + '</p>';
  Promise.all([getMovies(null, 90000), getSeries(null, 60000)]).then(function (res) {
    var seen = {};
    var movies = res[0].filter(function (m) {
      if (m.name.toLowerCase().indexOf(term) < 0) return false;
      var k = 'm:' + m.name.toLowerCase(); if (seen[k]) return false; seen[k] = true; return true;
    });
    var series = res[1].filter(function (s) {
      if (s.name.toLowerCase().indexOf(term) < 0) return false;
      var k = 's:' + s.name.toLowerCase(); if (seen[k]) return false; seen[k] = true; return true;
    });
    box.innerHTML = '';
    movies.slice(0, 30).forEach(function (m) { box.appendChild(card('movies', m)); });
    series.slice(0, 30).forEach(function (s) { box.appendChild(card('series', s)); });
    if (!box.children.length) box.innerHTML = '<p class="state">Sin resultados.</p>';
  }).catch(function () { box.innerHTML = '<p class="state">No se pudo cargar el catálogo. Revisa tu conexión e inténtalo de nuevo.</p>'; });
}

// ===== Settings + Parental ==================================================
function hasPin() { return !!localStorage.getItem(PIN_KEY); }

function renderSettings() {
  state.view = 'settings';
  var pinLabel = hasPin() ? 'Quitar PIN' : 'Activar PIN';
  content.innerHTML =
    '<div class="settings">' +
    '<h3>Reproducir</h3>' +
    '<div class="row focusable" id="playLinkRow"><span>Reproducir por link</span><span style="color:var(--accent)">›</span></div>' +
    '<p class="hint" style="text-align:left">Pega el enlace directo de un video (.m3u8, .mp4…) para reproducirlo.</p>' +
    '<h3>Control parental</h3>' +
    '<div class="row focusable" id="pinRow"><span>' + pinLabel + '</span><span style="color:var(--accent)">›</span></div>' +
    '<p class="hint" style="text-align:left">' +
      (hasPin() ? 'Se pedirá el PIN al abrir categorías para adultos (+18, XXX…).'
                : 'Bloquea el contenido para adultos con un PIN de 4 dígitos.') + '</p>' +
    '<h3>Cuenta</h3>' +
    '<div class="row focusable" id="aboutRow"><span>Acerca de</span><span style="color:var(--accent)">›</span></div>' +
    '<div class="row focusable" id="logoutRow"><span>Cerrar sesión</span><span style="color:var(--accent)">›</span></div>' +
    '</div>';
  $('playLinkRow').onclick = promptLink;
  $('pinRow').onclick = function () {
    if (hasPin()) { askPin('Introduce tu PIN para quitarlo', function () { localStorage.removeItem(PIN_KEY); renderSettings(); }); }
    else { askNewPin(); }
  };
  $('aboutRow').onclick = renderAbout;
  $('logoutRow').onclick = function () { signOut(); state.creds = null; show('login'); $('user').value = ''; $('pass').value = ''; setFocus($('user')); };
  refocus();
}

function renderAbout() {
  content.innerHTML =
    '<div class="settings about">' +
    '<img class="lg" src="assets/flix_logo.png">' +
    '<p>Tu aplicación de entretenimiento IPTV.</p><br>' +
    '<p><b>Contacto y soporte</b><br>flixnetappsupport@gmail.com<br>WhatsApp +52 8999840378</p><br>' +
    '<p><b>Síguenos</b><br>Facebook: Flix<br>TikTok: @flixnetapp</p>' +
    '<br><div class="row focusable" id="backRow" style="max-width:260px"><span>‹ Volver</span></div></div>';
  $('backRow').onclick = renderSettings;
  refocus();
}

// PIN modal (numeric). onOK called when the entered PIN matches the stored one.
function askPin(title, onOK) {
  var modal = $('pinModal'); $('pinTitle').textContent = title; $('pinMsg').textContent = '';
  var inp = $('pinInput'); inp.value = '';
  modal.classList.remove('hidden'); inp.focus();
  inp.oninput = function () {
    if (inp.value.length === 4) {
      if (inp.value === localStorage.getItem(PIN_KEY)) { closePin(); onOK(); }
      else { $('pinMsg').textContent = 'PIN incorrecto.'; inp.value = ''; }
    }
  };
}
function askNewPin(onDone) {
  var done = onDone || renderSettings;
  var modal = $('pinModal'); $('pinTitle').textContent = 'Crea un PIN de 4 dígitos'; $('pinMsg').textContent = '';
  var inp = $('pinInput'); inp.value = ''; var first = null;
  modal.classList.remove('hidden'); inp.focus();
  inp.oninput = function () {
    if (inp.value.length !== 4) return;
    if (first === null) { first = inp.value; inp.value = ''; $('pinTitle').textContent = 'Repite el PIN'; }
    else if (inp.value === first) { localStorage.setItem(PIN_KEY, first); closePin(); done(); }
    else { $('pinMsg').textContent = 'No coincide, intenta de nuevo.'; first = null; inp.value = ''; $('pinTitle').textContent = 'Crea un PIN de 4 dígitos'; }
  };
}
function closePin() { $('pinModal').classList.add('hidden'); $('pinInput').oninput = null; }
// Esc/Back closes the PIN modal
$('pinInput').addEventListener('keydown', function (e) {
  if (e.keyCode === KEY_BACK || e.keyCode === 461 || e.keyCode === 27) { closePin(); e.preventDefault(); }
});

// ===== Player ===============================================================
var video = $('video');
var ctrlTimer = null;

function destroyHls() { if (state.hls) { try { state.hls.destroy(); } catch (e) {} state.hls = null; } }

function loadSource(url) {
  destroyHls();
  video._nativeTried = false;
  video._srcUrl = url;
  var isHls = url.indexOf('.m3u8') >= 0;
  // webOS es Chromium: NO reproduce HLS/MPEG-TS nativo en <video>. hls.js demuxea
  // los segmentos .ts vía MSE — imprescindible para canales H.264 (SD/HD).
  if (isHls && window.Hls && Hls.isSupported()) {
    var hls = new Hls({ enableWorker: true, lowLatencyMode: false });
    state.hls = hls;
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, function () { video.play().catch(function () {}); });
    hls.on(Hls.Events.ERROR, function (evt, data) {
      if (!data || !data.fatal) return;
      // HEVC/4K: el MSE de Chromium no decodifica HEVC; pásalo al pipeline nativo
      // de webOS, que SÍ tiene decodificador HEVC por hardware.
      destroyHls();
      playNativeFallback(url);
    });
  } else {
    video.src = url; // mp4/mkv VOD → pipeline nativo de webOS
    video.play().catch(function () {});
  }
}

function playNativeFallback(url) {
  if (video._nativeTried) { showPlayerError(); return; }
  video._nativeTried = true;
  video.src = url; // HLS/HEVC directo al reproductor nativo de la TV
  video.play().catch(function () {});
}

function playUrl(url, title, isLive, chId) {
  // Al zapear ya estamos en el player: conservar el lastFocus original
  if ($('player').classList.contains('hidden')) state.lastFocus = currentFocus();
  show('player');
  $('playerMsg').classList.add('hidden');
  $('ptitle').textContent = title || '';
  video._hlsTried = false;
  video._isLive = isLive;
  // Barra según contenido: en vivo los ±10s no aplican → canal anterior/siguiente
  $('btnBack10').textContent = isLive ? '|◀ Canal' : '« 10s';
  $('btnFwd10').textContent = isLive ? 'Canal ▶|' : '10s »';
  $('btnAddCat').style.display = isLive ? '' : 'none'; // "+" solo en canales en vivo
  loadSource(url);
  startWatch(); // vigilante de reconexión (igual que Roku b58)
  showControls();
  // TV Guide: "Ahora · Siguiente" solo en canales que tienen guía
  playUrl._seq = (playUrl._seq || 0) + 1;
  var seq = playUrl._seq;
  if (isLive && chId) {
    nowPlaying(chId).then(function (t) {
      if (t && seq === playUrl._seq) $('ptitle').textContent = (title || '') + ' · ' + t;
    });
  }
}
function showPlayerError() {
  var msg = $('playerMsg');
  msg.textContent = 'No se pudo reproducir este contenido en la TV.';
  msg.classList.remove('hidden');
}
video.addEventListener('error', function () {
  // VOD: si el contenedor nativo falla, reintenta como HLS (.m3u8) vía hls.js
  // y REANUDA en el segundo donde iba (si el fallo fue a mitad de la película).
  if (!video._hlsTried && !video._isLive) {
    video._hlsTried = true;
    var resume = watch.last;
    loadSource(toHlsUrl(video.currentSrc || video.src));
    resumeAt(resume);
    return;
  }
  showPlayerError();
});

// ===== Vigilante de reconexión (igual que Roku b58) =========================
// Si la imagen no avanza ~3 s (congelado o caído), reconecta solo. En vivo
// re-engancha el canal; en película/serie reanuda en el segundo donde iba.
var watchTimer = null;
var watch = { last: -1, stall: 0, hadPlay: false };
function resetWatch() { watch.last = -1; watch.stall = 0; watch.hadPlay = false; }
function startWatch() { stopWatch(); resetWatch(); watchTimer = setInterval(onWatch, 1000); }
function stopWatch() { if (watchTimer) { clearInterval(watchTimer); watchTimer = null; } }

// Tras recargar la fuente, salta al segundo indicado (solo VOD)
function resumeAt(pos) {
  if (!(pos > 0)) return;
  var once = function () {
    video.removeEventListener('loadedmetadata', once);
    try { video.currentTime = pos; } catch (e) {}
  };
  video.addEventListener('loadedmetadata', once);
}

function onWatch() {
  var pos = video.currentTime || 0;
  var playingNow = !video.paused && !video.ended && video.readyState >= 2;
  if (playingNow) {
    watch.hadPlay = true;
    if (pos !== watch.last) { watch.last = pos; watch.stall = 0; }
    else watch.stall++; // imagen congelada aunque "reproduce"
  } else if (watch.hadPlay && (!video.paused || (video.ended && video._isLive))) {
    // Estaba andando y se cayó a buffering (o el stream en vivo "terminó").
    // OJO: una película que termina de verdad NO debe reconectarse.
    watch.stall++;
  } else {
    // Carga inicial o pausa: no contar (evita reconectar en bucle algo muerto)
    watch.stall = 0;
  }
  if (watch.stall >= 3) {
    var resume = watch.last, isLive = video._isLive, src = video._srcUrl;
    resetWatch();
    if (!src) return;
    loadSource(src);
    if (!isLive) resumeAt(resume);
  }
}

// Suelta el stream por completo para que el server libere la conexión (Live
// Connections). Solo pausar NO basta: hay que quitar src + load() o la sesión
// queda "fantasma" y bloquea al cliente en otro dispositivo.
function releaseStream() {
  destroyHls();
  try { video.pause(); video.removeAttribute('src'); video.load(); } catch (e) {}
}

function stopPlayer() {
  stopWatch();
  hideControls();
  closeAcc();
  closeAv();
  releaseStream();
  show('main');
  // Volver al último lugar (la tarjeta/episodio donde estabas), no al principio.
  if (state.lastFocus && state.lastFocus.offsetParent !== null) setFocus(state.lastFocus);
  else refocus();
}

// --- Controles (auto-ocultar a los 4s sin actividad) ---
function showControls() {
  $('controls').classList.remove('hidden');
  if (!currentFocus()) setFocus($('playPause'));
  bumpControls();
}
function hideControls() {
  if (ctrlTimer) { clearTimeout(ctrlTimer); ctrlTimer = null; }
  var f = currentFocus(); if (f) f.classList.remove('focus');
  $('controls').classList.add('hidden');
}
function bumpControls() {
  if (ctrlTimer) clearTimeout(ctrlTimer);
  // Igual que Roku b60: canales en vivo 4 s, películas/series 2 s
  ctrlTimer = setTimeout(function () { if (!video.paused) hideControls(); }, video._isLive ? 4000 : 2000);
}
function togglePlay() {
  if (video.paused) { video.play(); $('playPause').textContent = '⏸'; }
  else { video.pause(); $('playPause').textContent = '►'; }
}
function seekRelative(d) {
  if (!isFinite(video.duration)) return; // en vivo: sin seek
  video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + d));
}
function fmt(t) {
  if (!isFinite(t)) return '0:00';
  var s = Math.floor(t % 60), m = Math.floor(t / 60) % 60, h = Math.floor(t / 3600);
  var mm = (h && m < 10 ? '0' : '') + m, ss = (s < 10 ? '0' : '') + s;
  return (h ? h + ':' : '') + mm + ':' + ss;
}
video.addEventListener('timeupdate', function () {
  if (!isFinite(video.duration)) { $('ptime').textContent = 'EN VIVO'; $('prog').style.width = '100%'; return; }
  $('prog').style.width = (video.currentTime / video.duration * 100) + '%';
  $('ptime').textContent = fmt(video.currentTime) + ' / ' + fmt(video.duration);
});
video.addEventListener('play', function () { $('playPause').textContent = '⏸'; });
video.addEventListener('pause', function () { $('playPause').textContent = '►'; });

function toast(txt) {
  var t = $('toast'); t.textContent = txt; t.classList.remove('hidden');
  if (t._h) clearTimeout(t._h);
  t._h = setTimeout(function () { t.classList.add('hidden'); }, 2200);
}
// --- Panel de audio / subtítulos (cuadrito estilo Roku) ---
// Lee las pistas de hls.js (canales/HLS) o del <video> nativo (VOD).
function audioTrackList() {
  if (state.hls && state.hls.audioTracks && state.hls.audioTracks.length) {
    return state.hls.audioTracks.map(function (t, i) { return { idx: i, label: t.name || t.lang || ('Audio ' + (i + 1)), sel: i === state.hls.audioTrack }; });
  }
  var at = video.audioTracks, out = [];
  if (at) for (var i = 0; i < at.length; i++) out.push({ idx: i, label: at[i].label || at[i].language || ('Audio ' + (i + 1)), sel: at[i].enabled });
  return out;
}
function subTrackList() {
  var off = { idx: -1, label: 'Apagados', sel: true };
  var out = [off];
  if (state.hls && state.hls.subtitleTracks && state.hls.subtitleTracks.length) {
    out = out.concat(state.hls.subtitleTracks.map(function (t, i) { return { idx: i, label: t.name || t.lang || ('Subtítulo ' + (i + 1)), sel: i === state.hls.subtitleTrack }; }));
    off.sel = state.hls.subtitleTrack < 0;
  } else {
    var tt = video.textTracks, anyOn = false;
    if (tt) for (var i = 0; i < tt.length; i++) {
      var on = tt[i].mode === 'showing'; if (on) anyOn = true;
      out.push({ idx: i, label: tt[i].label || tt[i].language || ('Subtítulo ' + (i + 1)), sel: on });
    }
    off.sel = !anyOn;
  }
  return out;
}
function selectAudio(idx) {
  if (state.hls) state.hls.audioTrack = idx;
  else { var at = video.audioTracks; if (at) for (var i = 0; i < at.length; i++) at[i].enabled = (i === idx); }
  renderAv();
}
function selectSub(idx) {
  if (state.hls) state.hls.subtitleTrack = idx; // -1 = apagado
  var tt = video.textTracks;
  if (tt) for (var i = 0; i < tt.length; i++) tt[i].mode = (i === idx ? 'showing' : 'disabled');
  renderAv();
}
function renderAv() {
  var aud = audioTrackList(), sub = subTrackList();
  var ab = $('avAudio'); ab.innerHTML = '';
  if (!aud.length) ab.innerHTML = '<p class="avempty">Una sola pista</p>';
  aud.forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'avitem focusable' + (o.sel ? ' sel' : '');
    b.textContent = o.label;
    b.onclick = function () { selectAudio(o.idx); };
    ab.appendChild(b);
  });
  var sbx = $('avSubs'); sbx.innerHTML = '';
  sub.forEach(function (o) {
    var b = document.createElement('button');
    b.className = 'avitem focusable' + (o.sel ? ' sel' : '');
    b.textContent = o.label;
    b.onclick = function () { selectSub(o.idx); };
    sbx.appendChild(b);
  });
}
function openAv() {
  if (ctrlTimer) { clearTimeout(ctrlTimer); ctrlTimer = null; } // no auto-ocultar mientras el panel está abierto
  renderAv();
  $('avPanel').classList.remove('hidden');
  var els = visibleFocusables(); if (els.length) setFocus(els[0]);
}
function closeAv() {
  if ($('avPanel').classList.contains('hidden')) return;
  $('avPanel').classList.add('hidden');
  showControls();
}

// --- Recuadro "Agregar a categoría" (el canal SIGUE reproduciendo) ---
// El canal que suena (para guardarlo): el actual de la lista de zapping.
function currentChannel() {
  var l = state.zapList || [];
  var ch = state.zapIdx >= 0 ? l[state.zapIdx] : null;
  return ch ? { id: ch.id, name: ch.name, logo: ch.logo || '' } : null;
}
function renderAcc() {
  var box = $('accList'); box.innerHTML = '';
  var ch = currentChannel(); if (!ch) return;
  ccList().forEach(function (c, i) {
    var has = ccHas(c, ch.id);
    var b = document.createElement('button');
    b.className = 'avitem focusable' + (has ? ' sel' : '');
    b.textContent = (has ? '\u2713 ' : '') + c.n;
    b.onclick = function () { ccToggle(i, ch); renderAcc(); setFocus(box.children[i]); };
    box.appendChild(b);
  });
  var nb = document.createElement('button');
  nb.className = 'avitem focusable';
  nb.textContent = '+ Crear categoría';
  nb.onclick = function () {
    promptNewCat(function (nm) {
      if (nm) ccToggle(0, ch); // la nueva queda al inicio: agregar el canal que suena
      renderAcc();
      var els = visibleFocusables(); if (els.length) setFocus(els[0]);
    });
  };
  box.appendChild(nb);
}
function openAcc() {
  if (!video._isLive || !currentChannel()) return;
  if (ctrlTimer) { clearTimeout(ctrlTimer); ctrlTimer = null; }
  renderAcc();
  $('accPanel').classList.remove('hidden');
  var els = visibleFocusables(); if (els.length) setFocus(els[0]);
}
function closeAcc() {
  if ($('accPanel').classList.contains('hidden')) return;
  $('accPanel').classList.add('hidden');
  showControls();
}


// Click en los botones de la barra (sirve también para el puntero Magic Remote)
Array.prototype.forEach.call(document.querySelectorAll('#controls .cbtn'), function (b) {
  b.onclick = function () {
    bumpControls();
    var a = b.dataset.act;
    if (a === 'play') togglePlay();
    else if (a === 'fwd10') { if (video._isLive) zapChannel(1); else seekRelative(10); }
    else if (a === 'back10') { if (video._isLive) zapChannel(-1); else seekRelative(-10); }
    else if (a === 'av') openAv();
    else if (a === 'addcat') openAcc();
  };
});

// ===== Misc =================================================================
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
  return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

// Tabs wiring
Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (t) {
  t.classList.add('focusable');
  t.onclick = function () { renderTab(t.dataset.view); };
});
$('expOk').onclick = closeExpiry;
$('loginBtn').onclick = doLogin;
$('pass').addEventListener('keydown', function (e) { if (e.keyCode === 13) doLogin(); });
['user', 'pass', 'loginBtn'].forEach(function (id) { $(id).classList.add('focusable'); });

// Lifecycle: al pasar a segundo plano (botón Home) soltar el stream y volver al
// menú — no solo pausar (pausar deja la conexión "activa" en el server y bloquea
// otro dispositivo). stopPlayer guarda la posición (Continue Watching).
document.addEventListener('visibilitychange', function () {
  if (document.hidden && !$('player').classList.contains('hidden')) stopPlayer();
});
document.addEventListener('webOSRelaunch', function () { /* la app sigue donde estaba */ });

// Al cerrar la pestaña/app con el video corriendo: soltar el stream para que el
// server cierre la conexión de inmediato (si no, queda fantasma en Live Connections).
window.addEventListener('pagehide', releaseStream);
window.addEventListener('beforeunload', releaseStream);

// ===== Boot =================================================================
(function boot() {
  var s = getSession();
  if (s && s.username) { state.creds = s; enterMain(); }
  else { show('login'); setFocus($('user')); }
})();
