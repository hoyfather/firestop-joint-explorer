// PDF.js 기반 세부 인정내용 뷰어
// - 연속 스크롤 + 이전/다음 쪽 이동
// - 너비 맞춤 / 쪽 맞춤 / 확대·축소
// - 선택 도구: 글자 위를 끌면 텍스트 선택, 빈 곳·그림 위를 끌면 영역을 이미지로 복사·저장
// - 손바닥 도구: 끌어서 문서 이동
// pdf.min.mjs / pdf.worker.min.mjs 는 배포 시 같은 폴더에 생성됩니다.
let generation = 0;
let docTask = null;
let cleanup = null;
let tool = 'select';      // 'select' | 'hand' (문서를 바꿔도 유지)
let fitMode = 'width';    // 'width' | 'page'

(function injectStyle() {
  if (document.getElementById('pdf-scroll-style')) return;
  const s = document.createElement('style');
  s.id = 'pdf-scroll-style';
  s.textContent = `
.pdf-canvas{display:flex;flex-direction:column;align-items:center;gap:14px;position:relative}
.pdf-canvas>canvas{display:none}
.pdf-pg{position:relative;flex:0 0 auto;background:#fff;box-shadow:0 1px 6px rgba(0,0,0,.2);--scale-round-x:1px;--scale-round-y:1px}
.pdf-canvas .pdf-pg>canvas{position:absolute;inset:0;display:block;width:100%;height:100%;max-width:none;box-shadow:none}
.pdf-controls button[aria-pressed="true"]{background:var(--pdf-on-bg,rgba(255,255,255,.2));border-color:var(--pdf-on-line,rgba(255,255,255,.6));color:var(--pdf-on-ink,inherit)}
.pdf-controls .pdf-group{display:inline-flex;gap:4px}
.pdf-controls button.pdf-icon{display:inline-flex;align-items:center;justify-content:center;padding:5px 8px;min-width:36px}
.pdf-hand .pdf-pg,.pdf-hand .textLayer :is(span,br){cursor:grab}
.pdf-hand.pdf-grabbing,.pdf-hand.pdf-grabbing *{cursor:grabbing!important}
.pdf-hand .textLayer{pointer-events:none}
.pdf-hand{user-select:none;-webkit-user-select:none}
.pdf-select .pdf-pg{cursor:crosshair}
.pdf-marquee{position:absolute;z-index:3;border:1.5px dashed #0b62d6;background:rgba(11,98,214,.1);pointer-events:none}
.pdf-snap{position:absolute;z-index:4;display:flex;gap:4px;padding:4px;background:#16181d;border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,.3)}
.pdf-snap button{font:12px/1.2 inherit;color:#e8eef5;background:transparent;border:1px solid rgba(255,255,255,.3);border-radius:4px;padding:5px 8px;cursor:pointer;white-space:nowrap}
.pdf-snap button:hover{border-color:#fff}
/* PDF.js 5 텍스트 레이어 */
.textLayer{color-scheme:only light;position:absolute;text-align:initial;inset:0;overflow:clip;opacity:1;line-height:1;-webkit-text-size-adjust:none;text-size-adjust:none;forced-color-adjust:none;transform-origin:0 0;caret-color:CanvasText;z-index:1;--min-font-size:1;--text-scale-factor:calc(var(--total-scale-factor) * var(--min-font-size));--min-font-size-inv:calc(1 / var(--min-font-size))}
.textLayer :is(span,br){color:transparent;position:absolute;white-space:pre;cursor:text;transform-origin:0% 0%}
.textLayer>:not(.markedContent),.textLayer .markedContent span:not(.markedContent){z-index:1;--font-height:0;font-size:calc(var(--text-scale-factor) * var(--font-height));--scale-x:1;--rotate:0deg;transform:rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv))}
.textLayer .markedContent{display:contents}
.textLayer span[role="img"]{user-select:none;cursor:default}
.textLayer ::selection{background:rgba(0,90,255,.28)}
.textLayer br::selection{background:transparent}
.textLayer .endOfContent{display:block;position:absolute;inset:100% 0 0;z-index:0;cursor:default;user-select:none}
.textLayer.selecting .endOfContent{top:0}
#pdf-print{display:none}
@media print{
  @page{size:auto;margin:0}
  body>*:not(#pdf-print),body::before{display:none!important}
  html,body{background:#fff!important;padding:0!important;margin:0!important}
  #pdf-print{display:block}
  .pdf-print-page{height:100vh;display:flex;align-items:center;justify-content:center;overflow:hidden;break-after:page;page-break-after:always}
  .pdf-print-page:last-child{break-after:auto;page-break-after:auto}
  .pdf-print-page img{max-width:100%;max-height:100%;display:block}
}`;
  document.head.append(s);
})();

