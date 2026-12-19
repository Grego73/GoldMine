function echapperHtmlCon(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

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
        const bonusOrNiv = Math.round((data.bonusOrParNiveauPct || 0.02) * 100);
        const bonusCarbNiv = Math.round((data.bonusCarbParNiveauPct || 0.02) * 100);
        const pendingIds = Array.isArray(data.myPendingAppIds) ? data.myPendingAppIds : [];
        const listeHtml = (data.allConsortiums || []).length === 0
            ? '<div style="text-align:center; color:#a8a29e; padding:18px;">Aucun Consortium fondé pour le moment. Soyez le premier !</div>'
            : `<div style="display:flex; flex-direction:column; gap:10px;">` + data.allConsortiums.map(c => {
                const ouvert = c.recrutement_ouvert !== false;
                const dejaPostule = pendingIds.includes(Number(c.id));
                const btnAction = ouvert
                    ? `<button class="ui small green button" style="margin:0; white-space:nowrap;" onclick="rejoindreConsortium(${c.id})">🤝 Rejoindre</button>`
                    : dejaPostule
                    ? `<span class="ui orange label" style="margin:0; white-space:nowrap;">⏳ Candidature envoyée</span>`
                    : `<button class="ui small blue button" style="margin:0; white-space:nowrap;" onclick="postulerConsortium(${c.id}, '${String(c.nom || '').replace(/'/g, "\\'")}')">📨 Postuler</button>`;
                return `
                    <div style="background:#141210; border:1px solid #44403c; border-radius:8px; padding:12px 14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
                        <div style="flex:1; min-width:220px;">
                            <div style="display:flex; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:4px;">
                                <span class="ui purple mini label" style="margin:0;">[${echapperHtmlCon(c.tag)}]</span>
                                <strong style="color:#f5f5f4; font-size:1.05em;">${echapperHtmlCon(c.nom)}</strong>
                                <span class="ui yellow mini label" style="margin:0;">⭐ Niv. ${c.niveau_alliance || 1}</span>
                                ${ouvert ? '<span class="ui green mini basic label" style="margin:0;">🔓 Ouvert</span>' : '<span class="ui orange mini label" style="margin:0;">🔒 Sur candidature</span>'}
                            </div>
                            ${c.description ? `<div style="color:#a8a29e; font-size:0.88em; margin-bottom:6px; font-style:italic;">« ${echapperHtmlCon(c.description)} »</div>` : ''}
                            <div style="display:flex; flex-wrap:wrap; gap:12px; font-size:0.85em; color:#d6d3d1;">
                                <span>👑 Fondateur : <strong>${c.leader_name || '---'}</strong></span>
                                <span>👥 Membres : <strong>${c.nb_membres} / ${c.max_membres || data.maxMembres}</strong></span>
                                <span>🏆 Prestige : <strong style="color:#fbbf24;">${c.prestige_alliance} pts</strong></span>
                            </div>
                        </div>
                        <div>${btnAction}</div>
                    </div>
                `;
            }).join('') + `</div>`;

        container.innerHTML = `
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(360px, 1fr)); gap:16px; align-items:start;">
                <div class="ui segment mine-card" style="margin:0;">
                    <h3 class="ui dividing header mine-header">🏛️ Fonder un Consortium Minier</h3>
                    <p style="color:#d6d3d1;">Regroupez plusieurs PDG pour débloquer des <strong>bonus passifs permanents (+${bonusOrNiv}% Or et -${bonusCarbNiv}% Carburant par niveau d'Alliance)</strong> et financer des <strong>mégaprojets coopératifs (600 m à 1 500 m)</strong>.</p>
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

                <div class="ui segment mine-card" style="margin:0;">
                    <h3 class="ui dividing header mine-header">🌐 Alliances Actives sur le Monde</h3>
                    ${listeHtml}
                </div>
            </div>
        `;
        return;
    }

    const mc = data.myConsortium;
    const stats = data.allianceStats || { niveau: 1, maxMembres: data.maxMembres, bonusOrPct: 0.02, bonusCarbPct: 0.02, coutProchainNiveau: 250000 };
    const estFondateur = mc.role === 'FONDATEUR';
    const estChef = estFondateur || mc.role === 'OFFICIER';
    const projetActif = (data.projects || []).find(p => p.statut === 'EN_COURS' || p.statut === 'EN_CONSTRUCTION');
    const projetsTermines = (data.projects || []).filter(p => p.statut !== 'EN_COURS' && p.statut !== 'EN_CONSTRUCTION');

    let blocProjetHtml = '';
    if (projetActif) {
        const obj = Math.max(1, parseFloat(projetActif.objectif_euros) || 1);
        const act = Math.min(obj, parseFloat(projetActif.actuel_euros) || 0);
        const pct = Math.min(100, Math.round((act / obj) * 100));
        const reste = Math.max(0, obj - act);
        const bonusCoffre = Math.round(obj * (data.partTresoreriePct || 0.15));
        const recompenseOr = Math.round(parseFloat(projetActif.recompense_or_grammes) || 0);
        const bonusDonOrPct = Math.round((data.bonusDonOrMegaprojetPct || 0.10) * 100);
        const coursOrValo = ((parseFloat(data.coursOr) || 60) * (1 + (data.bonusDonOrMegaprojetPct || 0.10))).toFixed(2);

        const contribsHtml = (data.activeProjectContribs || []).length > 0
            ? `<div style="margin-top:10px; padding-top:8px; border-top:1px solid #292524; font-size:0.86em; color:#d6d3d1;">
                <strong style="color:#fbbf24;">📊 Parts des investisseurs sur ce chantier :</strong>
                <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:5px;">
                    ${data.activeProjectContribs.map(c => {
                        const totalParts = Math.max(obj, (data.activeProjectContribs || []).reduce((s, x) => s + (parseFloat(x.montant_euros) || 0), 0));
                        const ratio = (parseFloat(c.montant_euros) || 0) / totalParts;
                        const partPct = Math.round(ratio * 100);
                        const gainEstime = Math.round(ratio * parseFloat(projetActif.recompense_totale));
                        const orEstime = Math.round(ratio * recompenseOr);
                        return `<span style="background:#141210; border:1px solid #44403c; border-radius:4px; padding:3px 8px;">${c.username} : <strong>${Math.round(c.montant_euros).toLocaleString()} €</strong> (${partPct}% → ~${gainEstime.toLocaleString()} €${orEstime > 0 ? ` + ${orEstime} g` : ''})</span>`;
                    }).join('')}
                </div>
               </div>`
            : '';

        if (projetActif.statut === 'EN_CONSTRUCTION') {
            const numEtape = Math.max(1, Math.min(4, parseInt(projetActif.etape_actuelle, 10) || 1));
            const finMs = projetActif.etape_fin_at
                ? new Date(projetActif.etape_fin_at).getTime()
                : (projetActif.construction_fin_at ? new Date(projetActif.construction_fin_at).getTime() : Date.now());
            const totChantierMs = Math.max(1000, parseInt(projetActif.construction_total_ms, 10) || 4 * 3600 * 1000);
            const totMs = Math.max(1000, Math.round(totChantierMs / 4));
            const restMs = Math.max(0, finMs - Date.now());
            const pctEtape = Math.min(100, Math.max(1, Math.round(((totMs - restMs) / totMs) * 100)));
            const secRest = Math.ceil(restMs / 1000);
            const hR = String(Math.floor(secRest / 3600)).padStart(2, '0');
            const mR = String(Math.floor((secRest % 3600) / 60)).padStart(2, '0');
            const sR = String(secRest % 60).padStart(2, '0');
            const redEnginPct = Math.round((data.reductionTempsParEnginPct || 0.06) * 100);
            const boosts = Array.isArray(data.activeProjectBoosts) ? data.activeProjectBoosts : [];
            const dispoFleet = Array.isArray(data.myAvailableFleet) ? data.myAvailableFleet : [];

            const etapes = Array.isArray(data.etapesMegaprojet) && data.etapesMegaprojet.length > 0
                ? data.etapesMegaprojet
                : [
                    { num: 1, nom: 'Forage & Reconnaissance', slots: 2, categories: ['Forage'], labelCategories: 'Foreuse (Forage)' },
                    { num: 2, nom: 'Décapage & Terrassement', slots: 2, categories: ['Décapage', 'Excavation'], labelCategories: 'Bulldozer (Décapage) ou Excavatrice' },
                    { num: 3, nom: 'Extraction & Logistique', slots: 3, categories: ['Transport', 'Chargement', 'Convoyeur'], labelCategories: 'Camion (Transport), Chargeuse ou Convoyeur' },
                    { num: 4, nom: 'Traitement & Raffinage', slots: 3, categories: ['Trémie', 'Traitement', 'Lavage'], labelCategories: 'Trémie, Traitement ou Lavage' }
                ];

            const etapeActive = etapes.at(numEtape - 1) || etapes.at(0);
            const etapesHtml = etapes.map(et => {
                const estTerminee = et.num < numEtape;
                const estEnCours = et.num === numEtape;
                const bord = estTerminee ? '#10b981' : estEnCours ? '#fbbf24' : '#292524';
                const badge = estTerminee ? '✅' : estEnCours ? '🔧' : '🔒';
                const etatTxt = estTerminee ? 'Achevée' : estEnCours ? `${boosts.length}/${et.slots} engins` : 'Verrouillée';
                return `
                    <div style="background:#1c1917; border:1px solid ${bord}; border-radius:6px; padding:7px 9px; font-size:0.82em;">
                        <div style="display:flex; justify-content:space-between; align-items:center; font-weight:700; color:${estTerminee ? '#34d399' : estEnCours ? '#fbbf24' : '#a8a29e'};">
                            <span>${badge} Étape ${et.num}/4 : ${et.nom}</span>
                            <span>${etatTxt}</span>
                        </div>
                        <div style="color:#d6d3d1; margin-top:2px;">Requis : <strong>${et.labelCategories}</strong></div>
                    </div>
                `;
            }).join('');

            const boostsListHtml = boosts.length === 0
                ? '<small style="color:#a8a29e;">Aucun engin déployé sur cette étape pour le moment.</small>'
                : boosts.map(b => {
                    const estAMoi = Number(b.user_id) === Number(data.currentUserId);
                    const btnRetirer = estAMoi
                        ? `<button type="button" onclick="retirerEnginMegaprojet(${b.fleet_id})" title="Rapatrier cet engin dans votre dépôt" style="cursor:pointer; margin-left:6px; background:#7f1d1d; color:#fecaca; border:1px solid #ef4444; border-radius:4px; padding:1px 6px; font-size:0.85em; font-weight:700;">↩️ Retirer</button>`
                        : '';
                    return `<span style="display:inline-flex; align-items:center; background:#141210; border:1px solid ${estAMoi ? '#fbbf24' : '#0284c7'}; border-radius:4px; padding:3px 8px; font-size:0.84em; color:${estAMoi ? '#fbbf24' : '#38bdf8'};">🚜 ${b.engin_nom} (${b.username})${btnRetirer}</span>`;
                }).join(' ');

            const enginsCompatibles = dispoFleet.filter(f => (etapeActive.categories || []).some(req => (f.categorie || '').toLowerCase().includes(req.toLowerCase())));
            const slotsPleins = boosts.length >= etapeActive.slots;

            const selectEnginHtml = slotsPleins
                ? `<div style="font-size:0.84em; color:#34d399; font-weight:700; margin-top:8px;">✅ Étape ${numEtape}/4 équipée au maximum (${boosts.length}/${etapeActive.slots}) ! Patientez jusqu'à la fin du chrono pour passer à ${numEtape < 4 ? `l'Étape ${numEtape + 1}/4` : 'la livraison finale'}.</div>`
                : enginsCompatibles.length > 0
                ? `<div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-top:8px;">
                    <select id="con-deploy-fleet-id" style="padding:7px 10px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                        ${enginsCompatibles.map(f => `<option value="${f.id}">${f.nom} (${f.categorie} • ${f.gabarit || 'Moyen'})</option>`).join('')}
                    </select>
                    <button class="ui small blue button" style="margin:0;" onclick="deployerEnginMegaprojet()">🚜 Déployer sur Étape ${numEtape}/4 (-${redEnginPct}% temps)</button>
                   </div>`
                : `<div style="font-size:0.83em; color:#fbbf24; margin-top:8px;">⚠️ Étape ${numEtape}/4 (${etapeActive.nom}) requiert : <strong>${etapeActive.labelCategories}</strong> disponible au dépôt.</div>`;

            const labelFinEtape = numEtape < 4 ? `Fin Étape ${numEtape}/4 dans ${hR}h ${mR}m ${sR}s` : `Livraison finale dans ${hR}h ${mR}m ${sR}s`;

            blocProjetHtml = `
                <div style="background:#1c1917; border:1px solid #38bdf8; border-radius:8px; padding:14px; margin-bottom:14px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                        <strong style="color:#38bdf8; font-size:1.08em;">🚧 ${projetActif.titre} — ÉTAPE ${numEtape}/4</strong>
                        <span class="ui green label">Livraison : ${Math.round(projetActif.recompense_totale).toLocaleString()} €${recompenseOr > 0 ? ` + ${recompenseOr.toLocaleString()} g Or` : ''} + ${bonusCoffre.toLocaleString()} € coffre</span>
                    </div>
                    <div style="margin:10px 0;">
                        <div style="display:flex; justify-content:space-between; font-size:0.9em; margin-bottom:4px;">
                            <span>Étape ${numEtape}/4 (${etapeActive.nom}) : <strong>${pctEtape}%</strong></span>
                            <span id="con-project-timer" data-fin="${finMs}" data-tot="${totMs}" data-etape="${numEtape}" style="color:#34d399; font-weight:800;">⏳ ${labelFinEtape}</span>
                        </div>
                        <div style="background:#292524; height:10px; border-radius:5px; overflow:hidden;">
                            <div id="con-project-bar" style="background:#38bdf8; width:${pctEtape}%; height:100%; transition:width 0.5s linear;"></div>
                        </div>
                    </div>
                    <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(210px, 1fr)); gap:6px; margin-top:8px;">
                        ${etapesHtml}
                    </div>
                    <div style="background:#141210; border:1px solid #292524; border-radius:6px; padding:10px; margin-top:8px;">
                        <strong style="color:#fbbf24; font-size:0.9em; display:block; margin-bottom:6px;">🚜 Engins déployés sur l'Étape ${numEtape}/4 (restitués automatiquement à la fin de l'étape) :</strong>
                        <div style="display:flex; flex-wrap:wrap; gap:6px;">${boostsListHtml}</div>
                        ${selectEnginHtml}
                    </div>
                    ${contribsHtml}
                </div>
            `;
        } else {
            blocProjetHtml = `
                <div style="background:#1c1917; border:1px solid #fbbf24; border-radius:8px; padding:14px; margin-bottom:14px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                        <strong style="color:#fbbf24; font-size:1.08em;">🏗️ ${projetActif.titre}</strong>
                        <span class="ui green label">Récompense : ${Math.round(projetActif.recompense_totale).toLocaleString()} €${recompenseOr > 0 ? ` + ${recompenseOr.toLocaleString()} g Or` : ''} + ${bonusCoffre.toLocaleString()} € coffre</span>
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
                        <input type="number" id="con-contrib-amount" min="1000" step="1000" value="${Math.min(50000, reste)}" style="width:140px; padding:7px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                        <button class="ui green button" style="margin:0;" onclick="contribuerMegaprojet()">💶 Investir €</button>
                        <input type="number" id="con-contrib-gold-amount" min="10" step="10" value="100" style="width:100px; padding:7px; background:#141210; color:#fbbf24; border:1px solid #57534e; border-radius:4px;" title="Valorisé à ${coursOrValo} €/g (+${bonusDonOrPct}% bonus)">
                        <button class="ui yellow button" style="margin:0;" onclick="contribuerOrMegaprojet()" title="Valorisé à ${coursOrValo} €/g (+${bonusDonOrPct}% bonus)">🪙 Investir Or (+${bonusDonOrPct}%)</button>
                    </div>
                    ${contribsHtml}
                </div>
            `;
        }
    } else {
        const orBase = parseFloat(data.bonusOrMegaprojetBase) || 150;
        const cartesCatalogue = (data.catalogueMegaprojets || []).map((m, idx) => {
            const gainOrCat = Math.round(orBase * (m.multOr || 1));
            return `
                <div style="background:#1c1917; border:1px solid #44403c; border-radius:6px; padding:10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
                    <div>
                        <strong style="color:#fbbf24;">${m.titre}</strong> <span class="ui blue mini label">⏳ ${m.dureeHeures || 4}h travaux</span><br>
                        <small style="color:#d6d3d1;">Budget : <strong>${m.objectif.toLocaleString()} €</strong> • Rendement : <strong>+${Math.round(data.bonusRoiPct * 100)}%</strong> + <strong style="color:#fbbf24;">${gainOrCat.toLocaleString()} g Or</strong> • Coffre : <strong>+${Math.round((data.partTresoreriePct || 0.15) * 100)}%</strong> • Prestige : <strong>+${m.prestige} pts</strong></small>
                    </div>
                    <button class="ui mini yellow button" ${!estChef ? 'disabled' : ''} onclick="lancerMegaprojet(${idx})">🚀 Lancer</button>
                </div>
            `;
        }).join('');

        blocProjetHtml = `
            <p style="color:#d6d3d1;">Aucun mégaprojet coopératif en cours. ${estChef ? 'Choisissez un chantier géant à lancer avec vos alliés :' : 'Seuls le Fondateur et les Officiers peuvent lancer un mégaprojet.'}</p>
            ${cartesCatalogue}
        `;
    }

    const badgesGrade = {
        FONDATEUR: '<span class="ui yellow mini label">👑 Fondateur</span>',
        OFFICIER: '<span class="ui blue mini label">🎖️ Officier</span>',
        MEMBRE: '<span class="ui mini label">⛏️ Membre</span>'
    };

    const membresHtml = (data.members || []).map(m => {
        const estMoi = Number(m.user_id) === Number(data.currentUserId);
        const pseudoEsc = String(m.username || '').replace(/'/g, "\\'");
        let actionsMembre = '';
        if (estFondateur && !estMoi) {
            const btnGrade = m.role === 'OFFICIER'
                ? `<button class="ui mini button" style="padding:4px 7px;" title="Rétrograder Membre" onclick="changerGradeConsortium(${m.user_id}, 'MEMBRE')">⬇️</button>`
                : `<button class="ui mini blue button" style="padding:4px 7px;" title="Promouvoir Officier" onclick="changerGradeConsortium(${m.user_id}, 'OFFICIER')">🎖️</button>`;
            const btnLeader = `<button class="ui mini yellow button" style="padding:4px 7px;" title="Céder la direction (Fondateur)" onclick="transfererLeadershipConsortium(${m.user_id}, '${pseudoEsc}')">👑</button>`;
            const btnKick = `<button class="ui mini red button" style="padding:4px 7px;" title="Exclure du Consortium" onclick="exclureMembreConsortium(${m.user_id}, '${pseudoEsc}')">🚪</button>`;
            actionsMembre = `<div style="display:flex; gap:4px;">${btnGrade}${btnLeader}${btnKick}</div>`;
        }
        return `
            <tr>
                <td><strong>${m.username}</strong> ${badgesGrade[m.role] || m.role}</td>
                <td>Niv. ${m.niveau} (${m.prestige_points} pts)</td>
                <td class="money-text">${Math.round(m.contribution_euros).toLocaleString()} €</td>
                ${estFondateur ? `<td>${actionsMembre}</td>` : ''}
            </tr>
        `;
    }).join('');

    const candidaturesHtml = (estChef && Array.isArray(data.applications) && data.applications.length > 0)
        ? `<div style="margin-top:14px; padding:10px; background:#141210; border:1px solid #38bdf8; border-radius:8px;">
            <strong style="color:#38bdf8; display:block; margin-bottom:8px;">📨 Candidatures en attente (${data.applications.length}) :</strong>
            <div style="display:flex; flex-direction:column; gap:6px;">
                ${data.applications.map(a => `
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; background:#1c1917; border:1px solid #292524; border-radius:6px; padding:8px 10px;">
                        <div>
                            <strong>${a.username}</strong> <small style="color:#a8a29e;">(Niv. ${a.niveau} • ${a.prestige_points} pts)</small>
                            ${a.message ? `<div style="font-size:0.85em; color:#d6d3d1; font-style:italic;">« ${a.message} »</div>` : ''}
                        </div>
                        <div style="display:flex; gap:6px;">
                            <button class="ui mini green button" style="margin:0;" onclick="traiterCandidatureConsortium(${a.id}, 'ACCEPT')">✅ Accepter</button>
                            <button class="ui mini red button" style="margin:0;" onclick="traiterCandidatureConsortium(${a.id}, 'REJECT')">❌ Refuser</button>
                        </div>
                    </div>
                `).join('')}
            </div>
           </div>`
        : '';

    const logsHtml = (data.consortiumLogs || []).length === 0
        ? '<p style="color:#a8a29e; font-size:0.88em;">Aucune activité enregistrée.</p>'
        : (data.consortiumLogs || []).map(l => {
            const dt = new Date(l.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
            return `<div style="font-size:0.85em; padding:5px 8px; background:#141210; border-radius:4px; color:#d6d3d1;"><span style="color:#fbbf24; font-weight:700;">[${dt}]</span> ${l.details}</div>`;
        }).join('');

    const histHtml = projetsTermines.length === 0
        ? '<p style="color:#a8a29e; font-size:0.9em;">Aucun mégaprojet achevé pour l’instant.</p>'
        : projetsTermines.map(p => `<div style="font-size:0.88em; color:#34d399; margin-bottom:4px;">✅ ${p.titre} — ${Math.round(p.recompense_totale).toLocaleString()} € redistribués</div>`).join('');

    const treso = Math.round(parseFloat(mc.tresorerie) || 0);
    const coursOrActuel = parseFloat(data.coursOr) || 60;
    const estOuvert = mc.recrutement_ouvert !== false;
    const btnUpgradeHtml = stats.niveau >= 5
        ? `<span class="ui green label">⭐ Niveau Maximal Atteint (Niv. 5)</span>`
        : `<button class="ui small yellow button" ${!estChef || treso < stats.coutProchainNiveau ? 'disabled' : ''} onclick="ameliorerNiveauConsortium()">⬆️ Passer au Niveau ${stats.niveau + 1} (${stats.coutProchainNiveau.toLocaleString()} € coffre)</button>`;

    container.innerHTML = `
        <div class="ui segment mine-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
                <div>
                    <h3 class="ui header mine-header" style="margin:0;">
                        <span class="ui purple label">[${mc.tag}]</span> ${mc.nom}
                        <span class="ui yellow label" style="margin-left:6px;">⭐ Niveau ${stats.niveau} / 5</span>
                        <span class="ui ${estOuvert ? 'green' : 'orange'} mini label" style="margin-left:4px;">${estOuvert ? '🔓 Ouvert' : '🔒 Sur candidature'}</span>
                    </h3>
                    <p style="color:#a8a29e; margin:4px 0 0 0;">${mc.description || 'Alliance minière coopérative'} • Fondateur : <strong>${mc.leader_name || '---'}</strong> • Prestige : <strong style="color:#fbbf24;">${mc.prestige_alliance} pts</strong></p>
                </div>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    ${estChef ? `<button class="ui mini blue button" onclick="basculerRecrutementConsortium()">${estOuvert ? '🔒 Passer sur candidature' : '🔓 Ouvrir à tous'}</button>` : ''}
                    ${estChef ? `<button class="ui mini button" onclick="editerDescriptionConsortium('${(mc.description || '').replace(/'/g, "\\'")}')">✏️ Devise</button>` : ''}
                    ${estFondateur ? `<button class="ui mini red button" onclick="dissoudreConsortium()">🗑️ Dissoudre l'alliance</button>` : ''}
                    <button class="ui mini red basic button" onclick="quitterConsortium()">🚪 Quitter l'alliance</button>
                </div>
            </div>

            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:10px; margin-bottom:12px;">
                <div style="background:#141210; border:1px solid #44403c; border-radius:6px; padding:10px;">
                    <small style="color:#a8a29e;">💰 Coffre du Consortium</small>
                    <div style="font-size:1.15em; font-weight:800; color:#34d399;">${treso.toLocaleString()} €</div>
                </div>
                <div style="background:#141210; border:1px solid #44403c; border-radius:6px; padding:10px;">
                    <small style="color:#a8a29e;">🪙 Bonus Rendement Or</small>
                    <div style="font-size:1.15em; font-weight:800; color:#fbbf24;">+${Math.round(stats.bonusOrPct * 100)}% <small style="font-weight:400; color:#a8a29e;">(tous membres)</small></div>
                </div>
                <div style="background:#141210; border:1px solid #44403c; border-radius:6px; padding:10px;">
                    <small style="color:#a8a29e;">⛽ Économie Carburant</small>
                    <div style="font-size:1.15em; font-weight:800; color:#38bdf8;">-${Math.round(stats.bonusCarbPct * 100)}% <small style="font-weight:400; color:#a8a29e;">(tous membres)</small></div>
                </div>
                <div style="background:#141210; border:1px solid #44403c; border-radius:6px; padding:10px;">
                    <small style="color:#a8a29e;">👥 Capacité Membres</small>
                    <div style="font-size:1.15em; font-weight:800; color:#f5f5f4;">${data.members.length} / ${stats.maxMembres} PDG</div>
                </div>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; background:#141210; border:1px solid #292524; border-radius:8px; padding:10px;">
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <input type="number" id="con-donate-amount" min="1000" step="1000" value="25000" style="width:125px; padding:6px 8px; background:#1c1917; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                    <button class="ui small green button" style="margin:0;" onclick="donnerAuConsortium()">🏦 Verser €</button>
                    <input type="number" id="con-donate-gold-amount" min="10" step="10" value="100" style="width:95px; padding:6px 8px; background:#1c1917; color:#fbbf24; border:1px solid #57534e; border-radius:4px;" title="Cours actuel : ${coursOrActuel.toFixed(2)} €/g">
                    <button class="ui small yellow button" style="margin:0;" onclick="donnerOrAuConsortium()" title="Converti automatiquement à ${coursOrActuel.toFixed(2)} €/g">🪙 Verser Or (g)</button>
                </div>
                <div>${btnUpgradeHtml}</div>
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
                <h3 class="ui dividing header mine-header">👥 Membres du Consortium (${data.members.length} / ${stats.maxMembres})</h3>
                <table class="ui table">
                    <thead>
                        <tr><th>PDG</th><th>Niveau</th><th>Contribution</th>${estFondateur ? '<th>Gestion</th>' : ''}</tr>
                    </thead>
                    <tbody>${membresHtml}</tbody>
                </table>

                ${candidaturesHtml}

                <div style="margin-top:14px; padding-top:10px; border-top:1px solid #44403c;">
                    <strong style="color:#fbbf24; display:block; margin-bottom:6px;">📰 Journal d'activité de l'Alliance :</strong>
                    <div style="max-height:220px; overflow-y:auto; display:flex; flex-direction:column; gap:5px;">
                        ${logsHtml}
                    </div>
                </div>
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

async function contribuerOrMegaprojet() {
    const grammes = parseFloat(document.getElementById('con-contrib-gold-amount')?.value) || 0;
    const res = await fetch('/api/consortium/contribute-gold', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grammes })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerModuleConsortium();
    }
}

