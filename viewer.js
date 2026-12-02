// 뷰어: ?src=<file:// URL> 의 마크다운을 읽어 A4 미리보기로 보여주고, PDF(인쇄) / .docx 로 저장한다.
// F5 로 다시 불러와도 보던 자리가 유지되도록 "화면 맨 위에 보이던 블록"을 기억해 두었다가 복원한다.
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var READONLY = true;                   // ezMD 읽기전용 (대표님 2026-11-25): 보기만. 형광펜 · 삭제선 · 주석을 넣고 고치는 것은 ezMD 프로그램에서
  var AI_GUIDE = AI_INSTRUCTION_BLOCK + '\n\n' + [
    '[검토 표시 (ezMD) — 사람이 넣은 지시입니다. md 주석이라 다른 뷰어에서는 보이지 않습니다]',
    '- 형광펜 <!--hl:K-->글<!--/hl--> : K = y 노랑 · r 빨강 · m 마젠타 · g 녹색 · c 시안 · n 갈색 · p 분홍. w 는 칠이 아니라 회색 글자(덜 중요).',
    '- 삭제선 <!--del-->글<!--/del--> : 사람이 "지우자"고 표시한 글. 표의 열 전체는 <!--del:v-->글<!--/del-->.',
    '- 주석 <!--cmt@K:메모-->글<!--/cmt--> : 그 표시에 대한 사람의 말 (지시). @K 는 붙은 표시의 종류 (형광펜 색, s 삭제선, o 열 삭제선). 메모 안의 %2D = -, %3E = >, %0A = 줄바꿈, %25 = %. 메모가 비어 있을 수 있다.',
    '- 세기: 열 삭제(|) > 행 삭제(=) > 칸 삭제(-) > 회색 글자 > 형광펜.',
    '- 표시를 반영해 고친 뒤에는 처리한 표시(와 그 주석)만 지운다. 처리하지 않은 표시는 그대로 둔다.',
    '- 이 파일이 ezMD 프로그램에 열려 있으면 http://127.0.0.1:8860/api/status 로 확인하고, /api/lock 으로 잠근 뒤 고치고 /api/unlock 으로 푼다. 열려 있지 않으면 그냥 고쳐도 된다.'
  ].join('\n');
  var params = new URLSearchParams(location.search);
  var src = params.get('src');
  var pasteMode = !src && params.has('paste');     // viewer.html?paste=1 : 파일 없이 붙여넣은 md 를 보는 모드
  if (!src && !pasteMode) { location.replace('help.html'); return; }
  var srcNoHash = (src || '').split('#')[0];
  var PKEY = 'mdview.pasteText';                   // 붙여넣은 글은 세션 저장소에 두어 F5 로 새로고침해도 유지한다
  // 새로 만들어 저장한 .md 파일의 핸들: 저장한 뒤에는 이 파일을 이어서 읽는다 (새로고침·자동 갱신).
  // 핸들은 IndexedDB 에 탭별로 보관해서 F5 로 새로고침해도 이어진다. (탭 번호는 세션 저장소에 둔다)
  var fileHandle = null, hMod = 0, hSize = -1, TAB = '';
  try { TAB = sessionStorage.getItem('mdview.tab') || ''; if (!TAB) { TAB = String(Date.now()) + Math.random().toString(36).slice(2, 8); sessionStorage.setItem('mdview.tab', TAB); } } catch (e) { TAB = 'x'; }

  var toolbar = $('toolbar'), paper = $('paper'), statusEl = $('status'), fnameEl = $('fname');

  var lastMd = '';          // 마지막으로 읽어 온 파일 내용
  var pdfName = 'output.pdf';
  var ready = false;        // 첫 렌더링·위치 복원이 끝나기 전에는 스크롤 위치를 저장하지 않는다
  var restoring = false;    // 프로그램이 스크롤을 움직이는 동안 저장 방지
  var userMoved = false;    // 사용자가 직접 스크롤하면 늦은 보정(폰트 로딩 후)을 하지 않는다

  var SKEY = 'mdview.anchor:' + srcNoHash;

  /* ───────────── 유틸 ───────────── */
  function setStatus(msg, isErr) {
    statusEl.textContent = msg || '';
    statusEl.className = 'status' + (isErr ? ' err' : '');
  }

  // 알림 메시지창: 화면 위쪽 가운데의 연노랑 둥근 상자 한 줄 (저장·변환·복사 결과, 오류). 클릭하면 닫힌다.
  // 툴바에는 "파일에 저장하지 않음" 같은 계속 남는 상태 표시만 둔다 (setStatus).
  // EasyPT 형식 소리: 완료 = 더블 비프(1500Hz → 2200Hz), 경고 = 싱글 비프(사각파 800Hz)
  var AUD = null;
  function tones(list, type, gain) {
    try {
      AUD = AUD || new (window.AudioContext || window.webkitAudioContext)();
      if (AUD.state !== 'running') AUD.resume();
      var at = 0;
      list.forEach(function (fd) {
        var o = AUD.createOscillator(), g = AUD.createGain(), t0 = AUD.currentTime + at;
        o.type = type; o.frequency.value = fd[0]; g.gain.value = gain;
        o.connect(g); g.connect(AUD.destination); o.start(t0); o.stop(t0 + fd[1]);
        at += fd[1] + 0.03;
      });
    } catch (e) { /* 소리를 낼 수 없는 환경 */ }
  }
  function doneBeep() { tones([[1500, 0.05], [2200, 0.05]], 'sine', 0.09); }
  function warnBeep() { tones([[800, 0.09]], 'square', 0.06); }
  // EasyPT 형식 대화 상자 (#cdlg): btns = [[글, 누를 때 할 일, 파랑(.pri)?], ...]. 바깥 클릭·Esc 는 닫기
  function dlgBox(title, inner, btns) {
    var d = document.createElement('div');
    d.id = 'cdlg';
    d.innerHTML = '<div class="cbox"><div class="ct"></div><div class="cm"></div><div class="cb"></div></div>';
    d.querySelector('.ct').textContent = title;
    var cm = d.querySelector('.cm');
    if (typeof inner === 'string') cm.textContent = inner; else cm.appendChild(inner);
    var cb = d.querySelector('.cb');
    btns.forEach(function (bt) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = bt[0];
      if (bt[2]) b.className = 'pri';
      b.onclick = function () { if (bt[1] && bt[1]() === false) return; d.remove(); };
      cb.appendChild(b);
    });
    d.addEventListener('mousedown', function (e) { if (e.target === d) d.remove(); });
    d.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Escape') d.remove(); });
    document.body.appendChild(d);
    var first = cb.querySelector('button');
    if (first) first.focus();                       // 버리는 쪽이 아닌 첫 단추(취소)에 커서를 둔다
    return d;
  }

  var msgBox = null, msgTimer = 0;
  function notify(msg, isErr, ms) {
    if (msg && isErr) warnBeep();
    if (!msgBox) {
      msgBox = document.createElement('div');
      msgBox.className = 'msgbox';
      msgBox.hidden = true;
      msgBox.title = '클릭하면 닫힙니다';
      msgBox.addEventListener('click', function () { msgBox.hidden = true; });
      (document.getElementById('mdv-root') || document.body).appendChild(msgBox);
    }
    clearTimeout(msgTimer);
    if (!msg) { msgBox.hidden = true; return; }
    msgBox.textContent = msg;
    msgBox.hidden = false;
    var t = ms === undefined ? (isErr ? 4000 : 2200) : ms;      // ms 가 0 이면 다음 알림이 올 때까지 둔다
    if (t > 0) msgTimer = setTimeout(function () { msgBox.hidden = true; }, t);
    else {                                         // EasyPT stickyToast 처럼: 어디든 한 번 누르면 닫힌다
      var shown = msgBox.textContent;
      setTimeout(function () {
        window.addEventListener('mousedown', function () { if (msgBox.textContent === shown) msgBox.hidden = true; }, { once: true, capture: true });
      }, 400);
    }
  }
  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function fileLabel() {
    if (pasteMode) return fileHandle ? fileHandle.name : '(붙여넣은 글)';
    try { return decodeURIComponent(srcNoHash.split('/').pop()); } catch (e) { return srcNoHash; }
  }
  // 저장 파일명 기준: .md 파일 자체의 이름 (시험.md → 시험).  파일명에 쓸 수 없는 글자는 제거한다.
  function fileBaseName() {
    if (pasteMode && !fileHandle) return '';       // 저장하지 않은 붙여넣은 글은 첫 제목으로 이름을 정한다
    return fileLabel().replace(/\.(md|markdown)$/i, '').replace(/[\/:*?"<>|\\]/g, '').trim();
  }
  function decodeText(buf) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { /* UTF-8 아님 */ }
    try { return new TextDecoder('euc-kr').decode(buf); } catch (e) { /* 미지원 */ }
    return new TextDecoder('utf-8').decode(buf);
  }
  function idb() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open('mdviewer-ext', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function idbGet(key) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var q = db.transaction('kv').objectStore('kv').get(key);
        q.onsuccess = function () { res(q.result); };
        q.onerror = function () { rej(q.error); };
      });
    });
  }
  function idbSet(key, val) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var q = db.transaction('kv', 'readwrite').objectStore('kv').put(val, key);
        q.onsuccess = function () { res(); };
        q.onerror = function () { rej(q.error); };
      });
    });
  }
  function pasteText() {
    var t = '';
    try { t = sessionStorage.getItem(PKEY) || ''; } catch (e) { /* 무시 */ }
    return t;
  }
  function readSource() {
    if (pasteMode) {
      if (!fileHandle) return Promise.resolve(pasteText());
      return fileHandle.getFile().then(function (f) {
        hMod = f.lastModified; hSize = f.size;
        return f.arrayBuffer();
      }).then(decodeText).catch(function () { return pasteText(); });   // 권한을 잃었거나 파일이 옮겨졌으면 붙여넣었던 글을 보여 준다
    }
    return fetch(srcNoHash, { cache: 'no-store' }).then(function (res) {
      if (res.status >= 400) throw new Error('HTTP ' + res.status);
      return res.arrayBuffer();
    }).then(decodeText);
  }

  /* ───────────── 스크롤 위치(앵커) 저장/복원 ─────────────
     화면 맨 위에 보이던 블록(제목/문단/표 …)의 "내용 서명 + 순번 + 화면 상단에서의 거리"를 기억한다.
     F5 후에는 같은 서명의 블록을 찾아 같은 거리에 오도록 스크롤하므로,
     보이는 부분 위쪽 내용이 수정되어 길이가 바뀌어도 보던 내용이 그대로 보인다. */
  function sigOf(el) {
    return el.tagName + ':' + (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  }
  function toolbarBottom() { return toolbar.getBoundingClientRect().bottom; }

  function captureAnchor() {
    var blocks = paper.children;
    if (!blocks.length) return null;
    var top = toolbarBottom(), idx = blocks.length - 1, k;
    for (k = 0; k < blocks.length; k++) {
      if (blocks[k].getBoundingClientRect().bottom > top + 1) { idx = k; break; }
    }
    var sig = sigOf(blocks[idx]);
    return {
      idx: idx, sig: sig, pre: sig.slice(0, 28),
      off: Math.round(blocks[idx].getBoundingClientRect().top - top),
      y: Math.round(window.scrollY), n: blocks.length
    };
  }
  function saveAnchor() {
    if (!ready) return;
    var a = captureAnchor();
    if (!a) return;
    try { sessionStorage.setItem(SKEY, JSON.stringify(a)); } catch (e) { /* 무시 */ }
  }
  function loadSavedAnchor() {
    try { return JSON.parse(sessionStorage.getItem(SKEY) || 'null'); } catch (e) { return null; }
  }
  function jump(y) {
    restoring = true;
    window.scrollTo({ top: Math.max(0, y), left: 0, behavior: 'instant' });
    setTimeout(function () { restoring = false; }, 250);
  }
  function restoreAnchor(a) {
    if (!a) return;
    var blocks = paper.children;
    if (!blocks.length) return;
    if (a.y <= 0) { jump(0); return; }

    var target = -1, best = Infinity, k, d;
    // 1) 서명이 완전히 같은 블록 중 예전 순번에 가장 가까운 것
    for (k = 0; k < blocks.length; k++) {
      if (sigOf(blocks[k]) === a.sig) { d = Math.abs(k - a.idx); if (d < best) { best = d; target = k; } }
    }
    // 2) 앞부분(28자)만 같은 블록 (그 블록을 조금 고친 경우)
    if (target < 0) {
      best = Infinity;
      for (k = 0; k < blocks.length; k++) {
        if (sigOf(blocks[k]).indexOf(a.pre) === 0) { d = Math.abs(k - a.idx); if (d < best) { best = d; target = k; } }
      }
    }
    // 3) 블록 개수가 그대로면 같은 순번, 아니면 예전 픽셀 위치
    if (target < 0) {
      if (a.n === blocks.length) target = a.idx;
      else { jump(a.y); return; }
    }
    var abs = blocks[target].getBoundingClientRect().top + window.scrollY;
    jump(abs - toolbarBottom() - a.off);
  }

  var saveTimer = 0;
  window.addEventListener('scroll', function () {
    if (!ready || restoring) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveAnchor, 150);
  }, { passive: true });
  window.addEventListener('pagehide', saveAnchor);          // F5 / 닫기 직전
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') saveAnchor(); });
  ['wheel', 'touchstart', 'mousedown', 'keydown'].forEach(function (ev) {
    window.addEventListener(ev, function () { userMoved = true; }, { passive: true, capture: true });
  });

  /* ───────────── 렌더링 ───────────── */
  // 마크다운 안의 상대 경로 링크를 파일 위치 기준으로 풀어 주고, 다른 .md 는 이 뷰어로 연다.
  function fixLinks() {
    var links = paper.querySelectorAll('a[href]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i], h = a.getAttribute('href') || '';
      if (/^(https?:|mailto:)/i.test(h)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; continue; }
      if (h.charAt(0) === '#' || h === '') { a.addEventListener('click', function (e) { e.preventDefault(); }); continue; }
      try {
        var u = new URL(h, srcNoHash);
        if (u.protocol === 'file:' && /\.(md|markdown)$/i.test(u.pathname)) {
          a.href = location.pathname + '?src=' + encodeURIComponent(u.href.split('#')[0]);
        } else {
          a.href = u.href;
        }
      } catch (e) { /* 그대로 둔다 */ }
    }
  }

  function renderAll() {
    var md = cleanMd(lastMd);
    setRenderOptions({ hrAuto: true, subtitle: true });   // H2 자동줄 · 소제목 자동감지: 항상 켜짐(고정)
    pdfName = fileBaseName() ? fileBaseName() + '.pdf' : getPdfName(md);   // 파일 이름 기준 (비면 첫 제목으로 대체)
    fnameEl.textContent = fileLabel();   // 읽어 들인 .md 파일 이름 (저장 파일명은 pdfName / docx 에서 별도로 사용)
    try { fnameEl.title = decodeURIComponent(srcNoHash.replace(/^file:\/\/\/?/i, '')); } catch (e) { fnameEl.title = srcNoHash; }   // 마우스를 올리면 전체 경로
    document.title = pdfName.replace(/\.pdf$/i, '') + ' — MD 뷰어';
    paper.innerHTML = md.trim() ? mdToHtml(md) : '<p class="empty">(빈 파일입니다)</p>';
    fixLinks();
    var typeset =(window.MathJax && MathJax.typesetPromise)
      ? MathJax.startup.promise.then(function () {
          MathJax.typesetClear([paper]);
          return MathJax.typesetPromise([paper]);
        }).catch(function (e) { console.warn('MathJax 오류:', e); })
      : Promise.resolve();
    return typeset.then(waitImages).then(strikeDomApply);       // 화면 전용 삭제선을 다시 입힌다
  }

  // 그림이 디코딩되어 실제 높이가 정해진 뒤에 스크롤 위치를 맞추기 위해 기다린다
  function waitImages() {
    var imgs = paper.querySelectorAll('img');
    return Promise.all(Array.prototype.map.call(imgs, function (im) {
      return im.decode ? im.decode().catch(function () {}) : Promise.resolve();
    }));
  }

  function showLoadError(e) {
    var msg = (e && e.message) ? e.message : String(e);
    notify('❌ 파일을 읽을 수 없습니다: ' + msg, true);
    if (!paper.children.length) {
      paper.innerHTML =
        '<div class="load-error"><h2>파일을 열 수 없습니다</h2>' +
        '<p>' + escapeHtml(fileLabel()) + '</p><ul>' +
        '<li>확장 프로그램 상세 화면에서 <b>"파일 URL에 대한 액세스 허용"</b>이 켜져 있는지 확인하세요.</li>' +
        '<li>파일이 이동되었거나 삭제되지 않았는지 확인하세요.</li></ul>' +
        '<p><a href="help.html">설정 안내 열기</a></p></div>';
    }
  }

  // 파일을 다시 읽어 렌더링하고, anchor 위치로 스크롤을 되돌린다.
  function loadFile(anchor) {
    return readSource().then(function (text) {
      lastMd = extractAnnotations(text);      // 파일의 삭제선·주석(md 주석)은 목록으로 옮기고 본문에서는 뺀다
      return renderAll();       // 처음 열기 / F5 / ↻ 새로고침 모두 이 경로
    }).then(function () {
      restoreAnchor(anchor);
      setStatus('');            // 불러오기 성공 메시지는 표시하지 않는다
      return true;
    }, function (e) {
      showLoadError(e);
      return false;
    });
  }

  /* ───────────── 버튼 ───────────── */
  /* ───────────── 글 전체 복사 (마우스로 드래그해서 복사하는 것과 같은 결과: 서식·표·그림 포함) ───────────── */
  var copyAllTimer = 0;
  function copyAllMsg(msg, isErr) { notify(msg, isErr, 4000); }
  // 번호·불릿 목록은 줄마다 <ol>/<ul> 이 따로 있어 붙여넣으면 번호가 모두 "1." 이 되거나 간격이 벌어진다.
  // 복사하는 동안만 연속된 줄을 하나의 목록으로 합쳐 두고, 끝나면 원래 노드로 되돌린다.
  function flattenLists() {
    var undo = [], kids = Array.prototype.slice.call(paper.children), i = 0;
    while (i < kids.length) {
      if (kids[i].tagName === 'UL') {     // 불릿도 줄마다 <ul> 이 따로 있어 붙여넣으면 간격이 벌어진다 → 하나의 목록으로 합친다 (들여쓰기 단계는 중첩으로 유지)
        var urun = [];
        while (i < kids.length && kids[i].tagName === 'UL') urun.push(kids[i++]);
        var root = document.createElement('ul');
        root.style.margin = '3pt 0 3pt 18pt';
        var stack = [{ ul: root, lv: 0 }];
        urun.forEach(function (ul) {
          var lv = Math.max(0, Math.round(((parseFloat(ul.style.marginLeft) || 18) - 18) / 16));
          Array.prototype.forEach.call(ul.children, function (li) {
            while (stack.length > 1 && stack[stack.length - 1].lv > lv) stack.pop();
            var top = stack[stack.length - 1];
            if (top.lv < lv) {
              var sub = document.createElement('ul');
              sub.style.listStyleType = 'circle';
              (top.ul.lastElementChild || top.ul).appendChild(sub);
              stack.push({ ul: sub, lv: lv });
              top = stack[stack.length - 1];
            }
            top.ul.appendChild(li.cloneNode(true));
          });
        });
        urun[0].parentNode.insertBefore(root, urun[0]);
        urun.forEach(function (ul) { paper.removeChild(ul); });
        undo.push([root, urun]);
        continue;
      }
      if (kids[i].tagName !== 'OL') { i++; continue; }
      var run = [];
      while (i < kids.length && kids[i].tagName === 'OL') run.push(kids[i++]);
      var nol = document.createElement('ol'), expect = 0;
      nol.style.margin = '3pt 0 3pt 20pt';
      run.forEach(function (ol) {
        var n = parseInt(ol.getAttribute('start'), 10);
        if (isNaN(n)) n = 1;
        Array.prototype.forEach.call(ol.children, function (li, k) {
          var c = li.cloneNode(true), num = n + k;
          if (!nol.children.length) { if (num !== 1) nol.setAttribute('start', num); }
          else if (num !== expect) c.setAttribute('value', num);      // 번호가 이어지지 않는 항목만 직접 지정
          nol.appendChild(c);
          expect = num + 1;
        });
      });
      run[0].parentNode.insertBefore(nol, run[0]);
      run.forEach(function (ol) { paper.removeChild(ol); });
      undo.push([nol, run]);
    }
    return function () {
      undo.forEach(function (u) {
        u[1].forEach(function (ol) { u[0].parentNode.insertBefore(ol, u[0]); });
        u[0].parentNode.removeChild(u[0]);
      });
    };
  }
  function copyViaSelection() {
    var sel = window.getSelection(), saved = [], i, ok = false;
    for (i = 0; i < sel.rangeCount; i++) saved.push(sel.getRangeAt(i));
    var restore = flattenLists();      // 목록을 먼저 합치고 나서 범위를 잡는다 (먼저 잡으면 선택 끝이 앞으로 당겨져 맨 뒤 블록이 빠진다)
    var range = document.createRange();
    range.selectNodeContents(paper);
    sel.removeAllRanges(); sel.addRange(range);
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    sel.removeAllRanges();
    restore();
    saved.forEach(function (r) { sel.addRange(r); });
    return ok;
  }
  function copyViaClipboardApi() {
    if (!(navigator.clipboard && window.ClipboardItem)) return Promise.reject(new Error('unsupported'));
    var restore = flattenLists(), html = paper.innerHTML, text = paper.innerText;
    restore();
    return navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([text], { type: 'text/plain' })
    })]);
  }
  $('btnCopyAll').addEventListener('click', function () {
    if (!paper.children.length || paper.querySelector('.empty,.load-error')) { copyAllMsg('복사할 내용이 없습니다.', true); return; }
    if (withoutStrikes(copyViaSelection)) { doneBeep(); copyAllMsg('✅ 글 전체를 복사했습니다 (붙여넣기: Ctrl+V)'); return; }      // 삭제선은 복사에 넣지 않는다
    withoutStrikes(copyViaClipboardApi).then(function () {
      doneBeep();
      copyAllMsg('✅ 글 전체를 복사했습니다 (붙여넣기: Ctrl+V)');
    }, function () {
      copyAllMsg('❌ 복사하지 못했습니다. 본문을 드래그해서 직접 복사해 주세요.', true);
    });
  });

  var ED = {                                       // 확장 프로그램 쪽 동작 (블록 본문은 독립형과 같다)
    empty: function () { return pasteMode && !lastMd.trim(); },
    beforeNew: function () {
      if (!pasteMode) { window.open('viewer.html?paste=1', '_blank'); return false; }   // 파일을 보던 탭은 그대로 두고 새 탭에서 만든다
      return true;
    },
    saveName: function (text) { return getPdfName(cleanMd(text)).replace(/\.pdf$/i, '') + '.md'; },   // 이름은 첫 제목 기준 (열려 있는 파일 이름은 쓰지 않는다)
    apply: function (text) {
      var a = captureAnchor();
      lastMd = extractAnnotations(text);
      if (fileHandle) { fileHandle = null; idbSet('saved:' + TAB, null).catch(function () { /* 무시 */ }); }   // 새로 붙여넣은 글: 이전에 저장한 파일은 더 이상 따라가지 않는다
      try { sessionStorage.setItem(PKEY, text); } catch (e) { /* 용량 초과 등: 새로고침하면 사라진다 */ }
      return renderAll().then(function () {
        restoreAnchor(a);
        setStatus('✏ 붙여넣은 글 (파일에 저장하지 않음)');
      });
    },
    saved: function (h) {                          // 저장한 파일을 이어서 읽는다
      fileHandle = h;
      idbSet('saved:' + TAB, h).catch(function () { /* 보관 실패는 무시 */ });
      return loadFile(captureAnchor());
    }
  };

  /* ───────────── 새 파일 만들기 (붙여넣기 → 화면에 보기 → 새 .md 로 저장) ─────────────
     열려 있는 파일의 내용은 이 창에 넣지 않으므로, 열려 있는 원본을 고쳐서 저장하는 길 자체가 없다.
     저장은 항상 "새 파일"이다: 저장 창은 바탕화면에서 시작하고, 내용이 있는 기존 파일은 덮어쓰지 않는다.
     이 블록은 확장 프로그램(viewer.js)과 독립형(standalone_app.js)에 똑같이 들어간다. 다른 점은 위의 ED 에만 둔다. */
  var editor = $('editor'), edText = $('edText'), edMsg = $('edMsg'), edMsgTimer = 0, edApplied = '';
  function edShow(msg, isErr) { notify(msg, isErr, 10000); }
  function openEditor(pre) {
    edText.value = pre || '';
    edApplied = pre || '';                         // 이미 화면에 그린 글
    edShow('');
    editor.hidden = false;
    editor.scrollTop = 0;
    edText.focus();
  }
  function applyEditor() {
    var text = edText.value;
    return ED.apply(text).then(function () { edApplied = text; });
  }
  function closeEditor() {
    if (pasteMode && !fileHandle) { try { sessionStorage.removeItem(PKEY); } catch (e) { /* 무시 */ } location.href = 'help.html'; return; }   // ✕ = 저장하지 않고 첫 화면(도움말)으로 (대표님 2026-12-03)
    editor.hidden = true;
    if (edText.value.trim() && edText.value !== edApplied) {      // 붙여넣은 글을 화면에 보여 준다
      applyEditor().catch(function (e) { console.error(e); });
    }
  }
  function newFile() {
    if (ED.beforeNew() === false) return;
    openEditor();
  }
  $('btnNew').addEventListener('click', newFile);
  if ($('btnNew2')) $('btnNew2').addEventListener('click', newFile);
  $('edClose').addEventListener('click', closeEditor);

  /* ── 새 .md 파일로 저장 ──
     저장 위치 선택창(showSaveFilePicker)은 클릭 직후에만 열 수 있으므로 가장 먼저 호출한다.
     저장 창이 만들어 준 파일(또는 사용자가 고른 기존 파일)에 이미 내용이 있으면 쓰지 않는다. */
  function downloadText(text, name) {
    var url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }
  function writeTo(h, text) {
    return h.createWritable().then(function (w) {
      return w.write(text).then(function () { return w.close(); });
    });
  }
  function doSave() {
    var text = edText.value;
    if (!text.trim()) { edShow('저장할 내용이 없습니다. 먼저 붙여넣으세요.', true); return; }
    // 붙여넣은 글을 그대로 화면에 올린 상태라면, 그 사이에 넣은 형광펜·삭제선·주석도 함께 기록한다
    var outText = (text === edApplied && lastMd.trim()) ? insertAnnotations(lastMd).md : text;
    var name = ED.saveName(text), target;
    if (window.showSaveFilePicker) {
      target = window.showSaveFilePicker({
        suggestedName: name,
        startIn: 'desktop',
        types: [{ description: '마크다운', accept: { 'text/markdown': ['.md'] } }]
      });
    } else {
      target = Promise.resolve(null);      // 저장 위치 선택을 지원하지 않는 브라우저: 다운로드 폴더로 받는다
    }
    return target.then(function (th) {
      if (!th) {
        downloadText(outText, name);
        edShow('✅ ' + name + ' 을(를) 다운로드했습니다. (이 브라우저는 저장 위치를 고를 수 없어 다운로드 폴더로 받습니다)');
        return applyEditor();
      }
      return th.getFile().then(function (f) {
        if (f.size > 0) {
          var err = new Error('이미 내용이 있는 파일이라 덮어쓰지 않습니다. 다른 이름으로 저장하세요.');
          err.name = 'Exists';
          throw err;
        }
        return writeTo(th, outText);
      }).then(function () {
        return applyEditor();
      }).then(function () {
        return ED.saved(th);          // 저장한 파일을 이어서 본다: 이후 그 파일을 고치면 다시 그려진다
      }).then(function () {
        editor.hidden = true;          // 저장하면 창을 닫고 저장한 파일을 보여 준다
        edShow('✅ ' + th.name + ' 을(를) 만들었습니다. 이 화면은 그 파일을 이어서 보여 주고, 파일을 고치면 다시 그립니다.');
      });
    }).catch(function (e) {
      if (e && e.name === 'AbortError') return;      // 저장 위치 선택을 취소함
      edShow('❌ ' + (e && e.name === 'Exists' ? e.message : '저장하지 못했습니다: ' + (e && e.message ? e.message : e)), true);
    });
  }
  $('edSave').addEventListener('click', doSave);

  // 아무 파일도 열려 있지 않을 때는 창 아무 곳에서나 Ctrl+V 로 바로 연다 (입력란에 붙여넣는 경우는 건드리지 않는다)
  document.addEventListener('paste', function (e) {
    if (READONLY) return;
    if (!ED.empty() || !editor.hidden) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    var text = e.clipboardData && e.clipboardData.getData('text/plain');
    if (!text || !text.trim()) return;
    e.preventDefault();
    ED.apply(text);
  });

  /* ───────────── 검토 표시: 형광펜 · 삭제선 · 주석 ─────────────
     글자를 선택하거나 표의 칸을 클릭한 상태에서 키로 넣는다 (툴바 단추 없음, 설명은 "편집 도움말").
       Y 노랑 · P 분홍 · U 형광펜 해제  (Shift 와 함께 누르면 그 행 전체)      -  삭제선(칸 또는 선택한 글) · =  그 행 전체 (같은 키를 한 번 더 누르면 해제)      C  주석
     화면에 먼저 표시하고, Ctrl+S 로 md 파일에 주석으로 기록한다 (다른 뷰어에서는 보이지 않고, 이 뷰어만 읽는다).
       형광펜 <!--hl:y-->글<!--/hl-->  <!--hl:p-->글<!--/hl-->     삭제선 <!--del-->글<!--/del-->     주석 <!--cmt:메모-->글<!--/cmt-->
     Word·PDF·복사에는 형광펜만 나오고, 삭제선과 주석은 나오지 않는다. */
  var MARK_OPEN = { y: '<!--hl:y-->', p: '<!--hl:p-->', s: '<!--del-->' };
  var MARK_CLOSE = { y: '<!--/hl-->', p: '<!--/hl-->', s: '<!--/del-->' };
  var MARK_NAME = { y: '노랑 형광펜', p: '분홍 형광펜', s: '회색 삭제선' };
  var HL_RX = /<!--hl:[yp]-->|<!--\/hl-->/g;
  var NBSP_RX = new RegExp(String.fromCharCode(160), 'g');
  var markHandle = null;                 // 확장 프로그램: 저장할 파일 핸들 (처음 한 번 같은 파일을 고른다)
  var dirty = false;                     // 파일에 아직 기록하지 않은 표시가 있는가
  var strikes = [];                      // 화면 전용 삭제선: 칸 {k:'c', t:표 번호, r:행, c:열} / 글 {k:'t', text, ord:같은 글 중 몇 번째}
  var notes = [];                        // 주석: {text:붙은 글, ord:같은 글 중 몇 번째, memo}
  var noteDraft = null, noteEditIdx = -1;     // 입력 중인 새 주석 / 고치는 중인 주석 번호

  function nthIndexOf(s, t, n) {         // t 가 n 번째(0부터)로 나오는 위치. 그보다 적게 있으면 마지막 위치, 없으면 -1
    var i = s.indexOf(t), last = -1, k = 0;
    while (i >= 0) { last = i; if (k === n) return i; k++; i = s.indexOf(t, i + 1); }
    return last;
  }
  function countBefore(s, t) {
    var c = 0, i = s.indexOf(t);
    while (i >= 0) { c++; i = s.indexOf(t, i + 1); }
    return c;
  }
  function insideCode(md, i) {           // 코드 블록(```) 또는 한 줄 코드(`) 안인가
    var fences = (md.slice(0, i).match(/^\s*```/gm) || []).length;
    if (fences % 2) return true;
    var ls = md.lastIndexOf('\n', i - 1) + 1;
    return ((md.slice(ls, i).match(/`/g) || []).length % 2) === 1;
  }
  function existingMark(md, i, len) {    // 이미 표시된 글이면 그 종류
    var ks = ['y', 'p', 's'], k;
    for (var n = 0; n < ks.length; n++) {
      k = ks[n];
      if (md.slice(i - MARK_OPEN[k].length, i) === MARK_OPEN[k] && md.substr(i + len, MARK_CLOSE[k].length) === MARK_CLOSE[k]) return k;
    }
    return null;
  }
  function wrapMark(md, i, text, kind) {
    return md.slice(0, i) + MARK_OPEN[kind] + text + MARK_CLOSE[kind] + md.slice(i + text.length);
  }

  // 새 내용을 파일에 저장한다. 반환: Promise (저장하지 못하면 거부).  ※ 파일 선택창은 키·클릭 직후에만 열 수 있어서, 이 함수는 그 처리 안에서 바로 부른다.
  function saveMarked(md) {
    if (window.pywebview && window.pywebview.api && window.pywebview.api.save_current && !pasteMode) {
      return window.pywebview.api.save_current(md).then(function (r) {
        if (!r || !r.ok) throw new Error((r && r.error) || '저장하지 못했습니다.');
      });
    }
    if (pasteMode) {                                        // 붙여넣은 글: 파일이 없으므로 이 탭에 보관 (새 파일 만들기 창에서 저장)
      try { sessionStorage.setItem(PKEY, md); } catch (e) { /* 무시 */ }
      return Promise.resolve();
    }
    if (!window.showSaveFilePicker) return Promise.reject(new Error('이 브라우저에서는 파일에 직접 저장할 수 없습니다.'));
    // 원본 파일에 바로 저장: 한 번 고른 파일 핸들을 파일 주소별로 IndexedDB 에 기억해 두었다가 다음부터는 선택창 없이 쓴다.
    // (크롬은 확장 프로그램이 경로만으로 파일을 쓰게 하지 않으므로, 파일마다 처음 한 번만 "같은 파일 → 바꾸기" 선택이 필요하다.)
    var okey = 'orig:' + srcNoHash;
    function usable(h) {                                    // 저장된 핸들이 이 파일이고 쓰기 권한이 있는가 (없으면 권한을 다시 묻는다)
      if (!h || !h.createWritable || h.name !== fileLabel()) return Promise.resolve(null);
      var q = h.queryPermission ? h.queryPermission({ mode: 'readwrite' }) : Promise.resolve('granted');
      return q.catch(function () { return 'granted'; }).then(function (p) {
        if (p === 'granted' || !h.requestPermission) return h;
        return h.requestPermission({ mode: 'readwrite' }).catch(function () { return 'denied'; }).then(function (p2) {
          if (p2 === 'granted') return h;
          // 권한 묻기에서 "허용"을 누르지 않았다: 권한 창이 키 입력의 효력(사용자 활성화)을 써 버려서 저장 창도 열 수 없으므로 여기서 멈춘다
          var err = new Error('파일에 쓸 권한을 허락하지 않아 저장하지 않았습니다. 다시 Ctrl+S 를 누르고 "파일 수정 허용"을 눌러 주세요.');
          err.name = 'PermissionDenied';
          throw err;
        });
      });
    }
    function forget() {                                     // 기억한 핸들을 버린다 (파일이 옮겨졌거나 지워졌을 때) → 다음 Ctrl+S 에 저장 창
      markHandle = null;
      idbSet(okey, null).catch(function () { /* 무시 */ });
    }
    var dirKey = srcNoHash.replace(/[^\/]*$/, ''), hash = 0, ki;
    for (ki = 0; ki < dirKey.length; ki++) hash = (hash * 31 + dirKey.charCodeAt(ki)) >>> 0;
    var gh = (markHandle ? Promise.resolve(markHandle) : idbGet(okey).catch(function () { return null; })).then(usable).then(function (h) {
      if (h) return h;
      return window.showSaveFilePicker({
        id: 'md' + hash.toString(36),                       // 같은 폴더의 파일이면 크롬이 지난번에 연 그 폴더에서 시작한다
        suggestedName: fileLabel(),
        types: [{ description: '마크다운', accept: { 'text/markdown': ['.md', '.markdown'] } }]
      });
    });
    return gh.then(function (h) {
      if (h.name !== fileLabel()) throw new Error('열려 있는 파일(' + fileLabel() + ')과 다른 파일입니다. 같은 파일을 골라 "바꾸기"를 눌러 주세요.');
      return h.createWritable().then(function (w) { return w.write(md).then(function () { return w.close(); }); }).then(function () {
        markHandle = h;
        idbSet(okey, h).catch(function () { /* 기억하지 못해도 저장은 성공 */ });
      }, function (e) {
        if (e && (e.name === 'NotFoundError' || e.name === 'InvalidStateError')) {
          forget();
          throw new Error('기억해 둔 파일을 찾지 못했습니다(옮겨졌거나 지워짐). 다시 Ctrl+S 를 누르면 저장 창이 열립니다.');
        }
        throw e;
      });
    });
  }

  // 선택한 글을 "문단·칸 단위 조각"으로 나눈다. 표에서 여러 칸을 선택해도 칠해진(선택된) 글자에만 적용한다.
  var MARK_BLOCKS = 'td,th,p,li,h1,h2,h3,h4,h5,h6,blockquote,pre';
  function markBlockOf(node) {
    var el = node.nodeType === 1 ? node : node.parentElement;
    var b = el ? el.closest(MARK_BLOCKS) : null;
    return (b && paper.contains(b)) ? b : paper;
  }
  function markTextNodes(root, r) {      // root 안의 글 노드 중 선택에 걸린 부분 (r 이 없으면 전부). 수식·스크립트는 제외한다.
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), n, out = [];
    while ((n = w.nextNode())) {
      if (n.parentElement && n.parentElement.closest('mjx-container,script,style')) continue;
      if (r && !r.intersectsNode(n)) continue;
      var s = (r && n === r.startContainer) ? r.startOffset : 0;
      var e = (r && n === r.endContainer) ? r.endOffset : n.data.length;
      if (e <= s) continue;
      out.push({ node: n, start: s, text: n.data.slice(s, e) });
    }
    return out;
  }
  function selectionGroups(r) {
    var root = r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode : r.commonAncestorContainer;
    var groups = [], cur = null;
    markTextNodes(root, r).forEach(function (p) {
      var b = markBlockOf(p.node);
      if (!cur || cur.block !== b) { cur = { block: b, parts: [] }; groups.push(cur); }
      cur.parts.push(p);
    });
    return groups;
  }
  function locateMark(md, text, node, off) {     // md 안에서 이 글의 위치 (같은 글이 앞에 몇 번 나왔는지로 몇 번째인지 정한다)
    var pre = document.createRange();
    pre.setStart(paper, 0); pre.setEnd(node, off);
    return nthIndexOf(md, text, countBefore(pre.toString().replace(NBSP_RX, ' '), text));
  }
  function markItems(r, md) {            // 선택한 글이 md 의 어디인지 찾는다
    var items = [], skipped = 0;
    selectionGroups(r).forEach(function (g) {
      var text = g.parts.map(function (p) { return p.text; }).join('').replace(NBSP_RX, ' ').trim();
      if (!text) return;
      var i = locateMark(md, text, g.parts[0].node, g.parts[0].start);
      if (i >= 0) { items.push({ i: i, text: text }); return; }
      g.parts.forEach(function (p) {                       // 굵은 글 등 서식이 섞여 칸 전체가 안 맞으면 글 조각마다 찾는다
        var t = p.text.replace(NBSP_RX, ' ').trim();
        if (!t) return;
        var j = locateMark(md, t, p.node, p.start);
        if (j >= 0) items.push({ i: j, text: t }); else skipped++;
      });
    });
    items = items.filter(function (it) { if (insideCode(md, it.i)) { skipped++; return false; } return true; });
    return { items: items, skipped: skipped };
  }
  function commitMarked(next, msg, after) {     // 화면에 먼저 표시한다. 파일에 쓰는 것은 Ctrl+S (saveReview)
    lastMd = next; dirty = true;
    var a = captureAnchor(), s = window.getSelection();
    if (s) s.removeAllRanges();
    return renderAll().then(function () { restoreAnchor(a); if (after) after(); notify('✅ ' + msg + ' (Ctrl+S 로 파일에 저장)'); });
  }

  function markSelection(kind) {         // kind: 'y' 노랑 / 'p' 분홍 — 선택한 글에 형광펜 (같은 표시가 이미 있으면 해제)
    if (!lastMd.trim()) { notify('표시할 문서가 없습니다.', true); return; }
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) { notify('먼저 미리보기에서 표시할 글자를 선택해 주세요.', true); return; }
    var r = sel.getRangeAt(0);
    if (!paper.contains(r.commonAncestorContainer)) { notify('미리보기 본문 안에서 글자를 선택해 주세요.', true); return; }
    var md = lastMd, got = markItems(r, md), items = got.items, skipped = got.skipped;
    if (!items.length && tableCellMark(kind)) return;       // 표 칸 안이면 글자 찾기에 실패해도 그 칸 전체에 표시한다
    if (!items.length) { notify(skipped ? '이 글은 서식이나 수식이 섞여 있어 표시할 수 없습니다. 더 짧게 선택해 보세요.' : '표시할 글자가 없습니다.', true); return; }
    var allSame = items.every(function (it) { return existingMark(md, it.i, it.text.length) === kind; });    // 모두 이미 같은 표시면 지운다
    var next = md;
    items.sort(function (a, b) { return b.i - a.i; });     // 뒤에서부터 고쳐야 앞쪽 위치가 어긋나지 않는다
    items.forEach(function (it) {
      var ex = existingMark(next, it.i, it.text.length), i = it.i;
      if (ex) {
        var o = MARK_OPEN[ex].length, c = MARK_CLOSE[ex].length;
        next = next.slice(0, i - o) + it.text + next.slice(i + it.text.length + c);
        i -= o;
      }
      if (!allSame) next = wrapMark(next, i, it.text, kind);
    });
    var msg = allSame ? (MARK_NAME[kind] + ' 표시를 지웠습니다') : (MARK_NAME[kind] + ' 표시했습니다');
    if (items.length > 1) msg += ' (' + items.length + '곳)';
    if (skipped) msg += ' · ' + skipped + '곳은 서식이 섞여 건너뜀';
    commitMarked(next, msg);
  }
  function unmarkSelection() {           // 선택한 글의 형광펜 해제 (노랑·분홍 모두)
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) { notify('먼저 미리보기에서 글자를 선택해 주세요.', true); return; }
    var r = sel.getRangeAt(0);
    if (!paper.contains(r.commonAncestorContainer)) return;
    var items = markItems(r, lastMd).items, next = lastMd, n = 0;
    items.sort(function (a, b) { return b.i - a.i; });
    items.forEach(function (it) {
      var ex = existingMark(next, it.i, it.text.length);
      if (ex === 'y' || ex === 'p') {
        var o = MARK_OPEN[ex].length, c = MARK_CLOSE[ex].length;
        next = next.slice(0, it.i - o) + it.text + next.slice(it.i + it.text.length + c);
        n++;
      }
    });
    if (!n) { notify('선택한 글에는 형광펜이 없습니다.'); return; }
    commitMarked(next, '형광펜을 해제했습니다 (' + n + '곳)');
  }

  /* ── 표의 칸 단위 형광펜: md 의 표 줄을 직접 고친다 (글자 찾기가 필요 없다) ── */
  function mdTableRows(lines) {          // md 표마다 "화면의 행 번호 → md 줄 번호" 목록 (구분선 줄은 뺀다)
    var tables = [], cur = null, fence = false;
    lines.forEach(function (ln, k) {
      if (/^\s*```/.test(ln)) { fence = !fence; cur = null; return; }
      if (!fence && ln.trim().charAt(0) === '|') {
        if (!cur) { cur = []; tables.push(cur); }
        if (!/^\s*\|[\s\-:|]+\|\s*$/.test(ln)) cur.push(k);
      } else cur = null;
    });
    return tables;
  }
  function splitRow(line) {              // 표 한 줄을 앞 파이프 / 칸들 / 뒤 파이프로 나눈다
    var lead = line.match(/^\s*\|?/)[0], rest = line.slice(lead.length);
    var tail = rest.match(/\|?\s*$/)[0], body = rest.slice(0, rest.length - tail.length);
    return { lead: lead, cells: body.split('|'), tail: tail };
  }
  function stripKind(core, kind) {
    if (kind === 'y' || kind === 'p') return core.replace(HL_RX, '');
    return core.split(MARK_OPEN[kind]).join('').split(MARK_CLOSE[kind]).join('');
  }
  function wrapCell(seg, kind, toggle) {   // 칸 내용 전체를 표시로 감싼다 (toggle 이면 이미 감싸져 있을 때 해제)
    var lead = seg.match(/^\s*/)[0], trail = seg.match(/\s*$/)[0], core = seg.trim();
    if (!core) return seg;
    var wrapped = core.indexOf(MARK_OPEN[kind]) === 0 && core.slice(-MARK_CLOSE[kind].length) === MARK_CLOSE[kind] && core.split(MARK_OPEN[kind]).length === 2;
    if (wrapped && toggle) return lead + stripKind(core, kind) + trail;
    if (wrapped) return seg;
    return lead + MARK_OPEN[kind] + stripKind(core, kind) + MARK_CLOSE[kind] + trail;
  }
  function touchedCells(r) {             // 선택(또는 클릭한 자리)에 걸린 표 칸들
    var node = r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode : r.commonAncestorContainer;
    var one = node.closest ? node.closest('td,th') : null;
    if (one && paper.contains(one)) return [one];
    var out = [];
    Array.prototype.forEach.call(paper.querySelectorAll('td,th'), function (c) { if (r.intersectsNode(c)) out.push(c); });
    return out;
  }
  // op: 'cell' 그 칸 (토글) / 'row' 그 행 전체 / 'uncell' 그 칸의 형광펜 해제 / 'unrow' 그 행의 형광펜 해제.   kind: 'y' | 'p'
  function tableOp(op, kind, cells) {
    var lines = lastMd.split('\n'), rows = mdTableRows(lines), tables = Array.prototype.slice.call(paper.querySelectorAll('table'));
    var byRow = [], rowCells = [];
    cells.forEach(function (c) {
      var tr = c.closest('tr'), at = byRow.indexOf(tr);
      if (at < 0) { byRow.push(tr); rowCells.push([c]); } else rowCells[at].push(c);
    });
    var changed = 0, bad = 0;
    byRow.forEach(function (tr, n) {
      var table = tr.closest('table'), ln = (rows[tables.indexOf(table)] || [])[Array.prototype.indexOf.call(table.rows, tr)];
      if (ln === undefined) { bad++; return; }
      var before = lines[ln], after;
      if (op === 'unrow') after = before.replace(HL_RX, '');
      else {
        var sp = splitRow(before);
        if (op === 'row') sp.cells = sp.cells.map(function (s) { return wrapCell(s, kind, false); });
        else rowCells[n].forEach(function (c) {
          var ci = Array.prototype.indexOf.call(tr.cells, c);
          if (sp.cells[ci] === undefined) return;
          sp.cells[ci] = op === 'uncell' ? sp.cells[ci].replace(HL_RX, '') : wrapCell(sp.cells[ci], kind, true);
        });
        after = sp.lead + sp.cells.join('|') + sp.tail;
      }
      if (after !== before) { lines[ln] = after; changed++; }
    });
    if (!changed) { notify(bad ? '이 표는 md 에서 찾지 못해 표시할 수 없습니다.' : '바꿀 내용이 없습니다.', !!bad); return; }
    var msg = op === 'unrow' ? ('형광펜을 해제했습니다 (' + changed + '행)')
      : op === 'uncell' ? '형광펜을 해제했습니다 (칸)'
      : op === 'row' ? (MARK_NAME[kind] + ' 행 전체에 표시했습니다 (' + changed + '행)')
      : (MARK_NAME[kind] + ' 칸에 표시했습니다');
    // 다 그린 뒤 같은 칸에 커서를 되돌려 놓는다 (이어서 키를 바로 누를 수 있게)
    var tr0 = cells[0].closest('tr'), tb0 = tr0.closest('table');
    var pos = [tables.indexOf(tb0), Array.prototype.indexOf.call(tb0.rows, tr0), Array.prototype.indexOf.call(tr0.cells, cells[0])];
    commitMarked(lines.join('\n'), msg, function () { restoreCaret(pos); });
  }
  function restoreCaret(pos) {
    var t = paper.querySelectorAll('table')[pos[0]], c = t && t.rows[pos[1]] && t.rows[pos[1]].cells[pos[2]];
    var n = c && document.createTreeWalker(c, NodeFilter.SHOW_TEXT).nextNode();
    if (!n) return;
    var sel = window.getSelection(), r = document.createRange();
    r.setStart(n, 0); r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
  }
  function tableCellMark(kind) {         // 글자 찾기가 실패했을 때: 선택이 표의 한 칸 안이면 그 칸 전체에 표시한다
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return false;
    var cells = touchedCells(sel.getRangeAt(0));
    if (!cells.length) return false;
    tableOp('cell', kind, cells);
    return true;
  }

  /* ── 삭제선(회색 취소선): 화면에서는 바로 보이고, 파일에는 Ctrl+S 때 md 주석으로 기록한다. Word·PDF·복사에는 나오지 않는다. ── */
  function sameStrike(a, b) {
    return a.k === b.k && (a.k === 'c' ? (a.t === b.t && a.r === b.r && a.c === b.c) : (a.text === b.text && a.ord === b.ord));
  }
  function strikeIndex(e) { for (var i = 0; i < strikes.length; i++) if (sameStrike(strikes[i], e)) return i; return -1; }
  function strikeNodes() {               // 글 노드 전체 (수식·스크립트는 제외)
    var out = [], w = document.createTreeWalker(paper, NodeFilter.SHOW_TEXT), n;
    while ((n = w.nextNode())) {
      if (n.parentElement && n.parentElement.closest('mjx-container,script,style')) continue;
      out.push(n);
    }
    return out;
  }
  function strikeOrd(text, node, off) {  // 이 글이 문서 안에서 같은 글 중 몇 번째인지
    var ns = strikeNodes(), before = '';
    for (var k = 0; k < ns.length; k++) {
      if (ns[k] === node) { before += ns[k].data.slice(0, off).replace(NBSP_RX, ' '); break; }
      before += ns[k].data.replace(NBSP_RX, ' ');
    }
    return countBefore(before, text);
  }
  function strikePieces(text, ord) {     // 문서 글에서 text 의 ord 번째가 걸치는 글 노드 조각들
    var ns = strikeNodes(), all = '', starts = [];
    ns.forEach(function (n) { starts.push(all.length); all += n.data.replace(NBSP_RX, ' '); });
    var i = nthIndexOf(all, text, ord);
    if (i < 0) return null;
    var end = i + text.length, out = [];
    ns.forEach(function (n, k) {
      var s = Math.max(i, starts[k]) - starts[k], e = Math.min(end, starts[k] + n.data.length) - starts[k];
      if (e > s) out.push({ node: n, start: s, end: e });
    });
    return out.length ? out : null;
  }
  function strikeWrap(pieces, idx, tag, cls, attr) {     // 조각마다 감싼다 (뒤에서부터 해야 앞쪽 위치가 어긋나지 않는다)
    for (var k = pieces.length - 1; k >= 0; k--) {
      var p = pieces[k], n = p.node;
      if (p.end < n.data.length) n.splitText(p.end);
      var mid = p.start > 0 ? n.splitText(p.start) : n;
      var d = document.createElement(tag);
      d.className = cls; d.setAttribute(attr, String(idx));
      mid.parentNode.insertBefore(d, mid);
      d.appendChild(mid);
    }
  }
  function unwrapAll(sel) {              // sel 로 찾은 감싸개를 벗겨 낸다
    var els = paper.querySelectorAll(sel);
    Array.prototype.forEach.call(els, function (d) {
      var p = d.parentNode;
      while (d.firstChild) p.insertBefore(d.firstChild, d);
      p.removeChild(d);
    });
    return els.length;
  }
  function reviewClear() {               // 화면의 삭제선·주석 표시를 모두 걷어 낸다 (목록은 그대로)
    Array.prototype.forEach.call(paper.querySelectorAll('td.scr,th.scr'), function (c) { c.classList.remove('scr'); });
    var n = unwrapAll('span.scr-c') + unwrapAll('del.scr') + unwrapAll('span.cmt-a');
    if (n) paper.normalize();
    $('noteCol').textContent = '';
  }
  function strikeDomApply() {            // 목록대로 화면에 삭제선·주석을 입힌다 (다시 그릴 때마다 부른다)
    reviewClear();
    strikes.forEach(function (e, idx) {
      if (e.k === 'c') {
        var t = paper.querySelectorAll('table')[e.t], c = t && t.rows[e.r] && t.rows[e.r].cells[e.c];
        if (c) {                         // 크롬은 표 칸(td)에 준 취소선을 칸 안 글자에 그리지 않으므로, 칸 내용을 span 으로 감싸 거기에 긋는다
          c.classList.add('scr'); if (e.v) c.classList.add('scr-v');
          var sw = document.createElement('span'); sw.className = 'scr-c';
          while (c.firstChild) sw.appendChild(c.firstChild);
          c.appendChild(sw);
        }
      } else {
        var pcs = strikePieces(e.text, e.ord);
        if (pcs) strikeWrap(pcs, idx, 'del', 'scr', 'data-sk');
      }
    });
    notes.forEach(function (n, idx) {
      var pcs = strikePieces(n.text, n.ord);
      if (pcs) strikeWrap(pcs, idx, 'span', 'cmt-a' + (n.k ? ' cmt-' + n.k : ''), 'data-nid');
    });
    noteLayout();
  }
  function withoutStrikes(fn) {          // 복사처럼 삭제선·주석이 나오면 안 되는 작업은 걷어 낸 채로 하고 다시 입힌다
    reviewClear();
    try { return fn(); } finally { strikeDomApply(); }
  }
  function strikeSelection() {           // 선택한 글에 삭제선 (이미 모두 삭제선이면 해제)
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) { notify('먼저 미리보기에서 삭제선을 넣을 글자를 선택해 주세요.', true); return; }
    var r = sel.getRangeAt(0);
    if (!paper.contains(r.commonAncestorContainer)) { notify('미리보기 본문 안에서 글자를 선택해 주세요.', true); return; }
    var list = [];
    selectionGroups(r).forEach(function (g) {
      var text = g.parts.map(function (p) { return p.text; }).join('').replace(NBSP_RX, ' ').trim();
      if (text) list.push({ k: 't', text: text, ord: strikeOrd(text, g.parts[0].node, g.parts[0].start) });
    });
    strikeApplyList(list, sel);
  }
  function strikeApplyList(list, sel) {  // 글 삭제선 목록을 적용 (이미 모두 삭제선이면 해제)
    if (!list.length) { notify('삭제선을 넣을 글자가 없습니다.', true); return; }
    var allOn = list.every(function (e) { return strikeIndex(e) >= 0; });
    list.forEach(function (e) { var i = strikeIndex(e); if (allOn) strikes.splice(i, 1); else if (i < 0) strikes.push(e); });
    dirty = true;
    sel.removeAllRanges();
    strikeDomApply();
    notify('✅ ' + (allOn ? '삭제선을 해제했습니다' : '회색 삭제선을 표시했습니다') + ' (Ctrl+S 로 파일에 저장 · Word·PDF 에는 나오지 않습니다)');
  }

  /* 표 밖의 글: 키 - 는 선택한 단어(글자를 고르지 않았으면 커서가 놓인 단어), 키 = 는 커서가 놓인 줄 전체 */
  var DELIM_RX = /[,.?!;:，。？！；：、…]/;
  var WORDPUNCT_RX = /[,.?!;:()\[\]{}"'“”‘’，。？！、…]/;
  function isDelimAt(s, i) {
    var ch = s.charAt(i);
    if (!DELIM_RX.test(ch)) return false;
    if (/[.,:]/.test(ch) && /\d/.test(s.charAt(i - 1)) && /\d/.test(s.charAt(i + 1))) return false;      // 3.5 · 1,000 · 10:30
    return true;
  }
  function caretTextNode(node, off) {     // 커서 자리를 글 노드와 위치로 바꾼다
    var t, w;
    if (node.nodeType === 3) return { node: node, off: off };
    var kids = node.childNodes, c = kids[off];
    if (c) {
      if (c.nodeType === 3) return { node: c, off: 0 };
      t = document.createTreeWalker(c, NodeFilter.SHOW_TEXT).nextNode();
      if (t) return { node: t, off: 0 };
    }
    c = kids[off - 1];
    if (c) {
      if (c.nodeType === 3) return { node: c, off: c.data.length };
      w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); t = null;
      while (w.nextNode()) t = w.currentNode;
      if (t) return { node: t, off: t.data.length };
    }
    return null;
  }
  function brBetween(a, b) {               // 글 노드 a 와 b 사이에 줄바꿈(<br>)이 있나
    var r = document.createRange();
    r.setStartAfter(a); r.setEndBefore(b);
    return !!r.cloneContents().querySelector('br');
  }
  function textStrike(sel, clause) {      // clause: false = 커서가 놓인 단어 / true = 그 줄 전체 (대표님 지시 2026-11-24: 문장부호가 없어도 한 줄)
    var r = sel.getRangeAt(0), groups, list = [];
    if (sel.isCollapsed) {
      var cn = caretTextNode(sel.anchorNode, sel.anchorOffset);
      if (!cn) { notify('삭제선을 넣을 글자 위에 커서를 놓거나 글자를 선택해 주세요.', true); return; }
      groups = [{ block: markBlockOf(cn.node), parts: [{ node: cn.node, start: cn.off, text: '' }] }];
    } else groups = selectionGroups(r);
    groups.forEach(function (g) {
      var nodes = markTextNodes(g.block).filter(function (p) { return markBlockOf(p.node) === g.block; });
      var all = '', starts = [], a = -1, b = -1, k;
      nodes.forEach(function (p, i) {
        if (i && brBetween(nodes[i - 1].node, p.node)) all += '\n';          // 줄바꿈을 줄 경계로
        starts.push(all.length); all += p.text.replace(NBSP_RX, ' ');
      });
      var first = g.parts[0], last = g.parts[g.parts.length - 1];
      for (k = 0; k < nodes.length; k++) { if (nodes[k].node === first.node) a = k; if (nodes[k].node === last.node) b = k; }
      if (a < 0 || b < 0) return;
      var s = starts[a] + first.start, e = starts[b] + last.start + last.text.length;
      if (clause) {                        // 그 줄 전체: 문단 · 목록 한 줄 · 제목 (줄바꿈이 있으면 그 줄만)
        while (s > 0 && all.charAt(s - 1) !== '\n') s--;
        while (e < all.length && all.charAt(e) !== '\n') e++;
      } else if (sel.isCollapsed) {
        while (s > 0 && !/\s/.test(all.charAt(s - 1))) s--;
        while (e < all.length && !/\s/.test(all.charAt(e))) e++;
        while (s < e && WORDPUNCT_RX.test(all.charAt(s))) s++;
        while (e > s && WORDPUNCT_RX.test(all.charAt(e - 1))) e--;
      }
      while (s < e && /\s/.test(all.charAt(s))) s++;
      while (e > s && /\s/.test(all.charAt(e - 1))) e--;
      var text = all.slice(s, e);
      if (!text) return;
      for (k = nodes.length - 1; k > 0 && starts[k] > s; k--) { /* s 가 들어 있는 노드 찾기 */ }
      list.push({ k: 't', text: text, ord: strikeOrd(text, nodes[k].node, s - starts[k]) });
    });
    strikeApplyList(list, sel);
  }
  function onStrike(sel) {                // 커서(또는 선택)가 글 삭제선 위에 있나
    var r = sel.getRangeAt(0);
    return Array.prototype.some.call(paper.querySelectorAll('del.scr'), function (d) {
      return sel.isCollapsed ? d.contains(sel.anchorNode) : r.intersectsNode(d);
    });
  }
  function textUnstrike(sel) {            // 커서·선택에 걸린 글 삭제선을 해제
    var r = sel.getRangeAt(0), ids = {}, hit = false;
    Array.prototype.forEach.call(paper.querySelectorAll('del.scr'), function (d) {
      if (sel.isCollapsed ? d.contains(sel.anchorNode) : r.intersectsNode(d)) ids[d.getAttribute('data-sk')] = true;
    });
    strikes = strikes.filter(function (e, idx) { if (e.k === 't' && ids[String(idx)]) { hit = true; return false; } return true; });
    if (!hit) { notify('이 자리에는 글 삭제선이 없습니다.', true); return; }
    dirty = true;
    sel.removeAllRanges();
    strikeDomApply();
    notify('✅ 삭제선을 해제했습니다');
  }
  function strikeCells(op, cells) {      // op: 'cell' 그 칸(토글) / 'row' 그 행 전체(토글: 이미 행 전체면 해제) / 'unrow' 그 행 해제
    var tables = Array.prototype.slice.call(paper.querySelectorAll('table')), rows = [], msg;
    cells.forEach(function (c) { var tr = c.closest('tr'); if (rows.indexOf(tr) < 0) rows.push(tr); });
    function entryOf(tr, ci) {
      var tb = tr.closest('table');
      return { k: 'c', t: tables.indexOf(tb), r: Array.prototype.indexOf.call(tb.rows, tr), c: ci };
    }
    if (op === 'cell') {
      var list = cells.map(function (c) { var tr = c.closest('tr'); return entryOf(tr, Array.prototype.indexOf.call(tr.cells, c)); });
      var allOn = list.every(function (e) { return strikeIndex(e) >= 0; });
      list.forEach(function (e) { var i = strikeIndex(e); if (allOn) strikes.splice(i, 1); else if (i < 0) strikes.push(e); });
      msg = allOn ? '삭제선을 해제했습니다' : '회색 삭제선을 표시했습니다 (칸)';
    } else if (op === 'row' && !rows.every(function (tr) {        // = 를 한 번 더 누르면(이미 행 전체가 삭제선) 해제
      for (var ci = 0; ci < tr.cells.length; ci++) if (strikeIndex(entryOf(tr, ci)) < 0) return false;
      return true;
    })) {
      rows.forEach(function (tr) {
        for (var ci = 0; ci < tr.cells.length; ci++) { var e = entryOf(tr, ci); if (strikeIndex(e) < 0) strikes.push(e); }
      });
      msg = '회색 삭제선을 행 전체에 표시했습니다 (' + rows.length + '행)';
    } else {
      var hit = rows.map(function (tr) { var tb = tr.closest('table'); return [tables.indexOf(tb), Array.prototype.indexOf.call(tb.rows, tr)]; });
      var dropText = {};
      rows.forEach(function (tr) {                       // 그 행 안의 글 삭제선도 함께 걷는다 (data-sk = 목록 번호)
        Array.prototype.forEach.call(tr.querySelectorAll('del.scr'), function (d) { dropText[d.getAttribute('data-sk')] = true; });
      });
      strikes = strikes.filter(function (e, idx) {
        if (e.k === 'c') return !hit.some(function (h) { return h[0] === e.t && h[1] === e.r; });
        return !dropText[String(idx)];
      });
      msg = '삭제선을 해제했습니다 (' + rows.length + '행)';
    }
    dirty = true;
    strikeDomApply();
    notify('✅ ' + msg + ' (Ctrl+S 로 파일에 저장 · Word·PDF 에는 나오지 않습니다)');
  }

  /* ── 주석: 글자를 선택하고 C → 오른쪽 여백(주석 칸)에 메모를 적는다. Enter 저장 · Shift+Enter 줄바꿈 · Esc 취소 · 칸을 누르면 고침. ── */
  function noteLayout() {                // 주석 칸 배치: 붙은 글과 같은 높이에, 겹치면 아래로 민다
    var col = $('noteCol');
    col.textContent = '';
    if (!notes.length && !noteDraft) { col.hidden = true; return; }
    var stage = paper.parentNode, sr = stage.getBoundingClientRect(), pr = paper.getBoundingClientRect();
    var room = sr.right - pr.right - 20;
    if (room < 140) { col.hidden = true; return; }       // 창이 좁아 주석 칸을 둘 자리가 없다
    col.hidden = false;
    var w = Math.min(240, room);
    col.style.left = (pr.right - sr.left + 12) + 'px';
    col.style.width = w + 'px';
    var items = [];
    notes.forEach(function (n, idx) {
      var a = paper.querySelector('span.cmt-a[data-nid="' + idx + '"]');
      if (a) items.push({ idx: idx, top: a.getBoundingClientRect().top - sr.top });
    });
    if (noteDraft) items.push({ draft: true, top: noteDraft.top });
    items.sort(function (a, b) { return a.top - b.top; });
    var bottom = -1e9;
    items.forEach(function (it) {
      var card = noteCardEl(it);
      card.style.width = w + 'px';
      col.appendChild(card);
      var top = Math.max(it.top, bottom + 6);
      card.style.top = top + 'px';
      bottom = top + card.offsetHeight;
    });
  }
  function noteCardEl(it) {
    var card = document.createElement('div');
    card.className = 'note-card' + (!it.draft && notes[it.idx] && notes[it.idx].k ? ' nk-' + notes[it.idx].k : '');
    if (READONLY && !it.draft) {                    // 읽기전용: 주석은 보이기만 (넣고 고치는 것은 ezMD)
      var rt = document.createElement('div'); rt.className = 'note-text';
      rt.textContent = notes[it.idx].memo || '(글 없음)'; if (!notes[it.idx].memo) rt.classList.add('note-empty');
      card.appendChild(rt);
      return card;
    }
    if (it.draft || it.idx === noteEditIdx) {
      var ta = document.createElement('textarea');
      ta.value = it.draft ? '' : notes[it.idx].memo;
      ta.placeholder = '주석을 적고 Enter (줄바꿈 Shift+Enter, 취소 Esc)';
      ta.addEventListener('keydown', function (e) {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); noteDraft = null; noteEditIdx = -1; noteLayout(); }
        else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); noteCommit(it, ta.value); }
      });
      card.appendChild(ta);
      setTimeout(function () { ta.focus(); }, 0);
    } else {
      var tx = document.createElement('div');
      tx.className = 'note-text';
      tx.textContent = notes[it.idx].memo;
      var del = document.createElement('span');
      del.className = 'note-del'; del.textContent = '✕'; del.title = '이 주석 삭제';
      del.addEventListener('click', function (e) {
        e.stopPropagation();
        notes.splice(it.idx, 1); dirty = true; strikeDomApply();
        notify('✅ 주석을 삭제했습니다 (Ctrl+S 로 파일에 반영)');
      });
      card.addEventListener('click', function () { noteEditIdx = it.idx; noteDraft = null; noteLayout(); });
      card.appendChild(tx); card.appendChild(del);
    }
    return card;
  }
  function noteCommit(it, value) {
    var memo = value.trim(), msg;
    if (it.draft) {
      if (memo) { notes.push({ text: noteDraft.text, ord: noteDraft.ord, memo: memo }); msg = '주석을 넣었습니다'; }
      noteDraft = null;
    } else {
      if (memo) { notes[it.idx].memo = memo; msg = '주석을 고쳤습니다'; } else { notes.splice(it.idx, 1); msg = '주석을 삭제했습니다'; }
      noteEditIdx = -1;
    }
    if (msg) { dirty = true; notify('✅ ' + msg + ' (Ctrl+S 로 파일에 저장 · Word·PDF 에는 나오지 않습니다)'); }
    strikeDomApply();
  }
  function openNote(sel) {               // 선택한 글에 주석을 단다
    if (!sel || !sel.rangeCount || sel.isCollapsed) { notify('주석을 달 글자를 먼저 선택해 주세요.', true); return; }
    var r = sel.getRangeAt(0), gs = selectionGroups(r);
    if (gs.length !== 1) { notify('한 문단(또는 한 칸) 안의 글을 선택해 주세요.', true); return; }
    var text = gs[0].parts.map(function (p) { return p.text; }).join('').replace(NBSP_RX, ' ').trim();
    if (!text) { notify('주석을 달 글자를 먼저 선택해 주세요.', true); return; }
    var sr = paper.parentNode.getBoundingClientRect(), rect = r.getBoundingClientRect();
    noteDraft = { text: text, ord: strikeOrd(text, gs[0].parts[0].node, gs[0].parts[0].start), top: rect.top - sr.top };
    noteEditIdx = -1;
    sel.removeAllRanges();
    noteLayout();
    if ($('noteCol').hidden) { noteDraft = null; notify('창이 좁아 주석 칸을 둘 자리가 없습니다. 창을 넓혀 주세요.', true); }
  }
  window.addEventListener('resize', function () { noteLayout(); });

  /* ── 파일에 기록·읽기: 삭제선과 주석은 md 주석으로 (형광펜은 lastMd 안에 이미 들어 있다) ── */
  function encodeMemo(s) { return String(s).replace(/%/g, '%25').replace(/-/g, '%2D').replace(/>/g, '%3E').replace(/\n/g, '%0A'); }
  function decodeMemo(s) { return s.replace(/%(25|2D|3E|0A)/g, function (_, h) { return { '25': '%', '2D': '-', '3E': '>', '0A': '\n' }[h]; }); }
  function extractAnnotations(md) {      // 파일에서 읽은 글 → 삭제선·주석을 목록으로 옮기고 본문에서는 뺀다
    strikes = []; notes = []; dirty = false;
    var out = String(md), m, t;
    var rc = /<!--cmt(?:@([a-z]))?:([\s\S]*?)-->([\s\S]*?)<!--\/cmt-->/;   // ezMD 형식 (cmt@K)
    while ((m = rc.exec(out))) {
      t = m[3];
      var plain = plainInline(t);                  // 굵은 글 등 서식 기호 · 안쪽 표지를 뺀 화면 글
      if (plain.trim()) { var nt = { text: plain, ord: countBefore(plainInline(out.slice(0, m.index)), plain), memo: decodeMemo(m[2]) }; if (m[1]) nt.k = m[1]; notes.push(nt); }
      out = out.slice(0, m.index) + t + out.slice(m.index + m[0].length);
    }
    var lines = out.split('\n'), rows = mdTableRows(lines);       // 표 안의 칸 전체 삭제선은 칸 단위로
    rows.forEach(function (rl, ti) {
      rl.forEach(function (ln, ri) {
        if (lines[ln].indexOf('<!--del') < 0) return;
        var sp = splitRow(lines[ln]);
        sp.cells = sp.cells.map(function (seg, ci) {
          var core = seg.trim();
          if (core.indexOf('<!--del:v-->') === 0 && core.slice(-MARK_CLOSE.s.length) === MARK_CLOSE.s && core.split('<!--del:v-->').length === 2) {   // 열 삭제 (진한 갈색)
            strikes.push({ k: 'c', t: ti, r: ri, c: ci, v: 1 });
            return seg.replace('<!--del:v-->', '').replace(MARK_CLOSE.s, '');
          }
          if (core.indexOf(MARK_OPEN.s) === 0 && core.slice(-MARK_CLOSE.s.length) === MARK_CLOSE.s && core.split(MARK_OPEN.s).length === 2) {
            strikes.push({ k: 'c', t: ti, r: ri, c: ci });
            return seg.replace(MARK_OPEN.s, '').replace(MARK_CLOSE.s, '');
          }
          return seg;
        });
        lines[ln] = sp.lead + sp.cells.join('|') + sp.tail;
      });
    });
    out = lines.join('\n');
    var rd = /<!--del-->([\s\S]*?)<!--\/del-->/;
    while ((m = rd.exec(out))) {
      t = m[1];
      if (t.trim()) {                      // 서식 표지가 든 삭제선(줄 전체 등)은 화면 글로 바꿔 기억한다
        var pt = plainInline(t);
        strikes.push({ k: 't', text: pt, ord: pt === t ? countBefore(out.slice(0, m.index), t) : countBefore(plainInline(out.slice(0, m.index)), pt) });
      }
      out = out.slice(0, m.index) + t + out.slice(m.index + m[0].length);
    }
    return out;
  }
  function plainInline(t) {              // md 한 줄의 글자만 (서식 표지를 뺀다): 화면 글과 맞춰 보기용
    return String(t).replace(/<!--[\s\S]*?-->/g, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|~~|`/g, '').replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1$2').replace(/(^|[^_\w])_([^_\n]+)_/g, '$1$2');
  }
  var LINE_PREFIX_RX = /^(\s*(?:(?:[-*+]|\d+[.)])\s+|#{1,6}\s+|>\s*)*)(.*?)(\s*)$/;
  function wrapLineMd(lines, text, ord) {  // 화면 글이 md 의 어느 줄(서식 포함)인지 찾아 그 줄 내용을 삭제선으로 감싼다
    var n = 0;
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(LINE_PREFIX_RX);
      if (!m || !m[2] || m[2].indexOf(MARK_OPEN.s) === 0) continue;
      if (plainInline(m[2]).replace(/\s+/g, ' ').trim() !== text.replace(/\s+/g, ' ').trim()) continue;
      if (n++ < ord) continue;
      lines[i] = m[1] + MARK_OPEN.s + m[2] + MARK_CLOSE.s + m[3];
      return true;
    }
    return false;
  }
  function insertAnnotations(md) {       // 본문 + 삭제선·주석 목록 → 파일에 쓸 글. 반환: {md, skipped}
    var lines = md.split('\n'), rows = mdTableRows(lines), skipped = 0;
    strikes.forEach(function (e) {
      if (e.k !== 'c') return;
      var ln = (rows[e.t] || [])[e.r];
      var sp = ln === undefined ? null : splitRow(lines[ln]);
      if (!sp || sp.cells[e.c] === undefined) { skipped++; return; }
      sp.cells[e.c] = wrapCell(sp.cells[e.c], 's', false);
      lines[ln] = sp.lead + sp.cells.join('|') + sp.tail;
    });
    var out = lines.join('\n'), items = [];
    var lineDone = [];
    strikes.forEach(function (e) {
      if (e.k !== 't') return;
      var i = nthIndexOf(out, e.text, e.ord);
      if (i < 0 || insideCode(out, i)) { lineDone.push(e); return; }
      items.push({ i: i, len: e.text.length, open: MARK_OPEN.s, close: MARK_CLOSE.s });
    });
    notes.forEach(function (n) {
      var i = nthIndexOf(out, n.text, n.ord);
      if (i < 0 || insideCode(out, i)) { skipped++; return; }
      items.push({ i: i, len: n.text.length, open: '<!--cmt:' + encodeMemo(n.memo) + '-->', close: '<!--/cmt-->' });
    });
    items.sort(function (a, b) { return b.i - a.i; });                // 뒤에서부터 끼워야 앞쪽 위치가 어긋나지 않는다
    items.forEach(function (it) { out = out.slice(0, it.i) + it.open + out.slice(it.i, it.i + it.len) + it.close + out.slice(it.i + it.len); });
    if (lineDone.length) {                 // 글 그대로는 md 에 없는 삭제선(굵은 글 등 서식이 섞인 줄): 그 줄을 통째로 감싼다
      var ls = out.split('\n');
      lineDone.forEach(function (e) { if (!wrapLineMd(ls, e.text, 0)) skipped++; });
      out = ls.join('\n');
    }
    return { md: out, skipped: skipped };
  }
  function saveReview() {                // Ctrl+S: 형광펜·삭제선·주석을 md 파일에 기록한다
    if (!lastMd.trim()) { notify('저장할 문서가 없습니다.', true); return; }
    var r = insertAnnotations(lastMd);
    saveMarked(r.md).then(function () {
      dirty = false;
      doneBeep();
      notify('✅ 파일에 저장했습니다 (삭제선 ' + strikes.length + '개 · 주석 ' + notes.length + '개를 md 주석으로 기록)' + (r.skipped ? ' · ' + r.skipped + '개는 서식이 섞여 기록하지 못함' : ''));
    }).catch(function (e) {
      if (e && e.name === 'AbortError') return;            // 저장 위치 선택을 취소함
      notify('❌ 저장하지 못했습니다: ' + (e && e.message ? e.message : e), true, 0);     // 누를 때까지 남긴다
    });
  }
  window.addEventListener('beforeunload', function (e) { if (dirty) { e.preventDefault(); e.returnValue = ''; } });   // 저장하지 않은 표시가 있으면 닫기 전에 묻는다

  function tableHint() { notify('표의 칸을 클릭(또는 선택)한 뒤 누르세요. 표 밖에서는 글자를 선택하세요.', true); }
  document.addEventListener('keydown', function (e) {
    if (READONLY) return;                        // 읽기전용: 표시 넣기 · 저장 키 없음
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'KeyS' || e.key === 's' || e.key === 'S')) {       // Ctrl+S
      if (document.querySelector('#editor:not([hidden])')) return;       // 새 파일 만들기 창은 자체 저장을 쓴다
      e.preventDefault();
      saveReview();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('.modal:not([hidden]),#cdlg')) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    var c = e.code, k = e.key, shift = e.shiftKey, act = null;
    // 삭제선은 - 와 = 두 키만: 같은 키를 한 번 더 누르면 해제 (+ 키는 없앰, 대표님 지시 2026-11-24)
    if (c === 'Minus' || c === 'NumpadSubtract' || k === '-') act = { type: 'strike', op: 'cell' };
    else if (k === '+' || c === 'NumpadAdd') return;
    else if (c === 'Equal' || k === '=') act = { type: 'strike', op: 'row' };
    else if (c === 'KeyY') act = { type: 'hl', kind: 'y', row: shift };
    else if (c === 'KeyP') act = { type: 'hl', kind: 'p', row: shift };
    else if (c === 'KeyU') act = { type: 'unhl', row: shift };
    else if (c === 'KeyC' && !shift) act = { type: 'note' };
    if (!act) return;
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || !paper.contains(sel.anchorNode)) return;
    var cells = touchedCells(sel.getRangeAt(0));
    e.preventDefault();
    if (act.type === 'strike') {
      if (cells.length) strikeCells(act.op, cells);                              // 삭제선: 표의 칸·행 (화면 → Ctrl+S 로 파일)
      else if (onStrike(sel)) textUnstrike(sel);                                 // 표 밖: 이미 삭제선 위에서 - 나 = 를 다시 누르면 해제
      else if (act.op === 'cell') { if (sel.isCollapsed) textStrike(sel, false); else strikeSelection(); }   // 표 밖 -: 선택한 글(없으면 커서가 놓인 단어)
      else textStrike(sel, true);                                                // 표 밖 =: 그 줄 전체
    } else if (act.type === 'hl') {
      if (act.row) { if (cells.length) tableOp('row', act.kind, cells); else tableHint(); }
      else if (!sel.isCollapsed) markSelection(act.kind);
      else if (cells.length) tableOp('cell', act.kind, cells);
      else notify('글자를 선택하거나 표의 칸을 클릭한 뒤 누르세요.', true);
    } else if (act.type === 'unhl') {
      if (act.row) { if (cells.length) tableOp('unrow', 'y', cells); else tableHint(); }
      else if (!sel.isCollapsed) unmarkSelection();
      else if (cells.length) tableOp('uncell', 'y', cells);
      else notify('글자를 선택하거나 표의 칸을 클릭한 뒤 누르세요.', true);
    } else {
      openNote(sel);
    }
  });

  // ↻ 다시 읽기: 저장하지 않은 표시가 있으면 바로 버리지 않는다 (3초 안에 한 번 더 누르면 버리고 다시 읽는다)
  $('btnReload').addEventListener('click', function () {
    if (!dirty) { loadFile(captureAnchor()); return; }
    if ($('cdlg')) return;
    warnBeep();
    dlgBox('저장하지 않은 표시가 있습니다',
      '형광펜·삭제선·주석 중 아직 파일에 저장하지 않은 것이 있습니다.\n다시 읽으면 사라집니다. 남기려면 취소하고 Ctrl+S 로 먼저 저장하세요.',
      [['취소'], ['버리고 다시 읽기', function () { loadFile(captureAnchor()); }, true]]);
  });

  // PDF 저장 = 인쇄창. 저장 파일명은 인쇄 순간의 문서 제목으로 정해진다.
  var titleBeforePrint = '';
  window.addEventListener('beforeprint', function () { titleBeforePrint = document.title; document.title = pdfName; });
  window.addEventListener('afterprint', function () { if (titleBeforePrint) document.title = titleBeforePrint; });
  $('btnPdf').addEventListener('click', function () { window.print(); });

  /* ── HTML로 저장: 지금 미리보기(형광펜 포함, 삭제선·주석은 PDF·Word 처럼 뺌)를 html 한 파일로.
     확장 프로그램 없이 크롬에서 바로 보는 보기 전용이다. 바깥 파일·인터넷 주소를 부르지 않는다:
     화면 규칙(viewer.css)과 수식 글꼴은 파일 안에 넣고, 그림은 원래 data: 그림만 쓴다. 원래 md 도 함께 넣어 둔다. ── */
  function blobToDataUrl(b) {
    return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; r.readAsDataURL(b); });
  }
  function fetchText(u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }); }
  function inlineFonts(css) {             // css 안의 url(....woff) 글꼴을 data: 로 바꾼다
    var urls = [], rx = /url\((["']?)([^"')]+\.woff2?)\1\)/g, m;
    while ((m = rx.exec(css))) if (urls.indexOf(m[2]) < 0 && m[2].indexOf('data:') !== 0) urls.push(m[2]);
    return Promise.all(urls.map(function (u) {
      return fetch(u).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); }).then(blobToDataUrl).then(function (d) { return [u, d]; });
    })).then(function (pairs) {
      pairs.forEach(function (p) { css = css.split(p[0]).join(p[1]); });
      return css;
    });
  }
  function buildHtmlExport(title) {
    var box = null;
    withoutStrikes(function () { box = paper.cloneNode(true); });          // 삭제선·주석을 걷어 낸 모습
    box.removeAttribute('id');
    var skipped = 0;
    Array.prototype.forEach.call(box.querySelectorAll('a[href]'), function (a) {
      var h = a.getAttribute('href') || '';
      if (h.indexOf('chrome-extension:') === 0 || h.indexOf('viewer.html?') === 0 || h.indexOf(location.pathname + '?') === 0) {
        try { var s = new URL(h, location.href).searchParams.get('src'); if (s) { a.setAttribute('href', s); return; } } catch (e) { /* 아래에서 뺀다 */ }
        a.removeAttribute('href');
      }
    });
    Array.prototype.forEach.call(box.querySelectorAll('img'), function (im) {      // data: 가 아닌 그림은 바깥 주소이므로 넣지 않는다
      if (!/^data:/i.test(im.getAttribute('src') || '')) {
        var ph = document.createElement('span'); ph.className = 'img-ph'; ph.textContent = '[그림: ' + (im.getAttribute('alt') || '') + ']';
        im.parentNode.replaceChild(ph, im); skipped++;
      }
    });
    var hasMath = !!box.querySelector('mjx-container');
    var mjStyle = hasMath ? (document.getElementById('MJX-CHTML-styles') || {}).textContent || '' : '';
    return Promise.all([fetchText('viewer.css'), hasMath ? inlineFonts(mjStyle) : Promise.resolve('')]).then(function (cs) {
      var src = lastMd.replace(/<\/script/gi, '<\\/script');
      var html = '<!DOCTYPE html>\n<html lang="ko">\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
        '<meta name="generator" content="MD 뷰어 ' + escapeHtml(chrome.runtime.getManifest().version) + ' (보기 전용 HTML)">\n' +
        '<title>' + escapeHtml(title) + '</title>\n<style>\n' + cs[0] + '\n</style>\n' +
        (cs[1] ? '<style id="MJX-CHTML-styles">\n' + cs[1] + '\n</style>\n' : '') +
        '</head>\n<body>\n<main id="stage">\n<article id="paper">\n' + box.innerHTML + '\n</article>\n</main>\n' +
        '<script type="text/markdown" id="md-source">\n' + src + '\n</script>\n</body>\n</html>\n';
      return { html: html, skipped: skipped };
    });
  }
  $('btnHtml').addEventListener('click', function () {
    if (!lastMd.trim() || paper.querySelector('.load-error')) { notify('저장할 문서가 없습니다.', true); return; }
    var base = fileBaseName() || pdfName.replace(/\.pdf$/i, '');
    var name = base + '.html';
    var dirKey = srcNoHash.replace(/[^\/]*$/, ''), hash = 0, ki;
    for (ki = 0; ki < dirKey.length; ki++) hash = (hash * 31 + dirKey.charCodeAt(ki)) >>> 0;
    // 저장 창은 클릭 직후에만 열리므로 가장 먼저 부른다. 같은 이름의 파일을 고르면 크롬이 "바꾸시겠습니까?" 를 묻는다
    var target = window.showSaveFilePicker ? window.showSaveFilePicker({
      id: 'md' + hash.toString(36), suggestedName: name,
      types: [{ description: 'HTML 문서', accept: { 'text/html': ['.html', '.htm'] } }]
    }) : Promise.resolve(null);
    target.then(function (h) {
      notify('HTML 만드는 중…', false, 0);
      return buildHtmlExport(base).then(function (r) {
        if (!h) { downloadText(r.html, name); return [name, r]; }
        return h.createWritable().then(function (w) { return w.write(new Blob([r.html], { type: 'text/html' })).then(function () { return w.close(); }); }).then(function () { return [h.name, r]; });
      });
    }).then(function (x) {
      doneBeep();
      notify('✅ ' + x[0] + ' 저장 (확장 프로그램 없이 크롬에서 바로 열립니다)' + (x[1].skipped ? ' · 바깥 그림 ' + x[1].skipped + '개는 넣지 않음' : ''), false, 5000);
    }).catch(function (e) {
      if (e && e.name === 'AbortError') { notify(''); return; }
      notify('❌ HTML 저장 오류: ' + (e && e.message ? e.message : e), true, 0);
    });
  });

  $('btnDocx').addEventListener('click', function () {
    var btn = $('btnDocx');
    btn.disabled = true;
    notify('docx 변환 중…', false, 0);
    buildDocx(lastMd, fileBaseName()).then(function (r) {
      var url = URL.createObjectURL(r.blob);
      var a = document.createElement('a');
      a.href = url; a.download = r.filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      doneBeep();
      notify('✅ ' + r.filename + ' 저장');
    }).catch(function (e) {
      console.error(e);
      notify('❌ 변환 오류: ' + (e && e.message ? e.message : e), true);
    }).then(function () { btn.disabled = false; });
  });

  /* ───────────── MD 뷰어 안내 / 확장 프로그램 안내 (안내창 2개) ─────────────
     file:// 로 연 파일은 확장 프로그램이 쓸 수 없으므로, 설명글은 클립보드로 복사해서 AI 대화창에 붙여넣는다. */
  var IN_EXT = !!(window.chrome && chrome.runtime && chrome.runtime.id);   // 확장 프로그램 안에서 실행 중인지
  var guide = $('guide'), extGuide = $('tabExt') || document.createElement('div'),   // 확장 프로그램 안내 탭은 지웠다 (대표님 2026-12-03)
      guideCopyMsg = $('guideCopyMsg'), guideMsgTimer = 0;
  $('guideBlock').textContent = AI_GUIDE;     // 설명글 본문 (접힌 상태로 들어 있고, 펼치면 보인다)

  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  // 확장 프로그램 안내: 확장 프로그램 안에서는 "설치되어 있습니다 + 관리", 웹페이지(독립형/블로그)에서는 "설치 방법"을 보여준다
  each(extGuide.querySelectorAll('[data-env]'), function (el) {
    el.hidden = (el.getAttribute('data-env') === 'ext') !== IN_EXT;
  });

  function openModal(m) { m.hidden = false; m.scrollTop = 0; }
  function closeModal(m) { m.hidden = true; }
  // 도움말 창: 'MD 뷰어 안내' / '확장 프로그램 안내' 탭
  function showHelpTab(which) {
    var ext = which === 'ext';
    $('tabViewer').hidden = false; $('tabBtnViewer').classList.add('on'); $('tabViewer').scrollTop = 0;   // 탭은 하나만 남음
  }
  $('btnGuide').addEventListener('click', function () { showHelpTab('viewer'); openModal(guide); });
  $('tabBtnViewer').addEventListener('click', function () { showHelpTab('viewer'); });
  $('guideClose').addEventListener('click', function () { closeModal(guide); });
  // Notepad++ 로 열기 (대표님 2026-12-03 "진짜로 열기"): 확장은 PC 프로그램을 직접 못 띄우므로 ezmd-npp: 링크를 PC 도우미가 받는다
  $('btnNpp').addEventListener('click', function () {
    var p = '';
    try { if (src && /^file:/i.test(srcNoHash)) p = decodeURIComponent(new URL(srcNoHash).pathname).replace(/^\/+/, '').replace(/\//g, String.fromCharCode(92)); } catch (e) { p = ''; }   // '/' → '\'
    if (!p) { notify('파일 경로가 없어 Notepad++ 로 열 수 없습니다. (붙여넣은 글은 저장한 뒤 그 파일을 탐색기에서 여세요)', true, 6000); return; }
    location.href = 'ezmd-npp:' + encodeURIComponent(p);
    notify('Notepad++ 로 엽니다. 처음이면 크롬이 묻는 창에서 "열기"를 눌러 주세요. 고치고 저장한 뒤 이 탭에서 F5.', false, 5000);
  });
  var editHelp = $('editHelp');                                  // 편집 도움말 창 (설명만 있다)
  $('btnEditHelp').addEventListener('click', function () { openModal(editHelp); });
  $('editHelpClose').addEventListener('click', function () { closeModal(editHelp); });
  each([guide, editHelp], function (m) {
    m.addEventListener('mousedown', function (e) { if (e.target === m) closeModal(m); });   // 바깥 영역 클릭
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    each([guide, editHelp], function (m) { if (!m.hidden) closeModal(m); });
  });

  function showCopyMsg(msg, isErr) { notify(msg, isErr, 5000); }
  function copyInstructions() {
    return navigator.clipboard.writeText(AI_GUIDE).then(function () {
      showCopyMsg('✅ 복사했습니다. AI 대화창에 붙여넣으세요.');
    }, function () {
      showCopyMsg('❌ 복사에 실패했습니다. "AI에게 전달할 설명글 내용 보기"를 펼쳐 직접 선택(클릭)해 Ctrl+C 하세요.', true);
    });
  }
  $('guideCopy').addEventListener('click', copyInstructions);

  // 확장 프로그램 관리 주소: 확장 프로그램 안에서는 클릭하면 바로 열린다.
  // (일반 웹페이지는 chrome:// 주소를 링크로 열 수 없으므로, 그 경우에는 주소를 복사해 준다)
  function extMsgOf(link) { return link.parentNode.querySelector('.extmsg'); }
  function showExtHint(link) {
    var m = extMsgOf(link); if (!m) return;
    m.className = 'extmsg copymsg'; m.style.color = 'var(--ink3)';
    m.textContent = ' ← 클릭하면 주소가 복사됩니다 (Ctrl+L → Ctrl+V → Enter)';
  }
  function showExtMsg(link, msg, isErr) { notify(msg, isErr, 6000); }
  each(extGuide.querySelectorAll('.extlink'), function (link) {
    if (!IN_EXT) {
      link.title = '웹페이지에서는 chrome:// 주소를 열 수 없어서, 클릭하면 주소가 복사됩니다';
      showExtHint(link);
    }
    link.addEventListener('click', function (e) {
      e.preventDefault();
      if (window.chrome && chrome.tabs && chrome.tabs.create) { chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id }); return; }   // 이 확장의 설정 화면으로 바로
      navigator.clipboard.writeText('chrome://extensions').then(function () {
        showExtMsg(link, '주소를 복사했습니다. 새 탭 주소창에 붙여넣고 Enter 를 누르세요.');
      }, function () {
        showExtMsg(link, '복사에 실패했습니다. 주소창에 chrome://extensions 를 직접 입력하세요.', true);
      });
    });
  });


  /* ───────────── 시작 ───────────── */
  try { history.scrollRestoration = 'manual'; } catch (e) { /* 무시 */ }

  var saved = loadSavedAnchor();
  // 붙여넣기 탭을 F5 로 새로고침한 경우: 이 탭에서 저장해 둔 파일이 있으면 그 파일을 이어서 읽는다
  var handleReady = (pasteMode && pasteText()) ? idbGet('saved:' + TAB).then(function (h) { if (h && h.getFile) fileHandle = h; }).catch(function () { /* 무시 */ }) : Promise.resolve();
  handleReady.then(function () { return loadFile(saved); }).then(function (ok) {
    if (!ok) return;           // 읽기 실패 시에는 예전에 저장된 위치를 덮어쓰지 않는다
    ready = true;
    var fromHelp = ''; try { fromHelp = sessionStorage.getItem('mdview.fromHelp'); sessionStorage.removeItem('mdview.fromHelp'); } catch (e) { /* 무시 */ }
    if (pasteMode && fromHelp && !fileHandle) openEditor(pasteText());   // 도움말 점선 칸에 붙여넣고 옴: 붙여넣은 글을 창에 (밑에 새 파일로 저장, ✕ 는 저장 없이 돌아감)
    else if (pasteMode && !lastMd.trim()) openEditor();      // 붙여넣기 모드로 처음 열면 바로 붙여넣기 창을 연다
    if (saved) {
      // 수식 폰트 로딩 등으로 높이가 뒤늦게 바뀔 수 있어, 사용자가 아직 움직이지 않았다면 한 번 더 맞춘다
      var again = function () { if (!userMoved) restoreAnchor(saved); };
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { setTimeout(again, 60); });
      setTimeout(again, 500);
    }
  });

  // 저장한 파일을 에디터로 고치면 1초 안에 다시 그린다
  var pollBusy = false;
  setInterval(function () {
    if (!fileHandle || pollBusy || document.hidden) return;
    pollBusy = true;
    fileHandle.getFile().then(function (f) {
      if (f.lastModified !== hMod || f.size !== hSize) return loadFile(captureAnchor());
    }).catch(function () { /* 권한을 잃었거나 파일이 이동됨: 조용히 무시 */ }).then(function () { pollBusy = false; });
  }, 1000);
})();
