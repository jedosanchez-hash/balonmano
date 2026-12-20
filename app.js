import {
  getAll,
  getAllByIndex,
  getById,
  put,
  newId,
  touch,
  getDeviceId,
  softDelete,
} from './db.js?v=4';
import { buildExportPayload, importPayload } from './sync.js?v=4';
import { onAuthReady, signInWithPin } from './auth.js?v=4';

const POSICIONES = ['portero', 'extremo', 'lateral', 'central', 'pivote'];
const ESTADOS_SIMPLES = [{ value: 'activo', label: 'Activo' }, { value: 'inactivo', label: 'Inactivo' }];
const GENEROS = [{ value: 'masculino', label: 'Masculino' }, { value: 'femenino', label: 'Femenino' }];

const state = {
  torneoActivoId: safeLocalStorageGet('hb_torneo_activo'),
  partidoDetailId: null,
  convocatoriaEquipoId: null, // id de torneoEquipos cuya convocatoria se está viendo
  convocatoriaEquipoNombre: '',
  catalogoSubTab: 'tiposTorneo',
};

let activeTab = 'torneos';

// ---------- utilidades ----------

function safeLocalStorageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    return null;
  }
}

function saveActiveTorneo(id) {
  state.torneoActivoId = id;
  try {
    if (id) localStorage.setItem('hb_torneo_activo', id);
    else localStorage.removeItem('hb_torneo_activo');
  } catch (e) {
    /* best effort */
  }
}

function applyTextSize(mode) {
  document.documentElement.setAttribute('data-text-size', mode);
  const btn = document.getElementById('toggle-text-size');
  if (!btn) return;
  const isLarge = mode === 'large';
  btn.setAttribute('aria-pressed', String(isLarge));
  btn.title = isLarge ? 'Desactivar texto grande' : 'Activar texto grande';
}

function initTextSize() {
  applyTextSize(safeLocalStorageGet('hb_text_size') === 'large' ? 'large' : 'normal');
}

function toggleTextSize() {
  const next = document.documentElement.getAttribute('data-text-size') === 'large' ? 'normal' : 'large';
  applyTextSize(next);
  try {
    localStorage.setItem('hb_text_size', next);
  } catch (e) {
    /* best effort */
  }
}

function escapeHtml(value) {
  if (value == null) return '';
  return String(value).replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function formatDate(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleString('es-CR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function dateInputValue(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function datetimeInputValue(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function estadoLabel(estado) {
  return { programado: 'Programado', en_curso: 'En curso', finalizado: 'Finalizado' }[estado] || estado;
}

function estadoPillClass(estado) {
  return { programado: 'neutral', en_curso: 'warning', finalizado: 'success' }[estado] || 'neutral';
}

function estadoSimpleLabel(estado) {
  return estado === 'inactivo' ? 'Inactivo' : 'Activo';
}

function estadoSimplePillClass(estado) {
  return estado === 'inactivo' ? 'neutral' : 'success';
}

function generoLabel(genero) {
  return { masculino: 'Masculino', femenino: 'Femenino' }[genero] || 'Sin definir';
}

let toastEl = null;
function showToast(message) {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.id = 'toast';
    Object.assign(toastEl.style, {
      position: 'fixed', bottom: '90px', left: '50%', transform: 'translateX(-50%)',
      background: 'var(--color-text)', color: 'var(--color-bg)', padding: '10px 16px',
      borderRadius: '8px', fontSize: '0.85rem', zIndex: '1000', maxWidth: '85vw',
      textAlign: 'center', transition: 'opacity 0.3s', opacity: '0',
    });
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = message;
  toastEl.style.opacity = '1';
  clearTimeout(toastEl._timer);
  toastEl._timer = setTimeout(() => { toastEl.style.opacity = '0'; }, 3000);
}

// ---------- diálogos genéricos ----------

function openForm({ title, fields, initial = {}, submitLabel = 'Guardar', onSubmit }) {
  const dialog = document.getElementById('dialog-form');
  document.getElementById('dialog-form-title').textContent = title;
  const fieldsContainer = document.getElementById('dialog-form-fields');
  fieldsContainer.innerHTML = '';
  const inputs = {};

  for (const f of fields) {
    const label = document.createElement('label');
    label.textContent = f.label;
    let input;
    if (f.type === 'select') {
      input = document.createElement('select');
      for (const opt of f.options) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        input.appendChild(o);
      }
    } else if (f.type === 'checkbox') {
      input = document.createElement('input');
      input.type = 'checkbox';
    } else {
      input = document.createElement('input');
      input.type = f.type || 'text';
    }
    input.name = f.name;
    if (f.required) input.required = true;
    const initialVal = initial[f.name];
    if (f.type === 'checkbox') input.checked = !!initialVal;
    else if (initialVal !== undefined && initialVal !== null) input.value = initialVal;
    label.appendChild(input);
    fieldsContainer.appendChild(label);
    inputs[f.name] = input;
  }

  const form = document.getElementById('dialog-form-inner');
  const cancelBtn = document.getElementById('dialog-cancel');
  const submitBtn = form.querySelector('button[type="submit"]');
  submitBtn.textContent = submitLabel;

  let submitted = false;
  let submittedValues = null;

  function handleSubmit(e) {
    e.preventDefault();
    const values = {};
    for (const f of fields) {
      const input = inputs[f.name];
      if (f.type === 'checkbox') values[f.name] = input.checked;
      else if (f.type === 'number') values[f.name] = input.value === '' ? null : Number(input.value);
      else values[f.name] = input.value;
    }
    submitted = true;
    submittedValues = values;
    dialog.close();
  }
  function handleCancel() { dialog.close(); }
  function handleDialogClose() {
    form.removeEventListener('submit', handleSubmit);
    cancelBtn.removeEventListener('click', handleCancel);
    dialog.removeEventListener('close', handleDialogClose);
    if (submitted) onSubmit(submittedValues);
  }

  form.addEventListener('submit', handleSubmit);
  cancelBtn.addEventListener('click', handleCancel);
  dialog.addEventListener('close', handleDialogClose);
  dialog.showModal();
}

function openPicker({ title, items, labelFn, onPick, emptyMessage }) {
  const dialog = document.getElementById('dialog-picker');
  document.getElementById('dialog-picker-title').textContent = title;
  const list = document.getElementById('dialog-picker-list');
  list.innerHTML = '';
  if (!items.length) {
    list.innerHTML = `<div class="empty-state">${escapeHtml(emptyMessage || 'No hay opciones disponibles.')}</div>`;
  }
  const cancelBtn = document.getElementById('dialog-picker-cancel');
  let picked = null;
  const bound = [];
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.style.textAlign = 'left';
    btn.textContent = labelFn(item);
    const handler = () => { picked = item; dialog.close(); };
    btn.addEventListener('click', handler);
    bound.push({ btn, handler });
    list.appendChild(btn);
  }
  function handleCancel() { dialog.close(); }
  function handleClose() {
    cancelBtn.removeEventListener('click', handleCancel);
    dialog.removeEventListener('close', handleClose);
    bound.forEach(({ btn, handler }) => btn.removeEventListener('click', handler));
    if (picked) onPick(picked);
  }
  cancelBtn.addEventListener('click', handleCancel);
  dialog.addEventListener('close', handleClose);
  dialog.showModal();
}

// ---------- catálogos simples (países, pérdidas, tipos/categorías de torneo) ----------
// Fábrica de pestañas CRUD de una sola lista (nombre [+orden opcional]),
// reutilizada por Países, Pérdidas y las dos sub-listas de Catálogos.

function simpleCatalogRowHtml(item, withOrden) {
  return `
    <div class="row">
      <div class="row-main"><div class="row-title">${escapeHtml(item.nombre)}</div></div>
      <button class="btn icon" data-action="editar" data-id="${item.id}" title="Editar">✎</button>
      <button class="btn icon danger" data-action="eliminar" data-id="${item.id}" title="Eliminar">🗑</button>
    </div>`;
}

async function renderSimpleCatalog(view, storeName, { emptyMessage, withOrden }) {
  let items = await getAll(storeName);
  items = withOrden
    ? items.sort((a, b) => (a.orden ?? 99) - (b.orden ?? 99) || a.nombre.localeCompare(b.nombre))
    : items.sort((a, b) => a.nombre.localeCompare(b.nombre));
  if (!items.length) {
    view.innerHTML = `<div class="empty-state">${escapeHtml(emptyMessage)}</div>`;
    return;
  }
  view.innerHTML = `<div class="list">${items.map((i) => simpleCatalogRowHtml(i, withOrden)).join('')}</div>`;
  view.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.dataset.action === 'editar') openSimpleCatalogForm(storeName, await getById(storeName, btn.dataset.id), withOrden);
      else { await softDelete(storeName, btn.dataset.id); await render(); }
    });
  });
}

function openSimpleCatalogForm(storeName, existing, withOrden, idPrefix) {
  const titles = {
    paises: 'país', tiposPerdida: 'tipo de pérdida', tiposTorneo: 'tipo de torneo', categoriasTorneo: 'categoría de torneo',
  };
  const label = titles[storeName] || 'elemento';
  const fields = [{ name: 'nombre', label: 'Nombre', required: true }];
  if (withOrden) fields.push({ name: 'orden', label: 'Orden (opcional, para ordenar la lista)', type: 'number' });
  openForm({
    title: existing ? `Editar ${label}` : `Nuevo ${label}`,
    fields,
    initial: existing ? { nombre: existing.nombre, orden: existing.orden ?? '' } : {},
    onSubmit: async (values) => {
      if (!values.nombre.trim()) return;
      const record = existing ? { ...existing } : { id: newId(idPrefix || 'cat_'), deleted: false };
      record.nombre = values.nombre.trim();
      if (withOrden) record.orden = values.orden ?? null;
      await put(storeName, touch(record));
      await render();
    },
  });
}

// ---------- países ----------

async function renderPaises() {
  await renderSimpleCatalog(document.getElementById('view-paises'), 'paises', {
    emptyMessage: 'Todavía no hay países. Usa el botón + para crear el primero.',
    withOrden: false,
  });
}

