const state = {
  host: '',
  title: '',
  url: '',
  media: [],
  structured: [],
  appearance: null,
  filter: 'all',
  minSize: 100,
  selectedMediaUrls: new Set(),
  previewUrl: null,
  bundleMode: 'zip',
  lastQuickResult: null, // { title, filename, content, mime }
  lastDesign: null,      // { markdown, cssVariables, summary }
  captureLog: [],
  activities: []
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function showToast(msg) {
  const toast = $('#toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.add('hidden'), 2600);
}

function setBusy(busy, message = '') {
  const pill = $('#statusBadge');
  const bar = $('#progressBar');
  const text = $('#progressText');
  if (busy) {
    pill.textContent = 'Processando...';
    pill.classList.add('busy');
    bar.classList.remove('hidden');
    text.textContent = message || 'Trabalhando na página...';
  } else {
    pill.textContent = 'Pronto';
    pill.classList.remove('busy');
    bar.classList.add('hidden');
  }
}

function nowTime() {
  return new Date().toLocaleTimeString('pt-BR', { hour12: false });
}

function safeSlug(str, fallback = 'pagina') {
  return (str || fallback)
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || fallback;
}

function dateStamp() {
  return new Date().toISOString().slice(0, 10);
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function isRestrictedUrl(url) {
  return !url || /^(chrome|brave|edge|about|chrome-extension):/i.test(url);
}

async function injectModules(tabId, files) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files
  });
}

async function runPageFn(tabId, files, fnName) {
  await injectModules(tabId, files);
  const res = await chrome.scripting.executeScript({
    target: { tabId },
    func: (name) => window[name](),
    args: [fnName]
  });
  return res?.[0]?.result;
}

function getSizeFilteredMedia() {
  const min = state.minSize || 0;
  return state.media.filter((item) => {
    if (item.category !== 'image' || min <= 0) return true;
    const w = item.width || 0;
    const h = item.height || 0;
    if (w === 0 && h === 0) return true; // Keep unknown dimensions until verified
    return Math.max(w, h) >= min;
  });
}

function getVisibleMedia() {
  const sized = getSizeFilteredMedia();
  if (state.filter === 'all') return sized;
  return sized.filter((m) => m.category === state.filter);
}

function getSelectedOrVisibleMedia() {
  const visible = getVisibleMedia();
  if (state.selectedMediaUrls.size > 0) {
    const picked = visible.filter((m) => state.selectedMediaUrls.has(m.url));
    if (picked.length > 0) return picked;
  }
  return visible;
}

async function scanActiveTab() {
  try {
    const tab = await getActiveTab();
    if (!tab || !tab.id || isRestrictedUrl(tab.url)) {
      $('#siteHost').textContent = 'Página interna do navegador';
      $('#siteTitle').textContent = 'Abra um site http/https para capturar';
      $('#mediaList').innerHTML = '<div class="empty-state">Abra um site público (http/https) para escanear.</div>';
      return;
    }

    const data = await runPageFn(tab.id, ['modules/inspector.js'], '__scraperKingInspect');
    if (!data) return;

    applyScanData(data);
  } catch (err) {
    $('#mediaList').innerHTML = '';
    const errDiv = document.createElement('div');
    errDiv.className = 'empty-state';
    errDiv.textContent = `Não foi possível ler esta página: ${err.message}`;
    $('#mediaList').appendChild(errDiv);
  }
}

function applyScanData(data) {
  state.host = data.host;
  state.title = data.title || data.host;
  state.url = data.url;
  state.media = data.media || [];
  state.structured = data.structured || [];
  state.appearance = data.appearance || null;
  state.selectedMediaUrls.clear();
  state.previewUrl = null;

  $('#siteHost').textContent = state.host;
  $('#siteTitle').textContent = state.title;
  renderAll();
}

function renderAll() {
  renderMedia();
  renderStructured();
  renderAppearance();
  renderLogs();
}

