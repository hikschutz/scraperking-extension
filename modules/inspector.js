(() => {
  if (window.__scraperKingInspectorLoaded) return;
  window.__scraperKingInspectorLoaded = true;

  function rgbToHex(rgb) {
    if (!rgb || rgb === 'transparent' || rgb === 'rgba(0, 0, 0, 0)') return null;
    const match = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    if (!match) return null;
    const [, r, g, b] = match.map(Number);
    return (
      '#' +
      [r, g, b]
        .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
    );
  }

  function toAbsUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'about:blank' || trimmed.startsWith('javascript:')) return '';
    if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;
    try {
      return new URL(trimmed, location.href).href;
    } catch (_) {
      return '';
    }
  }

  function isValidUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return (
      url.startsWith('http://') ||
      url.startsWith('https://') ||
      url.startsWith('data:image/') ||
      url.startsWith('blob:')
    );
  }

  function inferExt(url, category) {
    if (!url) return 'bin';
    if (url.startsWith('data:image/svg+xml')) return 'svg';
    const dataMatch = url.match(/^data:image\/([a-z0-9+.-]+);/i);
    if (dataMatch) return dataMatch[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    const clean = url.split('?')[0].split('#')[0].toLowerCase();
    const extMatch = clean.match(/\.([a-z0-9]{2,5})$/);
    if (extMatch) return extMatch[1];
    if (category === 'image') return 'jpg';
    if (category === 'video') return 'mp4';
    if (category === 'audio') return 'mp3';
    return 'bin';
  }

  function classifyUrl(url, hint = '') {
    const lower = (url || '').split('?')[0].toLowerCase();
    if (hint === 'video' || /\.(mp4|webm|mov|m3u8|mkv|avi)$/i.test(lower)) return 'video';
    if (hint === 'audio' || /\.(mp3|wav|ogg|aac|flac|m4a)$/i.test(lower)) return 'audio';
    if (
      hint === 'image' ||
      lower.startsWith('data:image/') ||
      /\.(png|jpe?g|webp|gif|svg|avif|ico|bmp)$/i.test(lower)
    ) {
      return 'image';
    }
    return 'other';
  }

  function pickBestSrcset(srcset) {
    if (!srcset || typeof srcset !== 'string') return null;
    const candidates = srcset
      .split(',')
      .map((entry) => {
        const parts = entry.trim().split(/\s+/);
        const url = toAbsUrl(parts[0]);
        if (!url) return null;
        let score = 1;
        const desc = parts[1] || '';
        if (desc.endsWith('w')) score = parseInt(desc, 10) || 1;
        else if (desc.endsWith('x')) score = (parseFloat(desc) || 1) * 1000;
        return { url, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);
    return candidates[0]?.url || null;
  }

  function serializeSvg(svgEl) {
    try {
      const rect = svgEl.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) return null;
      const clone = svgEl.cloneNode(true);
      if (!clone.getAttribute('xmlns')) {
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      }
      if (!clone.getAttribute('width')) clone.setAttribute('width', String(Math.round(rect.width)));
      if (!clone.getAttribute('height')) clone.setAttribute('height', String(Math.round(rect.height)));
      const xml = new XMLSerializer().serializeToString(clone);
      if (!xml || xml.length > 150000) return null;
      return {
        url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      };
    } catch (_) {
      return null;
    }
  }

  window.__scraperKingInspect = function () {
    const mediaMap = new Map();

    const addMedia = (rawUrl, type, source, meta = {}) => {
      const abs = toAbsUrl(rawUrl);
      if (!isValidUrl(abs)) return;
      const category = type || classifyUrl(abs);
      const ext = inferExt(abs, category);
      const existing = mediaMap.get(abs);
      const width = meta.width || existing?.width || 0;
      const height = meta.height || existing?.height || 0;
      const alt = meta.alt || existing?.alt || '';
      if (!existing) {
        mediaMap.set(abs, {
          url: abs,
          category,
          source: source || 'DOM',
          width,
          height,
          alt,
          ext
        });
      } else {
        existing.width = Math.max(existing.width || 0, width);
        existing.height = Math.max(existing.height || 0, height);
        if (!existing.alt && alt) existing.alt = alt;
        if (existing.source === 'SNIFFER' && source && source !== 'SNIFFER') {
          existing.source = source;
        }
      }
    };

    // 1. Performance resource sniffer
    try {
      const resources = performance.getEntriesByType('resource') || [];
      for (const res of resources) {
        if (!res.name) continue;
        const initType = res.initiatorType;
        if (['img', 'css', 'video', 'audio', 'fetch', 'xmlhttprequest'].includes(initType)) {
          const cat = classifyUrl(res.name, initType === 'img' ? 'image' : '');
          if (cat !== 'other' || /\.(json|woff2?|ttf)$/i.test(res.name.split('?')[0])) {
            addMedia(res.name, cat, 'SNIFFER');
          }
        }
      }
    } catch (_) {}

    // 2. DOM images + lazy-load + srcset + picture
    document.querySelectorAll('img').forEach((img) => {
      const rect = img.getBoundingClientRect();
      const width = img.naturalWidth || Math.round(rect.width) || Number(img.getAttribute('width')) || 0;
      const height = img.naturalHeight || Math.round(rect.height) || Number(img.getAttribute('height')) || 0;
      const alt = (img.alt || '').trim().slice(0, 80);

      const srcsetBest = pickBestSrcset(img.getAttribute('srcset') || img.getAttribute('data-srcset'));
      const lazySrc =
        img.getAttribute('data-src') ||
        img.getAttribute('data-lazy-src') ||
        img.getAttribute('data-original') ||
        img.getAttribute('data-url');
      const primary = srcsetBest || img.currentSrc || img.src || lazySrc;

      if (primary) {
        addMedia(primary, 'image', srcsetBest ? 'SRCSET' : lazySrc && !img.src ? 'LAZY' : 'DOM', {
          width,
          height,
          alt
        });
      }
      if (img.currentSrc && img.currentSrc !== primary) {
        addMedia(img.currentSrc, 'image', 'DOM', { width, height, alt });
      }
    });

    document.querySelectorAll('picture source[srcset], picture source[data-srcset]').forEach((srcEl) => {
      const best = pickBestSrcset(srcEl.getAttribute('srcset') || srcEl.getAttribute('data-srcset'));
      if (best) addMedia(best, 'image', 'SRCSET');
    });

    // 3. Inline SVGs
    document.querySelectorAll('svg').forEach((svg) => {
      const serialized = serializeSvg(svg);
      if (serialized) {
        addMedia(serialized.url, 'image', 'SVG', {
          width: serialized.width,
          height: serialized.height,
          alt: svg.getAttribute('aria-label') || 'vetor-svg'
        });
      }
    });

    // 4. Video, poster & audio
    document.querySelectorAll('video').forEach((v) => {
      if (v.poster) addMedia(v.poster, 'image', 'POSTER', { width: v.videoWidth || 0, height: v.videoHeight || 0 });
      addMedia(v.currentSrc || v.src, 'video', 'DOM', { width: v.videoWidth || 0, height: v.videoHeight || 0 });
    });
    document.querySelectorAll('video source').forEach((el) => {
      addMedia(el.src, 'video', 'DOM');
    });
    document.querySelectorAll('audio, audio source').forEach((el) => {
      addMedia(el.currentSrc || el.src, 'audio', 'DOM');
    });

    // 5. OpenGraph / Favicon cover images
    document.querySelectorAll('meta[property="og:image"], meta[name="twitter:image"]').forEach((m) => {
      const c = m.getAttribute('content');
      if (c) addMedia(c, 'image', 'META');
    });

    // 6. CSS background images + quick appearance summary
    const allEls = Array.from(document.querySelectorAll('*')).slice(0, 1200);
    const colorCounts = new Map();
    const fontCounts = new Map();

    for (const el of allEls) {
      const style = window.getComputedStyle(el);
      if (style.backgroundImage && style.backgroundImage !== 'none' && style.backgroundImage.includes('url(')) {
        const rect = el.getBoundingClientRect();
        const matches = style.backgroundImage.matchAll(/url\(["']?(.*?)["']?\)/g);
        for (const m of matches) {
          addMedia(m[1], classifyUrl(m[1], 'image'), 'CSS', {
            width: Math.round(rect.width) || 0,
            height: Math.round(rect.height) || 0
          });
        }
      }
      for (const prop of [style.backgroundColor, style.color, style.borderTopColor]) {
        const hex = rgbToHex(prop);
        if (hex) colorCounts.set(hex, (colorCounts.get(hex) || 0) + 1);
      }
      if (style.fontFamily) {
        const primary = style.fontFamily.split(',')[0].replace(/["']/g, '').trim();
        if (primary) fontCounts.set(primary, (fontCounts.get(primary) || 0) + 1);
      }
    }

    // 7. Structured Data
    const structured = [];
    document.querySelectorAll('script[type="application/ld+json"]').forEach((s, idx) => {
      try {
        const parsed = JSON.parse(s.textContent);
        structured.push({
          title: `JSON-LD #${idx + 1} (${parsed['@type'] || 'Schema'})`,
          type: 'JSON-LD',
          preview: JSON.stringify(parsed, null, 2).slice(0, 1200)
        });
      } catch (_) {}
    });

    const metaTags = {};
    document.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"], meta[name="description"], meta[name="author"]').forEach((m) => {
      const key = m.getAttribute('property') || m.getAttribute('name');
      const val = m.getAttribute('content');
      if (key && val) metaTags[key] = val;
    });
    if (Object.keys(metaTags).length > 0) {
      structured.push({
        title: `Meta Tags & OpenGraph (${Object.keys(metaTags).length})`,
        type: 'META',
        preview: JSON.stringify(metaTags, null, 2)
      });
    }

    const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
      .map((h) => `${h.tagName}: ${h.innerText.trim()}`)
      .filter((t) => t.length > 4)
      .slice(0, 25);
    if (headings.length > 0) {
      structured.push({
        title: `Estrutura de Títulos (${headings.length})`,
        type: 'OUTLINE',
        preview: headings.join('\n')
      });
    }

    const topColors = Array.from(colorCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([hex, count]) => ({ hex, count }));

    const topFonts = Array.from(fontCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([family, count]) => ({ family, count }));

    const bodyStyle = window.getComputedStyle(document.body || document.documentElement);

    return {
      url: location.href,
      host: location.hostname || 'página-local',
      title: document.title || location.hostname,
      media: Array.from(mediaMap.values()),
      structured,
      appearance: {
        colors: topColors,
        fonts: topFonts,
        bodyFontSize: bodyStyle.fontSize,
        bodyBg: rgbToHex(bodyStyle.backgroundColor) || '#FFFFFF',
        viewport: `${window.innerWidth} × ${window.innerHeight}`,
        docHeight: `${document.documentElement.scrollHeight}px`,
        totalElements: document.querySelectorAll('*').length
      }
    };
  };

  window.__scraperKingStartPicker = function () {
    if (window.__skPickerActive) return;
    window.__skPickerActive = true;

    const overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #06b6d4;background:rgba(6,182,212,0.14);border-radius:4px;transition:all 60ms ease;display:none;';
    const badge = document.createElement('div');
    badge.style.cssText =
      'position:fixed;pointer-events:none;z-index:2147483647;background:#0f172a;color:#38bdf8;font:600 11px/1.3 system-ui,sans-serif;padding:3px 7px;border-radius:4px;border:1px solid #06b6d4;display:none;';
    document.documentElement.appendChild(overlay);
    document.documentElement.appendChild(badge);

    function cleanup() {
      window.__skPickerActive = false;
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      badge.remove();
    }

    function onMove(e) {
      const target = document.elementFromPoint(e.clientX, e.clientY);
      if (!target || target === overlay || target === badge) return;
      const rect = target.getBoundingClientRect();
      overlay.style.display = 'block';
      overlay.style.left = rect.left + 'px';
      overlay.style.top = rect.top + 'px';
      overlay.style.width = rect.width + 'px';
      overlay.style.height = rect.height + 'px';

      badge.style.display = 'block';
      badge.textContent = `${target.tagName.toLowerCase()} (${Math.round(rect.width)}×${Math.round(rect.height)}) • Clique para capturar / ESC cancela`;
      badge.style.left = Math.max(6, rect.left) + 'px';
      badge.style.top = Math.max(6, rect.top - 24) + 'px';
    }

    function onClick(e) {
      e.preventDefault();
      e.stopPropagation();
      const target = e.target;
      const imgs = Array.from(target.querySelectorAll('img'))
        .map((i) => pickBestSrcset(i.getAttribute('srcset')) || i.currentSrc || i.src || i.getAttribute('data-src'))
        .map(toAbsUrl)
        .filter(isValidUrl);
      if (target.tagName === 'IMG') {
        const u = toAbsUrl(target.currentSrc || target.src);
        if (isValidUrl(u)) imgs.unshift(u);
      }
      const payload = {
        tag: target.tagName.toLowerCase(),
        text: (target.innerText || '').trim().slice(0, 4000),
        html: target.outerHTML.slice(0, 12000),
        images: Array.from(new Set(imgs))
      };
      cleanup();
      chrome.runtime.sendMessage({ type: 'AREA_SELECTED', payload });
    }

    function onKey(e) {
      if (e.key === 'Escape') cleanup();
    }

    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
  };
})();