// ---------- pérdidas (catálogo de tipos de pérdida) ----------

async function renderPerdidas() {
  await renderSimpleCatalog(document.getElementById('view-perdidas'), 'tiposPerdida', {
    emptyMessage: 'Todavía no hay tipos de pérdida. Usa el botón + para crear el primero.',
    withOrden: true,
  });
}

// ---------- catálogos (tipos de torneo / categorías, sub-pestañas) ----------

async function renderCatalogos() {
  const view = document.getElementById('view-catalogos');
  const subTabs = [
    { key: 'tiposTorneo', label: 'Tipos de torneo' },
    { key: 'categoriasTorneo', label: 'Categorías' },
  ];
  view.innerHTML = `
    <div class="subtabs">
      ${subTabs.map((t) => `<button type="button" class="btn subtab ${state.catalogoSubTab === t.key ? 'active' : ''}" data-subtab="${t.key}">${t.label}</button>`).join('')}
    </div>
    <div id="catalogo-sublist"></div>`;
  view.querySelectorAll('[data-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => { state.catalogoSubTab = btn.dataset.subtab; render(); });
  });
  const sublist = document.getElementById('catalogo-sublist');
  const emptyMessages = {
    tiposTorneo: 'Todavía no hay tipos de torneo. Usa el botón + para crear el primero.',
    categoriasTorneo: 'Todavía no hay categorías de torneo. Usa el botón + para crear la primera.',
  };
  await renderSimpleCatalog(sublist, state.catalogoSubTab, { emptyMessage: emptyMessages[state.catalogoSubTab], withOrden: false });
}

// ---------- torneos ----------

async function renderTorneos() {
  const view = document.getElementById('view-torneos');
  const [torneos, tipos, categorias] = await Promise.all([
    getAll('torneos'),
    getAll('tiposTorneo'),
    getAll('categoriasTorneo'),
  ]);
  const tiposMap = new Map(tipos.map((t) => [t.id, t]));
  const categoriasMap = new Map(categorias.map((c) => [c.id, c]));
  torneos.sort((a, b) => (b.fechaInicio || 0) - (a.fechaInicio || 0));
  if (!torneos.length) {
    view.innerHTML = '<div class="empty-state">Todavía no hay torneos. Usa el botón + para crear el primero.</div>';
    return;
  }
  view.innerHTML = `<div class="list">${torneos.map((t) => torneoRowHtml(t, tiposMap, categoriasMap)).join('')}</div>`;
  view.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => handleTorneoAction(btn.dataset.action, btn.dataset.id));
  });
}

function torneoRowHtml(t, tiposMap, categoriasMap) {
  const activo = t.id === state.torneoActivoId;
  const tipo = t.tipoTorneoId ? tiposMap.get(t.tipoTorneoId) : null;
  const categoria = t.categoriaTorneoId ? categoriasMap.get(t.categoriaTorneoId) : null;
  const detalles = [tipo ? tipo.nombre : null, categoria ? categoria.nombre : null, generoLabel(t.genero)]
    .filter(Boolean).join(' · ');
  return `
    <div class="row">
      <div class="row-main">
        <div class="row-title">${escapeHtml(t.nombre)} ${activo ? '<span class="pill success">Activo</span>' : ''}</div>
        <div class="row-sub">${escapeHtml(t.temporada)}${detalles ? ' · ' + escapeHtml(detalles) : ''}${t.activo ? '' : ' · <span class="pill neutral">Inactivo</span>'}</div>
      </div>
      <button class="btn" data-action="seleccionar" data-id="${t.id}">Usar</button>
      <button class="btn icon" data-action="editar" data-id="${t.id}" title="Editar">✎</button>
      <button class="btn icon danger" data-action="eliminar" data-id="${t.id}" title="Eliminar">🗑</button>
    </div>`;
}

async function handleTorneoAction(action, id) {
  if (action === 'seleccionar') {
    saveActiveTorneo(id);
    await render();
  } else if (action === 'editar') {
    openTorneoForm(await getById('torneos', id));
  } else if (action === 'eliminar') {
    await softDelete('torneos', id);
    if (state.torneoActivoId === id) saveActiveTorneo(null);
    await render();
  }
}

async function openTorneoForm(existing) {
  const [tipos, categorias] = await Promise.all([getAll('tiposTorneo'), getAll('categoriasTorneo')]);
  if (!tipos.length || !categorias.length) {
    showToast('Crea al menos un Tipo de Torneo y una Categoría en la pestaña Catálogos antes de registrar un torneo.');
    return;
  }
  openForm({
    title: existing ? 'Editar torneo' : 'Nuevo torneo',
    fields: [
      { name: 'nombre', label: 'Nombre', required: true },
      { name: 'temporada', label: 'Temporada', required: true },
      { name: 'tipoTorneoId', label: 'Tipo de torneo', type: 'select', required: true, options: tipos.map((t) => ({ value: t.id, label: t.nombre })) },
      { name: 'categoriaTorneoId', label: 'Categoría', type: 'select', required: true, options: categorias.map((c) => ({ value: c.id, label: c.nombre })) },
      { name: 'genero', label: 'Género', type: 'select', required: true, options: GENEROS },
      { name: 'fechaInicio', label: 'Fecha de inicio', type: 'date' },
      { name: 'fechaFin', label: 'Fecha de fin', type: 'date' },
      { name: 'activo', label: 'Activo', type: 'checkbox' },
    ],
    initial: existing ? {
      nombre: existing.nombre,
      temporada: existing.temporada,
      tipoTorneoId: existing.tipoTorneoId || tipos[0].id,
      categoriaTorneoId: existing.categoriaTorneoId || categorias[0].id,
      genero: existing.genero || 'femenino',
      fechaInicio: existing.fechaInicio ? dateInputValue(existing.fechaInicio) : '',
      fechaFin: existing.fechaFin ? dateInputValue(existing.fechaFin) : '',
      activo: existing.activo,
    } : { activo: true, tipoTorneoId: tipos[0].id, categoriaTorneoId: categorias[0].id, genero: 'femenino' },
    onSubmit: async (values) => {
      if (!values.nombre.trim() || !values.temporada.trim()) return;
      const record = existing ? { ...existing } : { id: newId('tor_'), deleted: false };
      record.nombre = values.nombre.trim();
      record.temporada = values.temporada.trim();
      record.tipoTorneoId = values.tipoTorneoId;
      record.categoriaTorneoId = values.categoriaTorneoId;
      record.genero = values.genero;
      record.fechaInicio = values.fechaInicio ? Date.parse(values.fechaInicio) : null;
      record.fechaFin = values.fechaFin ? Date.parse(values.fechaFin) : null;
      record.activo = values.activo;
      await put('torneos', touch(record));
      await render();
    },
  });
}

// ---------- equipos ----------

async function renderEquipos() {
  const view = document.getElementById('view-equipos');
  if (state.convocatoriaEquipoId) {
    await renderConvocatoria(view, state.convocatoriaEquipoId);
    return;
  }
  const [equipos, paises] = await Promise.all([getAll('equipos'), getAll('paises')]);
  equipos.sort((a, b) => a.nombre.localeCompare(b.nombre));
  const paisesMap = new Map(paises.map((p) => [p.id, p]));
  const torneoId = state.torneoActivoId;
  const inscritos = new Set();
  const linkByEquipo = new Map();
  if (torneoId) {
    const links = await getAllByIndex('torneoEquipos', 'torneoId', torneoId);
    for (const l of links) { inscritos.add(l.equipoId); linkByEquipo.set(l.equipoId, l); }
  }

  let html = '';
  if (!torneoId) {
    html += '<div class="hint">Selecciona un torneo en la pestaña Torneos para inscribir equipos y ver su convocatoria.</div>';
  }
  if (!equipos.length) {
    html += '<div class="empty-state">Todavía no hay equipos. Usa el botón + para crear el primero.</div>';
  } else {
    html += `<div class="list">${equipos.map((e) => equipoRowHtml(e, paisesMap.get(e.paisId), torneoId, inscritos.has(e.id))).join('')}</div>`;
  }
  view.innerHTML = html;
  view.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => handleEquipoAction(btn.dataset.action, btn.dataset.id, linkByEquipo.get(btn.dataset.id)));
  });
}

function equipoRowHtml(e, pais, torneoId, inscrito) {
  let middleBtn = '';
  if (torneoId) {
    middleBtn = inscrito
      ? `<button class="btn" data-action="convocatoria" data-id="${e.id}">Convocatoria</button>`
      : `<button class="btn" data-action="inscribir" data-id="${e.id}">Inscribir</button>`;
  }
  return `
    <div class="row">
      <div class="row-main">
        <div class="row-title">${escapeHtml(e.nombre)}</div>
        <div class="row-sub">${pais ? escapeHtml(pais.nombre) : 'Sin país'}${e.ciudad ? ' · ' + escapeHtml(e.ciudad) : ''} · <span class="pill ${estadoSimplePillClass(e.estado)}">${estadoSimpleLabel(e.estado)}</span></div>
      </div>
      ${middleBtn}
      <button class="btn icon" data-action="editar" data-id="${e.id}" title="Editar">✎</button>
      <button class="btn icon danger" data-action="eliminar" data-id="${e.id}" title="Eliminar">🗑</button>
    </div>`;
}

async function handleEquipoAction(action, id, link) {
  if (action === 'editar') {
    openEquipoForm(await getById('equipos', id));
  } else if (action === 'eliminar') {
    await softDelete('equipos', id);
    await render();
  } else if (action === 'inscribir') {
    await ensureInscrito(state.torneoActivoId, id);
    await render();
  } else if (action === 'convocatoria') {
    const te = link || await ensureInscrito(state.torneoActivoId, id);
    const equipo = await getById('equipos', id);
    state.convocatoriaEquipoId = te.id;
    state.convocatoriaEquipoNombre = equipo ? equipo.nombre : '';
    await render();
  }
}

