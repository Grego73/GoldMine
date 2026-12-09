async function chargerModuleConsortium() {
    const container = document.getElementById('consortium-main-container');
    if (!container) return;
    container.innerHTML = '<p style="color:#a8a29e;">Chargement des Consortiums & Mégaprojets...</p>';

    try {
        const res = await fetch('/api/consortium');
        if (!res.ok) {
            container.innerHTML = '<p style="color:#f87171;">Erreur de chargement du module Consortium.</p>';
            return;
        }
        const data = await res.json();
        rendreInterfaceConsortium(data);
    } catch (err) {
        container.innerHTML = '<p style="color:#f87171;">Erreur réseau.</p>';
    }
}

function rendreInterfaceConsortium(data) {
    const container = document.getElementById('consortium-main-container');
    if (!container) return;

    if (!data.myConsortium) {
        const listeHtml = (data.allConsortiums || []).length === 0
            ? '<tr><td colspan="5" style="text-align:center; color:#a8a29e;">Aucun Consortium fondé pour le moment. Soyez le premier !</td></tr>'
            : data.allConsortiums.map(c => `
                <tr>
                    <td><span class="ui purple label">[${c.tag}]</span> <strong>${c.nom}</strong><br><small style="color:#a8a29e;">${c.description || ''}</small></td>
                    <td>${c.leader_name || '---'}</td>
                    <td>${c.nb_membres} / ${data.maxMembres}</td>
                    <td><strong style="color:#fbbf24;">${c.prestige_alliance} pts</strong></td>
                    <td><button class="ui mini green button" onclick="rejoindreConsortium(${c.id})">🤝 Rejoindre</button></td>
                </tr>
            `).join('');

        container.innerHTML = `
            <div class="ui two column grid">
                <div class="ui segment mine-card">
                    <h3 class="ui dividing header mine-header">🏛️ Fonder un Consortium Minier</h3>
                    <p style="color:#d6d3d1;">Regroupez plusieurs PDG pour lancer des <strong>mégaprojets coopératifs (800 m à 1 200 m)</strong> et partager les dividendes au prorata des investissements.</p>
                    <p style="color:#fbbf24; font-weight:700;">Coût de création : ${Math.round(data.coutCreation).toLocaleString()} €</p>
                    <div class="ui form">
                        <div class="field">
                            <label>Nom du Consortium</label>
                            <input type="text" id="con-create-nom" placeholder="Ex: Compagnie Aurifère des Andes" maxlength="60">
                        </div>
                        <div class="field">
                            <label>Tag (2 à 6 caractères majuscules)</label>
                            <input type="text" id="con-create-tag" placeholder="Ex: CAA" maxlength="6" style="text-transform:uppercase;">
                        </div>
                        <div class="field">
                            <label>Devise / Description</label>
                            <input type="text" id="con-create-desc" placeholder="Objectif du groupement..." maxlength="160">
                        </div>
                        <button class="ui fluid yellow button" onclick="creerConsortium()">🚀 Fonder le Consortium (${Math.round(data.coutCreation).toLocaleString()} €)</button>
                    </div>
                </div>

                <div class="ui segment mine-card">
                    <h3 class="ui dividing header mine-header">🌐 Alliances Actives sur le Monde</h3>
                    <table class="ui table">
                        <thead>
                            <tr><th>Consortium</th><th>Fondateur</th><th>Membres</th><th>Prestige</th><th>Action</th></tr>
                        </thead>
                        <tbody>${listeHtml}</tbody>
                    </table>
                </div>
            </div>
        `;
        return;
    }

    const mc = data.myConsortium;
    const estChef = mc.role === 'FONDATEUR' || mc.role === 'OFFICIER';
    const projetActif = (data.projects || []).find(p => p.statut === 'EN_COURS');
    const projetsTermines = (data.projects || []).filter(p => p.statut !== 'EN_COURS');

    let blocProjetHtml = '';
    if (projetActif) {
        const obj = Math.max(1, parseFloat(projetActif.objectif_euros) || 1);
        const act = Math.min(obj, parseFloat(projetActif.actuel_euros) || 0);
        const pct = Math.min(100, Math.round((act / obj) * 100));
        const reste = Math.max(0, obj - act);

        blocProjetHtml = `
            <div style="background:#1c1917; border:1px solid #fbbf24; border-radius:8px; padding:14px; margin-bottom:14px;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <strong style="color:#fbbf24; font-size:1.08em;">🏗️ ${projetActif.titre}</strong>
                    <span class="ui green label">Gain total : ${Math.round(projetActif.recompense_totale).toLocaleString()} € + ${projetActif.gain_prestige_alliance} pts Prestige</span>
                </div>
                <div style="margin:10px 0;">
                    <div style="display:flex; justify-content:space-between; font-size:0.9em; margin-bottom:4px;">
                        <span>Financement : <strong>${Math.round(act).toLocaleString()} €</strong> / ${Math.round(obj).toLocaleString()} € (${pct}%)</span>
                        <span style="color:#38bdf8;">Reste : ${Math.round(reste).toLocaleString()} €</span>
                    </div>
                    <div style="background:#292524; height:10px; border-radius:5px; overflow:hidden;">
                        <div style="background:#10b981; width:${pct}%; height:100%;"></div>
                    </div>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                    <input type="number" id="con-contrib-amount" min="1000" step="1000" value="${Math.min(50000, reste)}" style="width:160px; padding:7px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                    <button class="ui green button" onclick="contribuerMegaprojet()">💶 Investir dans le Mégaprojet</button>
                </div>
            </div>
        `;
    } else {
        const cartesCatalogue = (data.catalogueMegaprojets || []).map((m, idx) => `
            <div style="background:#1c1917; border:1px solid #44403c; border-radius:6px; padding:10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
                <div>
                    <strong style="color:#fbbf24;">${m.titre}</strong><br>
                    <small style="color:#d6d3d1;">Budget requis : <strong>${m.objectif.toLocaleString()} €</strong> • Rendement : <strong>+${Math.round(data.bonusRoiPct * 100)}%</strong> • Prestige Alliance : <strong>+${m.prestige} pts</strong></small>
                </div>
                <button class="ui mini yellow button" ${!estChef ? 'disabled' : ''} onclick="lancerMegaprojet(${idx})">🚀 Lancer</button>
            </div>
        `).join('');

        blocProjetHtml = `
            <p style="color:#d6d3d1;">Aucun mégaprojet coopératif en cours. ${estChef ? 'Choisissez un chantier géant à lancer avec vos alliés :' : 'Seul le Fondateur peut lancer un nouveau mégaprojet.'}</p>
            ${cartesCatalogue}
        `;
    }

    const membresHtml = (data.members || []).map(m => `
        <tr>
            <td><strong>${m.username}</strong> <span class="ui mini label">${m.role}</span></td>
            <td>Niv. ${m.niveau} (${m.prestige_points} pts)</td>
            <td class="money-text">${Math.round(m.contribution_euros).toLocaleString()} €</td>
        </tr>
    `).join('');

    const histHtml = projetsTermines.length === 0
        ? '<p style="color:#a8a29e; font-size:0.9em;">Aucun mégaprojet achevé pour l’instant.</p>'
        : projetsTermines.map(p => `<div style="font-size:0.88em; color:#34d399; margin-bottom:4px;">✅ ${p.titre} — ${Math.round(p.recompense_totale).toLocaleString()} € redistribués</div>`).join('');

    container.innerHTML = `
        <div class="ui segment mine-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                <div>
                    <h3 class="ui header mine-header" style="margin:0;"><span class="ui purple label">[${mc.tag}]</span> ${mc.nom}</h3>
                    <p style="color:#a8a29e; margin:4px 0 0 0;">${mc.description || 'Alliance minière coopérative'} • Fondateur : <strong>${mc.leader_name || '---'}</strong> • Prestige Alliance : <strong style="color:#fbbf24;">${mc.prestige_alliance} pts</strong></p>
                </div>
                <button class="ui mini red button" onclick="quitterConsortium()">🚪 Quitter l'alliance</button>
            </div>
        </div>

        <div class="ui two column grid">
            <div class="ui segment mine-card">
                <h3 class="ui dividing header mine-header">🏗️ Mégaprojets Coopératifs</h3>
                ${blocProjetHtml}
                <div style="margin-top:14px; padding-top:10px; border-top:1px solid #44403c;">
                    <strong style="color:#fbbf24; display:block; margin-bottom:6px;">📜 Chantiers achevés :</strong>
                    ${histHtml}
                </div>
            </div>

            <div class="ui segment mine-card">
                <h3 class="ui dividing header mine-header">👥 Membres du Consortium (${data.members.length} / ${data.maxMembres})</h3>
                <table class="ui table">
                    <thead>
                        <tr><th>PDG</th><th>Niveau</th><th>Contribution Cumulée</th></tr>
                    </thead>
                    <tbody>${membresHtml}</tbody>
                </table>
            </div>
        </div>
    `;
}

async function creerConsortium() {
    const nom = document.getElementById('con-create-nom')?.value || '';
    const tag = document.getElementById('con-create-tag')?.value || '';
    const description = document.getElementById('con-create-desc')?.value || '';
    const res = await fetch('/api/consortium/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nom, tag, description })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerModuleConsortium();
    }
}

async function rejoindreConsortium(consortiumId) {
    const res = await fetch('/api/consortium/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ consortiumId })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerModuleConsortium();
}

async function lancerMegaprojet(projetIndex) {
    const res = await fetch('/api/consortium/start-project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projetIndex })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerModuleConsortium();
}

async function contribuerMegaprojet() {
    const montant = parseFloat(document.getElementById('con-contrib-amount')?.value) || 0;
    const res = await fetch('/api/consortium/contribute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ montant })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerModuleConsortium();
    }
}

async function quitterConsortium() {
    if (!confirm('Voulez-vous vraiment quitter votre Consortium ?')) return;
    const res = await fetch('/api/consortium/leave', { method: 'POST' });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerModuleConsortium();
}

