// Modular loader for Background Translator UI (keeps every file small for direct GitHub pushes)
(function loadBgModules() {
  const v = "v2027.01.02-2";
  const parts = [
    "./app-bg-opts.js?v=" + v,
    "./app-bg-1.js?v=" + v,
    "./app-bg-2.js?v=" + v,
    "./app-bg-3.js?v=" + v,
    "./app-favorites.js?v=" + v,
    "./app-fav-detail.js?v=" + v,
    "./app-updates.js?v=" + v,
    "./app-sync.js?v=" + v
  ];
  let i = 0;
  function next() {
    if (i >= parts.length) return;
    const s = document.createElement("script");
    s.src = parts[i++];
    s.async = false;
    s.onload = next;
    s.onerror = function() { console.error("Failed to load", s.src); next(); };
    document.head.appendChild(s);
  }
  next();
})();
