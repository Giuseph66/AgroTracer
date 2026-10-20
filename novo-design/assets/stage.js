/* Moldura de apresentação + interações de protótipo (escolher, ligar/desligar, teclado, ouvir).
   Não faz parte do app: serve só para o responsável revisar o visual com tema, tamanho de
   texto e modo luva trocáveis ao vivo. */
(function () {
  var html = document.documentElement;
  var q = new URLSearchParams(location.search);
  var KEYS = ['theme', 'scale', 'glove', 'fit', 'audit'];
  var DEF = { theme: 'auto', scale: 'md', glove: '0', fit: '0', audit: '0' };
  var bare = q.get('bare') === '1';

  function read(k) {
    var v = q.get(k);
    if (v) return v;
    if (bare) return DEF[k];
    try { v = localStorage.getItem('ta-' + k); } catch (e) { v = null; }
    return v || DEF[k];
  }
  var st = {};
  KEYS.forEach(function (k) { st[k] = read(k); });

  function persist(k) { try { localStorage.setItem('ta-' + k, st[k]); } catch (e) {} }

  function qs() {
    var p = [];
    KEYS.forEach(function (k) { if (st[k] !== DEF[k]) p.push(k + '=' + st[k]); });
    if (bare) p.push('bare=1');
    return p.length ? '?' + p.join('&') : '';
  }
  function carry(href) {
    if (!href || /^(#|https?:|mailto:|tel:|javascript:)/i.test(href)) return href;
    var h = href.indexOf('#'), hash = h > -1 ? href.slice(h) : '', base = (h > -1 ? href.slice(0, h) : href).split('?')[0];
    return base + qs() + hash;
  }
  function carryLinks(root) {
    (root || document).querySelectorAll('a[href]').forEach(function (a) {
      var raw = a.getAttribute('data-raw') || a.getAttribute('href');
      a.setAttribute('data-raw', raw);
      a.setAttribute('href', carry(raw));
    });
  }

  function apply() {
    html.setAttribute('data-theme', st.theme);
    html.setAttribute('data-scale', st.scale);
    html.setAttribute('data-glove', st.glove);
    var ph = document.querySelector('.phone');
    if (ph) {
      ph.classList.toggle('fit', st.fit === '1');
      ph.classList.toggle('audit', st.audit === '1');
      if (st.audit === '1') markTargets(ph); else clearTargets(ph);
    }
    document.querySelectorAll('.stage-bar [data-k]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(st[b.getAttribute('data-k')] === b.getAttribute('data-v')));
    });
    carryLinks();
  }

  var TARGETS = '.btn,.tile,.row,.choice,.back,.chip,.key,.nav a,.switch,.input,.stage-x';
  function markTargets(ph) {
    requestAnimationFrame(function () {
      ph.querySelectorAll(TARGETS).forEach(function (el) {
        var r = el.getBoundingClientRect();
        var w = Math.round(r.width), h = Math.round(r.height), m = Math.min(w, h);
        el.setAttribute('data-tap', w + '×' + h);
        el.classList.remove('mid', 'low');
        if (m < 48) el.classList.add('low'); else if (m < 64) el.classList.add('mid');
      });
    });
  }
  function clearTargets(ph) {
    ph.querySelectorAll('[data-tap]').forEach(function (el) { el.removeAttribute('data-tap'); el.classList.remove('mid', 'low'); });
  }

  function set(k, v) { st[k] = v; persist(k); apply(); if (history.replaceState) history.replaceState(null, '', qs() + location.hash); }

  /* ---------- Montagem da moldura ---------- */
  function build() {
    window.taRenderIcons && window.taRenderIcons(document);
    var screen = document.querySelector('main.screen');
    if (!screen) { apply(); return; }
    var notesTpl = document.getElementById('notes');
    var id = document.body.getAttribute('data-id') || '';
    var list = window.TA_SCREENS || [];
    var idx = list.findIndex(function (s) { return s.id === id; });
    var meta = list[idx] || { title: document.title, group: '' };
    var prev = list[idx - 1], next = list[idx + 1];
    var depth = location.pathname.indexOf('/a-cartoes/') > -1 || location.pathname.indexOf('/b-guiado/') > -1 ? '../' : '';

    html.classList.add('stage');
    document.body.classList.add('stage-on');
    if (bare) document.body.classList.add('bare');

    var main = document.createElement('div');
    main.className = 'stage-main';
    var wrap = document.createElement('div');
    wrap.className = 'phone-wrap';
    var phone = document.createElement('div');
    phone.className = 'phone';
    phone.appendChild(screen);
    wrap.appendChild(phone);
    main.appendChild(wrap);

    var notes = document.createElement('aside');
    notes.className = 'notes';
    notes.innerHTML = '<h2>Notas desta tela</h2>' + (notesTpl ? notesTpl.innerHTML : '<p>Sem notas.</p>');
    var before = document.body.getAttribute('data-before');
    if (before) {
      notes.innerHTML += '<figure><img src="' + before + '" alt="Captura do app atual para comparação"><figcaption>Como é hoje (captura do app atual)</figcaption></figure>';
    }
    main.appendChild(notes);

    var bar = document.createElement('div');
    bar.className = 'stage-bar';
    function grp(label, k, opts) {
      return '<div class="grp"><span>' + label + '</span>' + opts.map(function (o) {
        return '<button type="button" data-k="' + k + '" data-v="' + o[0] + '" aria-pressed="false">' + o[1] + '</button>';
      }).join('') + '</div>';
    }
    bar.innerHTML =
      '<a class="home" href="' + depth + 'index.html">☰ Todas as telas</a>' +
      '<div class="ttl">' + meta.title + '<small>' + (meta.group || '') + (meta.dirTitle ? ' · ' + meta.dirTitle : '') + '</small></div>' +
      grp('Cores', 'theme', [['auto', 'Como projetado'], ['light', 'Claro'], ['dark', 'Escuro'], ['hc', 'Alto contraste']]) +
      grp('Texto', 'scale', [['md', 'Normal'], ['lg', 'Grande'], ['xl', 'Enorme']]) +
      grp('Luva', 'glove', [['0', 'Não'], ['1', 'Sim']]) +
      grp('Altura', 'fit', [['0', 'Celular'], ['1', 'Tela inteira']]) +
      grp('Alvos', 'audit', [['0', 'Ocultar'], ['1', 'Medir toque']]) +
      '<div class="pn"><a class="navbtn' + (prev ? '' : ' off') + '" data-raw="' + (prev ? depth + prev.dir + '/' + prev.file : '#') + '" href="' + (prev ? depth + prev.dir + '/' + prev.file : '#') + '">← ' + (prev ? 'Anterior' : '') + '</a>' +
      '<a class="navbtn' + (next ? '' : ' off') + '" data-raw="' + (next ? depth + next.dir + '/' + next.file : '#') + '" href="' + (next ? depth + next.dir + '/' + next.file : '#') + '">' + (next ? 'Próxima' : '') + ' →</a></div>';
    var tools = document.createElement('button');
    tools.className = 'stage-tools-btn';
    tools.type = 'button';
    tools.textContent = '⚙ Testar';
    tools.onclick = function () { bar.classList.toggle('open'); };

    document.body.appendChild(bar);
    document.body.appendChild(tools);
    document.body.appendChild(main);
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-k]');
      if (b) set(b.getAttribute('data-k'), b.getAttribute('data-v'));
    });
    apply();
  }

  /* ---------- Interações de protótipo ---------- */
  document.addEventListener('click', function (e) {
    var c = e.target.closest('.choice[data-group]');
    if (c) {
      e.preventDefault();
      var g = c.getAttribute('data-group');
      var multi = c.classList.contains('check');
      var scope = c.closest('.screen') || document;
      if (multi) { c.classList.toggle('is-on'); }
      else {
        scope.querySelectorAll('.choice[data-group="' + g + '"]').forEach(function (o) { o.classList.remove('is-on'); o.setAttribute('aria-checked', 'false'); });
        c.classList.add('is-on');
      }
      c.setAttribute('aria-checked', String(c.classList.contains('is-on')));
      var cnt = scope.querySelector('[data-count="' + g + '"]');
      if (cnt) cnt.textContent = scope.querySelectorAll('.choice[data-group="' + g + '"].is-on').length;
      return;
    }
    var sw = e.target.closest('.switch[data-toggle]');
    if (sw) {
      e.preventDefault();
      sw.classList.toggle('on');
      var w = sw.querySelector('.w');
      if (w) w.textContent = sw.classList.contains('on') ? 'Sim' : 'Não';
      sw.setAttribute('aria-checked', String(sw.classList.contains('on')));
      return;
    }
    var key = e.target.closest('[data-key]');
    if (key) {
      e.preventDefault();
      var d = (key.closest('.screen') || document).querySelector('[data-display]');
      if (!d) return;
      var k = key.getAttribute('data-key'), v = d.textContent.trim();
      if (v === '0' || v === '—') v = '';
      if (k === 'bk') v = v.slice(0, -1);
      else if (k === ',') { if (v.indexOf(',') < 0) v = (v || '0') + ','; }
      else if (v.replace(',', '').length < 5) v += k;
      d.textContent = v || '0';
      return;
    }
    var sp = e.target.closest('[data-speak]');
    if (sp) {
      e.preventDefault();
      if (!('speechSynthesis' in window)) { alert('Este navegador não tem voz. No app, o botão "Ouvir" usa a voz do aparelho.'); return; }
      if (speechSynthesis.speaking) { speechSynthesis.cancel(); return; }
      var s = sp.closest('.screen');
      var t = (s.getAttribute('data-speak-text') || (s.querySelector('h1') ? s.querySelector('h1').innerText + '. ' : '') + (s.querySelector('.content') ? s.querySelector('.content').innerText : '')).replace(/\s+/g, ' ');
      var u = new SpeechSynthesisUtterance(t);
      u.lang = 'pt-BR';
      u.rate = .92;
      speechSynthesis.speak(u);
      return;
    }
    var l = e.target.closest('a[href="#"]');
    if (l) e.preventDefault();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