function renderMedia() {
  const sized = getSizeFilteredMedia();
  const counts = {
    all: sized.length,
    image: sized.filter((m) => m.category === 'image').length,
    video: sized.filter((m) => m.category === 'video').length,
    audio: sized.filter((m) => m.category === 'audio').length,
    other: sized.filter((m) => m.category === 'other').length
  };

  $('#subtabMedia').textContent = `Mídias (${counts.all})`;
  const labels = {
    all: `Todos (${counts.all})`,
    image: `Imagem (${counts.image})`,
    video: `Vídeo (${counts.video})`,
    audio: `Áudio (${counts.audio})`,
    other: `Outro (${counts.other})`
  };

  $$('#filterPills .pill').forEach((btn) => {
    const f = btn.dataset.filter;
    btn.textContent = labels[f];
    btn.classList.toggle('active', f === state.filter);
  });

  const filtered = getVisibleMedia();
  const batchTarget = getSelectedOrVisibleMedia();
  $('#batchMediaLabel').textContent =
    state.selectedMediaUrls.size > 0
      ? `${batchTarget.length} selecionadas`
      : `${batchTarget.length} filtradas`;

  const list = $('#mediaList');
  list.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Nenhuma mídia neste filtro. Tente reduzir o tamanho mínimo ou usar "Acordar Lazy".';
    list.appendChild(empty);
    return;
  }

  filtered.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'media-item' + (state.previewUrl === item.url ? ' selected' : '');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'media-check';
    cb.checked = state.selectedMediaUrls.has(item.url);
    cb.addEventListener('click', (e) => {
      e.stopPropagation();
      if (cb.checked) state.selectedMediaUrls.add(item.url);
      else state.selectedMediaUrls.delete(item.url);
      renderMedia();
    });

    const meta = document.createElement('div');
    meta.className = 'media-meta';

    const dims = item.width && item.height ? ` • ${item.width}×${item.height}` : '';
    const ext = item.ext ? ` • ${item.ext.toUpperCase()}` : '';
    const tag = document.createElement('div');
    tag.className = 'media-tag';
    tag.textContent = `${item.category.toUpperCase()} • ${item.source}${dims}${ext}`;

    const urlEl = document.createElement('div');
    urlEl.className = 'media-url';
    urlEl.textContent = item.alt ? `${item.alt} (${item.url})` : item.url;
    urlEl.title = item.url;

    meta.appendChild(tag);
    meta.appendChild(urlEl);

    const btn = document.createElement('button');
    btn.className = 'btn-capture-sm';
    btn.textContent = 'Baixar';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      downloadSingleMedia(item);
    });

    row.addEventListener('mouseenter', () => previewItem(item));
    row.addEventListener('click', () => {
      state.previewUrl = item.url;
      previewItem(item);
      $$('.media-item').forEach((el) => el.classList.remove('selected'));
      row.classList.add('selected');
    });

    row.appendChild(cb);
    row.appendChild(meta);
    row.appendChild(btn);
    list.appendChild(row);
  });

  if (!state.previewUrl && filtered[0]) {
    previewItem(filtered[0]);
  }
}

function previewItem(item) {
  const dims = item.width && item.height ? ` (${item.width}×${item.height})` : '';
  $('#previewType').textContent = `${item.category.toUpperCase()}${dims}`;
  const stage = $('#previewStage');
  stage.innerHTML = '';

  if (item.category === 'image') {
    const img = document.createElement('img');
    img.src = item.url;
    img.alt = 'Preview';
    img.onerror = () => {
      stage.innerHTML = '<span class="preview-empty">Preview bloqueado pelo site (o download em lote ainda funciona).</span>';
    };
    stage.appendChild(img);
  } else if (item.category === 'video') {
    const vid = document.createElement('video');
    vid.src = item.url;
    vid.controls = true;
    vid.muted = true;
    stage.appendChild(vid);
  } else if (item.category === 'audio') {
    const aud = document.createElement('audio');
    aud.src = item.url;
    aud.controls = true;
    stage.appendChild(aud);
  } else {
    const span = document.createElement('span');
    span.className = 'preview-empty';
    span.textContent = item.url.slice(0, 80);
    stage.appendChild(span);
  }
}

function renderStructured() {
  $('#subtabData').textContent = `Dados (${state.structured.length})`;
  const list = $('#dataList');
  list.innerHTML = '';

  if (state.structured.length === 0) {
    list.innerHTML = '<div class="empty-state">Nenhum dado estruturado (JSON-LD/OG) encontrado.</div>';
    return;
  }

  state.structured.forEach((d) => {
    const card = document.createElement('div');
    card.className = 'data-item';

    const head = document.createElement('div');
    head.className = 'data-item-head';

    const titleSpan = document.createElement('span');
    titleSpan.className = 'data-item-title';
    titleSpan.textContent = d.title;

    const btn = document.createElement('button');
    btn.className = 'btn-capture-sm';
    btn.textContent = 'Copiar';
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(d.preview);
      addActivity(`Dados copiados: ${d.title}`);
      showToast('Copiado para a área de transferência');
    });

    head.appendChild(titleSpan);
    head.appendChild(btn);

    const pre = document.createElement('div');
    pre.className = 'data-item-pre';
    pre.textContent = d.preview;

    card.appendChild(head);
    card.appendChild(pre);
    list.appendChild(card);
  });
}

