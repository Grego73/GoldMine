async function chargerModuleRH() {
    try {
        const res = await fetch('/api/hr');
        if (!res.ok) return;
        const data = await res.json();
        rendreEffectifsTerrain(data);
        rendreTrombinoscope(data);
    } catch (e) {
        console.error('Erreur chargement module RH :', e);
    }
}

function rendreEffectifsTerrain(data) {
    const grid = document.getElementById('hr-workers-grid');
    if (!grid) return;

    const eff = data.effectifs;
    const req = data.requis;
    const t = data.tarifs;
    const rep = data.repartition || {};

    const nbRoulants = req.nbRoulants !== undefined ? req.nbRoulants : req.nbEngins;
    const nbFixes = req.nbFixes !== undefined ? req.nbFixes : 0;

    const repCond = rep.conducteurs || { affectes: Math.min(eff.conducteurs, req.conducteurs), chantier: 0, depot: 0, inactifs: Math.max(0, eff.conducteurs - req.conducteurs) };
    const repMeca = rep.mecaniciens || { affectes: Math.min(eff.mecaniciens, req.mecaniciens), machines: 0, atelier: 0, inactifs: Math.max(0, eff.mecaniciens - req.mecaniciens) };
    const repChef = rep.chefsEquipe || { affectes: Math.min(eff.chefsEquipe, req.chefsEquipe), inactifs: Math.max(0, eff.chefsEquipe - req.chefsEquipe) };

    const postes = [
        {
            roleType: 'conducteur',
            titre: '🚜 Conducteurs d’Engins Roulants',
            actuel: eff.conducteurs,
            requis: req.conducteurs,
            affectes: repCond.affectes,
            inactifs: repCond.inactifs,
            detailAffectation: `🗺️ ${repCond.chantier} sur chantier • 🅿️ ${repCond.depot} assignés engins au dépôt`,
            regle: `2 conducteurs requis par engin roulant (${nbRoulants} engin(s) : Foreuse, Grue, Bulldozer, Excavatrice, Camion, Chargeuse). Sans conducteur, l'engin reste à l'arrêt.`,
            cout: t.coutConducteur,
            salaire: t.salaireConducteurJour
        },
        {
            roleType: 'mecano',
            titre: '🔧 Mécaniciens (Usine & Atelier)',
            actuel: eff.mecaniciens,
            requis: req.mecaniciens,
            affectes: repMeca.affectes,
            inactifs: repMeca.inactifs,
            detailAffectation: `🏭 ${repMeca.machines} sur machines fixes • 🧰 ${repMeca.atelier} en atelier roulants`,
            regle: `1 mécanicien requis par installation fixe (${nbFixes} : Trémie, Convoyeur, Traitement, Lavage) + 1 mécano d'atelier pour 3 engins roulants.`,
            cout: t.coutMecano,
            salaire: t.salaireMecanoJour
        },
        {
            roleType: 'chef',
            titre: '👷 Chefs d’Équipe (Superviseurs)',
            actuel: eff.chefsEquipe,
            requis: req.chefsEquipe,
            affectes: repChef.affectes,
            inactifs: repChef.inactifs,
            detailAffectation: `📋 Encadrent ${eff.conducteurs + eff.mecaniciens} ouvrier(s) actif(s)`,
            regle: '1 chef requis pour 1 à 8 ouvriers (conducteurs + mécanos), 2 chefs de 9 à 16, etc. Sinon -20% de production.',
            cout: t.coutChef,
            salaire: t.salaireChefJour
        }
    ];

    const estVipHr = Boolean(typeof etat !== 'undefined' && etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());

    grid.innerHTML = postes.map(p => {
        const ok = p.actuel >= p.requis;
        const badge = ok
            ? `<span class="ui green label">✅ Effectif complet (${p.actuel} / ${p.requis})</span>`
            : `<span class="ui red label">⚠️ Sous-effectif (${p.actuel} / ${p.requis} requis)</span>`;

        const coutInactifsJour = Math.round(p.inactifs * (parseFloat(p.salaire) || 0));
        const encartStatut = `
            <div style="background:#141210; border:1px solid #292524; border-radius:6px; padding:8px 10px; margin-bottom:10px; font-size:0.86em;">
                <div style="display:flex; justify-content:space-between; margin-bottom:3px;">
                    <span style="color:#34d399; font-weight:700;">🟢 En poste (affectés) :</span>
                    <strong style="color:#34d399;">${p.affectes} / ${p.actuel}</strong>
                </div>
                <div style="color:#a8a29e; font-size:0.88em; margin-bottom:6px;">${p.detailAffectation}</div>
                <div style="display:flex; justify-content:space-between; border-top:1px dashed #292524; padding-top:5px;">
                    <span style="color:${p.inactifs > 0 ? '#fbbf24' : '#78716c'}; font-weight:700;">💤 Sans affectation (inactifs) :</span>
                    <strong style="color:${p.inactifs > 0 ? '#fbbf24' : '#78716c'};">${p.inactifs}${p.inactifs > 0 ? ` (-${coutInactifsJour.toLocaleString()} €/j)` : ''}</strong>
                </div>
            </div>
        `;

        const manque = Math.max(1, p.requis - p.actuel);
        const actionsHrHtml = estVipHr
            ? `<div style="display:flex; gap:6px; align-items:center; margin-top:12px;">
                 <input type="number" id="hr-qty-${p.roleType}" min="1" max="100" value="${manque}" style="width:64px; padding:8px; background:#141210; color:#fbbf24; border:1px solid #b45309; border-radius:4px; font-weight:800; text-align:center;" title="👑 Quantité VIP (pré-remplie avec le manque exact)">
                 <button class="ui green button" style="flex:1; margin:0;" onclick="gererOuvrier('${p.roleType}', 'hire', document.getElementById('hr-qty-${p.roleType}').value)">+ Recruter</button>
                 <button class="ui red button" style="flex:1; margin:0;" onclick="gererOuvrier('${p.roleType}', 'fire', document.getElementById('hr-qty-${p.roleType}').value)">- Licencier</button>
               </div>`
            : `<div class="ui two buttons" style="margin-top:12px;">
                 <button class="ui green button" onclick="gererOuvrier('${p.roleType}', 'hire', 1)">+ Recruter</button>
                 <button class="ui red button" onclick="gererOuvrier('${p.roleType}', 'fire', 1)">- Licencier</button>
               </div>`;

        return `
            <div class="ui inverted segment" style="display:flex; flex-direction:column; justify-content:space-between;">
                <div>
                    <h4 style="color:#fbbf24; margin-bottom:8px;">${p.titre}</h4>
                    <div style="margin-bottom:10px;">${badge}</div>
                    ${encartStatut}
                    <p style="font-size:0.86em; color:#d6d3d1; margin-bottom:8px;">${p.regle}</p>
                    <p style="font-size:0.84em; color:#a8a29e;">Recrutement : <strong>${Math.round(p.cout).toLocaleString()} €</strong> | Salaire : <strong>${Math.round(p.salaire).toLocaleString()} €/j</strong></p>
                </div>
                ${actionsHrHtml}
            </div>
        `;
    }).join('');
}

