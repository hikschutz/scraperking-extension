(() => {
  if (window.__scraperKingMediaBatchLoaded) return;
  window.__scraperKingMediaBatchLoaded = true;

  window.__scraperKingWakeLazyMedia = async function () {
    const startY = window.scrollY;
    const totalHeight = Math.min(document.documentElement.scrollHeight, 25000);
    const step = Math.max(400, Math.round(window.innerHeight * 0.85));

    for (let y = 0; y <= totalHeight; y += step) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise((r) => setTimeout(r, 120));
    }

    window.scrollTo({ top: startY, behavior: 'instant' });
    await new Promise((r) => setTimeout(r, 250));

    // Re-run inspector after lazy media triggers
    if (typeof window.__scraperKingInspect === 'function') {
      return window.__scraperKingInspect();
    }
    return null;
  };
})();