async function deployerEnginMegaprojet() {
    const fleetId = parseInt(document.getElementById('con-deploy-fleet-id')?.value, 10) || 0;
    const res = await fetch('/api/consortium/deploy-machine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fleetId })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerModuleConsortium();
    }
}

async function retirerEnginMegaprojet(fleetId) {
    const res = await fetch('/api/consortium/recall-machine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fleetId })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerModuleConsortium();
    }
}

setInterval(() => {
    const timerEl = document.getElementById('con-project-timer');
    if (!timerEl) return;
    const finMs = Number(timerEl.getAttribute('data-fin')) || 0;
    const totMs = Math.max(1000, Number(timerEl.getAttribute('data-tot')) || 3600000);
    const restMs = Math.max(0, finMs - Date.now());
    if (restMs <= 0 && !window._reloadMegaprojetEnCours) {
        window._reloadMegaprojetEnCours = true;
        Promise.all([chargerEtatJeu(), chargerModuleConsortium()]).finally(() => {
            window._reloadMegaprojetEnCours = false;
        });
        return;
    }
    const secRest = Math.ceil(restMs / 1000);
    const hR = String(Math.floor(secRest / 3600)).padStart(2, '0');
    const mR = String(Math.floor((secRest % 3600) / 60)).padStart(2, '0');
    const sR = String(secRest % 60).padStart(2, '0');
    const numEt = Number(timerEl.getAttribute('data-etape')) || 4;
    timerEl.innerText = numEt < 4
        ? `⏳ Fin Étape ${numEt}/4 dans ${hR}h ${mR}m ${sR}s`
        : `⏳ Livraison finale dans ${hR}h ${mR}m ${sR}s`;

    const bar = document.getElementById('con-project-bar');
    if (bar) {
        const pct = Math.min(100, Math.max(1, ((totMs - restMs) / totMs) * 100));
        bar.style.width = `${pct.toFixed(2)}%`;
    }
}, 1000);

