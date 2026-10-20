/* Ícones do Novo Design — traço grosso (2.4) para ler com sol e vista cansada.
   Uso: <i class="ic" data-i="nome"></i>  →  vira <svg> inline (sem dependência externa).
   Desenhados em grade 24×24, cantos arredondados. Nenhum ícone aparece sozinho:
   sempre acompanha uma palavra (regra do design system). */
(function () {
  var P = {
    home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
    read: '<circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M7.7 7.7a6.1 6.1 0 0 0 0 8.6"/><path d="M16.3 7.7a6.1 6.1 0 0 1 0 8.6"/><path d="M4.6 4.6a10.5 10.5 0 0 0 0 14.8"/><path d="M19.4 4.6a10.5 10.5 0 0 1 0 14.8"/>',
    scale: '<rect x="3" y="3" width="18" height="18" rx="3.5"/><path d="M7.5 11a5.5 5.5 0 0 1 9 0"/><path d="M12 14l2.2-3.2"/><circle cx="12" cy="14.3" r=".6" fill="currentColor"/>',
    tag: '<path d="M9.500 8V3a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v5"/><rect x="4.500" y="8" width="15" height="13.500" rx="4"/><circle cx="12" cy="4.800" r=".9" fill="currentColor"/><path d="M9 14h6M9.500 17.500h5"/>',
    bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    truck: '<path d="M2 6h11v10H2z"/><path d="M13 9.5h4l3 3.2V16h-7"/><circle cx="6.5" cy="18" r="2"/><circle cx="16.5" cy="18" r="2"/>',
    fence: '<path d="M3 9.5h18M3 15.5h18"/><path d="M6 5v15M12 5v15M18 5v15"/>',
    heart: '<path d="M12 20.5S4.5 16 4.5 10A4.2 4.2 0 0 1 12 7.6 4.2 4.2 0 0 1 19.5 10c0 6-7.5 10.5-7.5 10.5z"/>',
    syringe: '<path d="M18 2l4 4"/><path d="M17 7l3-3"/><path d="M19 9L8.700 19.300c-1 1-2.500 1-3.400 0l-.6-.6c-1-1-1-2.500 0-3.400L15 5"/><path d="M9 11l4 4"/><path d="M5 19l-3 3"/><path d="M14 4l6 6"/>',
    queue: '<path d="M8 3h8v3H8z"/><path d="M6 5H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5"/><path d="M18 5h1a1 1 0 0 1 1 1v3"/><circle cx="16.5" cy="17" r="5"/><path d="M16.5 14.5V17l1.7 1.2"/>',
    sliders: '<path d="M4 6h9M19 6h1M4 12h3M13 12h7M4 18h11M21 18h-1"/><circle cx="16" cy="6" r="2.2"/><circle cx="10" cy="12" r="2.2"/><circle cx="18" cy="18" r="2.2"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 4-7 8-7s7 2 8 7"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-4 3.5-6 6.5-6s5.500 2 6.500 6"/><circle cx="17" cy="9" r="2.6"/><path d="M17 14c3 0 4.500 2 5.500 5"/>',
    back: '<path d="M20 12H5"/><path d="M11 5l-7 7 7 7"/>',
    next: '<path d="M4 12h15"/><path d="M13 5l7 7-7 7"/>',
    chev: '<path d="M9 5l7 7-7 7"/>',
    down: '<path d="M5 9l7 7 7-7"/>',
    up: '<path d="M5 15l7-7 7 7"/>',
    check: '<path d="M4 12.500l5 5 11-11"/>',
    checkc: '<circle cx="12" cy="12" r="9.500"/><path d="M7.500 12.500l3 3 6-6.500"/>',
    x: '<path d="M5.500 5.500l13 13M18.500 5.500l-13 13"/>',
    plus: '<path d="M12 4.500v15M4.500 12h15"/>',
    minus: '<path d="M4.500 12h15"/>',
    alert: '<path d="M12 3.500L2.500 20h19z"/><path d="M12 10v5"/><circle cx="12" cy="17.500" r=".7" fill="currentColor"/>',
    prio: '<path d="M12 4v11"/><circle cx="12" cy="19.500" r="1.300" fill="currentColor"/>',
    info: '<circle cx="12" cy="12" r="9.500"/><path d="M12 11v6"/><circle cx="12" cy="7.500" r=".8" fill="currentColor"/>',
    help: '<circle cx="12" cy="12" r="9.500"/><path d="M9.300 9.600a2.800 2.800 0 1 1 3.900 2.600c-.8.500-1.200 1-1.200 1.900"/><circle cx="12" cy="17.300" r=".8" fill="currentColor"/>',
    cloudoff: '<path d="M3 3l18 18"/><path d="M7.500 17.500H7a4.500 4.500 0 0 1-.8-8.900"/><path d="M9 5.500A6 6 0 0 1 17.500 9a4 4 0 0 1 2.400 6.800"/><path d="M12 17.500h5"/>',
    cloudup: '<path d="M7 17.500h-.5a4.500 4.500 0 0 1-.6-9A6 6 0 0 1 17.500 9.500 4 4 0 0 1 17 17.500"/><path d="M12 12v8"/><path d="M8.800 14.800L12 11.600l3.200 3.200"/>',
    cloudok: '<path d="M7 18h-.5a4.500 4.500 0 0 1-.6-9A6 6 0 0 1 17.500 10 4 4 0 0 1 17 18z"/><path d="M9.500 13.500l2 2 3.500-3.800"/>',
    search: '<circle cx="11" cy="11" r="6.500"/><path d="M16 16l5 5"/>',
    filter: '<path d="M3.500 5h17l-6.500 8v6l-4 2v-8z"/>',
    map: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
    pin: '<path d="M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2.500"/>',
    edit: '<path d="M4 20h4L19.500 8.500l-4-4L4 16z"/><path d="M13 7l4 4"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
    speaker: '<path d="M4 9.500v5h4l5 4V5.500l-5 4z"/><path d="M16.200 9a4 4 0 0 1 0 6"/><path d="M18.800 6.200a8 8 0 0 1 0 11.600"/>',
    contrast: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M3 3l18 18"/><path d="M10.500 5.200A9.700 9.700 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.200 4"/><path d="M6.300 6.700A17 17 0 0 0 2 12s4 7 10 7a9.500 9.500 0 0 0 4.200-1"/><path d="M9.900 9.900a3 3 0 0 0 4.200 4.200"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2.500"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9"/><path d="M16 7l3 3"/><path d="M14 9l2 2"/>',
    swap: '<path d="M7 4L3 8l4 4"/><path d="M3 8h14"/><path d="M17 20l4-4-4-4"/><path d="M21 16H7"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.500-3.500L4 9"/><path d="M4 4v5h5"/><path d="M4 13a8 8 0 0 0 14.500 3.500L20 15"/><path d="M20 20v-5h-5"/>',
    download: '<path d="M12 4v11"/><path d="M7 11l5 5 5-5"/><path d="M4 20h16"/>',
    file: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h6"/>',
    clock: '<circle cx="12" cy="12" r="9.500"/><path d="M12 7v5.200l3.300 2"/>',
    timer: '<circle cx="12" cy="14" r="7.500"/><path d="M12 14V9.500M9.500 2.500h5M18.500 6l1.500-1.500"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2.500"/><path d="M3 10.500h18M8 3v4M16 3v4"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6z"/><path d="M8.500 12l2.500 2.500 4.500-5"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    hist: '<path d="M3 12a9 9 0 1 0 3-6.700L3 8"/><path d="M3 3v5h5"/><path d="M12 7.500v5l3 2"/>',
    more: '<circle cx="5" cy="12" r="1.800" fill="currentColor"/><circle cx="12" cy="12" r="1.800" fill="currentColor"/><circle cx="19" cy="12" r="1.800" fill="currentColor"/>',
    phone: '<rect x="8" y="3" width="8" height="18" rx="2.200"/><path d="M4 8v8M20 8v8"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    locate: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7.500"/><path d="M12 1.500v3M12 19.500v3M1.500 12h3M19.500 12h3"/>',
    draw: '<path d="M4.500 17.500l3-11.500 10-2.200 3 10-9 5.700z"/><circle cx="4.500" cy="17.500" r="1.500" fill="currentColor"/><circle cx="7.500" cy="6" r="1.500" fill="currentColor"/><circle cx="17.500" cy="3.800" r="1.500" fill="currentColor"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.500v2.500M12 19v2.500M2.500 12H5M19 12h2.500M5.300 5.300l1.800 1.800M16.900 16.900l1.800 1.800M5.300 18.700l1.800-1.800M16.900 7.100l1.800-1.800"/>',
    box: '<path d="M3 7.500L12 3l9 4.500v9L12 21l-9-4.500z"/><path d="M3 7.500L12 12l9-4.500M12 12v9"/>',
    paper: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 11h7M9 15h7"/>',
    dot: '<circle cx="12" cy="12" r="5" fill="currentColor"/>',
    hand: '<path d="M8 12V5.500a1.500 1.500 0 0 1 3 0V11"/><path d="M11 10V4a1.500 1.500 0 0 1 3 0v7"/><path d="M14 10.500V6a1.500 1.500 0 0 1 3 0v8"/><path d="M8 12.500L6.600 11a1.500 1.500 0 0 0-2.300 1.900L8 19.500a4 4 0 0 0 3.500 2H14a5 5 0 0 0 5-5V10.500a1.500 1.500 0 0 0-3 0"/>',
    wifi: '<path d="M2.500 9a14 14 0 0 1 19 0"/><path d="M5.500 12.500a10 10 0 0 1 13 0"/><path d="M8.800 16a5.500 5.500 0 0 1 6.400 0"/><circle cx="12" cy="19.500" r="1.100" fill="currentColor"/>',
    cow: '<path d="M6.500 7C4 7 2.500 5.500 2.500 3.500c2 .2 3.500 1.500 4 3"/><path d="M17.500 7c2.500 0 4-1.500 4-3.500-2 .2-3.500 1.500-4 3"/><path d="M5.200 10L2.200 11.500l1 2.200 3-.6"/><path d="M18.800 10l3 1.500-1 2.200-3-.6"/><path d="M6.500 7h11l1.200 5v5a4 4 0 0 1-4 4H9.300a4 4 0 0 1-4-4v-5z"/><ellipse cx="12" cy="17" rx="3.600" ry="2.600"/><circle cx="9" cy="11.500" r=".9" fill="currentColor"/><circle cx="15" cy="11.500" r=".9" fill="currentColor"/><circle cx="10.800" cy="17" r=".5" fill="currentColor"/><circle cx="13.200" cy="17" r=".5" fill="currentColor"/>'
  };
  window.TA_ICONS = P;
  window.taRenderIcons = function (root) {
    (root || document).querySelectorAll('i[data-i]').forEach(function (el) {
      var p = P[el.getAttribute('data-i')];
      if (!p) { return; }
      var span = document.createElement('span');
      span.innerHTML = '<svg class="' + (el.className || 'ic') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + p + '</svg>';
      el.replaceWith(span.firstChild);
    });
  };
})();
