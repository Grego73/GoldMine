(() => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">        <rect width="64" height="64" rx="14" fill="#1c1917"/>
        <polygon points="14,46 22,22 42,22 50,46" fill="#f59e0b" stroke="#fbbf24" stroke-width="2"/>
        <polygon points="22,22 42,22 38,30 26,30" fill="#fde68a"/>
        <path d="M18 16 Q32 8 46 16" fill="none" stroke="#d6d3d1" stroke-width="4" stroke-linecap="round"/>
        <line x1="32" y1="12" x2="32" y2="34" stroke="#a16207" stroke-width="3.5" stroke-linecap="round"/>
    </svg>`;
    const link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    link.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
    document.head.appendChild(link);
})();

document.addEventListener('DOMContentLoaded', async () => {
    const elAdmin = document.querySelector('.app-version');
    const elPublic = document.getElementById('app-version');
    const elFooter = document.getElementById('footer-app-version');
    if (!elAdmin && !elPublic && !elFooter) return;

    try {
        const res = await fetch('/api/version?t=' + Date.now());
        if (!res.ok) return;
        const data = await res.json();
        if (elAdmin) {
            elAdmin.textContent = `✅ En ligne : v${data.version}`;
            elAdmin.style.color = '#4ade80';
        }
        if (elPublic) {
            elPublic.textContent = `v${data.version}`;
        }
        if (elFooter) {
            elFooter.textContent = `v${data.version}`;
        }
    } catch (err) {
        if (elAdmin) elAdmin.textContent = '⚠️ Version inaccessible';
    }
});
