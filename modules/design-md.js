(() => {
  if (window.__scraperKingDesignLoaded) return;
  window.__scraperKingDesignLoaded = true;

  function parseRgba(str) {
    if (!str || str === 'transparent' || str === 'rgba(0, 0, 0, 0)') return null;
    const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
    if (!m) return null;
    const r = Number(m[1]);
    const g = Number(m[2]);
    const b = Number(m[3]);
    const a = m[4] !== undefined ? Number(m[4]) : 1;
    if (a < 0.08) return null;
    return { r, g, b, a };
  }

  function toHex({ r, g, b }) {
    return (
      '#' +
      [r, g, b]
        .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
    );
  }

  function luminance({ r, g, b }) {
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  function saturation({ r, g, b }) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    if (max === min) return 0;
    const l = (max + min) / 2;
    return (max - min) / (l > 0.5 ? 2 - max - min : max + min);
  }

  function cleanFontName(fontFamily) {
    if (!fontFamily) return '';
    return fontFamily.split(',')[0].replace(/["']/g, '').trim();
  }

  function sampleTypo(selector, fallback) {
    const el = document.querySelector(selector);
    if (!el) return fallback;
    const st = window.getComputedStyle(el);
    return {
      fonte: cleanFontName(st.fontFamily) || fallback.fonte,
      tamanho: st.fontSize || fallback.tamanho,
      peso: st.fontWeight || fallback.peso,
      alturaLinha: st.lineHeight || fallback.alturaLinha,
      espacamentoLetras: st.letterSpacing || 'normal'
    };
  }

  window.__scraperKingExtractDesign = function () {
    const bodyEl = document.body || document.documentElement;
    const bodySt = window.getComputedStyle(bodyEl);
    const htmlSt = window.getComputedStyle(document.documentElement);

    const bodyBgRgba = parseRgba(bodySt.backgroundColor) || parseRgba(htmlSt.backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
    const bodyBgHex = toHex(bodyBgRgba);
    const isDark = luminance(bodyBgRgba) < 0.45;

    const bgMap = new Map();
    const textMap = new Map();
    const borderMap = new Map();
    const accentMap = new Map();
    const radiusMap = new Map();
    const shadowMap = new Map();
    const spacingMap = new Map();
    const fontMap = new Map();

    const elements = Array.from(document.querySelectorAll('*')).slice(0, 1400);

    for (const el of elements) {
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;

      const bg = parseRgba(st.backgroundColor);
      if (bg) {
        const hex = toHex(bg);
        bgMap.set(hex, { hex, rgba: bg, count: (bgMap.get(hex)?.count || 0) + 1 });
      }

      const fg = parseRgba(st.color);
      if (fg) {
        const hex = toHex(fg);
        textMap.set(hex, { hex, rgba: fg, count: (textMap.get(hex)?.count || 0) + 1 });
      }

      if (parseFloat(st.borderTopWidth) > 0) {
        const bc = parseRgba(st.borderTopColor);
        if (bc) {
          const hex = toHex(bc);
          borderMap.set(hex, { hex, rgba: bc, count: (borderMap.get(hex)?.count || 0) + 1 });
        }
      }

      const tag = el.tagName.toLowerCase();
      const isInteractive =
        tag === 'button' ||
        tag === 'a' ||
        el.getAttribute('role') === 'button' ||
        /btn|button|cta|badge|pill/i.test(el.className || '');

      for (const candidate of [bg, fg]) {
        if (!candidate) continue;
        const sat = saturation(candidate);
        if (sat >= 0.28) {
          const hex = toHex(candidate);
          const prev = accentMap.get(hex)?.score || 0;
          accentMap.set(hex, {
            hex,
            sat,
            score: prev + (isInteractive ? 4 : 1) + sat * 2
          });
        }
      }

      if (st.borderRadius && st.borderRadius !== '0px') {
        const rVal = st.borderRadius.split(' ')[0];
        if (/^\d+(\.\d+)?(px|rem|em)$/.test(rVal) && parseFloat(rVal) > 0) {
          radiusMap.set(rVal, (radiusMap.get(rVal) || 0) + 1);
        }
      }

      if (st.boxShadow && st.boxShadow !== 'none') {
        const sh = st.boxShadow.trim();
        if (sh.length < 140) {
          shadowMap.set(sh, (shadowMap.get(sh) || 0) + 1);
        }
      }

      for (const sp of [st.paddingTop, st.gap]) {
        if (sp && sp !== '0px' && sp !== 'normal' && /^\d+px$/.test(sp)) {
          const num = parseInt(sp, 10);
          if (num >= 4 && num <= 96) {
            spacingMap.set(sp, (spacingMap.get(sp) || 0) + 1);
          }
        }
      }

      const fam = cleanFontName(st.fontFamily);
      if (fam) fontMap.set(fam, (fontMap.get(fam) || 0) + 1);
    }

    const sortedBgs = Array.from(bgMap.values()).sort((a, b) => b.count - a.count);
    const surfaceBg = sortedBgs.find((c) => c.hex !== bodyBgHex)?.hex || bodyBgHex;

    const bodyTextHex = toHex(parseRgba(bodySt.color) || (isDark ? { r: 241, g: 245, b: 249 } : { r: 15, g: 23, b: 42 }));
    const sortedTexts = Array.from(textMap.values()).sort((a, b) => b.count - a.count);
    const secondaryTextHex =
      sortedTexts.find((c) => c.hex !== bodyTextHex && c.hex !== bodyBgHex)?.hex ||
      (isDark ? '#94A3B8' : '#64748B');

    const sortedAccents = Array.from(accentMap.values()).sort((a, b) => b.score - a.score);
    const primaryAccent = sortedAccents[0]?.hex || '#06B6D4';
    const secondaryAccent = sortedAccents[1]?.hex || sortedAccents[0]?.hex || '#3B82F6';

    const sortedBorders = Array.from(borderMap.values()).sort((a, b) => b.count - a.count);
    const borderHex = sortedBorders[0]?.hex || (isDark ? '#1E293B' : '#E2E8F0');

    const topRadii = Array.from(radiusMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([val]) => val);
    const numericRadii = topRadii
      .filter((r) => r.endsWith('px'))
      .map((r) => parseFloat(r))
      .sort((a, b) => a - b);

    const radiusSmall = numericRadii[0] ? `${numericRadii[0]}px` : '4px';
    const radiusMedium = numericRadii[Math.floor(numericRadii.length / 2)]
      ? `${numericRadii[Math.floor(numericRadii.length / 2)]}px`
      : '8px';
    const radiusLarge = numericRadii[numericRadii.length - 1]
      ? `${numericRadii[numericRadii.length - 1]}px`
      : '16px';

    const topShadows = Array.from(shadowMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([val]) => val);

    const topSpacings = Array.from(spacingMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([val]) => val);

    const topFonts = Array.from(fontMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({ name, count }));

    const h1 = sampleTypo('h1', { fonte: topFonts[0]?.name || 'sans-serif', tamanho: '36px', peso: '700', alturaLinha: '1.2', espacamentoLetras: 'normal' });
    const h2 = sampleTypo('h2', { fonte: topFonts[0]?.name || 'sans-serif', tamanho: '26px', peso: '700', alturaLinha: '1.25', espacamentoLetras: 'normal' });
    const h3 = sampleTypo('h3', { fonte: topFonts[0]?.name || 'sans-serif', tamanho: '20px', peso: '600', alturaLinha: '1.3', espacamentoLetras: 'normal' });
    const corpo = sampleTypo('p, body', { fonte: cleanFontName(bodySt.fontFamily) || 'sans-serif', tamanho: bodySt.fontSize || '16px', peso: bodySt.fontWeight || '400', alturaLinha: bodySt.lineHeight || '1.5', espacamentoLetras: 'normal' });
    const mono = sampleTypo('pre, code', { fonte: 'ui-monospace, monospace', tamanho: '13px', peso: '400', alturaLinha: '1.5', espacamentoLetras: 'normal' });

    // Primary button sample
    const btnEl = document.querySelector('button, a[class*="btn"], a[class*="button"], [role="button"]');
    const btnSt = btnEl ? window.getComputedStyle(btnEl) : null;
    const btnSummary = btnSt
      ? `Fundo ${toHex(parseRgba(btnSt.backgroundColor) || { r: 6, g: 182, b: 212 })}, texto ${toHex(parseRgba(btnSt.color) || { r: 255, g: 255, b: 255 })}, raio ${btnSt.borderRadius}, padding ${btnSt.padding}`
      : 'Não detectado na página';

    const cssVariables = `:root {
  /* Cores principais */
  --cor-fundo-principal: ${bodyBgHex};
  --cor-superficie: ${surfaceBg};
  --cor-texto-principal: ${bodyTextHex};
  --cor-texto-secundario: ${secondaryTextHex};
  --cor-destaque-primaria: ${primaryAccent};
  --cor-destaque-secundaria: ${secondaryAccent};
  --cor-borda: ${borderHex};

  /* Tipografia */
  --fonte-titulo: "${h1.fonte}", sans-serif;
  --fonte-corpo: "${corpo.fonte}", sans-serif;
  --fonte-codigo: "${mono.fonte}", monospace;
  --tamanho-h1: ${h1.tamanho};
  --tamanho-h2: ${h2.tamanho};
  --tamanho-h3: ${h3.tamanho};
  --tamanho-corpo: ${corpo.tamanho};

  /* Forma e profundidade */
  --raio-pequeno: ${radiusSmall};
  --raio-medio: ${radiusMedium};
  --raio-grande: ${radiusLarge};
  --sombra-card: ${topShadows[0] || 'none'};
  --espaco-base: ${topSpacings[0] || '16px'};
}`;

    const paletteRows = [
      ['Fundo Principal', bodyBgHex, '`--cor-fundo-principal`'],
      ['Superfície / Cards', surfaceBg, '`--cor-superficie`'],
      ['Texto Principal', bodyTextHex, '`--cor-texto-principal`'],
      ['Texto Secundário', secondaryTextHex, '`--cor-texto-secundario`'],
      ['Destaque Primária', primaryAccent, '`--cor-destaque-primaria`'],
      ['Destaque Secundária', secondaryAccent, '`--cor-destaque-secundaria`'],
      ['Borda / Divisória', borderHex, '`--cor-borda`']
    ]
      .map(([papel, hex, token]) => `| ${papel} | \`${hex}\` | ${token} |`)
      .join('\n');

    const extraSwatches = sortedBgs
      .slice(0, 8)
      .map((c) => `\`${c.hex}\` (${c.count}x)`)
      .join(', ');

    const markdown = `# DESIGN.md — ${document.title || location.hostname}

> Extraído automaticamente pelo **ScraperKing v2.0** em ${new Date().toLocaleString('pt-BR')}
> Origem: ${location.href}

## 1. Visão Geral & Atmosfera
- **Tema detectado:** ${isDark ? 'Escuro (Dark Mode)' : 'Claro (Light Mode)'}
- **Viewport analisado:** ${window.innerWidth} × ${window.innerHeight} px
- **Altura total do documento:** ${document.documentElement.scrollHeight} px
- **Elementos no DOM:** ${document.querySelectorAll('*').length}

## 2. Paleta de Cores & Papéis

| Papel Visual | Hex | Variável CSS (PT-BR) |
| :--- | :--- | :--- |
${paletteRows}

**Cores de fundo adicionais detectadas:** ${extraSwatches || 'Nenhuma adicional'}

## 3. Variáveis CSS Prontas (PT-BR)

\`\`\`css
${cssVariables}
\`\`\`

## 4. Escala Tipográfica

| Nível | Fonte | Tamanho | Peso | Altura de Linha |
| :--- | :--- | :--- | :--- | :--- |
| **Título H1** | ${h1.fonte} | ${h1.tamanho} | ${h1.peso} | ${h1.alturaLinha} |
| **Subtítulo H2** | ${h2.fonte} | ${h2.tamanho} | ${h2.peso} | ${h2.alturaLinha} |
| **Seção H3** | ${h3.fonte} | ${h3.tamanho} | ${h3.peso} | ${h3.alturaLinha} |
| **Texto Base** | ${corpo.fonte} | ${corpo.tamanho} | ${corpo.peso} | ${corpo.alturaLinha} |
| **Código / Mono** | ${mono.fonte} | ${mono.tamanho} | ${mono.peso} | ${mono.alturaLinha} |

**Fontes mais usadas:** ${topFonts.map((f) => `${f.name} (${f.count}x)`).join(' · ') || 'Sistema padrão'}

## 5. Raios, Sombras & Espaçamento
- **Raios de borda frequentes:** ${topRadii.join(', ') || '0px (cantos retos)'}
- **Espaçamentos dominantes:** ${topSpacings.join(', ') || '16px'}
- **Sombras capturadas:**
${topShadows.length ? topShadows.map((s) => `  - \`${s}\``).join('\n') : '  - Sem sombras expressivas (visual flat)'}

## 6. Padrões de Componentes
- **Botão principal detectado:** ${btnSummary}

## 7. Guia Rápido de Replicação
1. Copie o bloco \`:root\` acima para o arquivo CSS global do novo projeto.
2. Mantenha o tema **${isDark ? 'escuro' : 'claro'}** com fundo \`${bodyBgHex}\` e superfície \`${surfaceBg}\` para preservar o contraste original.
3. Aplique \`${h1.fonte}\` nos títulos e \`${corpo.fonte}\` no corpo de texto com base \`${corpo.tamanho}\`.
`;

    return {
      markdown,
      cssVariables,
      summary: {
        theme: isDark ? 'Escuro' : 'Claro',
        primaryAccent,
        bodyBgHex,
        primaryFont: corpo.fonte
      }
    };
  };
})();