async function ensureInscrito(torneoId, equipoId) {
  const links = await getAllByIndex('torneoEquipos', 'torneoId', torneoId);
  const existing = links.find((l) => l.equipoId === equipoId);
  if (existing) return existing;
  const record = touch({ id: newId('te_'), torneoId, equipoId, grupo: null, deleted: false });
  await put('torneoEquipos', record);
  return record;
}

async function openEquipoForm(existing) {
  const paises = await getAll('paises');
  if (!paises.length) {
    showToast('Crea al menos un país en la pestaña Países antes de registrar un equipo.');
    return;
  }
  openForm({
    title: existing ? 'Editar equipo' : 'Nuevo equipo',
    fields: [
      { name: 'nombre', label: 'Nombre', required: true },
      { name: 'paisId', label: 'País', type: 'select', required: true, options: paises.map((p) => ({ value: p.id, label: p.nombre })) },
      { name: 'ciudad', label: 'Ciudad / club (opcional)' },
      { name: 'estado', label: 'Estado', type: 'select', required: true, options: ESTADOS_SIMPLES },
    ],
    initial: existing
      ? { nombre: existing.nombre, paisId: existing.paisId || paises[0].id, ciudad: existing.ciudad || '', estado: existing.estado || 'activo' }
      : { paisId: paises[0].id, estado: 'activo' },
    onSubmit: async (values) => {
      if (!values.nombre.trim()) return;
      const record = existing ? { ...existing } : { id: newId('equ_'), deleted: false };
      record.nombre = values.nombre.trim();
      record.paisId = values.paisId;
      record.ciudad = values.ciudad.trim() || null;
      record.estado = values.estado;
      await put('equipos', touch(record));
      await render();
    },
  });
}

// ---------- lanzamientos (catálogo de zonas de lanzamiento) ----------

async function renderLanzamientos() {
  const view = document.getElementById('view-lanzamientos');
  const lanzamientos = (await getAll('lanzamientos'))
    .sort((a, b) => (a.orden ?? 99) - (b.orden ?? 99) || a.nombre.localeCompare(b.nombre));
  if (!lanzamientos.length) {
    view.innerHTML = '<div class="empty-state">Todavía no hay tipos de lanzamiento. Usa el botón + para crear el primero.</div>';
    return;
  }
  view.innerHTML = `<div class="list">${lanzamientos.map((l) => `
    <div class="row">
      <div class="row-main"><div class="row-title">${escapeHtml(l.nombre)}</div></div>
      <button class="btn icon" data-action="editar" data-id="${l.id}" title="Editar">✎</button>
      <button class="btn icon danger" data-action="eliminar" data-id="${l.id}" title="Eliminar">🗑</button>
    </div>`).join('')}</div>`;
  view.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.dataset.action === 'editar') openLanzamientoForm(await getById('lanzamientos', btn.dataset.id));
      else { await softDelete('lanzamientos', btn.dataset.id); await render(); }
    });
  });
}

function openLanzamientoForm(existing) {
  openForm({
    title: existing ? 'Editar lanzamiento' : 'Nuevo lanzamiento',
    fields: [
      { name: 'nombre', label: 'Nombre', required: true },
      { name: 'orden', label: 'Orden (opcional, para ordenar la lista)', type: 'number' },
    ],
    initial: existing ? { nombre: existing.nombre, orden: existing.orden ?? '' } : {},
    onSubmit: async (values) => {
      if (!values.nombre.trim()) return;
      const record = existing ? { ...existing } : { id: newId('lanz_'), deleted: false };
      record.nombre = values.nombre.trim();
      record.orden = values.orden ?? null;
      await put('lanzamientos', touch(record));
      await render();
    },
  });
}

// ---------- convocatoria (jugadores activos/inactivos de un equipo para un torneo) ----------

async function renderConvocatoria(view, torneoEquipoId) {
  const [roster, equipo] = await Promise.all([
    getAllByIndex('convocatorias', 'torneoEquipoId', torneoEquipoId),
    getTorneoEquipoEquipo(torneoEquipoId),
  ]);
  const jugadoresMap = new Map((equipo ? await getAllByIndex('jugadores', 'paisId', equipo.paisId) : []).map((j) => [j.id, j]));
  const rows = roster
    .map((c) => ({ convocatoria: c, jugador: jugadoresMap.get(c.jugadorId) }))
    .filter((r) => r.jugador)
    .sort((a, b) => (a.convocatoria.numeroCamiseta ?? 99) - (b.convocatoria.numeroCamiseta ?? 99));

  let html = `
    <div class="view-header">
      <h2>Convocatoria: ${escapeHtml(state.convocatoriaEquipoNombre)}</h2>
      <button class="btn" data-action="volver">← Volver a equipos</button>
    </div>`;
  html += rows.length
    ? `<div class="list">${rows.map(convocatoriaRowHtml).join('')}</div>`
    : '<div class="empty-state">Todavía no hay jugadores convocados. Usa el botón + para agregar uno.</div>';
  view.innerHTML = html;

  view.querySelector('[data-action="volver"]').addEventListener('click', () => {
    state.convocatoriaEquipoId = null;
    render();
  });
  view.querySelectorAll('[data-convocatoria-action]').forEach((btn) => {
    btn.addEventListener('click', () => handleConvocatoriaAction(btn.dataset.convocatoriaAction, btn.dataset.id, torneoEquipoId));
  });
}

async function getTorneoEquipoEquipo(torneoEquipoId) {
  const te = await getById('torneoEquipos', torneoEquipoId);
  if (!te) return null;
  return getById('equipos', te.equipoId);
}

function convocatoriaRowHtml({ convocatoria, jugador }) {
  return `
    <div class="row">
      <div class="row-main">
        <div class="row-title">#${convocatoria.numeroCamiseta ?? '-'} ${escapeHtml(jugador.nombre)} ${escapeHtml(jugador.apellido)}</div>
        <div class="row-sub"><span class="pill ${estadoSimplePillClass(convocatoria.estado)}">${estadoSimpleLabel(convocatoria.estado)}</span></div>
      </div>
      <button class="btn icon" data-convocatoria-action="editar" data-id="${convocatoria.id}" title="Editar">✎</button>
      <button class="btn icon danger" data-convocatoria-action="quitar" data-id="${convocatoria.id}" title="Quitar">🗑</button>
    </div>`;
}

async function handleConvocatoriaAction(action, convocatoriaId, torneoEquipoId) {
  if (action === 'editar') {
    openConvocatoriaForm(torneoEquipoId, await getById('convocatorias', convocatoriaId));
  } else if (action === 'quitar') {
    await softDelete('convocatorias', convocatoriaId);
    await render();
  }
}

async function openAddJugadorToConvocatoria(torneoEquipoId) {
  const equipo = await getTorneoEquipoEquipo(torneoEquipoId);
  if (!equipo) return;
  const [roster, jugadoresPais] = await Promise.all([
    getAllByIndex('convocatorias', 'torneoEquipoId', torneoEquipoId),
    getAllByIndex('jugadores', 'paisId', equipo.paisId),
  ]);
  const yaConvocados = new Set(roster.map((c) => c.jugadorId));
  const jugadores = jugadoresPais
    .filter((j) => !yaConvocados.has(j.id))
    .sort((a, b) => a.apellido.localeCompare(b.apellido));
  openPicker({
    title: 'Selecciona un jugador',
    items: jugadores,
    labelFn: (j) => `${j.nombre} ${j.apellido}`,
    emptyMessage: 'No hay jugadores disponibles de este país. Créalos en la pestaña Jugadores.',
    onPick: (j) => openConvocatoriaForm(torneoEquipoId, null, j.id),
  });
}

function openConvocatoriaForm(torneoEquipoId, existing, jugadorId) {
  openForm({
    title: 'Convocatoria: número y estado',
    fields: [
      { name: 'numeroCamiseta', label: 'Número de camiseta', type: 'number' },
      { name: 'estado', label: 'Estado', type: 'select', required: true, options: ESTADOS_SIMPLES },
    ],
    initial: existing ? { numeroCamiseta: existing.numeroCamiseta, estado: existing.estado || 'activo' } : { estado: 'activo' },
    onSubmit: async (values) => {
      const record = existing ? { ...existing } : { id: newId('conv_'), torneoEquipoId, jugadorId, deleted: false };
      record.numeroCamiseta = values.numeroCamiseta;
      record.estado = values.estado;
      await put('convocatorias', touch(record));
      await render();
    },
  });
}

// ---------- jugadores ----------

async function renderJugadores() {
  const view = document.getElementById('view-jugadores');
  const [jugadores, paises] = await Promise.all([getAll('jugadores'), getAll('paises')]);
  jugadores.sort((a, b) => a.apellido.localeCompare(b.apellido));
  const paisesMap = new Map(paises.map((p) => [p.id, p]));
  if (!jugadores.length) {
    view.innerHTML = '<div class="empty-state">Todavía no hay jugadores. Usa el botón + para crear el primero.</div>';
    return;
  }
  view.innerHTML = `<div class="list">${jugadores.map((j) => {
    const pais = paisesMap.get(j.paisId);
    return `
    <div class="row">
      <div class="row-main">
        <div class="row-title">${escapeHtml(j.nombre)} ${escapeHtml(j.apellido)}</div>
        <div class="row-sub">${pais ? escapeHtml(pais.nombre) : 'Sin país'} · <span class="pill ${estadoSimplePillClass(j.estado)}">${estadoSimpleLabel(j.estado)}</span></div>
      </div>
      <button class="btn icon" data-action="editar" data-id="${j.id}" title="Editar">✎</button>
      <button class="btn icon danger" data-action="eliminar" data-id="${j.id}" title="Eliminar">🗑</button>
    </div>`;
  }).join('')}</div>`;
  view.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.dataset.action === 'editar') openJugadorForm(await getById('jugadores', btn.dataset.id));
      else { await softDelete('jugadores', btn.dataset.id); await render(); }
    });
  });
}

