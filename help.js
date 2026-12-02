(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  // 파일 URL 접근 허용 여부
  var st = $('fileAccess');
  try {
    chrome.extension.isAllowedFileSchemeAccess(function (ok) {
      st.textContent = ok ? '켜짐 ✅' : '꺼짐 ❌ — 아래 안내대로 켜 주세요';
      st.className = 'state ' + (ok ? 'ok' : 'bad');
    });
  } catch (e) {
    st.textContent = '확인할 수 없음';
  }

  $('btnExt').addEventListener('click', function () {
    chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id });
  });

  // 새 파일 만들기: 이 화면의 칸에 붙여넣고 → 새 파일로 저장 또는 ✕(저장 없이 md 뷰어로 보기) (대표님 2026-12-03)
  var pb = $('pasteBox'), pmsg = $('pasteMsg');
  var PKEY = 'mdview.pasteText';
  function msg(t, bad) { pmsg.textContent = t; pmsg.style.color = bad ? '#8b2e24' : ''; }
  function tabId() {
    var t = '';
    try { t = sessionStorage.getItem('mdview.tab') || ''; if (!t) { t = String(Date.now()) + Math.random().toString(36).slice(2, 8); sessionStorage.setItem('mdview.tab', t); } } catch (e) { t = 'x'; }
    return t;
  }
  function idbSet(key, val) {                     // 뷰어(viewer.js)와 같은 저장소: 저장한 파일을 뷰어가 이어서 읽는다
    return new Promise(function (res, rej) {
      var r = indexedDB.open('mdviewer-ext', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onerror = function () { rej(r.error); };
      r.onsuccess = function () {
        try {
          var q = r.result.transaction('kv', 'readwrite').objectStore('kv').put(val, key);
          q.onsuccess = function () { res(); }; q.onerror = function () { rej(q.error); };
        } catch (e) { rej(e); }                  // 보관 못 해도 저장은 끝났으므로 뷰어로 넘어간다
      };
    });
  }
  function toViewer(text) {
    try { sessionStorage.setItem(PKEY, text); sessionStorage.removeItem('mdview.fromHelp'); } catch (e) { /* 무시 */ }
    location.href = chrome.runtime.getURL('viewer.html') + '?paste=1';
  }
  function saveName(text) {
    var m = /^\s*#{1,6}\s+(.+?)\s*#*\s*$/m.exec(text);
    var n = (m ? m[1] : '새 문서').replace(/[*_`\[\]]/g, '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    return (n || '새 문서') + '.md';
  }
  $('pasteClose').addEventListener('click', function () {
    var t = pb.value;
    if (!t.trim()) { pb.value = ''; msg(''); return; }
    toViewer(t);                                  // 저장하지 않고 md 뷰어로
  });
  $('pasteSave').addEventListener('click', function () {
    var text = pb.value;
    if (!text.trim()) { msg('저장할 내용이 없습니다. 먼저 붙여넣으세요.', true); return; }
    if (!window.showSaveFilePicker) { msg('이 브라우저는 저장 위치를 고를 수 없습니다.', true); return; }
    window.showSaveFilePicker({ suggestedName: saveName(text), startIn: 'desktop', types: [{ description: '마크다운', accept: { 'text/markdown': ['.md'] } }] })
      .then(function (h) {
        return h.getFile().then(function (f) {
          if (f.size > 0) { var e = new Error('이미 내용이 있는 파일이라 덮어쓰지 않습니다. 다른 이름으로 저장하세요.'); e.name = 'Exists'; throw e; }
          return h.createWritable();
        }).then(function (w) {
          return w.write(text).then(function () { return w.close(); });
        }).then(function () {
          return idbSet('saved:' + tabId(), h).catch(function () { /* 무시 */ });
        }).then(function () { toViewer(text); });  // 저장한 파일을 md 뷰어로
      })
      .catch(function (e) {
        if (e && e.name === 'AbortError') return;
        msg('❌ ' + (e && e.name === 'Exists' ? e.message : '저장하지 못했습니다: ' + (e && e.message ? e.message : e)), true);
      });
  });

  // Windows 경로 → file:// URL (각 경로 조각을 개별 인코딩해서 #, ?, 공백, 한글을 안전하게 처리)
  function toFileUrl(p) {
    p = p.trim().replace(/^"+|"+$/g, '');
    if (!p) return '';
    if (/^file:\/\//i.test(p)) return p;
    var parts = p.replace(/\\/g, '/').split('/');
    var enc = parts.map(function (s, i) {
      return (i === 0 && /^[A-Za-z]:$/.test(s)) ? s : encodeURIComponent(s);
    }).join('/');
    return 'file:///' + enc;
  }

  function openPath() {
    var url = toFileUrl($('pathInput').value);
    if (!url) return;
    location.href = chrome.runtime.getURL('viewer.html') + '?src=' + encodeURIComponent(url);
  }
  $('btnOpen').addEventListener('click', openPath);
  $('pathInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') openPath(); });
})();
