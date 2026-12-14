let forumFiltreCat = 'TOUTES';
let forumSujetOuvert = null;

const FORUM_CAT_META = {
    MAJ: { label: '🚀 Mise à jour', color: 'yellow' },
    GUIDE: { label: '📖 Guide & Astuces', color: 'purple' },
    AIDE: { label: '❓ Demande d’Aide', color: 'blue' },
    BUG: { label: '🐛 Signalement Bug', color: 'red' },
    SUGGESTION: { label: '💡 Suggestion', color: 'teal' }
};

function echapperHtmlForum(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function formaterBadgeAuteurForum(nom, role, isVip) {
    const safeName = echapperHtmlForum(nom);
    const staffBadge = role === 'admin'
        ? ' <span class="ui red mini label">🛡️ Admin</span>'
        : role === 'moderator'
        ? ' <span class="ui orange mini label">⚔️ Modo</span>'
        : '';
    const vipBadge = isVip ? ' <span class="ui yellow mini label">👑 VIP</span>' : '';
    return `<strong>${safeName}</strong>${staffBadge}${vipBadge}`;
}

async function chargerModuleForum(cat = forumFiltreCat) {
    forumFiltreCat = cat;
    forumSujetOuvert = null;
    const container = document.getElementById('forum-main-container');
    if (!container) return;

    const query = (cat && cat !== 'TOUTES') ? `?categorie=${encodeURIComponent(cat)}` : '';
    const res = await fetch('/api/forum/topics' + query);
    if (!res.ok) return;
    const topics = await res.json();

    const boutonsFiltre = [
        { key: 'TOUTES', label: '🌐 Tous les sujets' },
        { key: 'MAJ', label: '🚀 Mises à jour (GitHub)' },
        { key: 'GUIDE', label: '📖 Guides & Astuces' },
        { key: 'AIDE', label: '❓ Demande d’Aide' },
        { key: 'BUG', label: '🐛 Bugs & Support' },
        { key: 'SUGGESTION', label: '💡 Suggestions' }
    ].map(b => `
        <button class="ui mini ${forumFiltreCat === b.key ? 'yellow' : ''} button" onclick="chargerModuleForum('${b.key}')">${b.label}</button>
    `).join('');

    const lignes = topics.length === 0
        ? `<tr><td colspan="5" style="text-align:center; color:#a8a29e;">Aucun sujet dans cette rubrique pour le moment. Soyez le premier à publier !</td></tr>`
        : topics.map(t => {
            const meta = FORUM_CAT_META[t.categorie] || FORUM_CAT_META.AIDE;
            const pinIcon = t.is_pinned ? '📌 ' : '';
            const statutBadge = t.statut === 'RESOLU'
                ? '<span class="ui green mini label">✅ Résolu</span>'
                : t.statut === 'VERROUILLE'
                ? '<span class="ui orange mini label">🔒 Verrouillé</span>'
                : '<span class="ui grey mini label">💬 Ouvert</span>';
            const dateMaj = new Date(t.last_reply_at || t.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
            return `
                <tr style="cursor:pointer;" onclick="ouvrirSujetForum(${t.id})">
                    <td><span class="ui ${meta.color} mini label">${meta.label}</span></td>
                    <td><strong style="color:#fbbf24;">${pinIcon}${echapperHtmlForum(t.titre)}</strong></td>
                    <td>${formaterBadgeAuteurForum(t.author_name, t.author_role, t.author_vip)}</td>
                    <td>${statutBadge}</td>
                    <td style="white-space:nowrap; color:#a8a29e;"><strong>${t.replies_count || 0}</strong> rép. • ${dateMaj}</td>
                </tr>
            `;
        }).join('');

    container.innerHTML = `
        <div class="ui segment mine-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
                <h3 class="ui header mine-header" style="margin:0;">🏛️ Forum Communautaire, Guides & Support Bugs</h3>
                <button class="ui green small button" style="margin:0;" onclick="toggleFormulaireNouveauSujet()">✍️ Nouveau Sujet</button>
            </div>

            <div id="forum-new-topic-box" style="display:none; background:#1c1917; border:1px solid #d97706; border-radius:8px; padding:14px; margin-bottom:16px;">
                <h4 style="color:#fbbf24; margin-top:0;">📝 Publier un nouveau sujet</h4>
                <div style="display:grid; grid-template-columns:220px 1fr; gap:10px; margin-bottom:10px;">
                    <select id="forum-new-cat" style="padding:8px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                        <option value="AIDE">❓ Demande d’Aide</option>
                        <option value="BUG">🐛 Signalement de Bug</option>
                        <option value="GUIDE">📖 Guide & Description du jeu</option>
                        <option value="SUGGESTION">💡 Suggestion / Idée</option>
                    </select>
                    <input type="text" id="forum-new-title" maxlength="140" placeholder="Titre clair de votre sujet..." style="padding:8px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                </div>
                <textarea id="forum-new-content" rows="4" maxlength="4000" placeholder="Décrivez votre question, le bug rencontré ou votre guide..." style="width:100%; padding:8px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px; margin-bottom:10px;"></textarea>
                <div style="display:flex; gap:8px; justify-content:flex-end;">
                    <button class="ui small button" onclick="toggleFormulaireNouveauSujet()">Annuler</button>
                    <button class="ui small yellow button" onclick="publierSujetForum()">📤 Publier sur le forum</button>
                </div>
            </div>

            <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:14px;">${boutonsFiltre}</div>

            <table class="ui table">
                <thead>
                    <tr><th>Rubrique</th><th>Sujet</th><th>Auteur</th><th>Statut</th><th>Activité</th></tr>
                </thead>
                <tbody>${lignes}</tbody>
            </table>
        </div>
    `;
}

function toggleFormulaireNouveauSujet() {
    const box = document.getElementById('forum-new-topic-box');
    if (box) box.style.display = box.style.display === 'none' ? 'block' : 'none';
}

async function publierSujetForum() {
    const categorie = document.getElementById('forum-new-cat')?.value || 'AIDE';
    const titre = document.getElementById('forum-new-title')?.value || '';
    const contenu = document.getElementById('forum-new-content')?.value || '';

    const res = await fetch('/api/forum/topics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ categorie, titre, contenu })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success && data.topicId) {
        await ouvrirSujetForum(data.topicId);
    }
}

async function ouvrirSujetForum(topicId) {
    const container = document.getElementById('forum-main-container');
    if (!container) return;

    const res = await fetch(`/api/forum/topics/${topicId}`);
    if (!res.ok) return;
    const { topic, posts } = await res.json();
    forumSujetOuvert = topic;

    const meta = FORUM_CAT_META[topic.categorie] || FORUM_CAT_META.AIDE;
    const isStaff = Boolean(document.getElementById('btn-admin-link')?.style.display !== 'none');
    const monPseudoForum = (document.getElementById('stat-username')?.innerText || '').trim();
    const isAuthor = Boolean(monPseudoForum && monPseudoForum === topic.author_name);

    const btnStatut = (isStaff || isAuthor)
        ? (topic.statut === 'RESOLU'
            ? `<button class="ui mini button" onclick="modererSujetForum(${topic.id}, 'REOPEN')">🔓 Réouvrir</button>`
            : `<button class="ui mini green button" onclick="modererSujetForum(${topic.id}, 'RESOLVE')">✅ Marquer Résolu</button>`)
        : '';
    const btnLock = isStaff
        ? (topic.statut === 'VERROUILLE'
            ? `<button class="ui mini green basic button" onclick="modererSujetForum(${topic.id}, 'REOPEN')">🔓 Déverrouiller</button>`
            : `<button class="ui mini orange basic button" onclick="modererSujetForum(${topic.id}, 'LOCK')">🔒 Verrouiller</button>`)
        : '';

    const btnStaff = isStaff
        ? `<button class="ui mini yellow basic button" onclick="modererSujetForum(${topic.id}, 'PIN')">📌 ${topic.is_pinned ? 'Désépingler' : 'Épingler'}</button>
           ${btnLock}
           <button class="ui mini red button" onclick="if(confirm('Supprimer définitivement ce sujet ?')) modererSujetForum(${topic.id}, 'DELETE')">🗑️ Supprimer</button>`
        : '';

    const reponsesHtml = posts.length === 0
        ? `<p style="color:#a8a29e; font-style:italic;">Aucune réponse pour le moment.</p>`
        : posts.map(p => `
            <div style="background:#1c1917; border:1px solid #292524; border-radius:6px; padding:12px; margin-bottom:10px;">
                <div style="display:flex; justify-content:space-between; margin-bottom:6px; font-size:0.88em;">
                    <span>${formaterBadgeAuteurForum(p.author_name, p.author_role, p.author_vip)}</span>
                    <span style="color:#a8a29e;">${new Date(p.created_at).toLocaleString('fr-FR')}</span>
                </div>
                <div style="color:#e7e5e4; white-space:pre-wrap; line-height:1.5;">${echapperHtmlForum(p.contenu)}</div>
            </div>
        `).join('');

    container.innerHTML = `
        <div class="ui segment mine-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
                <button class="ui mini button" onclick="chargerModuleForum()">◀ Retour à la liste</button>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">${btnStatut}${btnStaff}</div>
            </div>

            <div style="background:#1c1917; border-left:4px solid #fbbf24; border-radius:6px; padding:14px; margin-bottom:16px;">
                <div style="margin-bottom:6px;">
                    <span class="ui ${meta.color} mini label">${meta.label}</span>
                    ${topic.statut === 'RESOLU' ? '<span class="ui green mini label">✅ Résolu</span>' : ''}
                    ${topic.statut === 'VERROUILLE' ? '<span class="ui orange mini label">🔒 Verrouillé</span>' : ''}
                </div>
                <h3 style="color:#fbbf24; margin:6px 0;">${echapperHtmlForum(topic.titre)}</h3>
                <div style="font-size:0.85em; color:#a8a29e; margin-bottom:10px;">
                    Publié par ${formaterBadgeAuteurForum(topic.author_name, topic.author_role, topic.author_vip)} le ${new Date(topic.created_at).toLocaleString('fr-FR')}
                </div>
                <div style="color:#f5f5f4; white-space:pre-wrap; line-height:1.6;">${echapperHtmlForum(topic.contenu)}</div>
            </div>

            <h4 style="color:#fbbf24; margin-bottom:10px;">💬 Réponses (${posts.length})</h4>
            <div style="margin-bottom:16px;">${reponsesHtml}</div>

            ${(topic.statut === 'VERROUILLE' && !isStaff)
                ? `<div style="background:#1c1917; border:1px solid #78350f; border-radius:6px; padding:12px; color:#fb923c; text-align:center;">🔒 Ce sujet est verrouillé par l’équipe d’administration.</div>`
                : `<div style="background:#1c1917; border:1px solid #44403c; border-radius:6px; padding:12px;">
                     <textarea id="forum-reply-content" rows="3" maxlength="3000" placeholder="Écrire une réponse..." style="width:100%; padding:8px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px; margin-bottom:8px;"></textarea>
                     <div style="display:flex; justify-content:flex-end;">
                         <button class="ui small yellow button" onclick="repondreSujetForum(${topic.id})">📤 Envoyer la réponse</button>
                     </div>
                   </div>`
            }
        </div>
    `;
}

async function repondreSujetForum(topicId) {
    const contenu = document.getElementById('forum-reply-content')?.value || '';
    const res = await fetch(`/api/forum/topics/${topicId}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contenu })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await ouvrirSujetForum(topicId);
}

async function modererSujetForum(topicId, action) {
    const res = await fetch(`/api/forum/topics/${topicId}/moderate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        if (action === 'DELETE') await chargerModuleForum();
        else await ouvrirSujetForum(topicId);
    }
}