async function openJugadorForm(existing) {
  const paises = await getAll('paises');
  if (!paises.length) {
    showToast('Crea al menos un país en la pestaña Países antes de registrar un jugador.');
    return;
  }
  openForm({
    title: existing ? 'Editar jugador' : 'Nuevo jugador',
    fields: [
      { name: 'nombre', label: 'Nombre', required: true },
      { name: 'apellido', label: 'Apellido', required: true },
      { name: 'paisId', label: 'País', type: 'select', required: true, options: paises.map((p) => ({ value: p.id, label: p.nombre })) },
      { name: 'estado', label: 'Estado', type: 'select', required: true, options: ESTADOS_SIMPLES },
    ],
    initial: existing
      ? { nombre: existing.nombre, apellido: existing.apellido, paisId: existing.paisId || paises[0].id, estado: existing.estado || 'activo' }
      : { paisId: paises[0].id, estado: 'activo' },
    onSubmit: async (values) => {
      if (!values.nombre.trim() || !values.apellido.trim()) return;
      const record = existing ? { ...existing } : { id: newId('jug_'), deleted: false };
      record.nombre = values.nombre.trim();
      record.apellido = values.apellido.trim();
      record.paisId = values.paisId;
      record.estado = values.estado;
      await put('jugadores', touch(record));
      await render();
    },
  });
}

// ---------- partidos ----------

async function computeScore(partidoId, equipoLocalId, equipoVisitanteId) {
  const stats = await getAllByIndex('estadisticas', 'partidoId', partidoId);
  let local = 0;
  let visitante = 0;
  for (const s of stats) {
    if (s.equipoId === equipoLocalId) local += s.goles || 0;
    else if (s.equipoId === equipoVisitanteId) visitante += s.goles || 0;
  }
  return { local, visitante };
}

async function renderPartidos() {
  const view = document.getElementById('view-partidos');
  if (!state.torneoActivoId) {
    view.innerHTML = '<div class="hint">Selecciona un torneo en la pestaña Torneos para ver y crear sus partidos.</div>';
    return;
  }
  if (state.partidoDetailId) {
    await renderPartidoDetalle(view, state.partidoDetailId);
    return;
  }
  const partidos = (await getAllByIndex('partidos', 'torneoId', state.torneoActivoId))
    .sort((a, b) => (a.fecha || 0) - (b.fecha || 0));
  if (!partidos.length) {
    view.innerHTML = '<div class="empty-state">Todavía no hay partidos. Usa el botón + para crear el primero.</div>';
    return;
  }
  const equipos = new Map((await getAll('equipos')).map((e) => [e.id, e]));
  const rowsHtml = await Promise.all(partidos.map(async (p) => {
    const { local, visitante } = await computeScore(p.id, p.equipoLocalId, p.equipoVisitanteId);
    const eLocal = equipos.get(p.equipoLocalId);
    const eVisitante = equipos.get(p.equipoVisitanteId);
    return `
      <div class="row" data-action="abrir" data-id="${p.id}" style="cursor:pointer">
        <div class="row-main">
          <div class="row-title tabular">${escapeHtml(eLocal ? eLocal.nombre : '?')} ${local} - ${visitante} ${escapeHtml(eVisitante ? eVisitante.nombre : '?')}</div>
          <div class="row-sub">${formatDate(p.fecha)}${p.lugar ? ' · ' + escapeHtml(p.lugar) : ''}</div>
        </div>
        <span class="pill ${estadoPillClass(p.estado)}">${estadoLabel(p.estado)}</span>
      </div>`;
  }));
  view.innerHTML = `<div class="list">${rowsHtml.join('')}</div>`;
  view.querySelectorAll('[data-action="abrir"]').forEach((row) => {
    row.addEventListener('click', () => { state.partidoDetailId = row.dataset.id; render(); });
  });
}

async function openPartidoForm() {
  const torneoId = state.torneoActivoId;
  const links = await getAllByIndex('torneoEquipos', 'torneoId', torneoId);
  const equiposMap = new Map((await getAll('equipos')).map((e) => [e.id, e]));
  const options = links
    .map((l) => ({ value: l.equipoId, label: equiposMap.get(l.equipoId) ? equiposMap.get(l.equipoId).nombre : null }))
    .filter((o) => o.label);

  if (options.length < 2) {
    showToast('Inscribe al menos dos equipos en este torneo antes de crear un partido.');
    return;
  }

  const estadisticasOptions = [
    { value: '', label: 'Ninguno' },
    { value: 'local', label: 'El equipo local' },
    { value: 'visitante', label: 'El equipo visitante' },
  ];

  openForm({
    title: 'Nuevo partido',
    fields: [
      { name: 'equipoLocalId', label: 'Equipo local', type: 'select', options, required: true },
      { name: 'equipoVisitanteId', label: 'Equipo visitante', type: 'select', options, required: true },
      { name: 'equipoEstadisticas', label: 'Equipo a registrar estadísticas (lanzamientos/pérdidas)', type: 'select', options: estadisticasOptions },
      { name: 'fecha', label: 'Fecha y hora', type: 'datetime-local', required: true },
      { name: 'lugar', label: 'Lugar (opcional)' },
      { name: 'jornada', label: 'Jornada (opcional)', type: 'number' },
    ],
    initial: {
      equipoLocalId: options[0].value,
      equipoVisitanteId: options[1].value,
      equipoEstadisticas: '',
      fecha: datetimeInputValue(Date.now()),
    },
    onSubmit: async (values) => {
      if (values.equipoLocalId === values.equipoVisitanteId) {
        showToast('El equipo local y visitante deben ser distintos.');
        return;
      }
      const equipoEstadisticasId = values.equipoEstadisticas === 'local'
        ? values.equipoLocalId
        : values.equipoEstadisticas === 'visitante'
          ? values.equipoVisitanteId
          : null;
      const record = touch({
        id: newId('par_'),
        torneoId,
        equipoLocalId: values.equipoLocalId,
        equipoVisitanteId: values.equipoVisitanteId,
        equipoEstadisticasId,
        fecha: values.fecha ? Date.parse(values.fecha) : Date.now(),
        lugar: values.lugar.trim() || null,
        jornada: values.jornada,
        estado: 'programado',
        deleted: false,
      });
      await put('partidos', record);
      await render();
    },
  });
}

async function renderPartidoDetalle(view, partidoId) {
  const partido = await getById('partidos', partidoId);
  if (!partido) {
    view.innerHTML = '<div class="empty-state">Partido no encontrado.</div>';
    state.partidoDetailId = null;
    return;
  }
  const equipos = new Map((await getAll('equipos')).map((e) => [e.id, e]));
  const eLocal = equipos.get(partido.equipoLocalId);
  const eVisitante = equipos.get(partido.equipoVisitanteId);
  const { local, visitante } = await computeScore(partidoId, partido.equipoLocalId, partido.equipoVisitanteId);

  const [colLocal, colVisitante] = await Promise.all([
    renderEquipoColumna(partido, partido.equipoLocalId),
    renderEquipoColumna(partido, partido.equipoVisitanteId),
  ]);

  const equipoStatsBtnHtml = (col, equipoId) => col.esEquipoEstadisticas
    ? `<button type="button" class="btn" data-action="tabla-equipo" data-equipo-id="${equipoId}" style="margin-bottom:8px;">Estadísticas del equipo</button>`
    : '';
  const agregarJugadorBtnHtml = (equipoId) => `<button type="button" class="btn" data-action="agregar-jugador" data-equipo-id="${equipoId}" style="margin-top:8px;">+ Agregar jugador al partido</button>`;

  const equipoCardHtml = (col, equipoId, equipo) => `
    <div class="card"><h3>${escapeHtml(equipo ? equipo.nombre : '?')}</h3>${equipoStatsBtnHtml(col, equipoId)}${col.html}${agregarJugadorBtnHtml(equipoId)}</div>`;

  const equiposAMostrar = colLocal.esEquipoEstadisticas
    ? [{ col: colLocal, equipoId: partido.equipoLocalId, equipo: eLocal }]
    : colVisitante.esEquipoEstadisticas
      ? [{ col: colVisitante, equipoId: partido.equipoVisitanteId, equipo: eVisitante }]
      : [
          { col: colLocal, equipoId: partido.equipoLocalId, equipo: eLocal },
          { col: colVisitante, equipoId: partido.equipoVisitanteId, equipo: eVisitante },
        ];
  const teamsGridHtml = equiposAMostrar.map(({ col, equipoId, equipo }) => equipoCardHtml(col, equipoId, equipo)).join('');

  view.innerHTML = `
    <div class="view-header">
      <h2>${escapeHtml(eLocal ? eLocal.nombre : '?')} vs ${escapeHtml(eVisitante ? eVisitante.nombre : '?')}</h2>
      <button class="btn" data-action="volver">← Volver a partidos</button>
    </div>
    <div class="card">
      <div class="score tabular">${local} <span style="color:var(--color-text-muted); font-size:1.2rem;">-</span> ${visitante}</div>
      <div style="display:flex; justify-content:center; gap:8px; margin-top:12px; flex-wrap:wrap;">
        ${['programado', 'en_curso', 'finalizado'].map((estado) => `
          <button class="btn ${partido.estado === estado ? 'primary' : ''}" data-action="estado" data-estado="${estado}">${estadoLabel(estado)}</button>
        `).join('')}
      </div>
      <div class="row-sub" style="text-align:center; margin-top:8px;">${formatDate(partido.fecha)}${partido.lugar ? ' · ' + escapeHtml(partido.lugar) : ''}</div>
    </div>
    <div class="teams-grid">
      ${teamsGridHtml}
    </div>
    <button class="btn danger" data-action="eliminar">Eliminar partido</button>
  `;

  view.querySelector('[data-action="volver"]').addEventListener('click', () => {
    state.partidoDetailId = null;
    render();
  });
  view.querySelector('[data-action="eliminar"]').addEventListener('click', async () => {
    await softDelete('partidos', partidoId);
    state.partidoDetailId = null;
    await render();
  });
  view.querySelectorAll('[data-action="estado"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await put('partidos', touch({ ...partido, estado: btn.dataset.estado }));
      await render();
    });
  });
  view.querySelectorAll('[data-action="tabla-equipo"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const equipoId = btn.dataset.equipoId;
      const equipo = equipos.get(equipoId);
      await showTablaEquipo(partido, equipoId, equipo ? equipo.nombre : '');
    });
  });
  view.querySelectorAll('[data-action="agregar-jugador"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await openAddJugadorToPartido(partido, btn.dataset.equipoId);
    });
  });
  wireStatControls(view, partidoId);
}