async function donnerAuConsortium() {
    const montant = parseFloat(document.getElementById('con-donate-amount')?.value) || 0;
    const res = await fetch('/api/consortium/donate', {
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

async function ameliorerNiveauConsortium() {
    const res = await fetch('/api/consortium/upgrade', { method: 'POST' });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerModuleConsortium();
}

async function changerGradeConsortium(targetUserId, role) {
    const res = await fetch('/api/consortium/promote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUserId, role })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerModuleConsortium();
}

async function exclureMembreConsortium(targetUserId, username) {
    if (!confirm(`Voulez-vous vraiment exclure ${username} du Consortium ?`)) return;
    const res = await fetch('/api/consortium/kick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUserId })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerModuleConsortium();
}

async function editerDescriptionConsortium(actuelle) {
    const description = prompt('Nouvelle devise / description du Consortium (300 caractères max) :', actuelle || '');
    if (description === null) return;
    const res = await fetch('/api/consortium/update-description', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerModuleConsortium();
}

async function donnerOrAuConsortium() {
    const grammes = parseFloat(document.getElementById('con-donate-gold-amount')?.value) || 0;
    const res = await fetch('/api/consortium/donate-gold', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grammes })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerModuleConsortium();
    }
}

async function basculerRecrutementConsortium() {
    const res = await fetch('/api/consortium/toggle-recruitment', { method: 'POST' });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerModuleConsortium();
}

async function postulerConsortium(consortiumId, nom) {
    const message = prompt(`Message de présentation pour rejoindre "${nom}" (facultatif, 200 car. max) :`, 'Motivation & disponibilité pour les mégaprojets !');
    if (message === null) return;
    const res = await fetch('/api/consortium/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ consortiumId, message })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerModuleConsortium();
}

async function traiterCandidatureConsortium(appId, decision) {
    const res = await fetch('/api/consortium/handle-application', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appId, decision })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerModuleConsortium();
}

async function transfererLeadershipConsortium(targetUserId, username) {
    if (!confirm(`👑 Céder le poste de PDG Fondateur à ${username} ?\n\nVous deviendrez Directeur Adjoint (Officier).`)) return;
    const res = await fetch('/api/consortium/transfer-leadership', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUserId })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerModuleConsortium();
}

async function dissoudreConsortium() {
    if (!confirm('⚠️ ATTENTION : Dissoudre définitivement ce Consortium ?\n\n• Tous les membres seront libérés.\n• La trésorerie et les niveaux du Consortium seront perdus.\n• Cette action est irréversible.')) return;
    const res = await fetch('/api/consortium/disband', { method: 'POST' });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        if (typeof chargerEtatJeu === 'function') await chargerEtatJeu();
        await chargerModuleConsortium();
    }
}


async function quitterConsortium() {
    if (!confirm('Voulez-vous vraiment quitter votre Consortium ?')) return;
    const res = await fetch('/api/consortium/leave', { method: 'POST' });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        if (typeof chargerEtatJeu === 'function') await chargerEtatJeu();
        await chargerModuleConsortium();
    }
}

