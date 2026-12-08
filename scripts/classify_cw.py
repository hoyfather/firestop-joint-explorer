"""바닥-커튼월 세부 PDF 앞부분 글자로 외벽 형태·프레임·단열재(심재)를 자동 분류.
분류할 근거를 찾지 못하면 None (사람이 확인)."""
import re
FORMS = ('프레임형 커튼월', '그라스울 샌드위치패널')
INS = (('PF 보드', r'PF'), ('NF 보드', r'NF'), ('미네랄울', r'미네랄울|암면'), ('그라스울', r'그라스울|글라스울|유리섬유'))

def _compact(text):
    t = text or ''
    return re.sub(r'\s+', '', t)

def _first_ins(window):
    best = None
    for name, pat in INS:
        m = re.search(pat, window, re.I)
        if m and (best is None or m.start() < best[1]):
            best = (name, m.start())
    return best[0] if best else None

def _snip(c, i, n=60):
    return c[max(0, i - 10): i + n]

def classify(text):
    c = _compact(text)
    if not c:
        return None
    # 외벽 형태
    m = re.search(r'(그라스울|글라스울)(샌드위치)?(판넬|패널)|샌드위치(판넬|패널)', c)
    sandwich = bool(m) and not re.search(r'백(판넬|패널)$', c[:m.start() + 1] if m else '')
    # 프레임: '프레임' 바로 앞 12자 안의 재질
    frame = 'PDF상 프레임 미명시'; fev = None
    sr = re.search(r'스틸롤포밍|커튼월프레임[①-⑳]?스틸', c)
    if sr: frame = '스틸 프레임'; fev = sr.start()
    for fm in ([] if sr else re.finditer(r'프레임|샷시', c)):
        before = c[max(0, fm.start() - 12): fm.start()]
        if '스틸' in before or '강재' in before:
            frame = '스틸 프레임'; fev = fm.start(); break
        if '알루미늄' in before:
            frame = '알루미늄 프레임'; fev = fm.start(); break
    # 단열재(심재)
    if sandwich:
        ins = '그라스울'; iev = m.start()
    else:
        ins = None; iev = None
        # 우선순위: 백패널 단열재 > 커튼월 부위(내화채움 부위 전까지) > 백판넬 부위·마감재 > 백판넬
        for anchor in (r'백(패널|판넬)단열재', r'커튼월부위', r'백(패널|판넬)부위', r'백(패널|판넬)마감재', r'백(패널|판넬)'):
            a = re.search(anchor, c)
            if a:
                end = a.end() + 160
                if anchor == r'커튼월부위':
                    stop = re.search(r'내화채움|방화커버부위', c[a.end():])
                    if stop: end = min(end, a.end() + stop.start())
                ins = _first_ins(c[a.end(): end])
                if ins:
                    iev = a.start(); break
    if not ins:
        return None
    form = FORMS[1] if sandwich else FORMS[0]
    if not sandwich and frame == 'PDF상 프레임 미명시':
        return None          # 프레임형인데 프레임 재질을 못 찾으면 사람이 확인
    parts = []
    if sandwich: parts.append('판넬: …' + _snip(c, m.start()) + '…')
    if fev is not None: parts.append('프레임: …' + _snip(c, fev) + '…')
    if iev is not None and not sandwich: parts.append('단열재: …' + _snip(c, iev, 80) + '…')
    return {'form': form, 'frame': frame, 'insulation': ins,
            'evidence': '자동 분류(세부 PDF 1~2쪽 글자) · ' + ' / '.join(parts)}