async function renderEquipoColumna(partido, equipoId) {
  const links = await getAllByIndex('torneoEquipos', 'torneoId', partido.torneoId);
  const te = links.find((l) => l.equipoId === equipoId);
  if (!te) return { html: '<div class="row-sub">Equipo no inscrito en este torneo.</div>', esEquipoEstadisticas: false };
  const alineacion = await getAllByIndex('partidoJugadores', 'partidoId', partido.id);
  const alineacionEquipo = alineacion.filter((pj) => pj.equipoId === equipoId);
  const esEquipoEstadisticas = equipoId === partido.equipoEstadisticasId;
  if (!alineacionEquipo.length) return { html: '<div class="row-sub">Sin jugadores en la alineación de este partido.</div>', esEquipoEstadisticas };

  const [jugadores, convocatoria, statsRows] = await Promise.all([
    getAll('jugadores'),
    getAllByIndex('convocatorias', 'torneoEquipoId', te.id),
    getAllByIndex('estadisticas', 'partidoId', partido.id),
  ]);
  const jugadoresMap = new Map(jugadores.map((j) => [j.id, j]));
  const numeroByJugador = new Map(convocatoria.map((c) => [c.jugadorId, c.numeroCamiseta]));
  const statsByJugador = new Map(statsRows.map((s) => [s.jugadorId, s]));

  const rows = alineacionEquipo
    .map((pj) => ({ pj, jugador: jugadoresMap.get(pj.jugadorId), numeroCamiseta: numeroByJugador.get(pj.jugadorId) }))
    .filter((r) => r.jugador)
    .sort((a, b) => (a.numeroCamiseta ?? 99) - (b.numeroCamiseta ?? 99));

  const html = rows.map(({ pj, jugador, numeroCamiseta }) => {
    const stat = statsByJugador.get(jugador.id) || defaultStat(partido.id, jugador.id, equipoId);
    return playerStatRowHtml(pj, jugador, numeroCamiseta, stat, equipoId, esEquipoEstadisticas);
  }).join('');
  return { html, esEquipoEstadisticas };
}

function defaultStat(partidoId, jugadorId, equipoId) {
  return {
    id: `est_${partidoId}_${jugadorId}`, partidoId, jugadorId, equipoId,
    goles: 0, asistencias: 0, tirosFallados: 0, exclusiones2min: 0,
    tarjetaAmarilla: false, tarjetaRoja: false, tarjetaAzul: false,
    paradas: 0, golesRecibidos: 0, deleted: false,
  };
}

function playerStatRowHtml(pj, jugador, numeroCamiseta, stat, equipoId, esEquipoEstadisticas) {
  const esPortero = pj.posicion === 'portero';
  // Para el equipo con estadísticas detalladas, Goles se calcula a partir de
  // los lanzamientos por zona (ver syncGolesFromTiros) en vez de contarse a mano.
  const golesControl = esEquipoEstadisticas
    ? `<span class="stat-counter" data-field="goles"><span>Goles</span><span class="value tabular">${stat.goles || 0}</span></span>`
    : statCounterHtml('goles', 'Goles', stat.goles);
  const lanzamientosBtns = esEquipoEstadisticas
    ? `<button type="button" class="btn" data-action="tabla-jugador">Tabla</button>`
    : '';
  // Para el equipo con estadísticas detalladas, Asist., 2min, Paradas y Gol.
  // recib. se editan desde el diálogo de Lanzamientos/Pérdidas; Am/Roj/Az
  // quedan ocultas por ahora.
  const extraStatsHtml = esEquipoEstadisticas
    ? ''
    : `${statCounterHtml('asistencias', 'Asist.', stat.asistencias)}
       ${statCounterHtml('exclusiones2min', '2min', stat.exclusiones2min)}
       ${esPortero ? statCounterHtml('paradas', 'Paradas', stat.paradas) : ''}
       ${esPortero ? statCounterHtml('golesRecibidos', 'Gol. recib.', stat.golesRecibidos) : ''}
       ${cardToggleHtml('tarjetaAmarilla', 'amarilla', 'Am', stat.tarjetaAmarilla)}
       ${cardToggleHtml('tarjetaRoja', 'roja', 'Roj', stat.tarjetaRoja)}
       ${cardToggleHtml('tarjetaAzul', 'azul', 'Az', stat.tarjetaAzul)}`;
  const nombreCompleto = `${escapeHtml(jugador.nombre)} ${escapeHtml(jugador.apellido)}`;
  const nombreHtml = esEquipoEstadisticas
    ? `<button type="button" class="player-name player-name-clickable" data-action="lanzamientos">${nombreCompleto}</button>`
    : `<div class="player-name">${nombreCompleto}</div>`;
  if (esEquipoEstadisticas) {
    return `
      <div class="player-row" data-jugador-id="${jugador.id}" data-equipo-id="${equipoId}" data-es-portero="${esPortero}">
        <div class="tabular">#${numeroCamiseta ?? '-'}</div>
        <div class="stat-controls player-line-local">
          ${nombreHtml}
          ${golesControl}
          ${extraStatsHtml}
          ${lanzamientosBtns}
        </div>
      </div>`;
  }
  return `
    <div class="player-row" data-jugador-id="${jugador.id}" data-equipo-id="${equipoId}">
      <div class="tabular">#${numeroCamiseta ?? '-'}</div>
      <div>
        ${nombreHtml}
        <div class="stat-controls">
          ${golesControl}
          ${extraStatsHtml}
          ${lanzamientosBtns}
        </div>
      </div>
    </div>`;
}

function statCounterHtml(field, label, value) {
  return `
    <span class="stat-counter" data-field="${field}">
      <button type="button" data-delta="-1" aria-label="Restar ${label}">−</button>
      <span>${label}</span>
      <span class="value tabular">${value || 0}</span>
      <button type="button" data-delta="1" aria-label="Sumar ${label}">+</button>
    </span>`;
}

function cardToggleHtml(field, cls, label, on) {
  return `<button type="button" class="card-toggle ${cls} ${on ? 'on' : ''}" data-toggle="${field}">${label}</button>`;
}

function wireStatControls(view, partidoId) {
  view.querySelectorAll('.player-row').forEach((row) => {
    const jugadorId = row.dataset.jugadorId;
    const equipoId = row.dataset.equipoId;
    const esPortero = row.dataset.esPortero === 'true';
    row.querySelectorAll('.stat-counter').forEach((counter) => {
      const field = counter.dataset.field;
      counter.querySelectorAll('button[data-delta]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await adjustStat(partidoId, jugadorId, equipoId, field, Number(btn.dataset.delta));
          await render();
        });
      });
    });
    row.querySelectorAll('button[data-toggle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await toggleStat(partidoId, jugadorId, equipoId, btn.dataset.toggle);
        await render();
      });
    });
    row.querySelectorAll('[data-action="lanzamientos"]').forEach((trigger) => {
      trigger.addEventListener('click', async () => {
        const [partido, jugador] = await Promise.all([getById('partidos', partidoId), getById('jugadores', jugadorId)]);
        if (partido && jugador) await openLanzamientosYPerdidas(partido, jugador, equipoId, esPortero);
      });
    });
    const tablaBtn = row.querySelector('[data-action="tabla-jugador"]');
    if (tablaBtn) {
      tablaBtn.addEventListener('click', async () => {
        const [partido, jugador] = await Promise.all([getById('partidos', partidoId), getById('jugadores', jugadorId)]);
        if (partido && jugador) await showTablaJugador(partido, jugador, equipoId);
      });
    }
  });
}

async function getOrCreateStat(partidoId, jugadorId, equipoId) {
  const existing = await getById('estadisticas', `est_${partidoId}_${jugadorId}`);
  return existing || defaultStat(partidoId, jugadorId, equipoId);
}

async function adjustStat(partidoId, jugadorId, equipoId, field, delta) {
  const stat = await getOrCreateStat(partidoId, jugadorId, equipoId);
  stat[field] = Math.max(0, (stat[field] || 0) + delta);
  await put('estadisticas', touch(stat));
}

async function toggleStat(partidoId, jugadorId, equipoId, field) {
  const stat = await getOrCreateStat(partidoId, jugadorId, equipoId);
  stat[field] = !stat[field];
  await put('estadisticas', touch(stat));
}

// ---------- alineación de partido (jugadores convocados que juegan este partido) ----------

async function openAddJugadorToPartido(partido, equipoId) {
  const links = await getAllByIndex('torneoEquipos', 'torneoId', partido.torneoId);
  const te = links.find((l) => l.equipoId === equipoId);
  if (!te) {
    showToast('Este equipo no está inscrito en el torneo.');
    return;
  }
  const [convocatoria, alineacion, jugadores] = await Promise.all([
    getAllByIndex('convocatorias', 'torneoEquipoId', te.id),
    getAllByIndex('partidoJugadores', 'partidoId', partido.id),
    getAll('jugadores'),
  ]);
  const jugadoresMap = new Map(jugadores.map((j) => [j.id, j]));
  const yaEnPartido = new Set(alineacion.filter((pj) => pj.equipoId === equipoId).map((pj) => pj.jugadorId));
  const disponibles = convocatoria
    .filter((c) => c.estado === 'activo' && !yaEnPartido.has(c.jugadorId))
    .map((c) => jugadoresMap.get(c.jugadorId))
    .filter(Boolean)
    .sort((a, b) => a.apellido.localeCompare(b.apellido));
  openPicker({
    title: 'Selecciona un jugador convocado',
    items: disponibles,
    labelFn: (j) => `${j.nombre} ${j.apellido}`,
    emptyMessage: 'No hay jugadores activos convocados a este torneo para este equipo. Agrégalos en Equipos → Convocatoria.',
    onPick: (j) => openPartidoJugadorForm(partido.id, equipoId, null, j.id),
  });
}

