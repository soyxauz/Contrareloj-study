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

  var clockSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#8b5cf6"/><stop offset="100%" stop-color="#4f46e5"/></linearGradient></defs><rect width="64" height="64" rx="16" fill="url(#g)"/><circle cx="32" cy="32" r="21" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/><polyline points="32 17 32 32 43 38" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="32" cy="32" r="2.5" fill="#ffffff"/></svg>';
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
