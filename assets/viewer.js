// PDF.js 기반 세부 인정내용 뷰어 (연속 스크롤 + 이전/다음 쪽 이동).
// pdf.min.mjs / pdf.worker.min.mjs 는 배포 시 같은 폴더에 생성됩니다.
let generation = 0;
let docTask = null;
let cleanup = null;

(function injectStyle() {
  if (document.getElementById('pdf-scroll-style')) return;
  const s = document.createElement('style');
  s.id = 'pdf-scroll-style';
  s.textContent = `
.pdf-canvas{display:flex;flex-direction:column;align-items:center;gap:14px}
.pdf-canvas>canvas{display:none}
.pdf-pg{position:relative;flex:0 0 auto;background:#fff;box-shadow:0 1px 6px rgba(0,0,0,.2)}
.pdf-canvas .pdf-pg canvas{display:block;width:100%;height:100%;max-width:none;box-shadow:none}
.pdf-canvas .pdf-pg .pdf-pgno{position:absolute;right:6px;bottom:4px;font:11px/1.4 ui-monospace,monospace;color:#888;background:rgba(255,255,255,.85);padding:0 4px;border-radius:3px}`;
  document.head.append(s);
})();

window.startPdfViewer = async function (url) {
  const gen = ++generation;
  if (cleanup) { cleanup(); cleanup = null; }
  if (docTask) { docTask.destroy(); docTask = null; }
  const viewer = document.querySelector('#pdfViewer');
  if (!viewer || !url) return;
  const message = viewer.querySelector('.pdf-message');
  const box = viewer.querySelector('.pdf-canvas');
  const label = viewer.querySelector('.pdf-page');
  const prev = viewer.querySelector('[data-pdf-previous]');
  const next = viewer.querySelector('[data-pdf-next]');
  const zin = viewer.querySelector('[data-pdf-zoom-in]');
  const zout = viewer.querySelector('[data-pdf-zoom-out]');
  const fit = viewer.querySelector('[data-pdf-fit]');
  const full = viewer.querySelector('[data-pdf-full]');
  const fail = () => { if (gen === generation) message.textContent = '문서를 표시하지 못했습니다. "PDF 저장" 또는 "연구원 출처 공고"에서 원문을 확인하세요.'; };
  try {
    const pdfjs = await import('./pdf.min.mjs');
    if (gen !== generation) return;
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.mjs', import.meta.url).href;
    docTask = pdfjs.getDocument(url);
    const pdf = await docTask.promise;
    if (gen !== generation) return;

    // 쪽마다 자리(placeholder)를 만들어 두고, 보이는 쪽 근처만 그린다.
    const sizes = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const p = await pdf.getPage(i);
      if (gen !== generation) return;
      const v = p.getViewport({ scale: 1 });
      sizes.push({ w: v.width, h: v.height });
    }
    const pages = sizes.map((_, i) => {
      const el = document.createElement('div');
      el.className = 'pdf-pg';
      el.dataset.page = i + 1;
      const no = document.createElement('span');
      no.className = 'pdf-pgno';
      no.textContent = (i + 1) + ' / ' + pdf.numPages;
      el.append(no);
      box.append(el);
      return { el, canvas: null, task: null, scale: 0 };
    });
    message.textContent = '';
    message.hidden = true;

    let zoom = 1;
    let current = 1;
    let baseScale = 1;
    const ratio = () => Math.min(window.devicePixelRatio || 1, 2);

    function layout() {
      const avail = Math.max(240, box.clientWidth - 24);
      baseScale = Math.min(2, avail / sizes[0].w);
      const s = baseScale * zoom;
      pages.forEach((pg, i) => {
        pg.el.style.width = Math.floor(sizes[i].w * s) + 'px';
        pg.el.style.height = Math.floor(sizes[i].h * s) + 'px';
      });
      fit.disabled = zoom === 1;
    }

    function release(pg) {
      if (pg.task) { pg.task.cancel(); pg.task = null; }
      if (pg.canvas) { pg.canvas.width = 0; pg.canvas.height = 0; pg.canvas.remove(); pg.canvas = null; }
      pg.scale = 0;
    }

    async function draw(i) {
      const pg = pages[i];
      const s = baseScale * zoom;
      if (pg.scale === s || pg.task) return;
      const page = await pdf.getPage(i + 1);
      if (gen !== generation) return;
      const viewport = page.getViewport({ scale: s });
      const r = ratio();
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width * r);
      canvas.height = Math.floor(viewport.height * r);
      const task = page.render({ canvasContext: canvas.getContext('2d'), viewport, transform: r === 1 ? null : [r, 0, 0, r, 0, 0] });
      pg.task = task;
      try {
        await task.promise;
        if (gen !== generation || pg.task !== task) return;
        if (pg.canvas) pg.canvas.remove();
        pg.canvas = canvas;
        pg.el.prepend(canvas);
        pg.scale = s;
      } catch (err) {
        if (err && err.name !== 'RenderingCancelledException') throw err;
      } finally {
        if (pg.task === task) pg.task = null;
      }
    }

    function pageAtCenter() {
      const mid = box.scrollTop + box.clientHeight / 2;
      for (let i = 0; i < pages.length; i++) {
        const el = pages[i].el;
        if (el.offsetTop + el.offsetHeight >= mid) return i + 1;
      }
      return pages.length;
    }

    function refresh() {
      if (gen !== generation) return;
      current = pageAtCenter();
      label.textContent = current + ' / ' + pdf.numPages;
      prev.disabled = current <= 1;
      next.disabled = current >= pdf.numPages;
      const top = box.scrollTop - box.clientHeight;
      const bottom = box.scrollTop + box.clientHeight * 2;
      pages.forEach((pg, i) => {
        const a = pg.el.offsetTop, b = a + pg.el.offsetHeight;
        if (b >= top && a <= bottom) draw(i).catch(fail);
        else if (Math.abs(i + 1 - current) > 4) release(pg);
      });
    }

    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => { ticking = false; refresh(); });
    };
    box.addEventListener('scroll', onScroll, { passive: true });

    function goTo(n) {
      n = Math.max(1, Math.min(pdf.numPages, n));
      const el = pages[n - 1].el;
      box.scrollTo({ top: el.offsetTop - parseFloat(getComputedStyle(box).paddingTop || 0), behavior: 'auto' });
      refresh();
    }

    function relayout(keepPage) {
      const p = keepPage || current;
      layout();
      goTo(p);
    }

    prev.onclick = () => goTo(current - 1);
    next.onclick = () => goTo(current + 1);
    zin.onclick = () => { zoom = Math.min(3, zoom + 0.25); relayout(); };
    zout.onclick = () => { zoom = Math.max(0.5, zoom - 0.25); relayout(); };
    fit.onclick = () => { zoom = 1; relayout(); };
    viewer.tabIndex = 0;
    viewer.onkeydown = ev => {
      if (ev.key === 'ArrowRight' || ev.key === 'PageDown') { ev.preventDefault(); goTo(current + 1); }
      if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); goTo(current - 1); }
    };

    if (full && document.fullscreenEnabled && viewer.requestFullscreen) {
      full.hidden = false;
      full.onclick = async () => {
        try { if (document.fullscreenElement) await document.exitFullscreen(); else await viewer.requestFullscreen(); }
        catch (_) { full.hidden = true; }
      };
      document.onfullscreenchange = () => {
        if (gen !== generation) return;
        full.textContent = document.fullscreenElement === viewer ? '전체 화면 닫기' : '전체 화면';
        relayout(current);
      };
    }

    let lastWidth = box.clientWidth, timer, ro = null;
    if ('ResizeObserver' in window) {
      ro = new ResizeObserver(() => {
        if (Math.abs(box.clientWidth - lastWidth) < 20) return;
        lastWidth = box.clientWidth; clearTimeout(timer); timer = setTimeout(() => relayout(current), 200);
      });
      ro.observe(box);
    }

    cleanup = () => {
      box.removeEventListener('scroll', onScroll);
      if (ro) ro.disconnect();
      clearTimeout(timer);
      pages.forEach(release);
    };

    layout();
    box.scrollTop = 0;
    refresh();
  } catch (err) {
    fail();
  }
};

const initial = document.querySelector('#pdfViewer');
if (initial) window.startPdfViewer(initial.dataset.url);