function renderAppearance() {
  const ap = state.appearance;
  const colorsGrid = $('#colorsGrid');
  const fontsList = $('#fontsList');
  const layoutStats = $('#layoutStats');

  if (!ap) return;

  colorsGrid.innerHTML = '';
  ap.colors.forEach((c) => {
    const sw = document.createElement('div');
    sw.className = 'color-swatch';
    sw.title = 'Clique para copiar HEX';

    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.background = c.hex;

    const hexEl = document.createElement('span');
    hexEl.className = 'color-hex';
    hexEl.textContent = c.hex;

    sw.appendChild(dot);
    sw.appendChild(hexEl);
    sw.addEventListener('click', async () => {
      await navigator.clipboard.writeText(c.hex);
      showToast(`Cor ${c.hex} copiada`);
    });
    colorsGrid.appendChild(sw);
  });

  fontsList.innerHTML = '';
  ap.fonts.forEach((f) => {
    const row = document.createElement('div');
    row.className = 'stat-row';
    const nameEl = document.createElement('span');
    nameEl.textContent = f.family;
    const countEl = document.createElement('span');
    countEl.className = 'stat-val';
    countEl.textContent = `${f.count} usos`;
    row.appendChild(nameEl);
    row.appendChild(countEl);
    fontsList.appendChild(row);
  });

  layoutStats.innerHTML = '';
  const metrics = [
    ['Viewport', ap.viewport],
    ['Altura da Página', ap.docHeight],
    ['Fonte Base', ap.bodyFontSize],
    ['Fundo Base', ap.bodyBg],
    ['Elementos DOM', String(ap.totalElements)]
  ];
  metrics.forEach(([label, val]) => {
    const row = document.createElement('div');
    row.className = 'stat-row';
    const l = document.createElement('span');
    l.textContent = label;
    const v = document.createElement('span');
    v.className = 'stat-val';
    v.textContent = val;
    row.appendChild(l);
    row.appendChild(v);
    layoutStats.appendChild(row);
  });
}

function renderLogs() {
  const logEl = $('#captureLogList');
  logEl.innerHTML = '';
  if (state.captureLog.length === 0) {
    logEl.innerHTML = '<div class="empty-state small">Nenhuma captura ainda.</div>';
  } else {
    state.captureLog.forEach((entry) => {
      const div = document.createElement('div');
      div.className = 'log-entry';

      const top = document.createElement('div');
      top.className = 'log-entry-top';
      const st = document.createElement('span');
      st.className = 'log-status';
      st.textContent = entry.title;
      const tm = document.createElement('span');
      tm.className = 'log-time';
      tm.textContent = entry.time;
      top.appendChild(st);
      top.appendChild(tm);

      const det = document.createElement('div');
      det.className = 'log-detail';
      det.textContent = entry.detail;

      div.appendChild(top);
      div.appendChild(det);

      if (entry.downloadId) {
        const btn = document.createElement('button');
        btn.className = 'log-link';
        btn.textContent = 'Mostrar na pasta';
        btn.addEventListener('click', () => chrome.downloads.show(entry.downloadId));
        div.appendChild(btn);
      }
      logEl.appendChild(div);
    });
  }

  $('#activityCount').textContent = state.activities.length;
  const actEl = $('#activitiesList');
  actEl.innerHTML = '';
  if (state.activities.length === 0) {
    actEl.innerHTML = '<div class="empty-state">Sem atividades registradas.</div>';
  } else {
    state.activities.forEach((a) => {
      const div = document.createElement('div');
      div.className = 'log-entry';
      const top = document.createElement('div');
      top.className = 'log-entry-top';
      const st = document.createElement('span');
      st.className = 'log-status';
      st.textContent = a.label;
      const tm = document.createElement('span');
      tm.className = 'log-time';
      tm.textContent = a.time;
      top.appendChild(st);
      top.appendChild(tm);
      div.appendChild(top);
      actEl.appendChild(div);
    });
  }
}

function addCaptureLog(title, detail, downloadId = null) {
  state.captureLog.unshift({ title, detail, time: nowTime(), downloadId });
  state.captureLog = state.captureLog.slice(0, 30);
  chrome.storage.local.set({ captureLog: state.captureLog });
  addActivity(`${title}: ${detail.slice(0, 54)}`);
  renderLogs();
}