function partidoJugadorId(partidoId, equipoId, jugadorId) {
  return `pj_${partidoId}_${equipoId}_${jugadorId}`;
}

function openPartidoJugadorForm(partidoId, equipoId, existing, jugadorId) {
  openForm({
    title: 'Posición en este partido',
    fields: [
      {
        name: 'posicion',
        label: 'Posición',
        type: 'select',
        options: [{ value: '', label: '(sin posición)' }, ...POSICIONES.map((p) => ({ value: p, label: p }))],
      },
    ],
    initial: existing ? { posicion: existing.posicion || '' } : {},
    onSubmit: async (values) => {
      const record = existing
        ? { ...existing }
        : { id: partidoJugadorId(partidoId, equipoId, jugadorId), partidoId, equipoId, jugadorId, deleted: false };
      record.posicion = values.posicion || null;
      await put('partidoJugadores', touch(record));
      await render();
    },
  });
}

// ---------- lanzamientos por zona (solo equipo con estadísticas detalladas) ----------

function tiroId(partidoId, jugadorId, lanzamientoId) {
  return `tiro_${partidoId}_${jugadorId}_${lanzamientoId}`;
}

function defaultTiro(partidoId, jugadorId, equipoId, lanzamientoId) {
  return {
    id: tiroId(partidoId, jugadorId, lanzamientoId), partidoId, jugadorId, equipoId, lanzamientoId,
    gol: 0, parado: 0, fuera: 0, deleted: false,
  };
}

async function saveTiro(tiro, field, nextValue, partidoId, jugadorId, equipoId) {
  tiro[field] = nextValue;
  await put('tiros', touch(tiro));
  if (field === 'gol') await syncGolesFromTiros(partidoId, jugadorId, equipoId);
}

// Mantiene estadisticas.goles del jugador igual a la suma de goles de sus
// lanzamientos, así el marcador y el resto de la UI (que ya lee
// estadisticas.goles) no necesitan cambios para el equipo con estadísticas.
async function syncGolesFromTiros(partidoId, jugadorId, equipoId) {
  const tiros = (await getAllByIndex('tiros', 'partidoId', partidoId)).filter((t) => t.jugadorId === jugadorId);
  const totalGoles = tiros.reduce((sum, t) => sum + (t.gol || 0), 0);
  const stat = await getOrCreateStat(partidoId, jugadorId, equipoId);
  stat.goles = totalGoles;
  await put('estadisticas', touch(stat));
}

async function getLanzamientosCatalogo() {
  return (await getAll('lanzamientos')).sort((a, b) => (a.orden ?? 99) - (b.orden ?? 99) || a.nombre.localeCompare(b.nombre));
}

async function getTiposPerdidaCatalogo() {
  return (await getAll('tiposPerdida')).sort((a, b) => (a.orden ?? 99) - (b.orden ?? 99) || a.nombre.localeCompare(b.nombre));
}

async function openLanzamientosYPerdidas(partido, jugador, equipoId, esPortero) {
  const dialog = document.getElementById('dialog-lanzamientos-perdidas');
  document.getElementById('dialog-lp-title').textContent = `${jugador.nombre} ${jugador.apellido}`;

  const [tiposLanzamiento, tiposPerdida, perdidasPartido] = await Promise.all([
    getLanzamientosCatalogo(),
    getTiposPerdidaCatalogo(),
    getAllByIndex('perdidas', 'partidoId', partido.id),
  ]);
  const perdidasByTipo = new Map(perdidasPartido.filter((p) => p.jugadorId === jugador.id).map((p) => [p.tipoPerdidaId, p]));

  const colLanz = document.getElementById('dialog-lp-lanzamientos');
  colLanz.innerHTML = tiposLanzamiento.length
    ? tiposLanzamiento.map((t) => `<button type="button" class="btn lp-lanz-btn" data-lanz-id="${t.id}">${escapeHtml(t.nombre)}</button>`).join('')
    : '<div class="empty-state">No hay tipos de lanzamiento.</div>';

  const colPerd = document.getElementById('dialog-lp-perdidas');
  colPerd.innerHTML = tiposPerdida.length
    ? tiposPerdida.map((t) => {
        const cantidad = perdidasByTipo.get(t.id)?.cantidad || 0;
        return `
          <div class="row lp-perdida-row" data-tipo-id="${t.id}">
            <div class="row-main"><div class="row-title">${escapeHtml(t.nombre)}</div></div>
            <span class="stat-counter" data-field="cantidad">
              <button type="button" data-delta="-1" aria-label="Restar">−</button>
              <span class="value tabular">${cantidad}</span>
              <button type="button" data-delta="1" aria-label="Sumar">+</button>
            </span>
          </div>`;
      }).join('')
    : '<div class="empty-state">No hay tipos de pérdida.</div>';

  colLanz.querySelectorAll('[data-lanz-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tipo = tiposLanzamiento.find((t) => t.id === btn.dataset.lanzId);
      dialog.close();
      openTiroDialog(partido, jugador, equipoId, tipo, esPortero);
    });
  });

  colPerd.querySelectorAll('.lp-perdida-row').forEach((rowEl) => {
    const tipoId = rowEl.dataset.tipoId;
    const valueEl = rowEl.querySelector('.value');
    rowEl.querySelectorAll('button[data-delta]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const delta = Number(btn.dataset.delta);
        const prev = Number(valueEl.textContent);
        const next = Math.max(0, prev + delta);
        if (next === prev) return;
        valueEl.textContent = next;
        try {
          await adjustPerdida(partido.id, jugador.id, equipoId, tipoId, delta);
        } catch (err) {
          valueEl.textContent = prev;
          console.error('Error guardando:', err);
          const detalle = err && (err.code ? `${err.code}: ${err.message || ''}` : (err.message || String(err)));
          showToast(`No se pudo guardar: ${detalle}`);
        }
      });
    });
  });

  const cerrarBtn = document.getElementById('dialog-lp-cerrar');
  function handleCerrar() { dialog.close(); }
  function handleClose() {
    cerrarBtn.removeEventListener('click', handleCerrar);
    dialog.removeEventListener('close', handleClose);
    render();
  }
  cerrarBtn.addEventListener('click', handleCerrar);
  dialog.addEventListener('close', handleClose);
  dialog.showModal();
}

async function openTiroDialog(partido, jugador, equipoId, tipo, esPortero) {
  const dialog = document.getElementById('dialog-tiro');
  const tiro = await getById('tiros', tiroId(partido.id, jugador.id, tipo.id))
    || defaultTiro(partido.id, jugador.id, equipoId, tipo.id);
  const stat = await getOrCreateStat(partido.id, jugador.id, equipoId);
  let dirty = false;

  document.getElementById('dialog-tiro-title').textContent = `${jugador.nombre} ${jugador.apellido} — ${tipo.nombre}`;
  const body = document.getElementById('dialog-tiro-body');
  const lineaPortero = esPortero
    ? `<div class="stat-controls" style="justify-content:center; margin-top:8px;">
         ${statCounterHtml('paradas', 'Paradas', stat.paradas)}
         ${statCounterHtml('golesRecibidos', 'Gol. recib.', stat.golesRecibidos)}
       </div>`
    : '';
  body.innerHTML = `
    <div class="stat-controls" style="justify-content:center;">
      ${statCounterHtml('gol', 'Gol', tiro.gol)}
      ${statCounterHtml('parado', 'P', tiro.parado)}
      ${statCounterHtml('fuera', 'X', tiro.fuera)}
    </div>
    <div class="stat-controls" style="justify-content:center; margin-top:8px;">
      ${statCounterHtml('asistencias', 'Asist.', stat.asistencias)}
      ${statCounterHtml('exclusiones2min', '2min', stat.exclusiones2min)}
    </div>
    ${lineaPortero}`;
  body.querySelectorAll('.stat-controls').forEach((line, lineIndex) => {
    const target = lineIndex === 0 ? tiro : stat;
    line.querySelectorAll('.stat-counter').forEach((counter) => {
      const field = counter.dataset.field;
      const valueEl = counter.querySelector('.value');
      counter.querySelectorAll('button[data-delta]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const delta = Number(btn.dataset.delta);
          const prev = target[field] || 0;
          const next = Math.max(0, prev + delta);
          if (next === prev) return;
          valueEl.textContent = next;
          dirty = true;
          try {
            if (lineIndex === 0) {
              await saveTiro(tiro, field, next, partido.id, jugador.id, equipoId);
            } else {
              stat[field] = next;
              await put('estadisticas', touch(stat));
            }
            dialog.close();
          } catch (err) {
            valueEl.textContent = prev;
            target[field] = prev;
            console.error('Error guardando:', err);
            const detalle = err && (err.code ? `${err.code}: ${err.message || ''}` : (err.message || String(err)));
            showToast(`No se pudo guardar: ${detalle}`);
          }
        });
      });
    });
  });

  const cerrarBtn = document.getElementById('dialog-tiro-cerrar');
  function handleCerrar() { dialog.close(); }
  function handleClose() {
    cerrarBtn.removeEventListener('click', handleCerrar);
    dialog.removeEventListener('close', handleClose);
    if (dirty) render();
  }
  cerrarBtn.addEventListener('click', handleCerrar);
  dialog.addEventListener('close', handleClose);
  dialog.showModal();
}

// ---------- pérdidas (solo equipo con estadísticas detalladas) ----------

function perdidaId(partidoId, jugadorId, tipoPerdidaId) {
  return `perd_${partidoId}_${jugadorId}_${tipoPerdidaId}`;
}

function defaultPerdida(partidoId, jugadorId, equipoId, tipoPerdidaId) {
  return { id: perdidaId(partidoId, jugadorId, tipoPerdidaId), partidoId, jugadorId, equipoId, tipoPerdidaId, cantidad: 0, deleted: false };
}