function rendreTrombinoscope(data) {
    const badgeComplet = document.getElementById('hr-trombi-status');
    if (badgeComplet) {
        const pct = Math.round((data.tarifs.bonusCompletPct || 0.15) * 100);
        badgeComplet.innerHTML = data.trombinoscopeComplet
            ? `<span class="ui green label">🏆 TROMBINOSCOPE COMPLET : Bonus Synergie +${pct}% sur toute la production d'or actif !</span>`
            : `<span class="ui yellow label">Recrutez les 6 Directeurs pour débloquer le Bonus Synergie de +${pct}% sur la production d'or.</span>`;
    }

    const grid = document.getElementById('hr-trombi-grid');
    if (!grid) return;

    const cout = Math.round(data.tarifs.coutCadre).toLocaleString();
    const salaire = Math.round(data.tarifs.salaireCadreJour).toLocaleString();

    grid.innerHTML = data.trombinoscope.map(c => {
        const rang = parseInt(c.rang, 10) || (c.recrute ? 1 : 0);
        const maxRang = parseInt(c.maxRang, 10) || 1;
        const peutPromouvoir = c.recrute && rang < maxRang && (parseFloat(c.coutPromotion) || 0) > 0;
        const coutPromoStr = typeof formaterNombreCompact === 'function'
            ? formaterNombreCompact(c.coutPromotion, '€', 0)
            : `${Math.round(c.coutPromotion || 0).toLocaleString()} €`;

        const btnPromoHtml = !c.recrute
            ? ''
            : peutPromouvoir
            ? `<button class="ui fluid yellow button" style="margin-bottom:6px;" onclick="gererCadre('${c.code}', 'promote')">🎖️ Promouvoir Rang ${rang + 1}/${maxRang} (${coutPromoStr})</button>`
            : `<button class="ui fluid teal mini button" style="margin-bottom:6px;" disabled>🏆 Rang Max Niv. ${data.niveauJoueur || 1} (${rang}/${maxRang})</button>`;

        return `
        <div class="ui inverted segment" style="border-left: 4px solid ${c.recrute ? '#34d399' : '#57534e'}; display:flex; flex-direction:column; justify-content:space-between;">
            <div>
                <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:6px;">
                    <span class="ui blue label">${c.pole}</span>
                    ${c.recrute ? `<span class="ui green label">Rang ${rang}/${maxRang}</span>` : `<span class="ui grey label">Vacant</span>`}
                </div>
                <h4 style="color:#fbbf24; margin-bottom:6px;">👔 ${c.poste}</h4>
                <p style="font-size:0.9em; color:#34d399; margin-bottom:8px;">✨ ${c.bonusDesc}${rang > 1 ? ` <strong>(Puissance ×${rang})</strong>` : ''}</p>
                <p style="font-size:0.82em; color:#a8a29e;">Signature : ${cout} € | Salaire : ${salaire} €/j</p>
            </div>
            <div style="margin-top:10px;">
                ${c.recrute
                    ? `${btnPromoHtml}<button class="ui fluid red mini button" onclick="gererCadre('${c.code}', 'fire')">Relever de ses fonctions</button>`
                    : `<button class="ui fluid green button" onclick="gererCadre('${c.code}', 'hire')">✍️ Recruter ce Directeur</button>`
                }
            </div>
        </div>
    `;
    }).join('');
}

async function gererOuvrier(roleType, action, quantite = 1) {
    const qte = Math.max(1, Math.min(100, parseInt(quantite, 10) || 1));
    const res = await fetch('/api/hr/worker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roleType, action, quantite: qte })
    });
    const data = await res.json();
    if (typeof afficherToast === 'function') {
        afficherToast(data.message || data.error, !data.success);
    } else {
        alert(data.message || data.error);
    }
    chargerModuleRH();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

async function gererCadre(code, action) {
    const res = await fetch('/api/hr/cadre', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, action })
    });
    const data = await res.json();
    if (typeof afficherToast === 'function') {
        afficherToast(data.message || data.error, !data.success);
    } else {
        alert(data.message || data.error);
    }
    chargerModuleRH();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}