function addActivity(label) {
  state.activities.unshift({ label, time: nowTime() });
  state.activities = state.activities.slice(0, 50);
  chrome.storage.local.set({ activities: state.activities });
  renderLogs();
}

function downloadBlob(filename, blob, logTitle = 'Arquivo salvo') {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false }, (downloadId) => {
      addCaptureLog(logTitle, filename, downloadId || null);
      setTimeout(() => URL.revokeObjectURL(url), 8000);
      resolve(downloadId);
    });
  });
}

function downloadBlobText(filename, content, mime = 'text/plain;charset=utf-8', logTitle = 'Arquivo salvo') {
  return downloadBlob(filename, new Blob([content], { type: mime }), logTitle);
}

function showQuickResult(title, filename, content, mime) {
  state.lastQuickResult = { title, filename, content, mime };
  $('#quickResultTitle').textContent = title;
  $('#quickResultPreview').textContent = content.slice(0, 4500);
  $('#quickResultCard').classList.remove('hidden');
}

function buildMediaFilename(item, index, folder = '') {
  const ext = (item.ext || 'jpg').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'jpg';
  const baseSlug = safeSlug(item.alt || item.source || 'midia', 'midia').slice(0, 28);
  const dims = item.width && item.height ? `-${item.width}x${item.height}` : '';
  const num = String(index + 1).padStart(3, '0');
  const name = `${num}-${baseSlug}${dims}.${ext}`;
  return folder ? `${folder}/${name}` : name;
}

async function fetchResourcesViaBg(items) {
  if (!items.length) return [];
  const res = await chrome.runtime.sendMessage({ type: 'FETCH_RESOURCES_BATCH', items });
  return res?.ok ? res.results : [];
}

async function buildSingleFileHtml(tabId, onProgress) {
  onProgress?.('Preparando DOM e removendo scripts...');
  const prep = await runPageFn(tabId, ['modules/singlefile.js'], '__scraperKingPrepareSingleFile');
  if (!prep || !prep.htmlTemplate) {
    throw new Error('Falha ao serializar a página.');
  }

  let html = prep.htmlTemplate;

  // 1. Fetch external CSS files
  if (prep.cssTasks.length > 0) {
    onProgress?.(`Baixando ${prep.cssTasks.length} folhas de estilo...`);
    const cssResults = await fetchResourcesViaBg(prep.cssTasks.map((t) => ({ url: t.url, asText: true })));
    const extraCssBins = [];

    prep.cssTasks.forEach((task, idx) => {
      const r = cssResults[idx];
      if (!r?.ok || !r.text) {
        html = html.split(task.token).join(`/* CSS indisponível: ${task.url} */`);
        return;
      }
      const baseCssUrl = r.finalUrl || task.url;
      const rewrittenCss = r.text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, q, rawRef) => {
        const ref = (rawRef || '').trim();
        if (!ref || ref.startsWith('data:') || ref.startsWith('#')) return full;
        try {
          const abs = new URL(ref, baseCssUrl).href;
          if (!/^https?:\/\//i.test(abs)) return full;
          let existing = extraCssBins.find((b) => b.url === abs);
          if (!existing) {
            if (extraCssBins.length >= 60) return `url("${abs}")`;
            existing = { token: `__SK_CSSBIN_${extraCssBins.length}__`, url: abs };
            extraCssBins.push(existing);
          }
          return `url("${existing.token}")`;
        } catch (_) {
          return full;
        }
      });
      html = html.split(task.token).join(rewrittenCss);
    });

    if (extraCssBins.length > 0) {
      onProgress?.(`Embutindo ${extraCssBins.length} fontes/imagens do CSS...`);
      const cssBinResults = await fetchResourcesViaBg(extraCssBins.map((b) => ({ url: b.url, asText: false })));
      extraCssBins.forEach((b, idx) => {
        const r = cssBinResults[idx];
        html = html.split(b.token).join(r?.ok && r.dataUrl ? r.dataUrl : b.url);
      });
    }
  }

  // 2. Fetch binary assets (images/icons)
  if (prep.binTasks.length > 0) {
    onProgress?.(`Embutindo ${prep.binTasks.length} imagens na página...`);
    const binResults = await fetchResourcesViaBg(prep.binTasks.map((t) => ({ url: t.url, asText: false })));
    prep.binTasks.forEach((task, idx) => {
      const r = binResults[idx];
      html = html.split(task.token).join(r?.ok && r.dataUrl ? r.dataUrl : task.url);
    });
  }

  return html;
}

