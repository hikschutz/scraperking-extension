chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

const MAX_ASSET_BYTES = 12 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 12000;

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSingleResource(url, asText = false) {
  if (!url || typeof url !== 'string') {
    return { ok: false, url, error: 'URL vazia' };
  }
  if (url.startsWith('data:')) {
    return { ok: true, url, dataUrl: url, contentType: url.slice(5, url.indexOf(';')) || 'application/octet-stream' };
  }

  let response;
  try {
    response = await fetchWithTimeout(url, { credentials: 'include', redirect: 'follow' });
    if (!response.ok) {
      response = await fetchWithTimeout(url, { credentials: 'omit', redirect: 'follow' });
    }
  } catch (err) {
    try {
      response = await fetchWithTimeout(url, { credentials: 'omit', redirect: 'follow' });
    } catch (err2) {
      return { ok: false, url, error: err2.message || err.message || 'Falha de rede' };
    }
  }

  if (!response || !response.ok) {
    return { ok: false, url, error: `HTTP ${response ? response.status : 0}` };
  }

  const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();

  try {
    if (asText) {
      const text = await response.text();
      if (text.length > MAX_ASSET_BYTES) {
        return { ok: false, url, error: 'Arquivo CSS muito grande' };
      }
      return { ok: true, url, text, contentType: contentType || 'text/css', finalUrl: response.url || url };
    }

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > MAX_ASSET_BYTES) {
      return { ok: false, url, error: 'Arquivo acima de 12 MB' };
    }
    const mime = contentType || inferMimeFromUrl(url);
    const base64 = arrayBufferToBase64(buffer);
    return {
      ok: true,
      url,
      mime,
      size: buffer.byteLength,
      base64,
      dataUrl: `data:${mime};base64,${base64}`
    };
  } catch (err) {
    return { ok: false, url, error: err.message || 'Erro ao ler corpo' };
  }
}

function inferMimeFromUrl(url) {
  const clean = (url || '').split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.gif')) return 'image/gif';
  if (clean.endsWith('.svg')) return 'image/svg+xml';
  if (clean.endsWith('.avif')) return 'image/avif';
  if (clean.endsWith('.ico')) return 'image/x-icon';
  if (clean.endsWith('.woff2')) return 'font/woff2';
  if (clean.endsWith('.woff')) return 'font/woff';
  if (clean.endsWith('.ttf')) return 'font/ttf';
  if (clean.endsWith('.otf')) return 'font/otf';
  if (clean.endsWith('.css')) return 'text/css';
  return 'application/octet-stream';
}

async function runPool(items, worker, concurrency = 6) {
  const results = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

async function downloadBatch(items) {
  const ids = [];
  const errors = [];
  for (const item of items) {
    try {
      const id = await chrome.downloads.download({
        url: item.url,
        filename: item.filename || undefined,
        conflictAction: 'uniquify',
        saveAs: false
      });
      ids.push(id);
    } catch (err) {
      errors.push({ url: item.url, error: err.message || 'Erro no download' });
    }
    await new Promise((r) => setTimeout(r, 70));
  }
  return { ok: true, started: ids.length, ids, errors };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'AREA_SELECTED') {
    chrome.runtime.sendMessage(message).catch(() => {});
    return false;
  }

  if (message?.type === 'FETCH_RESOURCES_BATCH') {
    const items = Array.isArray(message.items) ? message.items : [];
    runPool(items, (it) => fetchSingleResource(it.url, Boolean(it.asText)), 6)
      .then((results) => sendResponse({ ok: true, results }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === 'DOWNLOAD_BATCH') {
    const items = Array.isArray(message.items) ? message.items : [];
    downloadBatch(items)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  return false;
});
