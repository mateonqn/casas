(() => {
  'use strict';

  const C = window.CONFIG || {};
  const DEMO = !C.API_URL;
  const $app = document.getElementById('app');
  const $toast = document.getElementById('toast');

  const FILTROS_BASE = {
    estado: 'activas', visitada: 'todas', barrio: 'todas', credito: 'todas',
    min_teo: 0, min_dani: 0, min_estado: 0, min_ubic: 0, orden: 'recientes'
  };

  const S = {
    casas: [], comentarios: [], yo: null, usuarios: [],
    cargado: false, vista: '', ultimaCarga: 0,
    filtros: Object.assign({}, FILTROS_BASE, leerJSON('casas_filtros', {}))
  };
  let token = localStorage.getItem('casas_token');
  let fotoPendiente = null;

  /* ---------- Utilidades ---------- */

  function leerJSON(k, def) { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } }
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = n => (n === null || n === undefined || n === '') ? null : Number(n);
  const fmtNum = n => num(n) === null ? '–' : Number(n).toLocaleString('es-AR');
  const fmtUSD = n => num(n) === null ? '' : 'US$ ' + Number(n).toLocaleString('es-AR');
  const fmtFecha = iso => iso ? new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const linksDe = c => String(c.links || '').split(/\s*\n\s*/).filter(Boolean);
  const fotoUrl = id => !id ? '' : String(id).startsWith('data:') ? id : `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w1200`;
  const CATEGORIAS = ['No es apta crédito', 'No cumple nuestras necesidades'];
  const catsDe = c => String(c.categorias_descarte || '').split(/\s*;\s*/).filter(Boolean);
  // WhatsApp: acepta "11 2345 6789", "011 2345-6789" o "+54 9 11…" y arma el link wa.me
  function waNumero(n) {
    let d = String(n || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.startsWith('549')) return d;
    if (d.startsWith('54')) return '549' + d.slice(2);
    d = d.replace(/^0/, '');
    return d.length === 10 ? '549' + d : d;
  }
  function motivoHtml(c) {
    const cats = catsDe(c);
    return `${cats.map(t => `<span class="tag no">${esc(t)}</span>`).join(' ')}${c.motivo_descarte ? `<div>${esc(c.motivo_descarte)}</div>` : ''}`;
  }
  const usuarios = () => S.usuarios.length ? S.usuarios : [{ nombre: 'Teo', clave: 'teo' }, { nombre: 'Dani', clave: 'dani' }];

  function toast(msg, malo) {
    $toast.textContent = msg;
    $toast.className = 'toast' + (malo ? ' bad' : '');
    $toast.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { $toast.hidden = true; }, malo ? 4500 : 2200);
  }

  function estrellas(v, max = 5) {
    const n = num(v) || 0;
    return `<span class="stars">${'★'.repeat(n)}<span class="e">${'★'.repeat(max - n)}</span></span>`;
  }

  function guardarCache() {
    localStorage.setItem('casas_cache', JSON.stringify({ casas: S.casas, comentarios: S.comentarios, yo: S.yo, usuarios: S.usuarios }));
  }

  /* ---------- Sesión con Google ---------- */

  function tokenVigente() {
    if (!token) return false;
    try {
      const p = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      return p.exp * 1000 > Date.now() + 60000;
    } catch { return false; }
  }

  function cuandoGis(fn) {
    if (window.google && google.accounts && google.accounts.id) fn();
    else setTimeout(() => cuandoGis(fn), 100);
  }

  function pantallaLogin(msg) {
    S.vista = 'login';
    $app.innerHTML = `
      <div class="login"><div>
        <div class="logo">🏡</div>
        <h1>Casas</h1>
        <p>Entrá con tu cuenta de Google</p>
        <div id="gbtn"></div>
        ${msg ? `<div class="err">${esc(msg.replace(/^AUTH:\s*/, ''))}</div>` : ''}
      </div></div>`;
    cuandoGis(() => {
      google.accounts.id.initialize({ client_id: C.GOOGLE_CLIENT_ID, callback: alLoguear, auto_select: true });
      google.accounts.id.renderButton(document.getElementById('gbtn'), { theme: 'filled_blue', size: 'large', shape: 'pill', locale: 'es' });
      if (!msg) google.accounts.id.prompt();
    });
  }

  function alLoguear(resp) {
    token = resp.credential;
    localStorage.setItem('casas_token', token);
    cargar();
  }

  function salir(msg) {
    token = null;
    localStorage.removeItem('casas_token');
    localStorage.removeItem('casas_cache');
    S.cargado = false;
    if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
    pantallaLogin(msg);
  }

  /* ---------- API ---------- */

  async function api(action, payload = {}) {
    if (DEMO) return demoApi(action, payload);
    let r;
    try {
      r = await fetch(C.API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action, token }, payload))
      });
    } catch { throw new Error('sin conexión'); }
    const j = await r.json();
    if (!j.ok) {
      if (String(j.error).startsWith('AUTH')) salir(j.error);
      throw new Error(j.error);
    }
    return j.data;
  }

  /* Modo demo: todo queda en este navegador, para probar sin el backend */
  function demoApi(action, p) {
    const db = leerJSON('casas_demo', null) || {
      casas: [
        { id: 'demo1', nombre: 'Casa de ejemplo con pileta', foto_id: '', links: 'https://www.zonaprop.com.ar\nhttps://www.argenprop.com', contacto_nombre: 'Inmobiliaria de ejemplo', contacto_whatsapp: '11 2345 6789', precio_usd: 185000, apta_credito: true, ubicacion: 'Robles del Monarca, Pilar', terreno_m2: 900, pileta: true, habitaciones: 3, luz: true, gas: true, agua: true, cloacas: false, internet: true, descartada: false, motivo_descarte: '', visitada: true, en_barrio: true, estrellas_teo: 4, estrellas_dani: 5, consenso_estado: 4, consenso_ubicacion: 5, creada: new Date(Date.now() - 86400000).toISOString(), actualizada: new Date().toISOString(), actualizada_por: 'Dani' },
        { id: 'demo2', nombre: 'Casa de ejemplo descartada', foto_id: '', links: '', precio_usd: 140000, apta_credito: false, ubicacion: 'Del Viso', terreno_m2: 600, pileta: false, habitaciones: 2, luz: true, gas: false, agua: true, cloacas: false, internet: false, descartada: true, categorias_descarte: 'No es apta crédito; No cumple nuestras necesidades', motivo_descarte: 'El banco no la toma y además el terreno es chico', visitada: false, en_barrio: false, estrellas_teo: 2, estrellas_dani: null, consenso_estado: null, consenso_ubicacion: 2, creada: new Date(Date.now() - 172800000).toISOString(), actualizada: new Date().toISOString(), actualizada_por: 'Teo' }
      ],
      comentarios: [{ id: 'c1', casa_id: 'demo1', fecha: new Date().toISOString(), autor: 'Dani', texto: 'Me encantó el jardín 🌳' }]
    };
    const clave = localStorage.getItem('casas_demo_user') || 'teo';
    const yo = clave === 'dani' ? { nombre: 'Dani', clave: 'dani', email: 'demo' } : { nombre: 'Teo', clave: 'teo', email: 'demo' };
    const guardar = () => localStorage.setItem('casas_demo', JSON.stringify(db));
    const ahora = new Date().toISOString();
    let out;
    switch (action) {
      case 'list': out = { casas: db.casas, comentarios: db.comentarios, yo, usuarios: [{ nombre: 'Teo', clave: 'teo' }, { nombre: 'Dani', clave: 'dani' }] }; break;
      case 'saveHouse': {
        const h = Object.assign({}, p.house);
        Object.keys(h).forEach(k => { if (k.startsWith('estrellas_') && k !== 'estrellas_' + yo.clave) delete h[k]; });
        if (Array.isArray(h.links)) h.links = h.links.join('\n');
        let c = db.casas.find(x => x.id === h.id);
        if (!c) { c = { id: Math.random().toString(36).slice(2, 10), creada: ahora }; db.casas.push(c); }
        Object.assign(c, h, { id: c.id, actualizada: ahora, actualizada_por: yo.nombre });
        out = c; break;
      }
      case 'addComment': out = { id: Math.random().toString(36).slice(2, 10), casa_id: p.casa_id, fecha: ahora, autor: yo.nombre, texto: p.texto }; db.comentarios.push(out); break;
      case 'deleteComment': db.comentarios = db.comentarios.filter(c => c.id !== p.id); out = { id: p.id }; break;
      case 'uploadPhoto': out = { foto_id: 'data:image/jpeg;base64,' + p.base64 }; break;
    }
    guardar();
    return new Promise(res => setTimeout(() => res(JSON.parse(JSON.stringify(out))), 250));
  }

  /* ---------- Carga de datos ---------- */

  async function cargar() {
    if (!S.cargado) {
      const cache = leerJSON('casas_cache', null);
      if (cache && cache.casas) { Object.assign(S, cache); S.cargado = true; ruta(); }
      else $app.innerHTML = '<div class="loading">Cargando…</div>';
    }
    try {
      const d = await api('list');
      Object.assign(S, { casas: d.casas, comentarios: d.comentarios, yo: d.yo, usuarios: d.usuarios, cargado: true, ultimaCarga: Date.now() });
      guardarCache();
      refrescarVista();
    } catch (e) {
      if (!String(e.message).startsWith('AUTH')) {
        if (!S.cargado) $app.innerHTML = `<div class="empty"><div class="big">📡</div>No pude cargar las casas: ${esc(e.message)}<div class="actions" style="justify-content:center"><button class="btn primary" data-act="recargar">Reintentar</button></div></div>`;
        else toast('No pude actualizar: ' + e.message, true);
      }
    }
  }

  // Redibuja sin pisar lo que alguien está escribiendo
  function refrescarVista() {
    const a = document.activeElement;
    if (S.vista === 'form') return;
    if (a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') && a.value) return;
    ruta();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.cargado && Date.now() - S.ultimaCarga > 60000) cargar();
  });

  /* ---------- Rutas ---------- */

  function ir(hash, reemplazar) {
    if (reemplazar) { history.replaceState(null, '', hash); ruta(); }
    else location.hash = hash;
  }

  function ruta() {
    if (!S.cargado) return;
    const h = location.hash.replace(/^#\/?/, '');
    const [vista, id] = h.split('/');
    if (S.rutaActual !== h) { S.rutaActual = h; requestAnimationFrame(() => window.scrollTo(0, 0)); }
    if (vista === 'casa' && id) return vistaDetalle(id);
    if (vista === 'editar' && id) return vistaForm(id);
    if (vista === 'nueva') return vistaForm(null);
    vistaLista();
  }
  window.addEventListener('hashchange', ruta);

  /* ---------- Lista ---------- */

  function tri(valor, campo, c) {
    if (valor === 'todas') return true;
    return valor === 'si' ? !!c[campo] : !c[campo];
  }

  function filtrar() {
    const f = S.filtros;
    const lista = S.casas.filter(c =>
      (f.estado === 'todas' || (f.estado === 'descartadas' ? c.descartada : !c.descartada)) &&
      tri(f.visitada, 'visitada', c) && tri(f.barrio, 'en_barrio', c) && tri(f.credito, 'apta_credito', c) &&
      (num(c.estrellas_teo) || 0) >= f.min_teo && (num(c.estrellas_dani) || 0) >= f.min_dani &&
      (num(c.consenso_estado) || 0) >= f.min_estado && (num(c.consenso_ubicacion) || 0) >= f.min_ubic
    );
    const desc = campo => (a, b) => (num(b[campo]) ?? -1) - (num(a[campo]) ?? -1);
    const orden = {
      recientes: (a, b) => String(b.creada).localeCompare(String(a.creada)),
      precio_asc: (a, b) => (num(a.precio_usd) ?? Infinity) - (num(b.precio_usd) ?? Infinity),
      precio_desc: desc('precio_usd'),
      consenso: (a, b) => ((num(b.consenso_estado) || 0) + (num(b.consenso_ubicacion) || 0)) - ((num(a.consenso_estado) || 0) + (num(a.consenso_ubicacion) || 0)),
      estrellas_teo: desc('estrellas_teo'),
      estrellas_dani: desc('estrellas_dani')
    }[f.orden] || (() => 0);
    return lista.sort(orden);
  }

  function filtrosActivos() {
    const f = S.filtros;
    return ['visitada', 'barrio', 'credito'].filter(k => f[k] !== 'todas').length +
      ['min_teo', 'min_dani', 'min_estado', 'min_ubic'].filter(k => f[k] > 0).length;
  }

  const ORDENES = { recientes: 'Más recientes', precio_asc: 'Precio ↑', precio_desc: 'Precio ↓', consenso: 'Consenso', estrellas_teo: '⭐ Teo', estrellas_dani: '⭐ Dani' };

  function barraSuperior(titulo, izq, der) {
    return `
      ${DEMO ? `<div class="demo">Modo demo: datos solo en este navegador · viendo como <b>${esc(S.yo && S.yo.nombre)}</b> <button class="chip" data-act="demo-user" style="padding:2px 8px;font-size:12px">cambiar</button></div>` : ''}
      <header class="top"><div class="wrap">
        ${izq || ''}
        <h1>${titulo}</h1>
        ${der || ''}
      </div></header>`;
  }

  function vistaLista() {
    S.vista = 'lista';
    const f = S.filtros;
    const lista = filtrar();
    const n = filtrosActivos();
    const seg = (k, v, txt) => `<button class="${f[k] === v ? 'on' : ''}" data-act="filtro" data-k="${k}" data-v="${v}">${txt}</button>`;
    $app.innerHTML = `
      ${barraSuperior('🏡 Casas', '', `
        <span class="who">${esc(S.yo ? S.yo.nombre : '')}</span>
        <button class="icon-btn" data-act="recargar" title="Actualizar">↻</button>
        ${DEMO ? '' : '<button class="icon-btn" data-act="salir" title="Salir">⎋</button>'}`)}
      <main class="wrap">
        <div class="bar">
          <div class="seg">${seg('estado', 'activas', 'Activas')}${seg('estado', 'descartadas', 'Descartadas')}${seg('estado', 'todas', 'Todas')}</div>
          <button class="chip ${n ? 'on' : ''}" data-act="abrir-filtros">⚙️ Filtros${n ? ` (${n})` : ''}</button>
        </div>
        <div class="count"><span>${lista.length} ${lista.length === 1 ? 'casa' : 'casas'}</span>
          <select class="sort" data-act="orden" aria-label="Orden">
            ${Object.entries(ORDENES).map(([v, t]) => `<option value="${v}" ${f.orden === v ? 'selected' : ''}>↕ ${t}</option>`).join('')}
          </select>
        </div>
        ${lista.length ? `<div class="grid">${lista.map(tarjeta).join('')}</div>` : `
          <div class="empty"><div class="big">🔎</div>${S.casas.length ? 'Ninguna casa con estos filtros.' : 'Todavía no cargaron casas.<br>Tocá + para agregar la primera.'}</div>`}
      </main>
      <button class="fab" data-go="#/nueva" aria-label="Agregar casa">+</button>`;
  }

  function tarjeta(c) {
    const foto = fotoUrl(c.foto_id);
    const facts = [
      num(c.habitaciones) !== null ? `🛏 ${c.habitaciones} hab.` : '',
      num(c.terreno_m2) !== null ? `📐 ${fmtNum(c.terreno_m2)} m²` : '',
      c.pileta ? '🏊 Pileta' : ''
    ].filter(Boolean).map(t => `<span>${t}</span>`).join('');
    const puntajes = usuarios().map(u => `<span>⭐ ${esc(u.nombre)} <b>${num(c['estrellas_' + u.clave]) ?? '–'}</b></span>`).join('') +
      `<span>Estado <b>${num(c.consenso_estado) ?? '–'}</b></span><span>Ubic. <b>${num(c.consenso_ubicacion) ?? '–'}</b></span>`;
    return `
      <button class="card ${c.descartada ? 'off' : ''}" data-go="#/casa/${esc(c.id)}">
        <div class="photo" ${foto ? `style="background-image:url('${esc(foto)}')"` : ''}>
          ${foto ? '' : '<div class="ph">🏡</div>'}
          ${num(c.precio_usd) !== null ? `<div class="price">${fmtUSD(c.precio_usd)}</div>` : ''}
          <div class="flags">
            ${c.descartada ? '<span class="tag no">Descartada</span>' : ''}
            ${c.apta_credito ? '<span class="tag ok">Apta crédito</span>' : ''}
            ${c.visitada ? '<span class="tag">👀 Visitada</span>' : ''}
            ${c.en_barrio ? '<span class="tag warn">📍 Barrio</span>' : ''}
          </div>
        </div>
        <div class="body">
          <h3>${esc(c.nombre || 'Sin nombre')}</h3>
          <div class="loc">${c.ubicacion ? '📍 ' + esc(c.ubicacion) : '&nbsp;'}</div>
          ${facts ? `<div class="facts">${facts}</div>` : ''}
          <div class="scores">${puntajes}</div>
          ${c.descartada ? `<div class="discard-note"><b>🗑 Por qué la descartamos</b>${motivoHtml(c)}</div>` : ''}
        </div>
      </button>`;
  }

  function hojaFiltros() {
    const f = S.filtros;
    const seg = (k, opciones) => `<div class="seg">${opciones.map(([v, t]) => `<button class="${String(f[k]) === String(v) ? 'on' : ''}" data-act="filtro" data-k="${k}" data-v="${v}">${t}</button>`).join('')}</div>`;
    const tri3 = k => seg(k, [['todas', 'Todas'], ['si', 'Sí'], ['no', 'No']]);
    const mins = k => seg(k, [[0, '–'], [1, '1+'], [2, '2+'], [3, '3+'], [4, '4+'], [5, '5']]);
    abrirHoja(`
      <h3>Filtros</h3>
      <div class="frow"><span>👀 Visitada</span>${tri3('visitada')}</div>
      <div class="frow"><span>📍 En el barrio</span>${tri3('barrio')}</div>
      <div class="frow"><span>🏦 Apta crédito</span>${tri3('credito')}</div>
      ${usuarios().map(u => `<div class="frow"><span>⭐ ${esc(u.nombre)}</span>${mins('min_' + u.clave)}</div>`).join('')}
      <div class="frow"><span>🏠 Estado</span>${mins('min_estado')}</div>
      <div class="frow"><span>🗺️ Ubicación</span>${mins('min_ubic')}</div>
      <div class="actions"><button class="btn grow" data-act="limpiar-filtros">Limpiar</button><button class="btn primary grow" data-act="cerrar-hoja">Listo</button></div>`);
  }

  function setFiltro(k, v) {
    S.filtros[k] = k.startsWith('min_') ? Number(v) : v;
    localStorage.setItem('casas_filtros', JSON.stringify(S.filtros));
    vistaLista();
    if (document.querySelector('.sheet-bg')) hojaFiltros();
  }

  /* ---------- Hojas (modales) ---------- */

  function abrirHoja(html) {
    cerrarHoja();
    const bg = document.createElement('div');
    bg.className = 'sheet-bg';
    bg.innerHTML = `<div class="sheet">${html}</div>`;
    bg.addEventListener('click', e => { if (e.target === bg) cerrarHoja(); });
    bg.addEventListener('click', manejarClick);
    bg.addEventListener('change', manejarCambio);
    document.body.appendChild(bg);
    return bg;
  }
  function cerrarHoja() { document.querySelectorAll('.sheet-bg').forEach(n => n.remove()); }

  /* ---------- Detalle ---------- */

  function selectorEstrellas(campo, valor, editable) {
    const n = num(valor) || 0;
    return `<div class="starpick ${editable ? '' : 'ro'}">${[1, 2, 3, 4, 5].map(i =>
      `<button class="${i <= n ? 'on' : ''}" ${editable ? `data-act="puntaje" data-k="${campo}" data-v="${i}"` : 'disabled'} aria-label="${i}">★</button>`).join('')}</div>`;
  }

  function vistaDetalle(id) {
    const c = S.casas.find(x => x.id === id);
    if (!c) { ir('#/', true); return; }
    S.vista = 'detalle';
    S.casaId = id;
    const foto = fotoUrl(c.foto_id);
    const sino = v => v ? 'Sí' : 'No';
    const servicios = [['luz', 'Luz'], ['gas', 'Gas'], ['agua', 'Agua'], ['cloacas', 'Cloacas'], ['internet', 'Internet']]
      .map(([k, t]) => `<span class="tag ${c[k] ? 'ok' : 'no'}">${c[k] ? '✓' : '✗'} ${t}</span>`).join('');
    const coms = S.comentarios.filter(x => x.casa_id === id).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    const links = linksDe(c);

    $app.innerHTML = `
      ${barraSuperior('Casa', '<button class="icon-btn" data-go="#/" aria-label="Volver">←</button>', `<button class="icon-btn" data-go="#/editar/${esc(id)}" aria-label="Editar">✏️</button>`)}
      <main class="wrap detail">
        <div class="photo" ${foto ? `style="background-image:url('${esc(foto)}')"` : ''}>${foto ? '' : '<div class="ph">🏡</div>'}</div>
        <h2>${esc(c.nombre || 'Sin nombre')}</h2>
        <div class="price-big">${fmtUSD(c.precio_usd) || 'Sin precio'}</div>
        ${c.ubicacion ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(c.ubicacion)}" target="_blank" rel="noopener">📍 ${esc(c.ubicacion)}</a>` : ''}
        ${c.descartada ? `<div class="discard-note"><b>🗑 Por qué la descartamos</b>${motivoHtml(c)}</div>` : ''}

        <div class="actions">
          <button class="btn grow ${c.visitada ? 'on' : ''}" data-act="toggle" data-k="visitada">${c.visitada ? '👀 Visitada' : '👀 No visitada'}</button>
          ${c.descartada
            ? '<button class="btn grow" data-act="reactivar">↩ Reactivar</button>'
            : '<button class="btn grow danger" data-act="descartar">🗑 Descartar</button>'}
        </div>

        <div class="section"><h4>Puntajes</h4>
          ${usuarios().map(u => {
            const mia = S.yo && S.yo.clave === u.clave;
            return `<div class="rate"><div class="lbl">⭐ ${esc(u.nombre)}${mia ? '<small>Tus estrellas</small>' : ''}</div>${selectorEstrellas('estrellas_' + u.clave, c['estrellas_' + u.clave], mia)}</div>`;
          }).join('')}
          <div class="rate"><div class="lbl">🏠 Estado general<small>Consenso</small></div>${selectorEstrellas('consenso_estado', c.consenso_estado, true)}</div>
          <div class="rate"><div class="lbl">🗺️ Ubicación<small>Consenso</small></div>${selectorEstrellas('consenso_ubicacion', c.consenso_ubicacion, true)}</div>
        </div>

        <div class="section"><h4>Datos</h4>
          <div class="kv">
            <div><span>Apta crédito</span><b>${sino(c.apta_credito)}</b></div>
            <div><span>En el barrio</span><b>${sino(c.en_barrio)}</b></div>
            <div><span>Terreno</span><b>${num(c.terreno_m2) !== null ? fmtNum(c.terreno_m2) + ' m²' : '–'}</b></div>
            <div><span>Habitaciones</span><b>${fmtNum(c.habitaciones)}</b></div>
            <div><span>Pileta</span><b>${sino(c.pileta)}</b></div>
          </div>
        </div>

        <div class="section"><h4>Servicios</h4><div class="services">${servicios}</div></div>

        ${c.contacto_nombre || c.contacto_whatsapp ? `
        <div class="section"><h4>Contacto</h4>
          <div class="contact">
            <div><b>${esc(c.contacto_nombre || 'Sin nombre')}</b>${c.contacto_whatsapp ? `<span>${esc(c.contacto_whatsapp)}</span>` : ''}</div>
            ${waNumero(c.contacto_whatsapp) ? `<a class="btn wa" href="https://wa.me/${waNumero(c.contacto_whatsapp)}" target="_blank" rel="noopener">💬 WhatsApp</a>` : ''}
          </div>
        </div>` : ''}

        <div class="section links"><h4>Publicaciones</h4>
          ${links.length ? links.map(l => `<a href="${esc(l)}" target="_blank" rel="noopener">🔗 ${esc(l.replace(/^https?:\/\/(www\.)?/, ''))}</a>`).join('') : '<span style="color:var(--muted)">Sin links</span>'}
        </div>

        <div class="section"><h4>Comentarios</h4>
          ${coms.map(m => `
            <div class="comment">
              <div class="meta"><span><b>${esc(m.autor)}</b> · ${fmtFecha(m.fecha)}</span>
                ${S.yo && m.autor === S.yo.nombre ? `<button data-act="borrar-com" data-id="${esc(m.id)}">borrar</button>` : ''}</div>
              <p>${esc(m.texto)}</p>
            </div>`).join('') || '<span style="color:var(--muted)">Sin comentarios todavía</span>'}
          <div class="addc">
            <textarea id="nuevo-com" rows="1" placeholder="Agregar comentario…"></textarea>
            <button class="btn primary" data-act="comentar">Enviar</button>
          </div>
        </div>

        <p style="color:var(--muted);font-size:12px;text-align:center;margin-top:16px">
          Alta ${fmtFecha(c.creada)}${c.actualizada ? ` · Última edición: ${esc(c.actualizada_por || '')} ${fmtFecha(c.actualizada)}` : ''}
        </p>
      </main>`;
  }

  // Cambio rápido con actualización optimista
  async function cambiar(id, cambios) {
    const c = S.casas.find(x => x.id === id);
    const antes = Object.assign({}, c);
    Object.assign(c, cambios);
    guardarCache();
    ruta();
    try {
      Object.assign(c, await api('saveHouse', { house: Object.assign({ id }, cambios) }));
      guardarCache();
    } catch (e) {
      Object.assign(c, antes);
      guardarCache();
      ruta();
      toast('No se guardó: ' + e.message, true);
    }
  }

  function hojaDescartar() {
    abrirHoja(`
      <h3>🗑 Descartar casa</h3>
      <div class="presets">
        ${CATEGORIAS.map(t => `<button class="chip" data-act="categoria" data-v="${esc(t)}">${esc(t)}</button>`).join('')}
      </div>
      <label class="f">¿Por qué la descartamos? *<textarea id="motivo" rows="3" placeholder="Obligatorio"></textarea></label>
      <div class="actions"><button class="btn grow" data-act="cerrar-hoja">Cancelar</button><button class="btn danger grow" data-act="confirmar-descarte">Descartar</button></div>`);
  }

  /* ---------- Alta y edición ---------- */

  function vistaForm(id) {
    const c = id ? S.casas.find(x => x.id === id) : {};
    if (id && !c) { ir('#/', true); return; }
    S.vista = 'form';
    fotoPendiente = null;
    const v = k => esc(c[k] ?? '');
    const tog = (k, t) => `<label class="toggle"><input type="checkbox" name="${k}" ${c[k] ? 'checked' : ''}><span>${t}</span></label>`;
    const foto = fotoUrl(c.foto_id);
    $app.innerHTML = `
      ${barraSuperior(id ? 'Editar casa' : 'Nueva casa', `<button class="icon-btn" data-act="cancelar-form" aria-label="Cancelar">✕</button>`)}
      <main class="wrap" style="padding-top:14px">
        <form id="form-casa" autocomplete="off">
          <div class="photo-pick">
            <div class="thumb" id="thumb" ${foto ? `style="background-image:url('${esc(foto)}')"` : ''}>${foto ? '' : '📷'}</div>
            <div>
              <button type="button" class="btn" data-act="elegir-foto">${foto ? 'Cambiar foto' : 'Agregar foto'}</button>
              <div style="font-size:12px;color:var(--muted);margin-top:4px">Una sola, para reconocerla</div>
            </div>
            <input type="file" id="foto" accept="image/*" hidden>
          </div>
          <label class="f">Nombre *<input name="nombre" value="${v('nombre')}" placeholder="Ej.: Casa calle Los Robles" required></label>
          <label class="f">Links a publicaciones (uno por línea)<textarea name="links" rows="2" placeholder="https://…">${v('links')}</textarea></label>
          <div class="row2">
            <label class="f">Contacto<input name="contacto_nombre" value="${v('contacto_nombre')}" placeholder="Nombre"></label>
            <label class="f">WhatsApp<input name="contacto_whatsapp" type="tel" inputmode="tel" value="${v('contacto_whatsapp')}" placeholder="11 2345 6789"></label>
          </div>
          <div class="row2">
            <label class="f">Precio (USD)<input name="precio_usd" type="number" inputmode="numeric" min="0" value="${v('precio_usd')}"></label>
            <label class="f">Terreno (m²)<input name="terreno_m2" type="number" inputmode="numeric" min="0" value="${v('terreno_m2')}"></label>
          </div>
          <div class="row2">
            <label class="f">Habitaciones<input name="habitaciones" type="number" inputmode="numeric" min="0" value="${v('habitaciones')}"></label>
            <label class="f">Ubicación<input name="ubicacion" value="${v('ubicacion')}" placeholder="Barrio, calle…"></label>
          </div>
          <div class="toggles">
            ${tog('apta_credito', '🏦 Apta crédito')}${tog('pileta', '🏊 Pileta')}${tog('en_barrio', '📍 En el barrio')}${tog('visitada', '👀 Visitada')}
          </div>
          <div class="subtitle">Servicios</div>
          <div class="toggles">
            ${tog('luz', '💡 Luz')}${tog('gas', '🔥 Gas')}${tog('agua', '🚰 Agua')}${tog('cloacas', '🚽 Cloacas')}${tog('internet', '📶 Internet')}
          </div>
          <div class="subtitle">Descarte</div>
          <div class="toggles">${tog('descartada', '🗑 Descartada')}</div>
          <div class="toggles">
            ${CATEGORIAS.map(t => `<label class="toggle"><input type="checkbox" name="categoria" value="${esc(t)}" ${catsDe(c).includes(t) ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}
          </div>
          <label class="f">¿Por qué la descartamos? (obligatorio si está descartada)<textarea name="motivo_descarte" rows="2">${v('motivo_descarte')}</textarea></label>
          <div class="form-actions">
            <button type="button" class="btn grow" data-act="cancelar-form">Cancelar</button>
            <button type="submit" class="btn primary grow" id="btn-guardar">Guardar</button>
          </div>
        </form>
      </main>`;
    document.getElementById('form-casa').addEventListener('submit', e => { e.preventDefault(); guardarForm(id); });
    document.getElementById('foto').addEventListener('change', async e => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        fotoPendiente = await achicar(f, DEMO ? 800 : 1280);
        const t = document.getElementById('thumb');
        t.style.backgroundImage = `url('${fotoPendiente}')`;
        t.textContent = '';
      } catch { toast('No pude leer la foto', true); }
    });
  }

  function achicar(file, max) {
    return new Promise((res, rej) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.width * k);
        cv.height = Math.round(img.height * k);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(url);
        res(cv.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = rej;
      img.src = url;
    });
  }

  async function guardarForm(id) {
    const form = document.getElementById('form-casa');
    const fd = new FormData(form);
    const casa = { id: id || undefined };
    ['nombre', 'ubicacion', 'motivo_descarte', 'contacto_nombre', 'contacto_whatsapp'].forEach(k => { casa[k] = String(fd.get(k) || '').trim(); });
    casa.categorias_descarte = fd.getAll('categoria').join('; ');
    ['precio_usd', 'terreno_m2', 'habitaciones'].forEach(k => { const x = String(fd.get(k) || '').trim(); casa[k] = x === '' ? null : Number(x); });
    casa.links = String(fd.get('links') || '').split('\n').map(s => s.trim()).filter(Boolean);
    ['apta_credito', 'pileta', 'en_barrio', 'visitada', 'luz', 'gas', 'agua', 'cloacas', 'internet', 'descartada'].forEach(k => { casa[k] = fd.get(k) === 'on'; });
    if (!casa.nombre) { toast('Poné un nombre', true); return; }
    if (casa.descartada && !casa.motivo_descarte) { toast('Escribí por qué la descartamos', true); form.motivo_descarte.focus(); return; }
    if (!casa.descartada) { casa.motivo_descarte = ''; casa.categorias_descarte = ''; }

    const btn = document.getElementById('btn-guardar');
    btn.disabled = true;
    try {
      if (fotoPendiente) {
        btn.textContent = 'Subiendo foto…';
        casa.foto_id = (await api('uploadPhoto', { base64: fotoPendiente.split(',')[1], mime: 'image/jpeg' })).foto_id;
      }
      btn.textContent = 'Guardando…';
      const r = await api('saveHouse', { house: casa });
      const i = S.casas.findIndex(x => x.id === r.id);
      if (i >= 0) S.casas[i] = r; else S.casas.push(r);
      guardarCache();
      fotoPendiente = null;
      S.vista = '';
      toast('Guardada ✓');
      ir('#/casa/' + r.id, true);
    } catch (e) {
      btn.disabled = false;
      btn.textContent = 'Guardar';
      toast('No se guardó: ' + e.message, true);
    }
  }

  /* ---------- Eventos ---------- */

  async function manejarClick(e) {
    const go = e.target.closest('[data-go]');
    if (go) { ir(go.dataset.go); return; }
    const el = e.target.closest('[data-act]');
    if (!el || el.tagName === 'SELECT') return;
    const { act, k, v, id } = el.dataset;
    const casaId = S.casaId;

    switch (act) {
      case 'recargar': toast('Actualizando…'); cargar(); break;
      case 'salir': salir(); break;
      case 'demo-user':
        localStorage.setItem('casas_demo_user', (S.yo && S.yo.clave) === 'dani' ? 'teo' : 'dani');
        cargar(); break;
      case 'filtro': setFiltro(k, v); break;
      case 'abrir-filtros': hojaFiltros(); break;
      case 'limpiar-filtros':
        S.filtros = Object.assign({}, FILTROS_BASE, { estado: S.filtros.estado, orden: S.filtros.orden });
        setFiltro('estado', S.filtros.estado); break;
      case 'cerrar-hoja': cerrarHoja(); break;
      case 'toggle': {
        const c = S.casas.find(x => x.id === casaId);
        cambiar(casaId, { [k]: !c[k] }); break;
      }
      case 'puntaje': {
        const c = S.casas.find(x => x.id === casaId);
        const nuevo = num(c[k]) === Number(v) ? null : Number(v); // tocar el mismo valor lo borra
        cambiar(casaId, { [k]: nuevo }); break;
      }
      case 'descartar': hojaDescartar(); break;
      case 'categoria': el.classList.toggle('on'); break;
      case 'confirmar-descarte': {
        const ta = document.getElementById('motivo');
        const motivo = ta.value.trim();
        if (!motivo) { toast('Escribí por qué la descartamos', true); ta.focus(); return; }
        const cats = [...document.querySelectorAll('.sheet [data-act=categoria].on')].map(b => b.dataset.v).join('; ');
        cerrarHoja();
        cambiar(casaId, { descartada: true, motivo_descarte: motivo, categorias_descarte: cats }); break;
      }
      case 'reactivar': cambiar(casaId, { descartada: false, motivo_descarte: '', categorias_descarte: '' }); break;
      case 'comentar': {
        const ta = document.getElementById('nuevo-com');
        const texto = ta.value.trim();
        if (!texto) return;
        el.disabled = true;
        try {
          S.comentarios.push(await api('addComment', { casa_id: casaId, texto }));
          guardarCache();
          ta.value = '';
          ruta();
        } catch (err) { el.disabled = false; toast('No se guardó: ' + err.message, true); }
        break;
      }
      case 'borrar-com':
        if (!confirm('¿Borrar este comentario?')) return;
        try {
          await api('deleteComment', { id });
          S.comentarios = S.comentarios.filter(x => x.id !== id);
          guardarCache();
          ruta();
        } catch (err) { toast('No se borró: ' + err.message, true); }
        break;
      case 'elegir-foto': document.getElementById('foto').click(); break;
      case 'cancelar-form':
        S.vista = '';
        if (history.length > 1) history.back(); else ir('#/', true);
        break;
    }
  }

  function manejarCambio(e) {
    if (e.target.dataset.act === 'orden') setFiltro('orden', e.target.value);
  }

  $app.addEventListener('click', manejarClick);
  $app.addEventListener('change', manejarCambio);

  /* ---------- Inicio ---------- */

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js');
  }

  if (DEMO || tokenVigente()) cargar();
  else pantallaLogin();
})();