async function generateMarkdown(tabId) {
  const res = await runPageFn(tabId, ['modules/clipper-md.js'], '__scraperKingClipMarkdown');
  if (!res?.markdown) throw new Error('Nenhum conteúdo extraído.');
  return res;
}

async function generateDesignMd(tabId) {
  const res = await runPageFn(tabId, ['modules/design-md.js'], '__scraperKingExtractDesign');
  if (!res?.markdown) throw new Error('Falha ao extrair estilos.');
  state.lastDesign = res;
  $('#designTabPreview').textContent = res.markdown;
  return res;
}

async function downloadSingleMedia(item) {
  try {
    const filename = buildMediaFilename(item, 0, `scraperking-${safeSlug(state.host)}`);
    const downloadId = await chrome.downloads.download({
      url: item.url,
      filename,
      conflictAction: 'uniquify',
      saveAs: false
    });
    addCaptureLog('Mídia baixada', filename, downloadId);
    showToast('Download iniciado!');
  } catch (err) {
    showToast('Erro ao baixar: ' + err.message);
  }
}

async function downloadFilteredMediaBatch() {
  const targets = getSelectedOrVisibleMedia().filter((m) => m.url.startsWith('http') || m.url.startsWith('data:'));
  if (targets.length === 0) {
    showToast('Nenhuma mídia encontrada neste filtro.');
    return;
  }

  setBusy(true, `Baixando ${targets.length} mídias em lote...`);
  try {
    const folder = `scraperking-${safeSlug(state.host)}-${dateStamp()}`;
    const items = targets.slice(0, 120).map((m, idx) => ({
      url: m.url,
      filename: buildMediaFilename(m, idx, folder)
    }));
    const res = await chrome.runtime.sendMessage({ type: 'DOWNLOAD_BATCH', items });
    addCaptureLog('Mídias em lote', `${res?.started || 0} arquivos enviados para Downloads/${folder}`);
    showToast(`${res?.started || 0} mídias enviadas para download!`);
  } finally {
    setBusy(false);
  }
}

async function downloadFilteredMediaZip() {
  const targets = getSelectedOrVisibleMedia().slice(0, 120);
  if (targets.length === 0) {
    showToast('Nenhuma mídia encontrada neste filtro.');
    return;
  }
  setBusy(true, `Empacotando ${targets.length} mídias em ZIP...`);
  try {
    const zip = new window.MiniZip();
    const remoteItems = targets.filter((t) => t.url.startsWith('http'));
    const fetched = await fetchResourcesViaBg(remoteItems.map((t) => ({ url: t.url, asText: false })));
    const remoteMap = new Map();
    remoteItems.forEach((t, i) => remoteMap.set(t.url, fetched[i]));

    let added = 0;
    targets.forEach((item, idx) => {
      const name = buildMediaFilename(item, idx, 'midias');
      if (item.url.startsWith('data:')) {
        if (zip.addDataUrl(name, item.url)) added++;
      } else {
        const res = remoteMap.get(item.url);
        if (res?.ok && res.base64) {
          if (zip.addBase64(name, res.base64)) added++;
        }
      }
    });

    if (added === 0) {
      showToast('Nenhuma mídia pôde ser baixada.');
      return;
    }

    const zipName = `midias-${safeSlug(state.host)}-${dateStamp()}.zip`;
    await downloadBlob(zipName, zip.generateBlob(), `ZIP de mídias (${added})`);
    showToast(`ZIP salvo com ${added} mídias!`);
  } finally {
    setBusy(false);
  }
}

// Event Listeners: Tabs & Modes
$$('.main-tab').forEach((tabBtn) => {
  tabBtn.addEventListener('click', () => {
    $$('.main-tab').forEach((b) => b.classList.remove('active'));
    $$('.tab-panel').forEach((p) => p.classList.remove('active'));
    tabBtn.classList.add('active');
    $(`#tab-${tabBtn.dataset.tab}`).classList.add('active');
  });
});

$$('.sub-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.sub-tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const isMedia = btn.dataset.subtab === 'media';
    $('#mediaList').classList.toggle('hidden', !isMedia);
    $('#mediaToolbar').classList.toggle('hidden', !isMedia);
    $('#filterPills').classList.toggle('hidden', !isMedia);
    $('#dataList').classList.toggle('hidden', isMedia);
  });
});

$$('.mode-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.mode-pill').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.bundleMode = btn.dataset.bundlemode;
  });
});

$$('#filterPills .pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.filter = btn.dataset.filter;
    renderMedia();
  });
});