const say = msg => { try { if (window.toast) window.toast(msg); } catch (_) {} };

async function saveBlob(blob, name) {
  if ('claude' in window) {
    let dl = null;
    try { dl = await window.claude.use('downloads'); } catch (_) { dl = null; }
    if (!dl) { say('이 화면에서는 파일 저장을 쓸 수 없습니다. "이미지 복사"를 이용하세요.'); return; }
    try { await dl.save({ filename: name, data: blob }); say('이미지를 저장했습니다'); }
    catch (err) { if (!err || err.code !== 'declined') say('이미지를 저장하지 못했습니다.'); }
    return;
  }
  const u = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = u; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 5000);
}

const svg = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
const ICON_SELECT = svg('<path d="M5.5 3.5 18.5 11l-6 1.7-3.2 5.8z"/><path d="m12.6 12.8 4.4 6.2"/>');
const ICON_HAND = svg('<path d="M8 13.5V6a1.5 1.5 0 0 1 3 0v5.5"/><path d="M11 11V4.5a1.5 1.5 0 0 1 3 0V11"/><path d="M14 11V6a1.5 1.5 0 0 1 3 0v6"/><path d="M17 9.5a1.5 1.5 0 0 1 3 0V15a7 7 0 0 1-7 7h-1.4a6 6 0 0 1-4.7-2.3l-3.1-4a1.6 1.6 0 0 1 2.5-2L8 15.5"/>');