async function adjustPerdida(partidoId, jugadorId, equipoId, tipoPerdidaId, delta) {
  const existing = await getById('perdidas', perdidaId(partidoId, jugadorId, tipoPerdidaId));
  const perdida = existing || defaultPerdida(partidoId, jugadorId, equipoId, tipoPerdidaId);
  perdida.cantidad = Math.max(0, (perdida.cantidad || 0) + delta);
  await put('perdidas', touch(perdida));
}

// ---------- tablas de lanzamientos y pérdidas (solo lectura) ----------

function efeFromGol(gol, total) {
  if (!gol) return 0;
  return gol / total;
}

function formatPercent(x) {
  return `${Math.round(x * 100)}%`;
}

function buildLanzamientosTableHtml(rows, totalGolesEquipo, variante) {
  let totalGol = 0;
  let totalParado = 0;
  let totalFuera = 0;
  const body = rows.map((r) => {
    const total = (r.gol || 0) + (r.parado || 0) + (r.fuera || 0);
    const efe = efeFromGol(r.gol || 0, total);
    const pctEq = totalGolesEquipo > 0 ? (r.gol || 0) / totalGolesEquipo : 0;
    totalGol += r.gol || 0;
    totalParado += r.parado || 0;
    totalFuera += r.fuera || 0;
    return `<tr>
      <td>${escapeHtml(r.nombre)}</td>
      <td class="num">${formatPercent(pctEq)}</td>
      <td class="num">${r.gol || 0}</td>
      <td class="num">${r.parado || 0}</td>
      <td class="num">${r.fuera || 0}</td>
      <td class="num">${total}</td>
      <td class="num">${formatPercent(efe)}</td>
    </tr>`;
  }).join('');
  const totalT = totalGol + totalParado + totalFuera;
  const totalEfe = efeFromGol(totalGol, totalT);
  const totalPct = totalGolesEquipo > 0 ? totalGol / totalGolesEquipo : 0;
  const varianteClass = variante ? ` tabla-lanzamientos--${variante}` : '';
  return `<div class="table-scroll"><table class="tabular tabla-lanzamientos${varianteClass}">
    <thead><tr><th>Lanzamiento</th><th class="num">% Eq</th><th class="num">Gol</th><th class="num">P</th><th class="num">X</th><th class="num">T</th><th class="num">Efe %</th></tr></thead>
    <tbody>${body}
      <tr class="fila-totales"><td><strong>Totales</strong></td><td class="num">${formatPercent(totalPct)}</td><td class="num">${totalGol}</td><td class="num">${totalParado}</td><td class="num">${totalFuera}</td><td class="num">${totalT}</td><td class="num">${formatPercent(totalEfe)}</td></tr>
    </tbody>
  </table></div>`;
}

function buildPerdidasTableHtml(rows, variante) {
  let totalCantidad = 0;
  const body = rows.map((r) => {
    totalCantidad += r.cantidad || 0;
    return `<tr><td>${escapeHtml(r.nombre)}</td><td class="num">${r.cantidad || 0}</td></tr>`;
  }).join('');
  const varianteClass = variante ? ` tabla-lanzamientos--${variante}` : '';
  return `<div class="table-scroll" style="margin-top:16px;"><table class="tabular tabla-lanzamientos${varianteClass}">
    <thead><tr><th>Pérdida</th><th class="num">Cantidad</th></tr></thead>
    <tbody>${body}
      <tr class="fila-totales"><td><strong>Totales</strong></td><td class="num">${totalCantidad}</td></tr>
    </tbody>
  </table></div>`;
}

function openTablaDialog(title, lanzamientosRows, totalGolesEquipo, variante, perdidasRows) {
  const dialog = document.getElementById('dialog-tabla');
  document.getElementById('dialog-tabla-title').textContent = title;
  document.getElementById('dialog-tabla-content').innerHTML =
    buildLanzamientosTableHtml(lanzamientosRows, totalGolesEquipo, variante) + buildPerdidasTableHtml(perdidasRows, variante);
  const cerrarBtn = document.getElementById('dialog-tabla-cerrar');
  function handleCerrar() { dialog.close(); }
  function handleClose() {
    cerrarBtn.removeEventListener('click', handleCerrar);
    dialog.removeEventListener('close', handleClose);
  }
  cerrarBtn.addEventListener('click', handleCerrar);
  dialog.addEventListener('close', handleClose);
  dialog.showModal();
}

async function showTablaJugador(partido, jugador, equipoId) {
  const [tiposLanzamiento, tirosEquipo, tiposPerdida, perdidasEquipo] = await Promise.all([
    getLanzamientosCatalogo(),
    getAllByIndex('tiros', 'partidoId', partido.id),
    getTiposPerdidaCatalogo(),
    getAllByIndex('perdidas', 'partidoId', partido.id),
  ]);
  const tirosJugador = tirosEquipo.filter((t) => t.jugadorId === jugador.id);
  const tirosByTipo = new Map(tirosJugador.map((t) => [t.lanzamientoId, t]));
  const lanzamientosRows = tiposLanzamiento.map((tipo) => {
    const t = tirosByTipo.get(tipo.id);
    return { nombre: tipo.nombre, gol: t?.gol || 0, parado: t?.parado || 0, fuera: t?.fuera || 0 };
  });
  const totalGolesEquipo = tirosEquipo
    .filter((t) => t.equipoId === equipoId)
    .reduce((sum, t) => sum + (t.gol || 0), 0);

  const perdidasJugador = perdidasEquipo.filter((p) => p.jugadorId === jugador.id);
  const perdidasByTipo = new Map(perdidasJugador.map((p) => [p.tipoPerdidaId, p]));
  const perdidasRows = tiposPerdida.map((tipo) => ({ nombre: tipo.nombre, cantidad: perdidasByTipo.get(tipo.id)?.cantidad || 0 }));

  openTablaDialog(`${jugador.nombre} ${jugador.apellido}`, lanzamientosRows, totalGolesEquipo, undefined, perdidasRows);
}

async function showTablaEquipo(partido, equipoId, equipoNombre) {
  const [tiposLanzamiento, tiros, tiposPerdida, perdidas] = await Promise.all([
    getLanzamientosCatalogo(),
    getAllByIndex('tiros', 'partidoId', partido.id),
    getTiposPerdidaCatalogo(),
    getAllByIndex('perdidas', 'partidoId', partido.id),
  ]);
  const tirosEquipo = tiros.filter((t) => t.equipoId === equipoId);
  const byTipo = new Map();
  for (const t of tirosEquipo) {
    const acc = byTipo.get(t.lanzamientoId) || { gol: 0, parado: 0, fuera: 0 };
    acc.gol += t.gol || 0;
    acc.parado += t.parado || 0;
    acc.fuera += t.fuera || 0;
    byTipo.set(t.lanzamientoId, acc);
  }
  const lanzamientosRows = tiposLanzamiento.map((tipo) => ({ nombre: tipo.nombre, ...(byTipo.get(tipo.id) || { gol: 0, parado: 0, fuera: 0 }) }));
  const totalGolesEquipo = lanzamientosRows.reduce((sum, r) => sum + r.gol, 0);

  const perdidasEquipo = perdidas.filter((p) => p.equipoId === equipoId);
  const cantidadByTipo = new Map();
  for (const p of perdidasEquipo) cantidadByTipo.set(p.tipoPerdidaId, (cantidadByTipo.get(p.tipoPerdidaId) || 0) + (p.cantidad || 0));
  const perdidasRows = tiposPerdida.map((tipo) => ({ nombre: tipo.nombre, cantidad: cantidadByTipo.get(tipo.id) || 0 }));

  openTablaDialog(`Lanzamientos del equipo — ${equipoNombre}`, lanzamientosRows, totalGolesEquipo, 'equipo', perdidasRows);
}

// ---------- reportes ----------