$('#sizeFilter').addEventListener('change', (e) => {
  state.minSize = Number(e.target.value) || 0;
  renderMedia();
});

$('#btnToggleSelectAll').addEventListener('click', () => {
  const visible = getVisibleMedia();
  const allSelected = visible.length > 0 && visible.every((m) => state.selectedMediaUrls.has(m.url));
  if (allSelected) {
    visible.forEach((m) => state.selectedMediaUrls.delete(m.url));
  } else {
    visible.forEach((m) => state.selectedMediaUrls.add(m.url));
  }
  renderMedia();
});

$('#btnRefresh').addEventListener('click', scanActiveTab);
$('#btnRescan').addEventListener('click', scanActiveTab);

$('#btnWakeLazy').addEventListener('click', async () => {
  const tab = await getActiveTab();
  if (!tab?.id || isRestrictedUrl(tab.url)) return;
  setBusy(true, 'Rolando página para carregar imagens ocultas...');
  try {
    await injectModules(tab.id, ['modules/inspector.js', 'modules/media-batch.js']);
    const res = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.__scraperKingWakeLazyMedia()
    });
    const data = res?.[0]?.result;
    if (data) applyScanData(data);
    showToast(`Varredura completa: ${state.media.length} mídias detectadas!`);
  } catch (err) {
    showToast('Erro ao acordar imagens: ' + err.message);
  } finally {
    setBusy(false);
  }
});

$('#btnClearItems').addEventListener('click', () => {
  state.media = [];
  state.structured = [];
  state.selectedMediaUrls.clear();
  state.previewUrl = null;
  renderMedia();
  renderStructured();
});

$('#btnClearLog').addEventListener('click', () => {
  state.captureLog = [];
  chrome.storage.local.set({ captureLog: [] });
  renderLogs();
});

$('#btnClearActivities').addEventListener('click', () => {
  state.activities = [];
  chrome.storage.local.set({ activities: [] });
  renderLogs();
});

// Quick Result Actions
$('#btnCopyQuick').addEventListener('click', async () => {
  if (!state.lastQuickResult) return;
  await navigator.clipboard.writeText(state.lastQuickResult.content);
  showToast('Conteúdo copiado!');
});

$('#btnDownloadQuick').addEventListener('click', async () => {
  if (!state.lastQuickResult) return;
  const r = state.lastQuickResult;
  await downloadBlobText(r.filename, r.content, r.mime, r.title);
  showToast(`Arquivo ${r.filename} salvo!`);
});

$('#btnCloseQuick').addEventListener('click', () => {
  $('#quickResultCard').classList.add('hidden');
});

// Individual Action 1: Markdown (.md)
$('#btnClipMarkdown').addEventListener('click', async () => {
  const tab = await getActiveTab();
  if (!tab?.id || isRestrictedUrl(tab.url)) return;
  setBusy(true, 'Extraindo texto limpo em Markdown...');
  try {
    const res = await generateMarkdown(tab.id);
    const filename = `${safeSlug(state.host)}-${dateStamp()}.md`;
    await navigator.clipboard.writeText(res.markdown).catch(() => {});
    showQuickResult(
      `Markdown pronto (${res.wordCount} palavras • ~${res.readingMinutes} min)`,
      filename,
      res.markdown,
      'text/markdown;charset=utf-8'
    );
    await downloadBlobText(filename, res.markdown, 'text/markdown;charset=utf-8', 'Markdown .md salvo');
    showToast('Markdown (.md) copiado e salvo!');
  } catch (err) {
    showToast('Erro no Markdown: ' + err.message);
  } finally {
    setBusy(false);
  }
});

// Individual Action 2: DESIGN.md
async function handleDesignExtraction(autoDownload = true) {
  const tab = await getActiveTab();
  if (!tab?.id || isRestrictedUrl(tab.url)) return;
  setBusy(true, 'Analisando paleta, fontes e tokens CSS...');
  try {
    const res = await generateDesignMd(tab.id);
    const filename = `DESIGN-${safeSlug(state.host)}.md`;
    showQuickResult(
      `DESIGN.md (${res.summary.theme} • ${res.summary.primaryFont})`,
      filename,
      res.markdown,
      'text/markdown;charset=utf-8'
    );
    if (autoDownload) {
      await downloadBlobText(filename, res.markdown, 'text/markdown;charset=utf-8', 'DESIGN.md salvo');
      showToast('DESIGN.md em PT-BR gerado e salvo!');
    } else {
      showToast('DESIGN.md atualizado na aba Design & CSS!');
    }
  } catch (err) {
    showToast('Erro no DESIGN.md: ' + err.message);
  } finally {
    setBusy(false);
  }
}

