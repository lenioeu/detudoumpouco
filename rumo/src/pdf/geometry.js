// Geometria da seleção: retângulos normalizados (0..1) relativos à página.

const clamp01 = (n) => Math.min(1, Math.max(0, n));

// Junta retângulos da mesma linha que se tocam ou se sobrepõem.
export function mergeRects(rects) {
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last) {
      const overlapY = Math.min(last.y + last.h, r.y + r.h) - Math.max(last.y, r.y);
      const sameLine = overlapY > 0.5 * Math.min(last.h, r.h);
      const gap = r.x - (last.x + last.w);
      if (sameLine && gap < 0.012) {
        const x = Math.min(last.x, r.x);
        const y = Math.min(last.y, r.y);
        last.w = Math.max(last.x + last.w, r.x + r.w) - x;
        last.h = Math.max(last.y + last.h, r.y + r.h) - y;
        last.x = x;
        last.y = y;
        continue;
      }
    }
    out.push({ ...r });
  }
  return out;
}

// Lê a seleção atual dentro do contêiner do leitor. Considera só a página onde a seleção começa.
export function readSelection(container) {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const node = range.startContainer;
  const startEl = node.nodeType === 1 ? node : node.parentElement;
  const pageDiv = startEl?.closest?.('.page');
  if (!pageDiv || !container.contains(pageDiv)) return null;
  const page = Number(pageDiv.dataset.pageNumber);
  const pr = pageDiv.getBoundingClientRect();

  const raw = [...range.getClientRects()]
    .filter((r) => r.width > 1 && r.height > 1 && r.bottom > pr.top && r.top < pr.bottom)
    .map((r) => {
      const left = Math.max(r.left, pr.left);
      const right = Math.min(r.right, pr.right);
      return {
        x: clamp01((left - pr.left) / pr.width),
        y: clamp01((r.top - pr.top) / pr.height),
        w: clamp01((right - left) / pr.width),
        h: clamp01(r.height / pr.height),
      };
    })
    // descarta blocos gigantes (elementos auxiliares da camada de texto)
    .filter((r) => r.w > 0.001 && r.h < 0.08);

  const rects = mergeRects(raw).slice(0, 300);
  const quote = sel.toString().replace(/\s+/g, ' ').trim().slice(0, 5000);
  if (!rects.length || !quote) return null;

  const box = range.getBoundingClientRect();
  return {
    page,
    rects,
    quote,
    anchor: { x: box.left + box.width / 2, y: Math.min(box.bottom, pr.bottom) },
  };
}

// Ponto normalizado (0..1) de um clique dentro de uma página.
export function pointInPage(pageDiv, clientX, clientY) {
  const pr = pageDiv.getBoundingClientRect();
  return { x: (clientX - pr.left) / pr.width, y: (clientY - pr.top) / pr.height };
}

export function hitTest(annotations, page, pt, pad = 0.004) {
  // a última criada fica por cima
  for (let i = annotations.length - 1; i >= 0; i--) {
    const a = annotations[i];
    if (a.page !== page) continue;
    if (a.rects.some((r) => pt.x >= r.x - pad && pt.x <= r.x + r.w + pad && pt.y >= r.y - pad && pt.y <= r.y + r.h + pad)) {
      return a;
    }
  }
  return null;
}