function makeButton(text, attrs) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  Object.entries(attrs || {}).forEach(([k, v]) => b.setAttribute(k, v));
  return b;
}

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
  const fitW = viewer.querySelector('[data-pdf-fit]');
  const full = viewer.querySelector('[data-pdf-full]');

  // 도구·쪽 맞춤 버튼 추가 (index.html 수정 없이)
  const toolGroup = document.createElement('span');
  toolGroup.className = 'pdf-group';
  toolGroup.setAttribute('role', 'group');
  toolGroup.setAttribute('aria-label', '도구');
  const selBtn = makeButton('', { 'data-pdf-tool': 'select', 'aria-label': '선택 도구', title: '선택 도구 (V)\n글자 위를 끌면 텍스트 선택, 빈 곳·그림 위를 끌면 영역 이미지' });
  const handBtn = makeButton('', { 'data-pdf-tool': 'hand', 'aria-label': '손바닥 도구', title: '손바닥 도구 (H)\n끌어서 문서 이동. 선택 도구에서는 스페이스바를 누른 채 끌기' });
  selBtn.innerHTML = ICON_SELECT;
  handBtn.innerHTML = ICON_HAND;
  selBtn.classList.add('pdf-icon');
  handBtn.classList.add('pdf-icon');
  toolGroup.append(selBtn, handBtn);
  next.after(toolGroup);
  fitW.textContent = '너비 맞춤';
  fitW.title = '문서 너비를 화면에 맞춤';
  const fitP = makeButton('쪽 맞춤', { 'data-pdf-fit-page': '', title: '한 쪽 전체가 보이게 맞춤' });
  fitW.after(fitP);
  // 인쇄: 일반 웹사이트에서만 (Claude 페이지는 인쇄 창을 열 수 없음)
  const printBtn = ('claude' in window) ? null : makeButton('인쇄', { title: '세부 인정내용 원문 전체 인쇄' });
  if (printBtn) (full || zin).before(printBtn);

  const fail = () => { if (gen === generation) { message.hidden = false; message.textContent = '문서를 표시하지 못했습니다. "PDF 저장" 또는 "연구원 출처 공고"에서 원문을 확인하세요.'; } };
  try {
    const pdfjs = await import('./pdf.min.mjs');
    if (gen !== generation) return;
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.mjs', import.meta.url).href;
    docTask = pdfjs.getDocument(url);
    const pdf = await docTask.promise;
    if (gen !== generation) return;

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
      el.setAttribute('aria-label', (i + 1) + '쪽');
      box.append(el);
      return { el, canvas: null, text: null, textTask: null, task: null, scale: 0 };
    });
    message.textContent = '';
    message.hidden = true;

    let zoom = 1;
    let current = 1;
    let scale = 1;
    const ratio = () => Math.min(window.devicePixelRatio || 1, 2);

    function computeScale() {
      const pad = 24;
      const ref = sizes[Math.max(0, current - 1)] || sizes[0];
      const byW = Math.max(240, box.clientWidth - pad) / ref.w;
      const byH = Math.max(200, box.clientHeight - pad) / ref.h;
      const base = fitMode === 'page' ? Math.min(byW, byH) : Math.min(2, byW);
      return base * zoom;
    }

    function layout() {
      scale = computeScale();
      pages.forEach((pg, i) => {
        pg.el.style.width = Math.floor(sizes[i].w * scale) + 'px';
        pg.el.style.height = Math.floor(sizes[i].h * scale) + 'px';
        pg.el.style.setProperty('--total-scale-factor', scale);
        pg.el.style.setProperty('--scale-factor', scale);
      });
      fitW.setAttribute('aria-pressed', String(fitMode === 'width' && zoom === 1));
      fitP.setAttribute('aria-pressed', String(fitMode === 'page' && zoom === 1));
      fitW.disabled = false;
    }

    function release(pg) {
      if (pg.task) { pg.task.cancel(); pg.task = null; }
      if (pg.textTask) { try { pg.textTask.cancel(); } catch (_) {} pg.textTask = null; }
      if (pg.canvas) { pg.canvas.width = 0; pg.canvas.height = 0; pg.canvas.remove(); pg.canvas = null; }
      if (pg.text) { pg.text.remove(); pg.text = null; }
      pg.scale = 0;
    }

    async function draw(i) {
      const pg = pages[i];
      const s = scale;
      if (pg.scale === s || pg.task) return;
      const page = await pdf.getPage(i + 1);
      if (gen !== generation || s !== scale) return;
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
        return;
      } finally {
        if (pg.task === task) pg.task = null;
      }
      // 텍스트 레이어 (글자가 없는 스캔 PDF는 비어 있음)
      if (pg.text) { pg.text.remove(); pg.text = null; }
      const div = document.createElement('div');
      div.className = 'textLayer';
      pg.el.append(div);
      pg.text = div;
      try {
        const tl = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: div, viewport });
        pg.textTask = tl;
        await tl.render();
        const end = document.createElement('div');
        end.className = 'endOfContent';
        div.append(end);
      } catch (_) {
        /* 텍스트를 못 읽어도 화면 표시는 유지 */
      } finally {
        pg.textTask = null;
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
      const padTop = parseFloat(getComputedStyle(box).paddingTop) || 0;
      box.scrollTo({ top: el.offsetTop - padTop, behavior: 'auto' });
      refresh();
    }

    function relayout(keepPage) {
      const p = keepPage || current;
      closeSnap();
      layout();
      goTo(p);
    }

    async function printAll() {
      if (!printBtn || printBtn.disabled) return;
      printBtn.disabled = true;
      const old = document.getElementById('pdf-print');
      if (old) dropPrint(old);
      const holder = document.createElement('div');
      holder.id = 'pdf-print';
      try {
        for (let i = 1; i <= pdf.numPages; i++) {
          printBtn.textContent = `준비 ${i}/${pdf.numPages}`;
          const page = await pdf.getPage(i);
          if (gen !== generation) { dropPrint(holder); return; }
          const base = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale: Math.min(2.5, 1700 / base.width) });
          const cv = document.createElement('canvas');
          cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
          const ctx = cv.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          const blob = await new Promise((res, rej) => cv.toBlob(b => (b ? res(b) : rej(new Error('blob'))), 'image/jpeg', 0.92));
          cv.width = 0; cv.height = 0;
          const sheet = document.createElement('div');
          sheet.className = 'pdf-print-page';
          const img = new Image();
          img.alt = i + '쪽';
          img.src = URL.createObjectURL(blob);
          sheet.append(img);
          holder.append(sheet);
        }
        document.body.append(holder);
        await Promise.all([...holder.querySelectorAll('img')].map(im => im.decode().catch(() => {})));
        const done = () => { window.removeEventListener('afterprint', done); dropPrint(holder); };
        window.addEventListener('afterprint', done);
        window.print();
      } catch (_) {
        dropPrint(holder);
        say('인쇄를 준비하지 못했습니다. "PDF 저장" 후 인쇄하세요.');
      } finally {
        printBtn.disabled = false;
        printBtn.textContent = '인쇄';
      }
    }
    function dropPrint(h) { h.querySelectorAll('img').forEach(im => URL.revokeObjectURL(im.src)); h.remove(); }
    if (printBtn) printBtn.onclick = printAll;
    prev.onclick = () => goTo(current - 1);
    next.onclick = () => goTo(current + 1);
    zin.onclick = () => { zoom = Math.min(4, +(zoom + 0.25).toFixed(2)); relayout(); };
    zout.onclick = () => { zoom = Math.max(0.25, +(zoom - 0.25).toFixed(2)); relayout(); };
    fitW.onclick = () => { fitMode = 'width'; zoom = 1; relayout(); };
    fitP.onclick = () => { fitMode = 'page'; zoom = 1; relayout(); };

    // ---- 도구 ----
    function setTool(t) {
      tool = t;
      selBtn.setAttribute('aria-pressed', String(t === 'select'));
      handBtn.setAttribute('aria-pressed', String(t === 'hand'));
      box.classList.toggle('pdf-hand', t === 'hand');
      box.classList.toggle('pdf-select', t === 'select');
      if (t === 'hand') { closeSnap(); try { window.getSelection().removeAllRanges(); } catch (_) {} }
    }
    selBtn.onclick = () => setTool('select');
    handBtn.onclick = () => setTool('hand');

    // 손바닥: 끌어서 이동 (마우스·펜. 터치는 브라우저 기본 스크롤)
    let drag = null;
    let spaceHeld = false;
    function startPan(ev) {
      drag = { x: ev.clientX, y: ev.clientY, left: box.scrollLeft, top: box.scrollTop, id: ev.pointerId };
      box.classList.add('pdf-grabbing');
      try { box.setPointerCapture(ev.pointerId); } catch (_) {}
      ev.preventDefault();
    }

    // 선택: 빈 곳·그림 위를 끌면 영역 이미지
    let marq = null;
    let snap = null;
    function closeSnap() {
      if (snap) { snap.remove(); snap = null; }
      if (marq && marq.div) marq.div.remove();
      marq = null;
    }
    function startMarquee(ev, pg) {
      closeSnap();
      try { window.getSelection().removeAllRanges(); } catch (_) {}
      const rect = pg.el.getBoundingClientRect();
      const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
      const div = document.createElement('div');
      div.className = 'pdf-marquee';
      pg.el.append(div);
      marq = { pg, x0: x, y0: y, x1: x, y1: y, div, id: ev.pointerId, active: true };
      try { box.setPointerCapture(ev.pointerId); } catch (_) {}
      ev.preventDefault();
    }
    function drawMarquee() {
      const { x0, y0, x1, y1, div } = marq;
      div.style.left = Math.min(x0, x1) + 'px';
      div.style.top = Math.min(y0, y1) + 'px';
      div.style.width = Math.abs(x1 - x0) + 'px';
      div.style.height = Math.abs(y1 - y0) + 'px';
    }
    // 선택 영역을 화면 배율과 관계없이 2배 이상 해상도로 다시 그려 PNG로 만든다
    async function cropBlob(m) {
      const cw = m.pg.el.clientWidth, ch = m.pg.el.clientHeight;
      const x = Math.max(0, Math.min(m.x0, m.x1)), y = Math.max(0, Math.min(m.y0, m.y1));
      const w = Math.min(cw, Math.max(m.x0, m.x1)) - x, h = Math.min(ch, Math.max(m.y0, m.y1)) - y;
      const page = await pdf.getPage(+m.pg.el.dataset.page);
      const k = Math.max(2, ratio());
      const viewport = page.getViewport({ scale: m.scale * k });
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(w * k));
      out.height = Math.max(1, Math.round(h * k));
      const ctx = out.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, out.width, out.height);
      await page.render({ canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -x * k, -y * k] }).promise;
      return await new Promise((res, rej) => out.toBlob(b => (b ? res(b) : rej(new Error('blob'))), 'image/png'));
    }
    function showSnap(m) {
      const mm = { ...m, scale };
      const pgNo = m.pg.el.dataset.page;
      snap = document.createElement('div');
      snap.className = 'pdf-snap';
      const copyBtn = makeButton('이미지 복사');
      const saveBtn = makeButton('PNG 저장');
      const closeBtn = makeButton('닫기', { 'aria-label': '영역 선택 닫기' });
      snap.append(copyBtn, saveBtn, closeBtn);
      m.pg.el.append(snap);
      const right = Math.max(m.x0, m.x1), bottom = Math.max(m.y0, m.y1) + 6;
      snap.style.left = Math.max(0, Math.min(right - snap.offsetWidth, m.pg.el.clientWidth - snap.offsetWidth)) + 'px';
      snap.style.top = Math.max(0, Math.min(bottom, m.pg.el.clientHeight - snap.offsetHeight - 4)) + 'px';
      const name = () => {
        const base = (document.querySelector('#detail .code')?.textContent || 'PDF').trim().replace(/[\\/:*?"<>|\s]+/g, '_');
        return `${base}_${pgNo}쪽_영역.png`;
      };
      copyBtn.onclick = () => {
        try {
          if (!navigator.clipboard || !window.ClipboardItem) throw new Error('no clipboard');
          const item = new ClipboardItem({ 'image/png': cropBlob(mm) });
          navigator.clipboard.write([item]).then(
            () => { say('선택 영역을 이미지로 복사했습니다'); closeSnap(); },
            () => say('이미지 복사가 막혀 있습니다. "PNG 저장"을 이용하세요.'));
        } catch (_) { say('이미지 복사가 막혀 있습니다. "PNG 저장"을 이용하세요.'); }
      };
      saveBtn.onclick = async () => {
        saveBtn.disabled = true;
        try { await saveBlob(await cropBlob(mm), name()); closeSnap(); }
        catch (_) { say('이미지를 만들지 못했습니다.'); saveBtn.disabled = false; }
      };
      closeBtn.onclick = closeSnap;
    }

    const onDown = ev => {
      if (ev.target.closest('.pdf-snap')) return;
      if (ev.pointerType === 'touch') return;
      if (ev.button === 1 || (ev.button === 0 && (tool === 'hand' || spaceHeld))) { startPan(ev); return; }
      if (ev.button !== 0) return;
      const pgEl = ev.target.closest('.pdf-pg');
      if (!pgEl) return;
      const pg = pages[+pgEl.dataset.page - 1];
      if (ev.target.matches('.textLayer span:not([role="img"]), .textLayer br')) {
        closeSnap();
        if (pg.text) pg.text.classList.add('selecting');
        return;                                   // 브라우저 기본 텍스트 선택
      }
      startMarquee(ev, pg);
    };
    const onMove = ev => {
      if (drag && ev.pointerId === drag.id) {
        box.scrollLeft = drag.left - (ev.clientX - drag.x);
        box.scrollTop = drag.top - (ev.clientY - drag.y);
        return;
      }
      if (marq && marq.active && ev.pointerId === marq.id) {
        const rect = marq.pg.el.getBoundingClientRect();
        marq.x1 = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
        marq.y1 = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
        drawMarquee();
      }
    };
    const onUp = ev => {
      box.querySelectorAll('.textLayer.selecting').forEach(t => t.classList.remove('selecting'));
      if (drag && ev.pointerId === drag.id) {
        drag = null;
        box.classList.remove('pdf-grabbing');
        return;
      }
      if (marq && marq.active && ev.pointerId === marq.id) {
        marq.active = false;
        if (Math.abs(marq.x1 - marq.x0) < 8 || Math.abs(marq.y1 - marq.y0) < 8) closeSnap();
        else showSnap(marq);
      }
    };
    const noDrag = ev => ev.preventDefault();          // 선택한 글자·그림을 끌어 옮기는 브라우저 기본 동작 막기
    box.addEventListener('dragstart', noDrag);
    box.addEventListener('pointerdown', onDown);
    box.addEventListener('pointermove', onMove);
    box.addEventListener('pointerup', onUp);
    box.addEventListener('pointercancel', onUp);

    viewer.tabIndex = 0;
    viewer.onkeydown = ev => {
      if (ev.target.closest('input,select,textarea')) return;
      const plain = !ev.ctrlKey && !ev.metaKey && !ev.altKey;
      if (ev.key === 'ArrowRight' || ev.key === 'PageDown') { ev.preventDefault(); goTo(current + 1); }
      else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); goTo(current - 1); }
      else if (ev.key === 'Escape') closeSnap();
      else if (plain && (ev.key === 'h' || ev.key === 'H')) setTool('hand');
      else if (plain && (ev.key === 'v' || ev.key === 'V')) setTool('select');
      else if (ev.key === ' ' && tool === 'select' && !ev.target.closest('button')) {
        ev.preventDefault();
        if (!spaceHeld) { spaceHeld = true; box.classList.add('pdf-hand'); }
      }
    };
    viewer.onkeyup = ev => {
      if (ev.key === ' ' && spaceHeld) { spaceHeld = false; if (tool === 'select') box.classList.remove('pdf-hand'); }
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

    let lastW = box.clientWidth, lastH = box.clientHeight, timer, ro = null;
    if ('ResizeObserver' in window) {
      ro = new ResizeObserver(() => {
        const dw = Math.abs(box.clientWidth - lastW), dh = Math.abs(box.clientHeight - lastH);
        if (dw < 20 && (fitMode !== 'page' || dh < 20)) return;
        lastW = box.clientWidth; lastH = box.clientHeight;
        clearTimeout(timer); timer = setTimeout(() => relayout(current), 200);
      });
      ro.observe(box);
    }

    cleanup = () => {
      box.removeEventListener('scroll', onScroll);
      box.removeEventListener('dragstart', noDrag);
      box.removeEventListener('pointerdown', onDown);
      box.removeEventListener('pointermove', onMove);
      box.removeEventListener('pointerup', onUp);
      box.removeEventListener('pointercancel', onUp);
      if (ro) ro.disconnect();
      clearTimeout(timer);
      closeSnap();
      pages.forEach(release);
    };

    setTool(tool);
    layout();
    box.scrollTop = 0;
    refresh();
  } catch (err) {
    fail();
  }
};

const initial = document.querySelector('#pdfViewer');
if (initial) window.startPdfViewer(initial.dataset.url);