$('#btnDesignMd').addEventListener('click', () => handleDesignExtraction(true));
$('#btnRefreshDesign').addEventListener('click', () => handleDesignExtraction(false));

$('#btnCopyCssVars').addEventListener('click', async () => {
  if (!state.lastDesign) await handleDesignExtraction(false);
  if (!state.lastDesign?.cssVariables) return;
  await navigator.clipboard.writeText(state.lastDesign.cssVariables);
  showToast('Variáveis CSS :root copiadas!');
});

$('#btnCopyDesignTab').addEventListener('click', async () => {
  if (!state.lastDesign) await handleDesignExtraction(false);
  if (!state.lastDesign?.markdown) return;
  await navigator.clipboard.writeText(state.lastDesign.markdown);
  showToast('DESIGN.md copiado!');
});

$('#btnDownloadDesignTab').addEventListener('click', async () => {
  if (!state.lastDesign) await handleDesignExtraction(false);
  if (!state.lastDesign?.markdown) return;
  const filename = `DESIGN-${safeSlug(state.host)}.md`;
  await downloadBlobText(filename, state.lastDesign.markdown, 'text/markdown;charset=utf-8', 'DESIGN.md salvo');
  showToast('DESIGN.md salvo!');
});

// Individual Action 3: SingleFile Clone HTML
$('#btnSingleFile').addEventListener('click', async () => {
  const tab = await getActiveTab();
  if (!tab?.id || isRestrictedUrl(tab.url)) return;
  setBusy(true, 'Clonando HTML completo (SingleFile)...');
  try {
    const html = await buildSingleFileHtml(tab.id, (msg) => setBusy(true, msg));
    const filename = `clone-${safeSlug(state.host)}-${dateStamp()}.html`;
    await downloadBlobText(filename, html, 'text/html;charset=utf-8', 'HTML SingleFile clonado');
    showToast('HTML autocontido (SingleFile) salvo!');
  } catch (err) {
    showToast('Erro ao clonar HTML: ' + err.message);
  } finally {
    setBusy(false);
  }
});

// Individual Action 4: Batch Media
$('#btnBatchMedia').addEventListener('click', downloadFilteredMediaBatch);
$('#btnDownloadZipMedia').addEventListener('click', downloadFilteredMediaZip);

// Individual Action 5: Pick Area
$('#btnPickArea').addEventListener('click', async () => {
  const tab = await getActiveTab();
  if (!tab?.id || isRestrictedUrl(tab.url)) return;
  await injectModules(tab.id, ['modules/inspector.js']);
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => window.__scraperKingStartPicker()
  });
  showToast('Passe o mouse na página e clique na área desejada');
});

// Individual Action 6: Snapshot JSON
$('#btnCapturePage').addEventListener('click', async () => {
  const report = {
    capturedAt: new Date().toISOString(),
    url: state.url,
    host: state.host,
    title: state.title,
    appearance: state.appearance,
    structured: state.structured,
    mediaCount: state.media.length,
    media: state.media
  };
  const filename = `snapshot-${safeSlug(state.host)}-${dateStamp()}.json`;
  await downloadBlobText(filename, JSON.stringify(report, null, 2), 'application/json', 'Snapshot JSON salvo');
  showToast('Snapshot JSON da página salvo!');
});

