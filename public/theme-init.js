(function () {
  var savedTheme = 'dark';
  try {
    var t = localStorage.getItem('thea_theme_mode');
    if (t === 'light' || t === 'kitty' || t === 'dark') {
      savedTheme = t;
    }
    document.documentElement.setAttribute('data-theme', savedTheme);
    document.documentElement.classList.remove('dark', 'light', 'kitty');
    document.documentElement.classList.add(savedTheme);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'dark');
    document.documentElement.classList.add('dark');
  }

  var clockSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><style> .ink{stroke:#181215} .accent{stroke:#e11d48} .dot{fill:#e11d48} @media (prefers-color-scheme:dark){ .ink{stroke:#f6f2f4} .accent{stroke:#fb7185} .dot{fill:#fb7185} } </style><line x1="25" y1="6.5" x2="39" y2="6.5" class="accent" stroke-width="4.2" stroke-linecap="round"/><line x1="32" y1="6.5" x2="32" y2="14.5" class="ink" stroke-width="4" stroke-linecap="round"/><line x1="47.2" y1="15.8" x2="52.2" y2="20.8" class="ink" stroke-width="3.6" stroke-linecap="round"/><circle cx="32" cy="36" r="21" class="ink" stroke-width="4.2"/><path d="M 32 15 A 21 21 0 0 0 11 36" class="accent" stroke-width="4.4" stroke-linecap="round"/><line x1="32" y1="20.2" x2="32" y2="22.8" class="ink" stroke-width="2.6" stroke-linecap="round"/><line x1="47.8" y1="36" x2="45.2" y2="36" class="ink" stroke-width="2.6" stroke-linecap="round"/><line x1="32" y1="51.8" x2="32" y2="49.2" class="ink" stroke-width="2.6" stroke-linecap="round"/><line x1="16.2" y1="36" x2="18.8" y2="36" class="ink" stroke-width="2.6" stroke-linecap="round"/><line x1="32" y1="36" x2="23.2" y2="30.2" class="ink" stroke-width="4.2" stroke-linecap="round"/><line x1="32" y1="36" x2="43.5" y2="27.2" class="ink" stroke-width="3.6" stroke-linecap="round"/><circle cx="32" cy="36" r="3.4" class="dot"/></svg>';
  var isKitty = savedTheme === 'kitty';
  if (isKitty) {
    document.title = 'Kitty Study — Estudio Activo con IA, Flashcards y Cuestionarios RAG';
  }

  var clockUri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(clockSvg);
  var targetUri = isKitty ? '/favicon-kitty.png?v=9' : clockUri;
  var targetType = isKitty ? 'image/png' : 'image/svg+xml';

  function applyFavicon() {
    var links = document.querySelectorAll("link[rel*='icon']");
    links.forEach(function (l) { l.remove(); });
    var link = document.createElement('link');
    link.rel = 'icon';
    link.type = targetType;
    link.href = targetUri;
    document.head.appendChild(link);
  }

  applyFavicon();
  window.addEventListener('DOMContentLoaded', applyFavicon);
})();
