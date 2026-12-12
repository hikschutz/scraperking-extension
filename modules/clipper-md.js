(() => {
  if (window.__scraperKingClipperLoaded) return;
  window.__scraperKingClipperLoaded = true;

  const NOISE_SELECTORS = [
    'script',
    'style',
    'noscript',
    'iframe',
    'nav',
    'footer',
    'aside',
    '[role="navigation"]',
    '[role="banner"]',
    '[role="contentinfo"]',
    '[aria-hidden="true"]',
    '.cookie-banner',
    '.cookies',
    '#cookie-banner',
    '.newsletter',
    '.share-buttons',
    '.social-share',
    '.related-posts',
    '.comments',
    '#comments',
    '.sidebar',
    '.ad',
    '.ads',
    '.advertisement'
  ];

  const NEGATIVE_RE = /nav|menu|footer|sidebar|comment|cookie|banner|promo|ads|advert|share|social|related|popup|modal/i;
  const POSITIVE_RE = /article|post|entry|content|main|story|body|markdown|prose|idea|card-list/i;

  function toAbsUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('javascript:')) return '';
    if (trimmed.startsWith('data:') || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return trimmed;
    }
    try {
      return new URL(trimmed, location.href).href;
    } catch (_) {
      return '';
    }
  }

  function pickBestImgSrc(img) {
    const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset');
    if (srcset) {
      const best = srcset
        .split(',')
        .map((e) => {
          const p = e.trim().split(/\s+/);
          const u = toAbsUrl(p[0]);
          const w = p[1]?.endsWith('w') ? parseInt(p[1], 10) : p[1]?.endsWith('x') ? parseFloat(p[1]) * 1000 : 1;
          return u ? { u, w: w || 1 } : null;
        })
        .filter(Boolean)
        .sort((a, b) => b.w - a.w)[0];
      if (best?.u) return best.u;
    }
    return toAbsUrl(
      img.currentSrc ||
        img.getAttribute('src') ||
        img.getAttribute('data-src') ||
        img.getAttribute('data-lazy-src') ||
        ''
    );
  }

  function scoreElement(el) {
    const text = (el.innerText || '').trim();
    if (text.length < 180) return -1;

    const pCount = el.querySelectorAll('p').length;
    const hCount = el.querySelectorAll('h1, h2, h3').length;
    const linkTextLen = Array.from(el.querySelectorAll('a'))
      .reduce((acc, a) => acc + (a.innerText || '').trim().length, 0);
    const linkDensity = linkTextLen / Math.max(1, text.length);

    let score = text.length * 0.4 + pCount * 40 + hCount * 25;
    const sig = `${el.tagName} ${el.className || ''} ${el.id || ''}`;
    if (POSITIVE_RE.test(sig)) score += 250;
    if (NEGATIVE_RE.test(sig)) score -= 400;
    if (linkDensity > 0.55) score *= 0.45;
    if (el.tagName === 'ARTICLE' || el.tagName === 'MAIN') score += 300;
    return score;
  }

  function findMainRoot() {
    const explicit = document.querySelector('article, [role="main"], main');
    if (explicit && (explicit.innerText || '').trim().length > 250) {
      return explicit;
    }
    const candidates = Array.from(document.querySelectorAll('article, main, section, div')).slice(0, 350);
    let bestEl = document.body;
    let bestScore = -1;
    for (const el of candidates) {
      if (el === document.body || el === document.documentElement) continue;
      const s = scoreElement(el);
      if (s > bestScore) {
        bestScore = s;
        bestEl = el;
      }
    }
    if (bestScore < 120) return document.body;
    return bestEl;
  }

  function cleanClone(root) {
    const clone = root.cloneNode(true);
    clone.querySelectorAll(NOISE_SELECTORS.join(',')).forEach((n) => n.remove());
    clone.querySelectorAll('button, input, select, textarea').forEach((n) => {
      if (!n.closest('pre, code')) n.remove();
    });
    return clone;
  }

  function inlineMd(node) {
    if (!node) return '';
    if (node.nodeType === Node.TEXT_NODE) {
      return node.nodeValue.replace(/\s+/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toLowerCase();
    if (tag === 'br') return '\n';
    if (tag === 'img') {
      const src = pickBestImgSrc(node);
      if (!src) return '';
      const alt = (node.getAttribute('alt') || 'imagem').replace(/[\[\]\n]/g, ' ').trim();
      return `![${alt}](${src})`;
    }
    if (tag === 'code' && node.parentElement?.tagName.toLowerCase() !== 'pre') {
      const code = (node.textContent || '').replace(/`/g, "'").trim();
      return code ? `\`${code}\`` : '';
    }

    const inner = Array.from(node.childNodes).map(inlineMd).join('');
    const trimmed = inner.trim();
    if (!trimmed) return '';

    if (tag === 'strong' || tag === 'b') return `**${trimmed}**`;
    if (tag === 'em' || tag === 'i') return `*${trimmed}*`;
    if (tag === 'del' || tag === 's') return `~~${trimmed}~~`;
    if (tag === 'a') {
      const href = toAbsUrl(node.getAttribute('href'));
      if (!href) return trimmed;
      return `[${trimmed.replace(/\n+/g, ' ')}](${href})`;
    }
    return inner;
  }

  function tableToMd(tableEl) {
    const rows = Array.from(tableEl.querySelectorAll('tr'));
    if (rows.length === 0) return '';
    const matrix = rows.map((tr) =>
      Array.from(tr.children).map((cell) =>
        inlineMd(cell).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()
      )
    );
    const colCount = Math.max(...matrix.map((r) => r.length));
    if (colCount === 0) return '';
    const padRow = (r) => Array.from({ length: colCount }, (_, i) => r[i] || '').join(' | ');
    const lines = [`| ${padRow(matrix[0])} |`, `| ${Array(colCount).fill('---').join(' | ')} |`];
    for (let i = 1; i < matrix.length; i++) {
      lines.push(`| ${padRow(matrix[i])} |`);
    }
    return `\n\n${lines.join('\n')}\n\n`;
  }

  function listToMd(listEl, ordered, depth = 0) {
    const items = Array.from(listEl.children).filter((c) => c.tagName.toLowerCase() === 'li');
    const indent = '  '.repeat(depth);
    return items
      .map((li, idx) => {
        const marker = ordered ? `${idx + 1}. ` : '- ';
        const parts = [];
        const nested = [];
        for (const child of Array.from(li.childNodes)) {
          if (child.nodeType === Node.ELEMENT_NODE) {
            const t = child.tagName.toLowerCase();
            if (t === 'ul' || t === 'ol') {
              nested.push(listToMd(child, t === 'ol', depth + 1));
              continue;
            }
          }
          parts.push(inlineMd(child));
        }
        const line = `${indent}${marker}${parts.join('').replace(/\s+/g, ' ').trim()}`;
        return nested.length ? `${line}\n${nested.join('\n')}` : line;
      })
      .join('\n');
  }

  function blockMd(node) {
    if (!node) return '';
    if (node.nodeType === Node.TEXT_NODE) {
      return node.nodeValue.replace(/\s+/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const txt = inlineMd(node).replace(/\s+/g, ' ').trim();
      return txt ? `\n\n${'#'.repeat(level)} ${txt}\n\n` : '';
    }
    if (tag === 'hr') return '\n\n---\n\n';
    if (tag === 'pre') {
      const codeEl = node.querySelector('code') || node;
      const cls = codeEl.className || '';
      const langMatch = cls.match(/language-([a-z0-9_-]+)/i);
      const lang = langMatch ? langMatch[1] : '';
      const code = (codeEl.textContent || '').replace(/\n+$/, '');
      return code ? `\n\n\`\`\`${lang}\n${code}\n\`\`\`\n\n` : '';
    }
    if (tag === 'blockquote') {
      const text = Array.from(node.childNodes).map(blockMd).join('').trim();
      if (!text) return '';
      const quoted = text
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n');
      return `\n\n${quoted}\n\n`;
    }
    if (tag === 'ul' || tag === 'ol') {
      const md = listToMd(node, tag === 'ol', 0);
      return md ? `\n\n${md}\n\n` : '';
    }
    if (tag === 'table') return tableToMd(node);
    if (tag === 'figure') {
      const img = node.querySelector('img');
      const cap = node.querySelector('figcaption');
      const imgMd = img ? inlineMd(img) : '';
      const capTxt = cap ? inlineMd(cap).trim() : '';
      return imgMd ? `\n\n${imgMd}${capTxt ? `\n*${capTxt}*` : ''}\n\n` : '';
    }
    if (tag === 'img') {
      const imgMd = inlineMd(node);
      return imgMd ? `\n\n${imgMd}\n\n` : '';
    }
    if (tag === 'p') {
      const txt = inlineMd(node).replace(/\s+/g, ' ').trim();
      return txt ? `\n\n${txt}\n\n` : '';
    }

    const blockChildren = Array.from(node.childNodes).some(
      (c) =>
        c.nodeType === Node.ELEMENT_NODE &&
        /^(div|section|article|main|p|h[1-6]|ul|ol|pre|blockquote|table|figure|hr)$/i.test(c.tagName)
    );
    if (blockChildren) {
      return Array.from(node.childNodes).map(blockMd).join('');
    }

    const txt = inlineMd(node).replace(/\s+/g, ' ').trim();
    if (!txt) return '';
    if (/^(div|section|article|header)$/i.test(tag)) {
      return `\n\n${txt}\n\n`;
    }
    return txt;
  }

  function yamlEscape(str) {
    const clean = String(str || '').replace(/\r?\n/g, ' ').trim();
    return `"${clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }

  function getMeta(selector) {
    return document.querySelector(selector)?.getAttribute('content')?.trim() || '';
  }

  window.__scraperKingClipMarkdown = function () {
    const root = findMainRoot();
    const cleaned = cleanClone(root);
    let bodyMd = blockMd(cleaned)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    const title =
      getMeta('meta[property="og:title"]') ||
      document.querySelector('h1')?.innerText?.trim() ||
      document.title ||
      location.hostname;

    if (!bodyMd.startsWith('# ')) {
      bodyMd = `# ${title}\n\n${bodyMd}`;
    }

    const author =
      getMeta('meta[name="author"]') ||
      getMeta('meta[property="article:author"]') ||
      '';
    const published =
      getMeta('meta[property="article:published_time"]') ||
      document.querySelector('time')?.getAttribute('datetime') ||
      '';
    const description =
      getMeta('meta[name="description"]') ||
      getMeta('meta[property="og:description"]') ||
      '';

    const frontmatter = [
      '---',
      `title: ${yamlEscape(title)}`,
      `source: ${yamlEscape(location.href)}`,
      `domain: ${yamlEscape(location.hostname)}`,
      author ? `author: ${yamlEscape(author)}` : null,
      published ? `published: ${yamlEscape(published)}` : null,
      description ? `description: ${yamlEscape(description.slice(0, 260))}` : null,
      `captured_at: ${yamlEscape(new Date().toISOString())}`,
      'tags:',
      '  - scraperking',
      '  - web-clipper',
      '---'
    ]
      .filter(Boolean)
      .join('\n');

    const markdown = `${frontmatter}\n\n${bodyMd}\n`;
    const plainText = (cleaned.innerText || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');
    const wordCount = plainText ? plainText.split(/\s+/).length : 0;

    return {
      title,
      url: location.href,
      markdown,
      plainText,
      wordCount,
      readingMinutes: Math.max(1, Math.round(wordCount / 200))
    };
  };
})();