// 1-CLICK CAPTURE ALL
$('#btnCaptureAll').addEventListener('click', async () => {
  const tab = await getActiveTab();
  if (!tab?.id || isRestrictedUrl(tab.url)) return;

  const slug = safeSlug(state.host);
  const stamp = dateStamp();
  setBusy(true, 'Iniciando Captura Completa (1/4)...');

  try {
    // 1. Markdown
    setBusy(true, '1/4 Extraindo texto limpo (.md)...');
    const mdRes = await generateMarkdown(tab.id).catch(() => null);

    // 2. DESIGN.md
    setBusy(true, '2/4 Gerando DESIGN.md em PT-BR...');
    const designRes = await generateDesignMd(tab.id).catch(() => null);

    // 3. SingleFile HTML
    setBusy(true, '3/4 Clonando HTML autocontido...');
    const singleHtml = await buildSingleFileHtml(tab.id, (msg) => setBusy(true, `3/4 ${msg}`)).catch(() => null);

    // 4. Filtered Media
    const mediaTargets = getSelectedOrVisibleMedia().slice(0, 80);
    setBusy(true, `4/4 Coletando ${mediaTargets.length} mídias...`);

    const snapshotJson = JSON.stringify(
      {
        capturedAt: new Date().toISOString(),
        url: state.url,
        host: state.host,
        title: state.title,
        wordCount: mdRes?.wordCount || 0,
        appearance: state.appearance,
        structured: state.structured,
        mediaCount: mediaTargets.length,
        media: mediaTargets
      },
      null,
      2
    );

    if (state.bundleMode === 'zip') {
      const zip = new window.MiniZip();
      if (mdRes?.markdown) zip.addText('conteudo.md', mdRes.markdown);
      if (designRes?.markdown) zip.addText('DESIGN.md', designRes.markdown);
      if (singleHtml) zip.addText('pagina.html', singleHtml);
      zip.addText('snapshot.json', snapshotJson);

      const remoteMedia = mediaTargets.filter((m) => m.url.startsWith('http'));
      const fetched = await fetchResourcesViaBg(remoteMedia.map((m) => ({ url: m.url, asText: false })));
      const remoteMap = new Map();
      remoteMedia.forEach((m, i) => remoteMap.set(m.url, fetched[i]));

      let mediaAdded = 0;
      mediaTargets.forEach((item, idx) => {
        const path = buildMediaFilename(item, idx, 'midias');
        if (item.url.startsWith('data:')) {
          if (zip.addDataUrl(path, item.url)) mediaAdded++;
        } else {
          const r = remoteMap.get(item.url);
          if (r?.ok && r.base64 && zip.addBase64(path, r.base64)) mediaAdded++;
        }
      });

      const zipName = `scraperking-${slug}-${stamp}.zip`;
      await downloadBlob(zipName, zip.generateBlob(), `Capturar Tudo (.zip • ${mediaAdded} mídias)`);
      showToast(`Pacote completo salvo (${zipName})!`);
    } else {
      const folder = `scraperking-${slug}-${stamp}`;
      if (mdRes?.markdown) {
        await downloadBlobText(`${folder}/conteudo.md`, mdRes.markdown, 'text/markdown;charset=utf-8', 'Tudo: conteudo.md');
      }
      if (designRes?.markdown) {
        await downloadBlobText(`${folder}/DESIGN.md`, designRes.markdown, 'text/markdown;charset=utf-8', 'Tudo: DESIGN.md');
      }
      if (singleHtml) {
        await downloadBlobText(`${folder}/pagina.html`, singleHtml, 'text/html;charset=utf-8', 'Tudo: pagina.html');
      }
      await downloadBlobText(`${folder}/snapshot.json`, snapshotJson, 'application/json', 'Tudo: snapshot.json');

      const batchItems = mediaTargets
        .filter((m) => m.url.startsWith('http') || m.url.startsWith('data:'))
        .map((m, idx) => ({
          url: m.url,
          filename: buildMediaFilename(m, idx, `${folder}/midias`)
        }));
      if (batchItems.length > 0) {
        await chrome.runtime.sendMessage({ type: 'DOWNLOAD_BATCH', items: batchItems });
      }
      addCaptureLog('Capturar Tudo (soltos)', `Pasta Downloads/${folder} (${batchItems.length} mídias)`);
      showToast(`Captura completa salva em Downloads/${folder}!`);
    }
  } catch (err) {
    showToast('Erro no Capturar Tudo: ' + err.message);
  } finally {
    setBusy(false);
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'AREA_SELECTED' && msg.payload) {
    const p = msg.payload;
    if (p.images?.length) {
      p.images.forEach((url) => {
        if (!state.media.some((m) => m.url === url)) {
          state.media.unshift({ url, category: 'image', source: 'ÁREA', width: 0, height: 0, ext: 'jpg' });
        }
      });
      renderMedia();
    }
    showQuickResult(
      `Área demarcada (<${p.tag}>)`,
      `area-${safeSlug(state.host)}.html`,
      p.html || p.text || '',
      'text/html;charset=utf-8'
    );
    addCaptureLog(`Área demarcada (<${p.tag}>)`, p.text ? p.text.slice(0, 120) : `${p.images?.length || 0} imagens`);
    showToast(`Área <${p.tag}> capturada!`);
  }
});

chrome.tabs.onActivated.addListener(scanActiveTab);
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.active) {
    scanActiveTab();
  }
});

// Init
chrome.storage.local.get(['captureLog', 'activities'], (saved) => {
  if (Array.isArray(saved.captureLog)) state.captureLog = saved.captureLog;
  if (Array.isArray(saved.activities)) state.activities = saved.activities;
  renderLogs();
  scanActiveTab();
});
