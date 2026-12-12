(() => {
  if (window.__scraperKingSingleFileLoaded) return;
  window.__scraperKingSingleFileLoaded = true;

  function toAbsUrl(raw, baseHref = location.href) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:') || trimmed.startsWith('#')) {
      return trimmed;
    }
    try {
      return new URL(trimmed, baseHref).href;
    } catch (_) {
      return '';
    }
  }

  function pickBestSrcset(srcset) {
    if (!srcset) return '';
    const best = srcset
      .split(',')
      .map((e) => {
        const parts = e.trim().split(/\s+/);
        const u = toAbsUrl(parts[0]);
        const d = parts[1] || '';
        const w = d.endsWith('w') ? parseInt(d, 10) : d.endsWith('x') ? parseFloat(d) * 1000 : 1;
        return u ? { u, w: w || 1 } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.w - a.w)[0];
    return best?.u || '';
  }

  window.__scraperKingPrepareSingleFile = function () {
    const docClone = document.documentElement.cloneNode(true);

    // 1. Snapshot live canvases into PNG images
    const liveCanvases = Array.from(document.querySelectorAll('canvas'));
    const cloneCanvases = Array.from(docClone.querySelectorAll('canvas'));
    liveCanvases.forEach((canvas, idx) => {
      const target = cloneCanvases[idx];
      if (!target) return;
      try {
        const dataUrl = canvas.toDataURL('image/png');
        const img = document.createElement('img');
        img.src = dataUrl;
        img.width = canvas.width;
        img.height = canvas.height;
        img.style.cssText = target.style.cssText || `width:${canvas.clientWidth}px;height:${canvas.clientHeight}px;`;
        target.replaceWith(img);
      } catch (_) {}
    });

    // 2. Preserve current form input values
    const liveInputs = Array.from(document.querySelectorAll('input, textarea, select'));
    const cloneInputs = Array.from(docClone.querySelectorAll('input, textarea, select'));
    liveInputs.forEach((el, idx) => {
      const target = cloneInputs[idx];
      if (!target) return;
      if (el.tagName === 'TEXTAREA') {
        target.textContent = el.value;
      } else if (el.tagName === 'INPUT') {
        if (el.type === 'checkbox' || el.type === 'radio') {
          if (el.checked) target.setAttribute('checked', 'checked');
          else target.removeAttribute('checked');
        } else if (el.type !== 'password') {
          target.setAttribute('value', el.value);
        }
      }
    });

    // 3. Serialize CSSOM-injected empty <style> tags (Styled-Components / Emotion / Vite dev)
    const liveStyles = Array.from(document.querySelectorAll('style'));
    const cloneStyles = Array.from(docClone.querySelectorAll('style'));
    liveStyles.forEach((styleEl, idx) => {
      const target = cloneStyles[idx];
      if (!target) return;
      if (!target.textContent.trim() && styleEl.sheet) {
        try {
          const rules = Array.from(styleEl.sheet.cssRules || []).map((r) => r.cssText).join('\n');
          if (rules) target.textContent = rules;
        } catch (_) {}
      }
    });

    // 4. Strip scripts, inline event handlers, CSP meta tags & preload scripts
    docClone.querySelectorAll('script, link[rel="preload"][as="script"], link[rel="modulepreload"], meta[http-equiv="Content-Security-Policy"]').forEach((n) => n.remove());
    docClone.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        if (/^on[a-z]+/i.test(attr.name)) {
          el.removeAttribute(attr.name);
        }
      }
    });

    // 5. Register external assets & CSS links with placeholders
    const cssTasks = [];
    const binTasks = [];
    const urlToToken = new Map();
    let seq = 0;

    function registerAsset(rawUrl, kind = 'bin', baseHref = location.href) {
      const abs = toAbsUrl(rawUrl, baseHref);
      if (!abs || abs.startsWith('data:') || abs.startsWith('#') || abs.startsWith('javascript:') || abs.startsWith('blob:')) {
        return abs;
      }
      if (!/^https?:\/\//i.test(abs)) return abs;
      const key = `${kind}:${abs}`;
      if (urlToToken.has(key)) return urlToToken.get(key);
      const token = `__SK_ASSET_${seq++}__`;
      urlToToken.set(key, token);
      if (kind === 'css') {
        cssTasks.push({ token, url: abs });
      } else {
        binTasks.push({ token, url: abs });
      }
      return token;
    }

    function rewriteCssUrls(cssText) {
      return cssText.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, q, rawUrl) => {
        const trimmed = (rawUrl || '').trim();
        if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('#')) return full;
        const token = registerAsset(trimmed, 'bin', location.href);
        return `url("${token}")`;
      });
    }

    // External stylesheets -> inline style placeholders
    docClone.querySelectorAll('link[rel="stylesheet"], link[rel="preload"][as="style"]').forEach((link) => {
      const href = link.getAttribute('href');
      if (!href) return;
      const token = registerAsset(href, 'css', location.href);
      if (token.startsWith('__SK_ASSET_')) {
        const stylePlaceholder = document.createElement('style');
        stylePlaceholder.setAttribute('data-sk-src', toAbsUrl(href));
        stylePlaceholder.textContent = token;
        link.replaceWith(stylePlaceholder);
      }
    });

    // Icons
    docClone.querySelectorAll('link[rel*="icon"]').forEach((link) => {
      const href = link.getAttribute('href');
      if (href) link.setAttribute('href', registerAsset(href, 'bin'));
    });

    // Images & Picture sources
    docClone.querySelectorAll('img').forEach((img) => {
      const best =
        pickBestSrcset(img.getAttribute('srcset') || img.getAttribute('data-srcset')) ||
        img.getAttribute('src') ||
        img.getAttribute('data-src') ||
        img.getAttribute('data-lazy-src');
      if (best) {
        img.setAttribute('src', registerAsset(best, 'bin'));
      }
      img.removeAttribute('srcset');
      img.removeAttribute('data-srcset');
      img.removeAttribute('loading');
    });

    docClone.querySelectorAll('picture source').forEach((s) => s.remove());

    docClone.querySelectorAll('video[poster]').forEach((v) => {
      const poster = v.getAttribute('poster');
      if (poster) v.setAttribute('poster', registerAsset(poster, 'bin'));
    });

    // Inline <style> & style="" url(...) references
    docClone.querySelectorAll('style').forEach((st) => {
      if (st.textContent && !st.textContent.startsWith('__SK_ASSET_') && st.textContent.includes('url(')) {
        st.textContent = rewriteCssUrls(st.textContent);
      }
    });
    docClone.querySelectorAll('[style*="url("]').forEach((el) => {
      el.setAttribute('style', rewriteCssUrls(el.getAttribute('style') || ''));
    });

    // Normalize <a href>
    docClone.querySelectorAll('a[href]').forEach((a) => {
      const abs = toAbsUrl(a.getAttribute('href'));
      if (abs) a.setAttribute('href', abs);
    });

    const head = docClone.querySelector('head');
    if (head) {
      const metaRef = document.createElement('meta');
      metaRef.setAttribute('name', 'referrer');
      metaRef.setAttribute('content', 'no-referrer');
      head.prepend(metaRef);
    }

    const banner = `<!-- Capturado com ScraperKing v2.0 SingleFile em ${new Date().toISOString()} | Origem: ${location.href} -->\n<!DOCTYPE html>\n`;

    return {
      title: document.title || location.hostname,
      url: location.href,
      htmlTemplate: banner + docClone.outerHTML,
      cssTasks: cssTasks.slice(0, 40),
      binTasks: binTasks.slice(0, 140)
    };
  };
})();
