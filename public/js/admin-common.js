window.currentAdminRole = 'moderator';
window.currentAdminUsername = '';

async function initialiserNavigationStaff(options = {}) {
    const pagesAdminOnly = ['settings.html', 'catalog.html', 'texts.html', 'bots.html'];
    const pageActuelle = window.location.pathname.split('/').pop() || 'users.html';

    try {
        const res = await fetch('/api/admin/me');
        if (res.status === 401 || res.status === 403) {
            window.location.href = '/game.html';
            return null;
        }
        const me = await res.json();
        window.currentAdminRole = me.role || 'moderator';
        window.currentAdminUsername = me.username || '';

        // Redirection si un modérateur accède directement à une page réservée Admin
        if (window.currentAdminRole === 'moderator' && pagesAdminOnly.includes(pageActuelle)) {
            window.location.href = '/admin/users.html';
            return null;
        }

        // Affichage du badge de rôle dans la barre de navigation
        const headerEl = document.querySelector('.mine-nav .header.item');
        if (headerEl && !document.getElementById('admin-role-badge')) {
            const badge = document.createElement('span');
            badge.id = 'admin-role-badge';
            badge.style.marginLeft = '8px';
            if (window.currentAdminRole === 'super_admin') {
                badge.className = 'ui purple mini label';
                badge.innerText = 'SUPER ADMIN';
            } else if (window.currentAdminRole === 'admin') {
                badge.className = 'ui orange mini label';
                badge.innerText = 'ADMIN';
            } else {
                badge.className = 'ui blue mini label';
                badge.innerText = 'MODÉRATEUR';
            }
            headerEl.appendChild(badge);
        }

        // Masquage automatique des onglets réservés aux Administrateurs
        if (window.currentAdminRole === 'moderator') {
            document.querySelectorAll('.mine-nav a.item').forEach(lien => {
                const href = lien.getAttribute('href') || '';
                if (pagesAdminOnly.some(p => href.includes(p))) {
                    lien.style.display = 'none';
                }
            });
            document.querySelectorAll('.admin-only').forEach(el => {
                el.style.display = 'none';
            });
        }

        return me;
    } catch (err) {
        console.error('Erreur initialisation staff :', err);
        return null;
    }
}

window._adminStaffReady = initialiserNavigationStaff();