async function renderReportes() {
  const view = document.getElementById('view-reportes');
  const torneoId = state.torneoActivoId;
  if (!torneoId) {
    view.innerHTML = '<div class="hint">Selecciona un torneo en la pestaña Torneos para ver sus reportes.</div>';
    return;
  }
  const [equipos, links, partidos, jugadores] = await Promise.all([
    getAll('equipos'),
    getAllByIndex('torneoEquipos', 'torneoId', torneoId),
    getAllByIndex('partidos', 'torneoId', torneoId),
    getAll('jugadores'),
  ]);
  const equiposMap = new Map(equipos.map((e) => [e.id, e]));
  const jugadoresMap = new Map(jugadores.map((j) => [j.id, j]));

  const tabla = new Map();
  for (const link of links) {
    tabla.set(link.equipoId, { equipo: equiposMap.get(link.equipoId), pj: 0, pg: 0, pe: 0, pp: 0, gf: 0, gc: 0 });
  }
  const golesPorJugador = new Map();

  for (const partido of partidos) {
    const stats = await getAllByIndex('estadisticas', 'partidoId', partido.id);
    let golesLocal = 0;
    let golesVisitante = 0;
    for (const s of stats) {
      const total = s.goles || 0;
      if (s.equipoId === partido.equipoLocalId) golesLocal += total;
      else if (s.equipoId === partido.equipoVisitanteId) golesVisitante += total;
      if (total > 0) golesPorJugador.set(s.jugadorId, (golesPorJugador.get(s.jugadorId) || 0) + total);
    }
    if (partido.estado !== 'finalizado') continue;
    const localFila = tabla.get(partido.equipoLocalId);
    const visitanteFila = tabla.get(partido.equipoVisitanteId);
    if (localFila) {
      localFila.pj++; localFila.gf += golesLocal; localFila.gc += golesVisitante;
      if (golesLocal > golesVisitante) localFila.pg++;
      else if (golesLocal === golesVisitante) localFila.pe++;
      else localFila.pp++;
    }
    if (visitanteFila) {
      visitanteFila.pj++; visitanteFila.gf += golesVisitante; visitanteFila.gc += golesLocal;
      if (golesVisitante > golesLocal) visitanteFila.pg++;
      else if (golesVisitante === golesLocal) visitanteFila.pe++;
      else visitanteFila.pp++;
    }
  }

  const filas = [...tabla.values()]
    .filter((f) => f.equipo)
    .map((f) => ({ ...f, pts: f.pg * 2 + f.pe, dif: f.gf - f.gc }))
    .sort((a, b) => b.pts - a.pts || b.dif - a.dif || b.gf - a.gf);

  const goleadores = [...golesPorJugador.entries()]
    .map(([jugadorId, goles]) => ({ jugador: jugadoresMap.get(jugadorId), goles }))
    .filter((g) => g.jugador)
    .sort((a, b) => b.goles - a.goles)
    .slice(0, 15);

  view.innerHTML = `
    <div class="card">
      <h3>Tabla de posiciones</h3>
      <div class="table-scroll">
        <table class="tabular">
          <thead><tr><th>Equipo</th><th class="num">PJ</th><th class="num">PG</th><th class="num">PE</th><th class="num">PP</th><th class="num">GF</th><th class="num">GC</th><th class="num">DIF</th><th class="num">PTS</th></tr></thead>
          <tbody>
            ${filas.length ? filas.map((f) => `
              <tr>
                <td>${escapeHtml(f.equipo.nombre)}</td>
                <td class="num">${f.pj}</td><td class="num">${f.pg}</td><td class="num">${f.pe}</td><td class="num">${f.pp}</td>
                <td class="num">${f.gf}</td><td class="num">${f.gc}</td><td class="num">${f.dif}</td><td class="num"><strong>${f.pts}</strong></td>
              </tr>`).join('') : '<tr><td colspan="9" class="empty-state">Todavía no hay partidos finalizados.</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="row-sub" style="margin-top:8px;">Puntos: victoria 2, empate 1, derrota 0. Solo se cuentan partidos marcados como "Finalizado".</div>
    </div>
    <div class="card">
      <h3>Goleadores</h3>
      <div class="table-scroll">
        <table class="tabular">
          <thead><tr><th>#</th><th>Jugador</th><th class="num">Goles</th></tr></thead>
          <tbody>
            ${goleadores.length ? goleadores.map((g, i) => `
              <tr><td>${i + 1}</td><td>${escapeHtml(g.jugador.nombre)} ${escapeHtml(g.jugador.apellido)}</td><td class="num"><strong>${g.goles}</strong></td></tr>
            `).join('') : '<tr><td colspan="3" class="empty-state">Todavía no hay goles registrados.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>`;
}

// ---------- sincronizar ----------

function exportFilename() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `handball_stats_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}.json`;
}

function logSync(message) {
  const log = document.getElementById('sync-log');
  if (!log) return;
  log.hidden = false;
  log.textContent = message;
}

function formatSummary(summary) {
  let msg = `Insertados: ${summary.inserted}\nActualizados: ${summary.updated}\nSin cambios: ${summary.skipped}`;
  if (summary.conflicts.length) msg += `\nConflictos (revisar manualmente): ${summary.conflicts.join(', ')}`;
  return msg;
}

async function handleExportDownload() {
  const payload = await buildExportPayload();
  const json = JSON.stringify(payload);
  try {
    if (!window.claude || !window.claude.use) throw new Error('No disponible en esta vista');
    const downloads = await window.claude.use('downloads');
    if (!downloads) throw new Error('No disponible en esta vista');
    const result = await downloads.save({ filename: exportFilename(), data: json });
    logSync(result.status === 'saved' ? 'Archivo guardado correctamente.' : 'Archivo entregado.');
  } catch (err) {
    logSync(`No se pudo descargar el archivo directamente (${err && (err.code || err.message) || err}). Usa "Copiar al portapapeles" y pégalo en un archivo de texto .json.`);
  }
}

async function handleExportCopy() {
  const payload = await buildExportPayload();
  const json = JSON.stringify(payload);
  try {
    await navigator.clipboard.writeText(json);
    logSync('Copiado al portapapeles. Pégalo en un archivo de texto (.json) o envíalo directamente.');
  } catch (err) {
    logSync(`No se pudo copiar automáticamente. Selecciona y copia este texto:\n\n${json}`);
  }
}

async function handleImportFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const summary = await importPayload(JSON.parse(text));
    logSync(formatSummary(summary));
    await render();
  } catch (err) {
    logSync(`Error al importar: ${err.message}`);
  }
  e.target.value = '';
}

async function handleImportText() {
  const textarea = document.getElementById('input-import-text');
  if (!textarea.value.trim()) return;
  try {
    const summary = await importPayload(JSON.parse(textarea.value));
    logSync(formatSummary(summary));
    textarea.value = '';
    await render();
  } catch (err) {
    logSync(`Error al importar: ${err.message}`);
  }
}

async function renderSync() {
  const view = document.getElementById('view-sync');
  const deviceId = getDeviceId();
  view.innerHTML = `
    <div class="card">
      <h3>Este dispositivo</h3>
      <div class="row-sub tabular">Id: ${escapeHtml(deviceId)}</div>
    </div>
    <div class="hint">No hay un servidor central: para combinar los datos de dos dispositivos, exporta aquí y comparte el archivo (o el texto copiado) para importarlo en el otro.</div>
    <div class="card" style="display:flex; flex-direction:column; gap:10px;">
      <h3>Exportar</h3>
      <button class="btn primary" id="btn-export-download">Descargar archivo .json</button>
      <button class="btn" id="btn-export-copy">Copiar al portapapeles</button>
    </div>
    <div class="card" style="display:flex; flex-direction:column; gap:10px;">
      <h3>Importar</h3>
      <label>Desde archivo
        <input type="file" id="input-import-file" accept=".json,application/json" />
      </label>
      <label>O pega el texto exportado
        <textarea id="input-import-text" rows="4" placeholder="Pega aquí el JSON copiado desde otro dispositivo"></textarea>
      </label>
      <button class="btn" id="btn-import-text">Importar texto pegado</button>
    </div>
    <div id="sync-log" class="sync-log" hidden></div>
  `;
  document.getElementById('btn-export-download').addEventListener('click', handleExportDownload);
  document.getElementById('btn-export-copy').addEventListener('click', handleExportCopy);
  document.getElementById('input-import-file').addEventListener('change', handleImportFile);
  document.getElementById('btn-import-text').addEventListener('click', handleImportText);
}

// ---------- shell / router ----------

async function updateTopbar() {
  const indicator = document.getElementById('torneo-activo-indicator');
  if (!state.torneoActivoId) { indicator.textContent = 'Sin torneo seleccionado'; return; }
  const t = await getById('torneos', state.torneoActivoId);
  indicator.innerHTML = t ? `Torneo activo: <strong>${escapeHtml(t.nombre)}</strong>` : 'Sin torneo seleccionado';
}

function fabTitleFor(tab) {
  if (tab === 'equipos' && state.convocatoriaEquipoId) return 'Agregar jugador a la convocatoria';
  if (tab === 'partidos') return 'Nuevo partido';
  if (tab === 'lanzamientos') return 'Nuevo tipo de lanzamiento';
  if (tab === 'perdidas') return 'Nuevo tipo de pérdida';
  if (tab === 'paises') return 'Nuevo país';
  if (tab === 'catalogos') return 'Nuevo elemento';
  return 'Agregar';
}

async function render() {
  document.querySelectorAll('#tabs button').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === activeTab));
  document.querySelectorAll('main .view').forEach((section) => { section.hidden = section.id !== `view-${activeTab}`; });

  const fab = document.getElementById('fab');
  fab.hidden = activeTab === 'reportes' || activeTab === 'sync' || (activeTab === 'partidos' && !!state.partidoDetailId);
  fab.title = fabTitleFor(activeTab);

  await updateTopbar();

  if (activeTab === 'torneos') await renderTorneos();
  else if (activeTab === 'equipos') await renderEquipos();
  else if (activeTab === 'jugadores') await renderJugadores();
  else if (activeTab === 'paises') await renderPaises();
  else if (activeTab === 'lanzamientos') await renderLanzamientos();
  else if (activeTab === 'perdidas') await renderPerdidas();
  else if (activeTab === 'catalogos') await renderCatalogos();
  else if (activeTab === 'partidos') await renderPartidos();
  else if (activeTab === 'reportes') await renderReportes();
  else if (activeTab === 'sync') await renderSync();
}

document.getElementById('tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tab]');
  if (!btn) return;
  activeTab = btn.dataset.tab;
  state.partidoDetailId = null;
  state.convocatoriaEquipoId = null;
  render();
});

document.getElementById('fab').addEventListener('click', () => {
  if (activeTab === 'torneos') openTorneoForm();
  else if (activeTab === 'equipos') {
    if (state.convocatoriaEquipoId) openAddJugadorToConvocatoria(state.convocatoriaEquipoId);
    else openEquipoForm();
  } else if (activeTab === 'jugadores') openJugadorForm();
  else if (activeTab === 'paises') openSimpleCatalogForm('paises', null, false, 'pais_');
  else if (activeTab === 'lanzamientos') openLanzamientoForm();
  else if (activeTab === 'perdidas') openSimpleCatalogForm('tiposPerdida', null, true, 'tperd_');
  else if (activeTab === 'catalogos') openSimpleCatalogForm(state.catalogoSubTab, null, false, 'cat_');
  else if (activeTab === 'partidos' && !state.partidoDetailId) openPartidoForm();
});

document.getElementById('toggle-text-size').addEventListener('click', toggleTextSize);

document.getElementById('lock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pinInput = document.getElementById('lock-pin');
  const errorEl = document.getElementById('lock-error');
  errorEl.hidden = true;
  try {
    await signInWithPin(pinInput.value.trim());
  } catch (err) {
    errorEl.textContent = 'Código incorrecto. Intenta de nuevo.';
    errorEl.hidden = false;
    pinInput.value = '';
    pinInput.focus();
  }
});

onAuthReady((isSignedIn) => {
  document.getElementById('lock-screen').hidden = isSignedIn;
  document.getElementById('app-root').hidden = !isSignedIn;
  if (isSignedIn) {
    initTextSize();
    render();
  }
});
