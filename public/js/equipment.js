let eqData = null;
window._vipFleetSelectedIds = window._vipFleetSelectedIds || new Set();
let eqFiltres = {
    boutique: { cat: 'TOUS', gab: 'TOUS', sec: 'TOUS' },
    flotte: { cat: null, gab: 'TOUS', sec: 'TOUS' },
    concession: { cat: 'TOUS', gab: 'TOUS', sec: 'TOUS' },
    brocante: { cat: 'TOUS', gab: 'TOUS', sec: 'TOUS' },
    location: { cat: 'TOUS', gab: 'TOUS', sec: 'TOUS' }
};

function changerFiltreEq(zone, cat, gab, sec = null) {
    if (cat !== null) eqFiltres[zone].cat = cat;
    if (gab !== null) eqFiltres[zone].gab = gab;
    if (sec !== null) eqFiltres[zone].sec = sec;
    if (zone === 'boutique') rendreBoutiqueNeuf();
    else if (zone === 'flotte') rendreMaFlotte();
    else if (zone === 'concession') rendreConcessionnaires();
    else if (zone === 'brocante') rendreBrocanteEncheres();
    else if (zone === 'location') rendreLocationEngins();
}


function rendreBarreFiltresZone(containerId, targetEl, zone, avecGabarit = true) {
    if (!targetEl) return;
    let toolbar = document.getElementById(containerId);
    if (!toolbar) {
        toolbar = document.createElement('div');
        toolbar.id = containerId;
        toolbar.style.cssText = 'display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; margin-bottom:14px; padding:10px; background:#1c1917; border-radius:6px; border:1px solid #44403c;';
        targetEl.parentNode.insertBefore(toolbar, targetEl);
    }

    let sourceListe = [];
    if (eqData) {
        if (zone === 'flotte') sourceListe = Array.isArray(eqData.myFleet) ? eqData.myFleet : [];
        else if (zone === 'boutique' || zone === 'location') sourceListe = Array.isArray(eqData.catalog) ? eqData.catalog : [];
        else if (zone === 'brocante') sourceListe = Array.isArray(eqData.auctions) ? eqData.auctions : [];
    }

    const estCatMatch = (catVal, catId) => {
        if (catId === 'Levage') {
            const c = (catVal || '').toLowerCase();
            return c.includes('levag') || c.includes('grue');
        }
        return (catVal || '') === catId;
    };

    const compterCat = (catId) => {
        if (zone === 'concession') {
            if (!eqData || !eqData.piecesStock) return 0;
            const entries = Object.entries(eqData.piecesStock);
            if (catId === 'TOUS') return entries.reduce((acc, pair) => acc + (parseInt(pair.at(1), 10) || 0), 0);
            return entries
                .filter(pair => estCatMatch(pair.at(0).split(':').at(0), catId))
                .reduce((acc, pair) => acc + (parseInt(pair.at(1), 10) || 0), 0);
        }
        if (catId === 'TOUS') return sourceListe.length;
        if (catId === 'PANNES') return sourceListe.filter(f => f.statut === 'EN_PANNE' || f.statut === 'EN_REPARATION').length;
        if (catId === 'INACTIFS') return sourceListe.filter(f => f.statut !== 'ACTIF' || parseInt(f.parcelle_index, 10) < 0).length;
        if (catId === 'EN_LOT') return sourceListe.filter(f => Boolean(f.lot_id)).length;
        return sourceListe.filter(f => estCatMatch(f.categorie, catId)).length;
    };

    const nbPannesFlotte = zone === 'flotte' ? compterCat('PANNES') : 0;

    const categories = [
        { id: 'TOUS', label: `🌐 Tous (${compterCat('TOUS')})` },
        { id: 'Forage', label: `🛢️ Forage (${compterCat('Forage')})` },
        { id: 'Levage', label: `🏗️ Levage (${compterCat('Levage')})` },
        { id: 'Décapage', label: `🚜 Décapage (${compterCat('Décapage')})` },
        { id: 'Niveleuse', label: `🚧 Niveleuse (${compterCat('Niveleuse')})` },
        { id: 'Compacteur', label: `🛞 Compacteur (${compterCat('Compacteur')})` },
        { id: 'Excavation', label: `⛏️ Excavation (${compterCat('Excavation')})` },
        { id: 'Transport', label: `🚛 Transport (${compterCat('Transport')})` },
        { id: 'Chargement', label: `🏗️ Chargement (${compterCat('Chargement')})` },
        { id: 'Trémie', label: `📥 Trémie (${compterCat('Trémie')})` },
        { id: 'Convoyeur', label: `➿ Convoyeur (${compterCat('Convoyeur')})` },
        { id: 'Traitement', label: `⚙️ Traitement (${compterCat('Traitement')})` },
        { id: 'Lavage', label: `💧 Lavage (${compterCat('Lavage')})` },
        ...(zone === 'flotte' ? [
            { id: 'INACTIFS', label: `🅿️ Inactif(s) (${compterCat('INACTIFS')})` },
            { id: 'PANNES', label: `🚨 En panne (${nbPannesFlotte})` },
            { id: 'EN_LOT', label: `📦 En lot (${compterCat('EN_LOT')})` }
        ] : [])
    ];

    const gabarits = [
        { id: 'TOUS', label: 'Tous gabarits' },
        { id: 'Petit', label: 'Petit' },
        { id: 'Moyen', label: 'Moyen' },
        { id: 'Géant', label: 'Géant' }
    ];

    const fActuel = eqFiltres[zone];
    let blocSecteurHtml = '';
    if (zone === 'flotte') {
        const listeP = (typeof parcelles !== 'undefined' && Array.isArray(parcelles)) ? parcelles : [];
        const optsSec = listeP.map((sec, sIdx) => {
            const tagFilon = sec.enAttenteNouveauFilon ? ' (⏳ Filon refusé)' : '';
            return `<option value="${sIdx}" ${String(fActuel.sec) === String(sIdx) ? 'selected' : ''}>🗺️ ${sec.nom}${tagFilon}</option>`;
        }).join('');
        blocSecteurHtml = `
            <div style="display:flex; align-items:center; gap:6px; margin-left:auto;">
                <span style="font-size:0.85em; color:#a8a29e; font-weight:700;">📍 Secteur :</span>
                <select onchange="changerFiltreEq('flotte', null, null, this.value)" style="background:#292524; color:#f5f5f4; border:1px solid #57534e; border-radius:4px; padding:4px 8px; font-size:0.85em;">
                    <option value="TOUS" ${fActuel.sec === 'TOUS' ? 'selected' : ''}>Tous les secteurs</option>
                    <option value="DEPOT" ${fActuel.sec === 'DEPOT' ? 'selected' : ''}>🅿️ Au dépôt (Arrêt)</option>
                    ${optsSec}
                </select>
            </div>
        `;
    }
    toolbar.style.cssText = 'display:flex; flex-direction:column; gap:10px; margin-bottom:16px; padding:12px; background:#1c1917; border-radius:8px; border:1px solid #44403c;';
    toolbar.innerHTML = `
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(120px, 1fr)); gap:6px; width:100%;">
            ${categories.map(c => {
               const isAct = fActuel.cat === c.id;
                const cls = isAct ? (c.id === 'PANNES' ? 'red' : 'yellow') : (c.id === 'PANNES' && nbPannesFlotte > 0 ? 'basic red' : '');
                return `<button class="ui mini ${cls} button" style="margin:0; width:100%; padding:8px 6px; white-space:nowrap; text-align:center;" onclick="changerFiltreEq('${zone}', '${c.id}', null)">${c.label}</button>`;
            }).join('')}
        </div>
        ${avecGabarit ? `
        <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center; padding-top:8px; border-top:1px dashed #44403c;">
            <span style="font-size:0.85em; color:#a8a29e; font-weight:700; margin-right:4px;">📐 Gabarit :</span>
            ${gabarits.map(g => `
                <button class="ui mini ${fActuel.gab === g.id ? 'blue' : ''} button" style="margin:0;" onclick="changerFiltreEq('${zone}', null, '${g.id}')">${g.label}</button>
            `).join('')}
            ${blocSecteurHtml}
        </div>` : ''}
    `;
}


function formaterRendementEq(item) {
    const cat = (item.categorie || '').toLowerCase();
    const gab = (item.gabarit || 'Moyen').toLowerCase();
    const nom = item.nom || '';
    if (cat.includes('forag')) {
        const matchM = nom.match(/(\d+)\s*m/i);
        const prof = matchM ? parseInt(matchM[1]) : gab.includes('g') ? 60 : gab === 'moyen' ? 40 : 20;
        return `🛢️ Sondage max : <strong>${prof} m</strong>`;
    }
    if (cat.includes('levag')) {
        const matchT = nom.match(/(\d+)\s*t/i);
        const tonnes = matchT ? parseInt(matchT[1]) : gab.includes('g') ? 150 : gab === 'moyen' ? 50 : 15;
        return `🏗️ Levage max : <strong>${tonnes} t</strong>`;
    }
    if (cat.includes('niveleus') || cat.includes('compact')) {
        return `🛣️ Cadence piste : <strong>${item.vitesse_min_th || 12}-${item.vitesse_max_th || 25} m/h</strong>`;
    }
    let badgeTerre = '';
    if (cat.includes('traitement') || cat.includes('lavage')) {
        const tm = String(item.type_minerai || 'ALLUVIONNAIRE').toUpperCase();
        const labelsTm = {
            ALLUVIONNAIRE: '🪨 Alluvionnaire',
            ARGILEUX: '🧱 Terre Argileuse',
            QUARTZ: '💎 Quartz Filonien',
            SULFURE: '🧪 Minerai Sulfuré',
            CONGLOMERAT: '🌋 Conglomérat'
        };
        badgeTerre = `<br><small style="color:#38bdf8;">Spécialité : <strong>${labelsTm[tm] || labelsTm.ALLUVIONNAIRE}</strong></small>`;
    }
    return `⛏️ Débit : <strong>${item.vitesse_min_th || 2}-${item.vitesse_max_th || 5} t/h</strong>${badgeTerre}`;
}

function trierCatalogueLogique(liste) {

    const ordreCat = { Forage: 1, Levage: 2, Décapage: 3, Niveleuse: 4, Compacteur: 5, Excavation: 6, Transport: 7, Chargement: 8, Trémie: 9, Convoyeur: 10, Traitement: 11, Lavage: 12 };
    const ordreGab = { Petit: 1, Moyen: 2, Géant: 3 };
    return [...liste].sort((a, b) => {
        const cA = ordreCat[a.categorie] || 99;
        const cB = ordreCat[b.categorie] || 99;
        if (cA !== cB) return cA - cB;
        const gA = ordreGab[a.gabarit || 'Moyen'] || 99;
        const gB = ordreGab[b.gabarit || 'Moyen'] || 99;
        if (gA !== gB) return gA - gB;
        return parseFloat(a.prix_neuf) - parseFloat(b.prix_neuf);
    });
}

async function chargerModuleMateriel() {
    try {
        const res = await fetch('/api/equipment');
        if (!res.ok) return;
        eqData = await res.json();
        rendreMaFlotte();
        rendreMesLotsVip();
        rendreBoutiqueNeuf();
        rendreConcessionnaires();
        rendreBrocanteEncheres();
        rendreLocationEngins();
    } catch (e) {
        console.error('Erreur chargement matériel:', e);
    }
}

function afficherSousOngletMateriel(subId, btn) {
    document.querySelectorAll('.eq-subtab').forEach(el => el.style.display = 'none');
    document.querySelectorAll('.eq-subnav-btn').forEach(b => b.classList.remove('yellow'));
    const target = document.getElementById(subId);
    if (target) target.style.display = 'block';
    if (btn) btn.classList.add('yellow');
}

// 1. MA FLOTTE & LOCATIONS ACTIVES
function rendreMaFlotte() {
    const tbody = document.getElementById('eq-my-fleet-tbody');
    if (!tbody || !eqData) return;

    const cfgForage = (typeof CONFIG !== 'undefined' && CONFIG) ? CONFIG : {};
    const nivForage = (typeof etat !== 'undefined' && etat.niveau) ? Math.min(10, Math.max(1, parseInt(etat.niveau, 10) || 1)) : 1;
    const palierProfEq = (nivForage - 1) * (parseFloat(cfgForage.profondeurParNiveauMetres) || 100);
    const maxForP = (parseFloat(cfgForage.profondeurMaxForagePetit) || 20) + palierProfEq;
    const maxForM = (parseFloat(cfgForage.profondeurMaxForageMoyen) || 40) + palierProfEq;
    const maxForG = Math.min(1000, (parseFloat(cfgForage.profondeurMaxForageGeant) || 60) + palierProfEq);

    const getCapForeuse = (item) => {
        const g = (item.gabarit || 'Petit').toLowerCase();
        if (g.includes('g')) return maxForG;
        if (g === 'moyen') return maxForM;
        return maxForP;
    };

    const foragesEnCours = (typeof parcelles !== 'undefined' && Array.isArray(parcelles))
        ? parcelles
            .map((sec, sIdx) => ({ ...sec, _idx: sIdx }))
            .filter(sec => !sec.estSondee && sec.enCoursForage && sec.forageFinAt && Date.now() < Number(sec.forageFinAt))
            .sort((a, b) => (parseInt(b.profondeurMetres, 10) || 20) - (parseInt(a.profondeurMetres, 10) || 20))
        : [];

    const foreusesDisponiblesTriees = [
        ...(Array.isArray(eqData.myFleet) ? eqData.myFleet.filter(x => x.statut === 'ACTIF' && (x.categorie || '').toLowerCase().includes('forag')).map(x => ({ ...x, _k: 'FLEET' })) : []),
        ...(Array.isArray(eqData.myActiveRentals) ? eqData.myActiveRentals.filter(x => (x.categorie || '').toLowerCase().includes('forag')).map(x => ({ ...x, _k: 'RENTAL' })) : [])
    ].sort((a, b) => getCapForeuse(a) - getCapForeuse(b));

    const foreusesMobiliseesMap = new Map();
    for (const secFor of foragesEnCours) {
        const profSec = parseInt(secFor.profondeurMetres, 10) || 20;
        const surSecteur = foreusesDisponiblesTriees.filter(f => parseInt(f.parcelle_index, 10) === secFor._idx && getCapForeuse(f) >= profSec);
        if (surSecteur.length > 0) {
            for (const fSec of surSecteur) {
                foreusesMobiliseesMap.set(`${fSec._k}:${fSec.id}`, secFor);
            }
        } else {
            const idxMatch = foreusesDisponiblesTriees.findIndex(f => !foreusesMobiliseesMap.has(`${f._k}:${f.id}`) && getCapForeuse(f) >= profSec);
            if (idxMatch !== -1) {
                const choisie = foreusesDisponiblesTriees.at(idxMatch);
                foreusesMobiliseesMap.set(`${choisie._k}:${choisie.id}`, secFor);
            }
        }
    }

    if (eqFiltres.flotte.cat === null) {
        const hasPannes = Array.isArray(eqData.myFleet) && eqData.myFleet.some(f => f.statut === 'EN_PANNE' || f.statut === 'EN_REPARATION');
        eqFiltres.flotte.cat = hasPannes ? 'PANNES' : 'INACTIFS';
    }

    rendreBarreFiltresZone('eq-fleet-filters', tbody.closest('table') || tbody, 'flotte', true);
    let maFlotteFiltree = trierCatalogueLogique(eqData.myFleet);
    if (eqFiltres.flotte.cat === 'PANNES') {
        maFlotteFiltree = maFlotteFiltree.filter(f => f.statut === 'EN_PANNE' || f.statut === 'EN_REPARATION');
    } else if (eqFiltres.flotte.cat === 'INACTIFS') {
        maFlotteFiltree = maFlotteFiltree.filter(f => !foreusesMobiliseesMap.has(`FLEET:${f.id}`) && (f.statut !== 'ACTIF' || parseInt(f.parcelle_index) < 0));
    } else if (eqFiltres.flotte.cat === 'EN_LOT') {
        maFlotteFiltree = maFlotteFiltree.filter(f => Boolean(f.lot_id));
    } else if (eqFiltres.flotte.cat === 'Levage') {
        maFlotteFiltree = maFlotteFiltree.filter(f => {
            const c = (f.categorie || '').toLowerCase();
            return c.includes('levag') || c.includes('grue');
        });
    } else if (eqFiltres.flotte.cat !== 'TOUS') {
        maFlotteFiltree = maFlotteFiltree.filter(f => f.categorie === eqFiltres.flotte.cat);
    }
    if (eqFiltres.flotte.gab !== 'TOUS') {
        maFlotteFiltree = maFlotteFiltree.filter(f => (f.gabarit || 'Moyen') === eqFiltres.flotte.gab);
    }
    if (eqFiltres.flotte.sec !== 'TOUS') {
        if (eqFiltres.flotte.sec === 'DEPOT') {
            maFlotteFiltree = maFlotteFiltree.filter(f => parseInt(f.parcelle_index) < 0);
        } else {
            maFlotteFiltree = maFlotteFiltree.filter(f => String(parseInt(f.parcelle_index)) === String(eqFiltres.flotte.sec));
        }
    }

    const cfgObj = (typeof CONFIG !== 'undefined' && CONFIG) ? CONFIG : {};
    const reqCondDefaut = parseInt(cfgObj.conducteursRequisParEngin, 10) || 2;
    const estFixeEq = (cat) => {
        const c = (cat || '').toLowerCase();
        return c.includes('trém') || c.includes('trem') || c.includes('convoy') || c.includes('traitement') || c.includes('lavage');
    };
    const tousActifs = [
        ...(Array.isArray(eqData.myFleet) ? eqData.myFleet.filter(x => x.statut === 'ACTIF').map(x => ({ ...x, _k: 'FLEET' })) : []),
        ...(Array.isArray(eqData.myActiveRentals) ? eqData.myActiveRentals.map(x => ({ ...x, _k: 'RENTAL' })) : [])
    ].sort((a, b) => (parseFloat(b.vitesse_reglee_th) || 3) - (parseFloat(a.vitesse_reglee_th) || 3));

    let condRestants = (typeof etat !== 'undefined' && etat.conducteurs !== undefined) ? (parseInt(etat.conducteurs, 10) || 0) : 0;
    let mecaRestants = (typeof etat !== 'undefined' && etat.mecaniciens !== undefined) ? (parseInt(etat.mecaniciens, 10) || 0) : 0;
    const equipageMap = new Map();

    for (const item of tousActifs) {
        if (parseInt(item.parcelle_index, 10) < 0) continue;
        const key = `${item._k}:${item.id}`;
        if (estFixeEq(item.categorie)) {
            if (mecaRestants >= 1) {
                mecaRestants -= 1;
                equipageMap.set(key, { ok: true, msg: '' });
            } else {
                equipageMap.set(key, { ok: false, msg: '⚠️ Sans mécano (0/1)' });
            }
        } else {
            const aff = Math.min(reqCondDefaut, condRestants);
            condRestants -= aff;
            if (aff <= 0) equipageMap.set(key, { ok: false, msg: `⚠️ Sans conducteur (0/${reqCondDefaut})` });
            else if (aff < reqCondDefaut) equipageMap.set(key, { ok: false, msg: `⚠️ Équipage partiel (${aff}/${reqCondDefaut})` });
            else equipageMap.set(key, { ok: true, msg: '' });
        }
    }
    const gruesMobiliseesMap = new Map();
    if (Array.isArray(eqData.myFleet)) {
        for (const item of eqData.myFleet) {
            if (item.statut === 'EN_REPARATION' && item.reparation_grue_id && new Date(item.reparation_fin_at).getTime() > Date.now()) {
                gruesMobiliseesMap.set(parseInt(item.reparation_grue_id), item.nom);
            }
        }
    }
    const estVipFlotte = Boolean(typeof etat !== 'undefined' && etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());
    const theadRowFlotte = document.getElementById('eq-my-fleet-thead-row');
    if (theadRowFlotte) {
        theadRowFlotte.innerHTML = estVipFlotte
            ? `<th style="width:36px; text-align:center;"><input type="checkbox" id="vip-check-all-fleet" onchange="toggleToutesCasesVipFlotte(this.checked)" title="Tout sélectionner / désélectionner"></th><th>Engin</th><th>Rendement</th><th>Carburant</th><th>Usure</th><th>Statut</th><th>Actions</th>`
            : `<th>Engin</th><th>Rendement</th><th>Carburant</th><th>Usure</th><th>Statut</th><th>Actions</th>`;
    }
    const bulkBarFlotte = document.getElementById('vip-bulk-fleet-bar');
    const bulkSelFlotte = document.getElementById('vip-fleet-target-sector');
    const listeParcellesBulk = (typeof parcelles !== 'undefined' && Array.isArray(parcelles)) ? parcelles : [];
    const secActifBulk = (typeof etat !== 'undefined' && etat.parcelleActive !== undefined) ? parseInt(etat.parcelleActive, 10) : 0;
    if (bulkSelFlotte) {
        bulkSelFlotte.innerHTML = `<option value="-1">🅿️ Au dépôt (Arrêt)</option>` +
            listeParcellesBulk.map((sec, sIdx) => `<option value="${sIdx}">🗺️ ${sec.nom}</option>`).join('');
    }
    if (bulkBarFlotte) bulkBarFlotte.style.display = (estVipFlotte && maFlotteFiltree.length > 0) ? 'flex' : 'none';

    if (maFlotteFiltree.length === 0) {
        tbody.innerHTML = `<tr><td colspan="${estVipFlotte ? 7 : 6}" style="text-align:center;color:#a8a29e;">Aucun engin dans votre flotte pour ce filtre.</td></tr>`;
    } else {
        tbody.innerHTML = maFlotteFiltree.map(f => {
            const usure = Math.round(parseFloat(f.usure_actuelle));
            const gab = f.gabarit || 'Moyen';
            const nbPieces = parseInt(f.pieces_panne) || 1;
            const isGrue = (f.categorie || '').toLowerCase().includes('levag');
            const nivGrue = gab === 'Petit' ? 1 : gab === 'Géant' ? 3 : 2;
            const infoGrue = isGrue ? '' : ` + Grue Niv.${nivGrue}`;

            const pIdx = isNaN(parseInt(f.parcelle_index)) ? 0 : parseInt(f.parcelle_index);
            const listeParcelles = (typeof parcelles !== 'undefined' && Array.isArray(parcelles)) ? parcelles : [];
            const secActifId = (typeof etat !== 'undefined' && etat.parcelleActive !== undefined) ? parseInt(etat.parcelleActive) : 0;
            const nomSecteur = pIdx < 0
                ? '🅿️ Au dépôt'
                : `🗺️ ${listeParcelles.at(pIdx)?.nom || ('Secteur ' + String.fromCharCode(65 + pIdx))}`;

            const optionsAffectation = `<option value="-1" ${pIdx < 0 ? 'selected' : ''}>🅿️ Au dépôt (Arrêt)</option>` +
                listeParcelles.map((sec, sIdx) => `<option value="${sIdx}" ${sIdx === pIdx ? 'selected' : ''}>🗺️ ${sec.nom}</option>`).join('');

            const eqInfo = (f.statut === 'ACTIF' && pIdx >= 0) ? equipageMap.get(`FLEET:${f.id}`) : null;
            const badgeEquipage = (eqInfo && !eqInfo.ok)
                ? `<div style="margin-top:4px;"><span class="ui red label" style="font-size:0.75em;">${eqInfo.msg}</span></div>`
                : '';

            let badgeReparation = '';
            if (f.statut === 'EN_REPARATION') {
                const finMs = new Date(f.reparation_fin_at).getTime();
                const cfgObj = (typeof CONFIG !== 'undefined' && CONFIG) ? CONFIG : {};
                const gabLow = (f.gabarit || 'Moyen').toLowerCase();
                let dureeTotH = parseFloat(cfgObj.dureeReparationMoyenH) || 2;
                if (gabLow === 'petit') dureeTotH = parseFloat(cfgObj.dureeReparationPetitH) || 1;
                else if (gabLow.includes('g')) dureeTotH = parseFloat(cfgObj.dureeReparationGeantH) || 4;
                const totalMs = Math.max(1000, dureeTotH * 3600 * 1000);
                const resteMs = Math.max(0, finMs - Date.now());
                const pctRestant = Math.max(0, Math.min(100, Math.round((resteMs / totalMs) * 100)));
                const pctAvance = 100 - pctRestant;

                const sTot = Math.floor(resteMs / 1000);
                const hh = String(Math.floor(sTot / 3600)).padStart(2, '0');
                const mm = String(Math.floor((sTot % 3600) / 60)).padStart(2, '0');
                const ss = String(sTot % 60).padStart(2, '0');

                badgeReparation = `
                    <div class="rep-live-box" data-fin="${finMs}" data-total="${totalMs}" style="min-width:155px; background:#141210; border:1px solid #44403c; border-radius:6px; padding:6px 8px; text-align:center;">
                        <div style="color:#fb923c; font-weight:700; font-size:0.8em; margin-bottom:4px;">🔧 Réparation (${pctAvance}%)</div>
                        <div style="width:100%; height:6px; background:#292524; border-radius:4px; overflow:hidden; margin-bottom:4px;">
                            <div class="rep-live-bar" style="width:${pctRestant}%; height:100%; background:#f97316; transition:width 0.5s linear;"></div>
                        </div>
                        <div class="rep-live-timer" style="color:#34d399; font-weight:700; font-size:0.82em;">⏳ Fin dans ${hh}h ${mm}m ${ss}s</div>
                    </div>
                `;
            }

            const enginSouleve = gruesMobiliseesMap.get(parseInt(f.id));
            const missionForage = foreusesMobiliseesMap.get(`FLEET:${f.id}`);
            const badgeStatut = enginSouleve
                ? `<span class="ui orange label">🏗️ Mobilisée en atelier</span><div style="font-size:0.78em; color:#fbbf24; margin-top:3px;">Sur : ${enginSouleve}</div>`
                : missionForage
                ? `<span class="ui orange label">🛢️ En forage (${missionForage.nom})</span><div style="font-size:0.78em; color:#fbbf24; margin-top:3px;">Carottage ${missionForage.profondeurMetres || ''} m en cours</div>`
                : f.statut === 'ACTIF'
                ? `<select style="padding:5px 8px; border-radius:4px; background:#1c1917; color:${pIdx < 0 ? '#a8a29e' : '#34d399'}; border:1px solid #44403c; font-weight:700; cursor:pointer;" onchange="changerAffectationFlotte('FLEET', ${f.id}, this.value)">${optionsAffectation}</select>${badgeEquipage}`
                : f.statut === 'EN_REPARATION'
                ? badgeReparation
                : f.statut === 'EN_PANNE'
                ? (() => {
                    const grav = parseInt(f.panne_gravite, 10) || 1;
                    const badgeOpt = grav === 3
                        ? '<span class="ui red label">🛑 Option 3 : Piste bloquée</span>'
                        : grav === 2
                        ? '<span class="ui orange label">⚠️ Option 2 : Maillon bloqué</span>'
                        : '<span class="ui yellow label">🟡 Option 1 : Engin seul</span>';
                    const motifTxt = f.panne_motif ? `<div style="font-size:0.76em; color:#fca5a5; margin-top:2px;">${f.panne_motif}</div>` : '';
                    return `${badgeOpt}<div style="font-size:0.78em; color:#d6d3d1; margin-top:2px;">${nomSecteur}</div>${motifTxt}`;
                })()
                : f.statut === 'EN_VENTE'
                ? '<span class="ui orange label">En vente / Enchère</span>'
                : f.statut === 'OFFRE_LOC'
                ? '<span class="ui blue label">Offre location</span>'
                : '<span class="ui yellow label">Loué à un PDG</span>';

            let actions = '<span style="color:#a8a29e;font-size:0.85em;">Indisponible (contrat en cours)</span>';

            if (enginSouleve) {
                actions = '<span style="color:#fbbf24;font-size:0.85em;">👷 Équipage mobilisé en atelier</span>';
            } else if (missionForage) {
                actions = '<span style="color:#fb923c;font-size:0.85em;">🛢️ Carottage en cours</span>';
            } else if (f.statut === 'EN_REPARATION') {
                actions = '<span style="color:#38bdf8;font-size:0.85em;">👷 1 mécanicien mobilisé</span>';
            } else if (f.statut === 'EN_PANNE') {
                const infoGrueCourt = isGrue ? '' : ` + Grue N${nivGrue}`;
                const titreComplet = `Réparer avec ${nbPieces} pièce(s) ${f.categorie} ${gab}${infoGrue} + 1 mécanicien`;
                const coutRemorq = Math.round((parseFloat(cfgObj.coutRemorquagePisteEuros) || 2500) * nivGrue);
                const btnsEvac = pIdx >= 0
                    ? `<button class="ui mini teal button" style="margin:0;" title="Dégager vers le dépôt avec votre Grue de Levage (gratuit)" onclick="evacuerPanneDepot(${f.id}, 'GRUE')">🏗️ Grue</button>
                       <button class="ui mini orange button" style="margin:0;" title="Remorquer d'urgence vers le dépôt (-${coutRemorq.toLocaleString()} €)" onclick="evacuerPanneDepot(${f.id}, 'REMORQUAGE')">🚛 Remorquer (${coutRemorq.toLocaleString()} €)</button>`
                    : '';
                actions = `
                    <div style="display:flex; gap:4px; align-items:center; flex-wrap:wrap;">
                        <button class="ui mini red button" style="margin:0;" title="${titreComplet}" onclick="reparerPanne(${f.id})">🚨 Réparer (${nbPieces}p${infoGrueCourt})</button>
                        ${btnsEvac}
                    </div>
                `;
            } else if (f.statut === 'OFFRE_LOC') {
                actions = `<button class="ui mini red button" style="margin:0;" onclick="annulerOffreLocation(${f.id})">❌ Retirer l'offre</button>`;
            } else if (f.statut === 'ACTIF') {
                const usureExacte = parseFloat(f.usure_actuelle) || 0;
                const tauxRev = parseFloat(eqData.tauxRevisionUsurePct) || 0.35;
                const prixNeuf = parseFloat(f.prix_neuf) || 5000;
                const coutRev = usureExacte > 0 ? Math.max(50, Math.round(prixNeuf * tauxRev * (usureExacte / 100))) : 0;
                actions = `
                    <div style="display:flex; gap:4px; align-items:center; flex-wrap:wrap;">
                        <button class="ui mini blue button" style="margin:0;" onclick="reviserEngin(${f.id})" ${usureExacte <= 0 ? 'disabled' : ''}>🔧 Réviser${coutRev > 0 ? ' (' + coutRev.toLocaleString() + ' €)' : ''}</button>
                        <button class="ui mini orange button" style="margin:0;" onclick="ouvrirVenteEngin(${f.id})">🏷️ Vendre</button>
                        <button class="ui mini green button" style="margin:0;" onclick="ouvrirLocationEngin(${f.id})">🤝 Louer</button>
                    </div>
                `;
            }

            const badgeLotFlotte = f.lot_id
                ? `<div style="margin-top:3px;"><span class="ui purple mini label">📦 ${f.lot_nom || 'Lot VIP'}</span></div>`
                : '';
            const peutCocherVip = estVipFlotte && !f.lot_id && !enginSouleve && !missionForage && (f.statut === 'ACTIF' || f.statut === 'EN_PANNE');
            const estDejaCocheVip = peutCocherVip && window._vipFleetSelectedIds.has(Number(f.id));
            const tdCheckFlotte = estVipFlotte
                ? `<td style="text-align:center;">${peutCocherVip ? `<input type="checkbox" class="vip-fleet-chk" data-id="${f.id}" data-statut="${f.statut}" data-usure="${parseFloat(f.usure_actuelle) || 0}" ${estDejaCocheVip ? 'checked' : ''} onchange="basculerCaseVipFlotte(${f.id}, this.checked)">` : ''}</td>`
                : '';

            return `
                <tr>
                    ${tdCheckFlotte}
                    <td><strong>${f.nom}</strong><br><small style="color:#a8a29e;">${f.categorie} • <strong style="color:#fbbf24;">${gab}</strong></small>${badgeLotFlotte}</td>
                    <td style="white-space:nowrap;">${formaterRendementEq(f)}</td>
                    <td style="white-space:nowrap;">${f.carburant_jour} €/j</td>
                    <td style="white-space:nowrap;"><strong style="color:${usure > 60 ? '#f87171' : '#34d399'};">${usure}%</strong> <small style="color:#a8a29e;">(+${f.usure_jour}%/j)</small></td>
                    <td>${badgeStatut}</td>
                    <td>${actions}</td>
                </tr>
            `;
        }).join('');
    }
    majCompteurSelectionVipFlotte();

    const locTbody = document.getElementById('eq-my-rentals-tbody');
    if (locTbody) {
        let mesLocationsFiltrees = trierCatalogueLogique(eqData.myActiveRentals);
        if (eqFiltres.flotte.cat === 'INACTIFS') {
            mesLocationsFiltrees = mesLocationsFiltrees.filter(r => parseInt(r.parcelle_index) < 0);
        } else if (eqFiltres.flotte.cat !== 'TOUS') {
            mesLocationsFiltrees = mesLocationsFiltrees.filter(r => r.categorie === eqFiltres.flotte.cat);
        }

        if (mesLocationsFiltrees.length === 0) {
            locTbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#a8a29e;">Aucune location en cours pour ce filtre.</td></tr>';
        } else {
            const listeParcelles = (typeof parcelles !== 'undefined' && Array.isArray(parcelles)) ? parcelles : [];
            const secActifId = (typeof etat !== 'undefined' && etat.parcelleActive !== undefined) ? parseInt(etat.parcelleActive) : 0;

            locTbody.innerHTML = mesLocationsFiltrees.map(r => {
                const rIdx = isNaN(parseInt(r.parcelle_index)) ? 0 : parseInt(r.parcelle_index);
                const eqLoc = rIdx >= 0 ? equipageMap.get(`RENTAL:${r.id}`) : null;
                const badgeEqLoc = (eqLoc && !eqLoc.ok)
                    ? `<span class="ui red label" style="font-size:0.75em;">${eqLoc.msg}</span>`
                    : '';
                const optsLoc = `<option value="-1" ${rIdx < 0 ? 'selected' : ''}>🅿️ Au dépôt</option>` +
                    listeParcelles.map((sec, sIdx) => `<option value="${sIdx}" ${sIdx === rIdx ? 'selected' : ''}>🗺️ ${sec.nom}</option>`).join('');
                return `
                <tr>
                    <td><strong>${r.nom}</strong> (${r.source_type === 'OFFICIEL' ? 'Parc Officiel' : 'PDG ' + r.owner_name})</td>
                    <td>${formaterRendementEq(r)}</td>
                    <td>${r.carburant_jour} €/j</td>
                    <td class="money-text">${Math.round(r.loyer_jour).toLocaleString()} €/j</td>
                    <td>
                        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                            <select style="padding:4px 6px; border-radius:4px; background:#1c1917; color:#34d399; border:1px solid #44403c; font-weight:700;" onchange="changerAffectationFlotte('RENTAL', ${r.id}, this.value)">${optsLoc}</select>
                            <span class="ui blue label">${r.jours_restants}j restants</span>
                            <button class="ui mini red button" style="margin:0;" onclick="resilierLocation(${r.id}, '${String(r.nom || '').replace(/'/g, "\\'")}')">↩️ Résilier</button>
                            ${badgeEqLoc}
                        </div>
                    </td>
                </tr>
            `;
            }).join('');
        }
    }
}
         
async function changerAffectationFlotte(targetType, targetId, parcelleIndex) {
    if (typeof affecterEnginSecteur === 'function') {
        await affecterEnginSecteur(targetType, targetId, parcelleIndex);
        chargerModuleMateriel();
    }
}

function basculerCaseVipFlotte(fleetId, checked) {
    const idNum = Number(fleetId);
    if (checked) window._vipFleetSelectedIds.add(idNum);
    else window._vipFleetSelectedIds.delete(idNum);
    majCompteurSelectionVipFlotte();
}

function toggleToutesCasesVipFlotte(checked) {
    document.querySelectorAll('.vip-fleet-chk').forEach(chk => {
        chk.checked = checked;
        const idNum = Number(chk.getAttribute('data-id'));
        if (checked) window._vipFleetSelectedIds.add(idNum);
        else window._vipFleetSelectedIds.delete(idNum);
    });
    majCompteurSelectionVipFlotte();
}

function selectionnerNombreVipFlotte(nb) {
    const checks = Array.from(document.querySelectorAll('.vip-fleet-chk'));
    const cible = Math.max(0, Math.min(checks.length, parseInt(nb, 10) || 0));
    checks.forEach((chk, i) => {
        const isChecked = i < cible;
        chk.checked = isChecked;
        const idNum = Number(chk.getAttribute('data-id'));
        if (isChecked) window._vipFleetSelectedIds.add(idNum);
        else window._vipFleetSelectedIds.delete(idNum);
    });
    majCompteurSelectionVipFlotte();
}

function majCompteurSelectionVipFlotte() {
    const checks = Array.from(document.querySelectorAll('.vip-fleet-chk'));
    const nbCoches = checks.filter(c => c.checked).length;
    const elCount = document.getElementById('vip-fleet-selected-count');
    if (elCount) elCount.innerText = String(nbCoches);
    const elTotal = document.getElementById('vip-fleet-total-count');
    if (elTotal) elTotal.innerText = String(checks.length);
    const toutesCoches = checks.length > 0 && nbCoches === checks.length;
    const chkAll = document.getElementById('vip-check-all-fleet');
    if (chkAll) chkAll.checked = toutesCoches;
    const chkAllBar = document.getElementById('vip-check-all-fleet-bar');
    if (chkAllBar) chkAllBar.checked = toutesCoches;
}

async function executerActionGroupeeVipFlotte(mode) {
    const selection = Array.from(document.querySelectorAll('.vip-fleet-chk:checked'));
    if (selection.length === 0) {
        notifierEq({ success: false, error: '⚠️ Cochez au moins un engin avant de lancer une action groupée VIP.' });
        return;
    }
    let okCount = 0;

    if (mode === 'MOVE') {
        const dest = parseInt(document.getElementById('vip-fleet-target-sector')?.value ?? '-1', 10);
        for (const chk of selection) {
            if (chk.getAttribute('data-statut') !== 'ACTIF') continue;
            const res = await fetch('/api/equipment/assign-sector', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ targetType: 'FLEET', targetId: parseInt(chk.getAttribute('data-id'), 10), parcelleIndex: dest })
            });
            const data = await res.json();
            if (data.success) okCount += 1;
        }
        notifierEq({ success: okCount > 0, message: `👑 VIP : ${okCount}/${selection.length} engin(s) déplacé(s).`, error: 'Aucun engin actif n’a pu être déplacé.' });
    } else if (mode === 'REVISE') {
        for (const chk of selection) {
            if (chk.getAttribute('data-statut') !== 'ACTIF' || parseFloat(chk.getAttribute('data-usure')) <= 0) continue;
            const res = await fetch('/api/equipment/repair', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ fleetId: parseInt(chk.getAttribute('data-id'), 10) })
            });
            const data = await res.json();
            if (data.success) okCount += 1;
        }
        notifierEq({ success: okCount > 0, message: `👑 VIP : ${okCount}/${selection.length} engin(s) révisé(s).`, error: 'Aucun engin révisable (vérifiez l’usure ou votre trésorerie).' });
    } else if (mode === 'FIX') {
        for (const chk of selection) {
            if (chk.getAttribute('data-statut') !== 'EN_PANNE') continue;
            const res = await fetch('/api/equipment/fix-breakdown', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ fleetId: parseInt(chk.getAttribute('data-id'), 10) })
            });
            const data = await res.json();
            if (data.success) okCount += 1;
        }
        notifierEq({ success: okCount > 0, message: `👑 VIP : ${okCount}/${selection.length} réparation(s) lancée(s).`, error: 'Aucune réparation lancée (vérifiez les pièces, mécaniciens et grues libres).' });
    } else if (mode === 'SELL') {
        const actifs = selection.filter(c => c.getAttribute('data-statut') === 'ACTIF');
        if (actifs.length === 0) {
            notifierEq({ success: false, error: '⚠️ Seuls les engins actifs (non en panne) peuvent être mis en vente.' });
            return;
        }
        const choix = prompt(`Mise en vente groupée de ${actifs.length} engin(s) :\nTapez 1 pour Vente Directe (Brocante)\nTapez 2 pour Enchères`, '1');
        if (!choix) return;
        const modeVente = choix === '1' ? 'BROCANTE' : 'ENCHERE';
        const prixDepart = prompt('Prix de vente ou mise à prix unitaire (€) :', '3500');
        if (!prixDepart) return;
        const dureeHeures = prompt('Durée de chaque annonce en heures (1 à 168h) :', '24');
        if (!dureeHeures) return;

        for (const chk of actifs) {
            const res = await fetch('/api/equipment/list-sale', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ fleetId: parseInt(chk.getAttribute('data-id'), 10), modeVente, prixDepart, dureeHeures })
            });
            const data = await res.json();
            if (data.success) okCount += 1;
        }
        notifierEq({ success: okCount > 0, message: `👑 VIP : ${okCount}/${actifs.length} engin(s) mis en vente !`, error: 'Mise en vente impossible (vérifiez que les engins ne sont pas en forage).' });
    }

    if (okCount > 0) window._vipFleetSelectedIds.clear();
    await chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') await chargerEtatJeu();
}

// 2. BOUTIQUE NEUF (0% USURE + FILTRES PAR TYPE & GABARIT)
function rendreBoutiqueNeuf() {
    const grid = document.getElementById('eq-shop-new-grid');
    if (!grid || !eqData) return;

    rendreBarreFiltresZone('eq-shop-filters', grid, 'boutique', true);

    let liste = trierCatalogueLogique(eqData.catalog);
    if (eqFiltres.boutique.cat !== 'TOUS') {
        liste = liste.filter(item => item.categorie === eqFiltres.boutique.cat);
    }
    if (eqFiltres.boutique.gab !== 'TOUS') {
        liste = liste.filter(item => (item.gabarit || 'Moyen') === eqFiltres.boutique.gab);
    }

    if (liste.length === 0) {
        grid.innerHTML = '<p style="color:#a8a29e;">Aucun engin ne correspond à ce filtre.</p>';
        return;
    }

    const estVipShop = Boolean(typeof etat !== 'undefined' && etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());

    grid.innerHTML = liste.map(item => {
        const prixUnit = Math.round(item.prix_neuf);
        const zoneAchatHtml = estVipShop
            ? `<div style="display:flex; gap:6px; align-items:center;">
                 <input type="number" id="buy-new-qty-${item.id}" min="1" max="50" value="1" oninput="document.getElementById('buy-new-tot-${item.id}').innerText = (Math.max(1, Math.min(50, parseInt(this.value, 10) || 1)) * ${prixUnit}).toLocaleString() + ' €'" style="width:68px; padding:7px; background:#141210; color:#fbbf24; border:1px solid #b45309; border-radius:4px; font-weight:800; text-align:center;" title="👑 Quantité VIP (1 à 50)">
                 <button class="ui green button" style="flex:1; margin:0;" onclick="acheterEnginNeuf(${item.id}, document.getElementById('buy-new-qty-${item.id}').value)">🛒 Acheter (<span id="buy-new-tot-${item.id}">${prixUnit.toLocaleString()} €</span>)</button>
               </div>`
            : `<button class="ui fluid green button" onclick="acheterEnginNeuf(${item.id}, 1)">🛒 Acheter Neuf</button>`;

        return `
        <div class="ui inverted segment" style="display:flex; flex-direction:column; justify-content:space-between;">
            <div>
                <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
                    <span class="ui blue label">${item.categorie}</span>
                    <span class="ui yellow label">${item.gabarit || 'Moyen'}</span>
                </div>
                <h4 style="color:#fbbf24; margin-bottom:8px;">${item.nom}</h4>
                <p style="font-size:0.88em; color:#d6d3d1; margin-bottom:4px;">${formaterRendementEq(item)}</p>
                <p style="font-size:0.88em; color:#d6d3d1; margin-bottom:4px;">⛽ Carburant : <strong>${item.carburant_jour} €/jour</strong></p>
                <p style="font-size:0.88em; color:#d6d3d1; margin-bottom:4px;">⚙️ Usure : <strong>${item.usure_jour}% /jour</strong> (Garanti 0% neuf)</p>
                <p style="font-size:0.88em; color:#a8a29e; margin-bottom:12px;">🔧 Pièces en cas de panne : <strong>${item.pieces_panne || 1} pièce(s)</strong></p>
            </div>
            <div>
                <div style="font-size:1.25em; font-weight:800; color:#34d399; margin-bottom:10px;">${prixUnit.toLocaleString()} € <small style="font-size:0.65em; color:#a8a29e;">/ unité</small></div>
                ${zoneAchatHtml}
            </div>
        </div>
    `;
    }).join('');
}

// 3. CONCESSIONNAIRES SPÉCIALISÉS & PIÈCES DÉTACHÉES (10 FAMILLES)
function rendreConcessionnaires() {
    const grid = document.getElementById('eq-dealers-grid');
    if (!grid || !eqData || !eqData.tarifsPieces) return;

    rendreBarreFiltresZone('eq-dealers-filters', grid, 'concession', true);

    let familles = ['Forage', 'Levage', 'Décapage', 'Niveleuse', 'Compacteur', 'Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage'];
    if (eqFiltres.concession.cat !== 'TOUS') {
        familles = familles.filter(f => f === eqFiltres.concession.cat);
    }
    let gabarits = ['Petit', 'Moyen', 'Géant'];
    if (eqFiltres.concession.gab !== 'TOUS') {
        gabarits = gabarits.filter(g => g === eqFiltres.concession.gab);
    }
    const stock = eqData.piecesStock || {};
    const estVipDealers = Boolean(typeof etat !== 'undefined' && etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());

    grid.innerHTML = familles.map(fam => {
        const tarifs = eqData.tarifsPieces[fam] || {};
        const lignes = gabarits.map(gab => {
            const key = `${fam}:${gab}`;
            const enStock = fam === 'Levage'
                ? Object.entries(stock).reduce((acc, pair) => {
                    const parts = pair.at(0).split(':');
                    const fLow = (parts.at(0) || '').toLowerCase();
                    if ((fLow.includes('levag') || fLow.includes('grue')) && parts.at(1) === gab) {
                        return acc + (parseInt(pair.at(1), 10) || 0);
                    }
                    return acc;
                }, 0)
                : (parseInt(stock[key], 10) || 0);
            const prix = tarifs[gab] || 0;
            const inputId = `qty-part-${fam}-${gab}`;
            const cmdHtml = estVipDealers
                ? `<div style="display:flex; gap:5px; align-items:center;">
                     <input type="number" id="${inputId}" min="1" max="20" value="1" style="width:54px; padding:4px; background:#141210; color:#fbbf24; border:1px solid #b45309; border-radius:4px; font-weight:800; text-align:center;" title="👑 Quantité VIP (1 à 20)">
                     <button class="ui mini green button" style="margin:0;" onclick="acheterPieceConcession('${fam}', '${gab}', document.getElementById('${inputId}').value)">🛒 Acheter</button>
                   </div>`
                : `<button class="ui mini green button" onclick="acheterPieceConcession('${fam}', '${gab}', 1)">+1 Pièce</button>`;
            return `
                <tr>
                    <td><span class="ui yellow label">${gab}</span></td>
                    <td><strong>${enStock}</strong> en stock</td>
                    <td class="money-text">${prix.toLocaleString()} €</td>
                    <td>${cmdHtml}</td>
                </tr>
            `;
        }).join('');

        return `
            <div class="ui inverted segment">
                <h4 style="color:#fbbf24; margin-bottom:10px;">🏢 Concessionnaire ${fam}</h4>
                <table class="ui table">
                    <thead><tr><th>Gabarit</th><th>Inventaire</th><th>Prix Unitaire</th><th>Commander</th></tr></thead>
                    <tbody>${lignes}</tbody>
                </table>
            </div>
        `;
    }).join('');
}

// 4. BROCANTE & ENCHÈRES ENTRE PDG
function rendreBrocanteEncheres() {
    const tbody = document.getElementById('eq-auctions-tbody');
    if (!tbody || !eqData) return;

    rendreBarreFiltresZone('eq-auctions-filters', tbody.closest('table') || tbody, 'brocante', true);

    let encheresFiltrees = trierCatalogueLogique(eqData.auctions);
    if (eqFiltres.brocante.cat !== 'TOUS') {
        encheresFiltrees = encheresFiltrees.filter(a => a.categorie === eqFiltres.brocante.cat);
    }
    if (eqFiltres.brocante.gab !== 'TOUS') {
        encheresFiltrees = encheresFiltrees.filter(a => (a.gabarit || 'Moyen') === eqFiltres.brocante.gab);
    }

    if (encheresFiltrees.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#a8a29e;">Aucune vente d’occasion ni enchère pour ce filtre.</td></tr>';
        return;
    }

    tbody.innerHTML = encheresFiltrees.map(a => {
        const diffMs = Math.max(0, new Date(a.expires_at).getTime() - Date.now());
        const heuresRest = Math.floor(diffMs / 3600000);
        const minsRest = Math.floor((diffMs % 3600000) / 60000);
        const isBrocante = a.mode_vente === 'BROCANTE';

        const btnAction = isBrocante
            ? `<button class="ui mini green button" onclick="encherirOuAcheter(${a.id}, ${a.prix_actuel})">⚡ Acheter (${Math.round(a.prix_actuel).toLocaleString()} €)</button>`
            : `<div style="display:flex; gap:6px;">
                 <input type="number" id="bid-input-${a.id}" value="${Math.ceil(a.prix_actuel * 1.05)}" style="width:105px; padding:5px;">
                 <button class="ui mini yellow button" onclick="encherirOuAcheter(${a.id}, document.getElementById('bid-input-${a.id}').value)">🔨 Enchérir</button>
               </div>`;

        return `
            <tr>
                <td><strong>${a.nom}</strong><br><small style="color:#a8a29e;">Vendeur : ${a.seller_name} | Usure : ${Math.round(a.usure_actuelle)}%</small></td>
                <td>${formaterRendementEq(a)}</td>
                <td>${isBrocante ? '<span class="ui green label">Vente Directe</span>' : '<span class="ui orange label">Enchère</span>'}</td>
                <td class="money-text">${Math.round(a.prix_actuel).toLocaleString()} €<br><small style="color:#a8a29e;">${a.bidder_name ? 'Meneur : ' + a.bidder_name : 'Aucune offre'}</small></td>
                <td><strong>${heuresRest}h ${minsRest}m</strong></td>
                <td>${btnAction}</td>
            </tr>
        `;
    }).join('');
}

// 5. LOCATION D'ENGINS (TRIÉE + FILTRÉE + BADGES ALIGNÉS À DROITE + OFFRES PDG)
function rendreLocationEngins() {
    const offTbody = document.getElementById('eq-official-rentals-tbody');
    if (offTbody && eqData) {
        rendreBarreFiltresZone('eq-rentals-filters', offTbody.closest('table') || offTbody, 'location', true);
        const coeff = parseFloat(eqData.coeffLoyerJeu) || 0.08;
        let listeTriee = trierCatalogueLogique(eqData.catalog);
        if (eqFiltres.location.cat !== 'TOUS') {
            listeTriee = listeTriee.filter(item => item.categorie === eqFiltres.location.cat);
        }
        if (eqFiltres.location.gab !== 'TOUS') {
            listeTriee = listeTriee.filter(item => (item.gabarit || 'Moyen') === eqFiltres.location.gab);
        }
        offTbody.innerHTML = listeTriee.map(item => {
            const loyerEstime = Math.round(parseFloat(item.prix_neuf) * coeff);
            return `
                <tr>
                    <td>
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
                            <strong>${item.nom}</strong>
                            <div style="display:flex; gap:6px; flex-shrink:0;">
                                <span class="ui blue label" style="min-width:92px; text-align:center;">${item.categorie}</span>
                                <span class="ui yellow label" style="min-width:66px; text-align:center;">${item.gabarit || 'Moyen'}</span>
                            </div>
                        </div>
                    </td>
                    <td>${formaterRendementEq(item)}</td>
                    <td>${item.carburant_jour} €/j</td>
                    <td class="money-text">${loyerEstime.toLocaleString()} €/j</td>
                    <td>
                        <div style="display:flex; align-items:center; gap:6px;">
                            <input type="number" id="rent-days-${item.id}" min="1" max="7" value="3" style="width:55px; padding:4px;">
                            <span style="font-size:0.85em; color:#a8a29e;">j</span>
                            <button class="ui mini green button" onclick="louerOfficiel(${item.id}, document.getElementById('rent-days-${item.id}').value)">✍️ Louer</button>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');
    }

    const pdgTbody = document.getElementById('eq-pdg-rentals-tbody');
    if (pdgTbody && eqData) {
        let offresPdgFiltrees = trierCatalogueLogique(eqData.rentalOffers);
        if (eqFiltres.location.cat !== 'TOUS') {
            offresPdgFiltrees = offresPdgFiltrees.filter(o => o.categorie === eqFiltres.location.cat);
        }
        if (offresPdgFiltrees.length === 0) {
            pdgTbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#a8a29e;">Aucun PDG ne propose d’engin en location pour ce filtre.</td></tr>';
        } else {
            pdgTbody.innerHTML = offresPdgFiltrees.map(o => `
                <tr>
                    <td><strong>${o.nom}</strong><br><small>Propriétaire : ${o.owner_name}</small></td>
                    <td>${formaterRendementEq(o)}</td>
                    <td>${o.carburant_jour} €/j</td>
                    <td class="money-text">${Math.round(o.loyer_jour).toLocaleString()} €/j</td>
                    <td><span class="ui yellow label">${o.jours_restants} jour(s)</span></td>
                    <td><button class="ui mini green button" onclick="louerPdg(${o.id})">✍️ Signer contrat</button></td>
                </tr>
            `).join('');
        }
    }
}

// --- ACTIONS API ---
function notifierEq(data) {
    if (typeof afficherToast === 'function') {
        afficherToast(data.message || data.error, !data.success);
    } else {
        alert(data.message || data.error);
    }
}

async function acheterEnginNeuf(catalogId, quantite = 1) {
    const qte = Math.max(1, Math.min(50, parseInt(quantite, 10) || 1));
    const res = await fetch('/api/equipment/buy-new', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId, quantite: qte })
    });
    const data = await res.json();
    notifierEq(data);
    chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

async function acheterPieceConcession(categorie, gabarit, quantite = 1) {
    const qte = Math.max(1, Math.min(20, parseInt(quantite, 10) || 1));
    const res = await fetch('/api/equipment/buy-parts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ categorie, gabarit, quantite: qte })
    });
    const data = await res.json();
    notifierEq(data);
    chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

async function reparerPanne(fleetId) {
    const res = await fetch('/api/equipment/fix-breakdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fleetId })
    });
    const data = await res.json();
    notifierEq(data);
    chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

async function evacuerPanneDepot(fleetId, mode) {
    const res = await fetch('/api/equipment/tow-to-depot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fleetId, mode })
    });
    const data = await res.json();
    notifierEq(data);
    chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

async function reviserEngin(fleetId) {
    const res = await fetch('/api/equipment/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fleetId })
    });
    const data = await res.json();
    notifierEq(data);
    chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

async function ouvrirVenteEngin(fleetId) {
    const choix = prompt('Vendre cet engin :\nTapez 1 pour Vente Directe (Brocante)\nTapez 2 pour Enchères', '2');
    if (!choix) return;
    const modeVente = choix === '1' ? 'BROCANTE' : 'ENCHERE';
    const prixDepart = prompt('Prix de vente ou mise à prix (€) :', '3500');
    if (!prixDepart) return;
    const dureeHeures = prompt('Durée de l’annonce en heures (1 à 168h = 7 jours max) :', '24');
    if (!dureeHeures) return;

    const res = await fetch('/api/equipment/list-sale', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fleetId, modeVente, prixDepart, dureeHeures })
    });
    const data = await res.json();
    notifierEq(data);
    chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

async function encherirOuAcheter(auctionId, montantOffre) {
    const res = await fetch('/api/equipment/bid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auctionId, montantOffre })
    });
    const data = await res.json();
    notifierEq(data);
    chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

async function ouvrirLocationEngin(fleetId) {
    const loyerJour = prompt('Proposer cet engin en location aux autres PDG.\nLoyer journalier souhaité (€/jour) :', '400');
    if (!loyerJour) return;
    const dureeJours = prompt('Durée du contrat de location (1 à 7 jours max) :', '3');
    if (!dureeJours) return;
    const res = await fetch('/api/equipment/offer-rental', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fleetId, loyerJour, dureeJours })
    });
    const data = await res.json();
    notifierEq(data);
    chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

async function annulerOffreLocation(fleetId) {
    const res = await fetch('/api/equipment/cancel-rental-offer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fleetId })
    });
    const data = await res.json();
    notifierEq(data);
    chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

async function resilierLocation(rentalId, nom) {
    if (!confirm(`↩️ Voulez-vous résilier immédiatement le contrat de location de "${nom}" ?\n\nL'engin sera restitué et les loyers futurs seront stoppés.`)) return;
    const res = await fetch('/api/equipment/cancel-rental', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rentalId })
    });
    const data = await res.json();
    notifierEq(data);
    chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

async function louerOfficiel(catalogId, dureeJours) {
    const res = await fetch('/api/equipment/rent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceType: 'OFFICIEL', catalogId, dureeJours })
    });
    const data = await res.json();
    notifierEq(data);
    chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

async function louerPdg(rentalId) {
    const res = await fetch('/api/equipment/rent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceType: 'PDG', rentalId })
    });
    const data = await res.json();
    notifierEq(data);
    chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') chargerEtatJeu();
}

setInterval(() => {
    const boxes = document.querySelectorAll('.rep-live-box');
    if (boxes.length === 0) return;
    let doitRecharger = false;

    boxes.forEach(box => {
        const finMs = parseInt(box.getAttribute('data-fin'), 10) || 0;
        const totalMs = Math.max(1000, parseInt(box.getAttribute('data-total'), 10) || 3600000);
        const resteMs = Math.max(0, finMs - Date.now());

        if (resteMs <= 0) {
            doitRecharger = true;
            return;
        }

        const pctRestant = Math.max(0, Math.min(100, (resteMs / totalMs) * 100));
        const pctAvance = 100 - Math.round(pctRestant);
        const sTot = Math.floor(resteMs / 1000);
        const hh = String(Math.floor(sTot / 3600)).padStart(2, '0');
        const mm = String(Math.floor((sTot % 3600) / 60)).padStart(2, '0');
        const ss = String(sTot % 60).padStart(2, '0');

        const titreEl = box.firstElementChild;
        const barEl = box.querySelector('.rep-live-bar');
        const timerEl = box.querySelector('.rep-live-timer');
        if (titreEl) titreEl.innerText = `🔧 Réparation (${pctAvance}%)`;
        if (barEl) barEl.style.width = `${pctRestant.toFixed(1)}%`;
        if (timerEl) timerEl.innerText = `⏳ Fin dans ${hh}h ${mm}m ${ss}s`;
    });

    if (doitRecharger && typeof chargerModuleMateriel === 'function') {
        chargerModuleMateriel();
    }
}, 1000);

// =========================================================================
// 6. SOUS-ONGLET VIP : GESTION DES LOTS & CHAÎNES CLÉS EN MAIN
// =========================================================================
function rendreMesLotsVip() {
    const container = document.getElementById('vip-lots-container');
    if (!container || !eqData) return;

    const estVip = Boolean(typeof etat !== 'undefined' && etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());
    if (!estVip) {
        container.innerHTML = `
            <div class="ui inverted segment" style="border:1px solid #b45309; text-align:center; padding:24px;">
                <h3 style="color:#fbbf24;">👑 Gestionnaire de Lots & Chaînes Clés en Main (Pass VIP)</h3>
                <p style="color:#d6d3d1;">Activez le <strong>Pass VIP</strong> pour regrouper vos engins en équipes complètes (<strong>Sondage</strong>, <strong>Décapage/Réhabilitation</strong>, <strong>Chaîne 7/7</strong> ou <strong>Lots Homogènes</strong>), les déployer en 1 clic, les diviser ou les réviser ensemble.</p>
                <button class="ui yellow button" onclick="if(typeof allerVersMissionTutoriel==='function') allerVersMissionTutoriel('vip');">👑 Ouvrir l'Espace VIP</button>
            </div>
        `;
        return;
    }

    const flotte = Array.isArray(eqData.myFleet) ? eqData.myFleet : new Array();
    const listeParcelles = (typeof parcelles !== 'undefined' && Array.isArray(parcelles)) ? parcelles : new Array();
    const optsSecteurs = `<option value="-1">🅿️ Au dépôt (Arrêt)</option>` +
        listeParcelles.map((sec, idx) => `<option value="${idx}">🗺️ ${sec.nom}</option>`).join('');

    const libres = flotte.filter(f => f.statut === 'ACTIF' && !f.lot_id);
    const modelesLibresMap = new Map();
    for (const f of libres) {
        const uArr = Math.round(parseFloat(f.usure_actuelle) || 0);
        const key = `${f.catalog_id}:${f.parcelle_index}:${uArr}`;
        if (!modelesLibresMap.has(key)) {
            modelesLibresMap.set(key, { catalogId: f.catalog_id, nom: f.nom, parcelleIndex: f.parcelle_index, usure: uArr, count: 0 });
        }
        modelesLibresMap.get(key).count += 1;
    }
    const optsModelesHomogenes = Array.from(modelesLibresMap.values())
        .filter(m => m.count >= 2)
        .map(m => {
            const pIdx = parseInt(m.parcelleIndex, 10);
            const loc = pIdx < 0 ? 'Dépôt' : (listeParcelles.at(pIdx)?.nom || `Secteur ${String.fromCharCode(65 + pIdx)}`);
            return `<option value="${m.catalogId}" data-parc="${pIdx}">${m.nom} — ${m.count} dispo (${loc} • ${m.usure}% usure)</option>`;
        }).join('');

    const lotsMap = new Map();
    for (const f of flotte) {
        if (!f.lot_id) continue;
        if (!lotsMap.has(f.lot_id)) {
            lotsMap.set(f.lot_id, { lotId: f.lot_id, lotNom: f.lot_nom, lotType: f.lot_type, membres: new Array() });
        }
        lotsMap.get(f.lot_id).membres.push(f);
    }

    const badgesTypes = {
        CHAINE_7: { label: '⚙️ Chaîne 7/7', color: 'green' },
        ROUTE: { label: '🛣️ Route & Piste', color: 'yellow' },
        DECAPAGE: { label: '🚜 Décapage & Réhab', color: 'orange' },
        SONDAGE: { label: '🧭 Sondage', color: 'blue' },
        HOMOGENE: { label: '📦 Lot Homogène', color: 'purple' }
    };

    const tousLesLots = Array.from(lotsMap.values());
    const sousMenusLots = new Array(
        { id: 'CHAINE_7', label: '⚙️ Chaînes 7/7', color: 'green' },
        { id: 'ROUTE', label: '🛣️ Route & Piste', color: 'yellow' },
        { id: 'DECAPAGE', label: '🚜 Décapage & Réhab', color: 'orange' },
        { id: 'SONDAGE', label: '🧭 Sondage', color: 'blue' },
        { id: 'HOMOGENE', label: '📦 Lots Homogènes', color: 'purple' }
    );

    if (!window._vipLotsSubTab) {
        const premierNonVide = sousMenusLots.find(sm => tousLesLots.some(l => (l.lotType || 'HOMOGENE') === sm.id));
        window._vipLotsSubTab = premierNonVide ? premierNonVide.id : 'CHAINE_7';
    }

    const barreSousMenusLotsHtml = `
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:8px; margin-bottom:14px; padding:10px; background:#1c1917; border:1px solid #44403c; border-radius:8px;">
            ${sousMenusLots.map(sm => {
                const nbCat = tousLesLots.filter(l => (l.lotType || 'HOMOGENE') === sm.id).length;
                const estActif = window._vipLotsSubTab === sm.id;
                return `<button type="button" class="ui small ${estActif ? sm.color : 'basic'} button" style="margin:0; font-weight:800;" onclick="changerSousMenuLotsVip('${sm.id}')">${sm.label} (${nbCat})</button>`;
            }).join('')}
        </div>
    `;

    const lotsFiltresSousMenu = tousLesLots.filter(l => (l.lotType || 'HOMOGENE') === window._vipLotsSubTab);

    const cartesLotsHtml = lotsFiltresSousMenu.length === 0
        ? `<div class="ui inverted segment" style="text-align:center; color:#a8a29e;">Aucun lot actif dans ce sous-menu. Utilisez le créateur ci-dessus pour en assembler un !</div>`
        : lotsFiltresSousMenu.map(lot => {
            const ref = lot.membres.at(0);
            const pIdx = parseInt(ref.parcelle_index, 10);
            const parcObj = pIdx >= 0 ? listeParcelles.at(pIdx) : null;
            const lieuActuel = pIdx < 0 ? '🅿️ Au dépôt' : `🗺️ ${parcObj?.nom || `Secteur ${String.fromCharCode(65 + pIdx)}`}`;
            const badge = badgesTypes[lot.lotType] || badgesTypes.HOMOGENE;
            const usureMax = Math.max(...lot.membres.map(m => Math.round(parseFloat(m.usure_actuelle) || 0)));
            const nbPannesLot = lot.membres.filter(m => m.statut === 'EN_PANNE').length;
            const nbRepLot = lot.membres.filter(m => m.statut === 'EN_REPARATION').length;
            const tousActifs = lot.membres.every(m => m.statut === 'ACTIF');

            let badgeArretMotif = '';
            if (pIdx >= 0 && parcObj) {
                const resRest = parseFloat(parcObj.reserveReelle ?? parcObj.reserveMinerai) || 0;
                const sterRest = parseFloat(parcObj.sterilesRestants) || 0;
                const rembRest = parseFloat(parcObj.remblaiRestant) || 0;
                const estRehab = Boolean(parcObj.enCoursRehab || parcObj.enRehabilitation || rembRest > 0);
                const estDecap = Boolean(parcObj.estSondee && parcObj.estOuverte && parcObj.estDecapee === false && sterRest > 0);

                if (parcObj.enAttenteNouveauFilon) {
                    badgeArretMotif = ` <span class="ui orange mini label">⏸️ À l'arrêt — En attente nouveau filon</span>`;
                } else if (lot.lotType === 'SONDAGE') {
                    if (parcObj.estSondee) {
                        badgeArretMotif = ` <span class="ui teal mini label">⏸️ À l'arrêt — Carottage terminé</span>`;
                    } else if (!parcObj.enCoursForage) {
                        badgeArretMotif = ` <span class="ui grey mini label">⏸️ À l'arrêt — Carottage non lancé</span>`;
                    }
                } else if (lot.lotType === 'DECAPAGE') {
                    if (estRehab) {
                        badgeArretMotif = ` <span class="ui green mini label">🌱 Réhabilitation en cours</span>`;
                    } else if (parcObj.estRehabilitee) {
                        badgeArretMotif = ` <span class="ui teal mini label">⏸️ À l'arrêt — Réhabilitation terminée</span>`;
                    } else if (parcObj.estSondee && parcObj.estOuverte && resRest <= 0) {
                        badgeArretMotif = ` <span class="ui orange mini label">⏸️ À l'arrêt — Fosse épuisée (cliquez sur Réhabiliter)</span>`;
                    } else if (parcObj.estDecapee && !estDecap) {
                        badgeArretMotif = ` <span class="ui teal mini label">⏸️ À l'arrêt — Décapage terminé</span>`;
                    } else if (!parcObj.estSondee || !parcObj.estOuverte) {
                        badgeArretMotif = ` <span class="ui grey mini label">⏸️ À l'arrêt — Fosse non ouverte</span>`;
                    }
                } else if (lot.lotType === 'CHAINE_7') {
                    if (parcObj.estSondee && parcObj.estOuverte && resRest <= 0) {
                        badgeArretMotif = ` <span class="ui red mini label">⏸️ À l'arrêt — Fosse épuisée</span>`;
                    } else if (!parcObj.estSondee || !parcObj.estOuverte || !parcObj.estDecapee) {
                        badgeArretMotif = ` <span class="ui grey mini label">⏸️ À l'arrêt — Extraction non démarrée</span>`;
                    }
                } else if (parcObj.estSondee && parcObj.estOuverte && resRest <= 0 && !estRehab) {
                    badgeArretMotif = ` <span class="ui red mini label">⏸️ À l'arrêt — Fosse épuisée</span>`;
                }
            }

            const optsDest = `<option value="-1" ${pIdx === -1 ? 'selected' : ''}>🅿️ Au dépôt</option>` +
                listeParcelles.map((sec, idx) => `<option value="${idx}" ${idx === pIdx ? 'selected' : ''}>🗺️ ${sec.nom}</option>`).join('');

            const compatiblesAjout = libres.filter(c => {
                const cp = parseInt(c.parcelle_index, 10);
                if (pIdx === -1 ? cp !== -1 : (cp !== pIdx && cp !== -1)) return false;
                if (lot.lotType === 'HOMOGENE') {
                    return parseInt(c.catalog_id, 10) === parseInt(ref.catalog_id, 10) &&
                        Math.round(parseFloat(c.usure_actuelle) || 0) === Math.round(parseFloat(ref.usure_actuelle) || 0);
                }
                if (lot.lotType === 'SONDAGE') {
                    return (c.categorie || '').toLowerCase().includes('forag');
                }
                return true;
            });

            const optsAjout = compatiblesAjout.map(c => {
                const cp = parseInt(c.parcelle_index, 10);
                const locTag = cp < 0 ? 'Dépôt' : (listeParcelles.at(cp)?.nom || `Secteur ${String.fromCharCode(65 + cp)}`);
                return `<option value="${c.id}">#${c.id} — ${c.nom} (${c.categorie} • ${Math.round(parseFloat(c.usure_actuelle) || 0)}% • ${locTag})</option>`;
            }).join('');

            const membresTriesRetrait = [...lot.membres].sort((a, b) => {
                const prio = (s) => (s === 'EN_PANNE' ? 0 : s === 'EN_REPARATION' ? 1 : 2);
                return prio(a.statut) - prio(b.statut) || (a.id - b.id);
            });
            const membresPourSelect = membresTriesRetrait;

            const optsRetirer = membresPourSelect.map(m => {
                const tagSt = m.statut === 'EN_PANNE' ? ' 🚨 PANNE' : m.statut === 'EN_REPARATION' ? ' 🔧 ATELIER' : '';
                return `<option value="${m.id}">#${m.id} — ${m.nom} (${m.categorie} • ${Math.round(parseFloat(m.usure_actuelle) || 0)}%${tagSt})</option>`;
            }).join('');

            const idPreselect = membresPourSelect.at(0)?.id || '';

            const ordreCatLot = { Forage: 1, Levage: 2, Décapage: 3, Excavation: 4, Transport: 5, Chargement: 6, Trémie: 7, Convoyeur: 8, Traitement: 9, Lavage: 10 };
            const iconesCatLot = { Forage: '🛢️', Levage: '🏗️', Décapage: '🚜', Excavation: '⛏️', Transport: '🚛', Chargement: '🏗️', Trémie: '📥', Convoyeur: '➿', Traitement: '⚙️', Lavage: '💧' };
            const parCatLot = new Map();
            for (const m of lot.membres) {
                const catKey = m.categorie || 'Autre';
                if (!parCatLot.has(catKey)) parCatLot.set(catKey, []);
                parCatLot.get(catKey).push(m);
            }
            const catsTriees = Array.from(parCatLot.entries()).sort((a, b) => (ordreCatLot[a[0]] || 99) - (ordreCatLot[b[0]] || 99));
            window._vipLotCatOpenState = window._vipLotCatOpenState || new Set();

            const listeDetails = `
                <div style="display:flex; flex-direction:column; gap:6px;">
                    ${catsTriees.map(([catNom, itemsCat]) => {
                        const catDrawerKey = `${lot.lotId}:${catNom}`;
                        const isCatOpen = window._vipLotCatOpenState.has(catDrawerKey);
                        const nbPannesCat = itemsCat.filter(x => x.statut === 'EN_PANNE').length;
                        const nbAtelierCat = itemsCat.filter(x => x.statut === 'EN_REPARATION').length;
                        const usureMoyCat = Math.round(itemsCat.reduce((acc, x) => acc + (parseFloat(x.usure_actuelle) || 0), 0) / Math.max(1, itemsCat.length));
                        const ico = iconesCatLot[catNom] || '🔧';
                        const alertesCatHtml = [
                            nbPannesCat > 0 ? `<span class="ui red mini label" style="margin:0;">🚨 ${nbPannesCat} panne(s)</span>` : '',
                            nbAtelierCat > 0 ? `<span class="ui orange mini label" style="margin:0;">🔧 ${nbAtelierCat} atelier</span>` : ''
                        ].filter(Boolean).join(' ');

                        const badgesItemsHtml = itemsCat.map(m => {
                            const stTag = m.statut === 'EN_PANNE' ? ' 🚨 PANNE' : m.statut === 'EN_REPARATION' ? ' 🔧 ATELIER' : '';
                            const stColor = m.statut === 'EN_PANNE' ? 'red' : m.statut === 'EN_REPARATION' ? 'orange' : 'basic';
                            const estPreselect = Number(m.id) === Number(idPreselect);
                            const btnReplaceBadge = m.statut !== 'ACTIF'
                                ? `<button type="button" onclick="remplacerEnginUniqueLotVip('${lot.lotId}', ${m.id})" title="Remplacer #${m.id} par un engin libre équivalent" style="background:rgba(20,184,166,0.28); color:#5eead4; border:1px solid #14b8a6; border-radius:3px; padding:0 4px; font-weight:800; cursor:pointer; line-height:1.2;">🔄</button>`
                                : '';
                            return `<span class="ui mini ${stColor} label lot-member-badge-${lot.lotId}" data-mid="${m.id}" style="display:inline-flex; align-items:center; gap:5px; margin:2px; ${estPreselect ? 'outline:2px solid #fbbf24;' : ''}">
                                <input type="checkbox" class="lot-rem-chk-${lot.lotId}" value="${m.id}" title="Cocher pour retirer plusieurs engins" style="cursor:pointer; margin:0;">
                                <span onclick="selectionnerEnginDansLot('${lot.lotId}', ${m.id})" title="Cliquer pour sélectionner #${m.id}" style="cursor:pointer;">#${m.id} ${m.nom} (${Math.round(parseFloat(m.usure_actuelle) || 0)}%${stTag})</span>
                                ${btnReplaceBadge}
                                <button type="button" onclick="retirerEnginUniqueLotVip('${lot.lotId}', ${m.id})" title="Retirer #${m.id} du lot" style="background:rgba(239,68,68,0.25); color:#fca5a5; border:1px solid #ef4444; border-radius:3px; padding:0 4px; font-weight:800; cursor:pointer; line-height:1.2;">×</button>
                            </span>`;
                        }).join('');

                        return `
                            <div style="background:#141210; border:1px solid ${nbPannesCat > 0 ? '#991b1b' : '#292524'}; border-radius:6px; overflow:hidden;">
                                <div onclick="toggleCategorieLotVip('${lot.lotId}', '${catNom.replace(/'/g, "\\'")}')" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; padding:7px 10px; cursor:pointer; background:#1c1917;">
                                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                                        <strong style="color:#fbbf24;">${ico} ${catNom} (${itemsCat.length})</strong>
                                        <span style="color:#a8a29e; font-size:0.84em;">Usure moy. <strong>${usureMoyCat}%</strong></span>
                                        ${alertesCatHtml}
                                    </div>
                                    <span style="color:#d6d3d1; font-size:0.82em; font-weight:700;">${isCatOpen ? '▲ Replier' : '▼ Voir les engins'}</span>
                                </div>
                                <div style="display:${isCatOpen ? 'block' : 'none'}; padding:8px 10px; border-top:1px solid #292524;">
                                    ${badgesItemsHtml}
                                </div>
                            </div>
                        `;
                    }).join('')}
                </div>
            `;

            const normCatLot = (cat) => {
                const c = (cat || '').toLowerCase();
                if (c.includes('forag')) return 'Forage';
                if (c.includes('décap') || c.includes('decap')) return 'Décapage';
                if (c.includes('niveleus')) return 'Niveleuse';
                if (c.includes('compact')) return 'Compacteur';
                if (c.includes('transport')) return 'Transport';
                if (c.includes('charg')) return 'Chargement';
                if (c.includes('trém') || c.includes('trem')) return 'Trémie';
                if (c.includes('convoy')) return 'Convoyeur';
                if (c.includes('traitement')) return 'Traitement';
                if (c.includes('lavage')) return 'Lavage';
                if (c.includes('excav') || c.includes('pelle')) return 'Excavation';
                return cat || 'Autre';
            };
            const libresPoolAjout = libres.filter(c => {
                const cp = parseInt(c.parcelle_index, 10);
                return pIdx === -1 ? cp === -1 : (cp === pIdx || cp === -1);
            });
            let maxChainesAjout = 0;
            if (lot.lotType === 'CHAINE_7' || lot.lotType === 'DECAPAGE' || lot.lotType === 'ROUTE') {
                const modMaillons = lot.lotType === 'CHAINE_7'
                    ? new Array('Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage')
                    : lot.lotType === 'ROUTE'
                        ? new Array('Décapage', 'Niveleuse', 'Compacteur')
                        : new Array('Décapage', 'Excavation', 'Transport');
                maxChainesAjout = Math.min(...modMaillons.map(m => libresPoolAjout.filter(c => normCatLot(c.categorie) === m).length));
            } else if (lot.lotType === 'SONDAGE') {
                maxChainesAjout = libresPoolAjout.filter(c => normCatLot(c.categorie) === 'Forage').length;
            }

            const uniteSplit = (lot.lotType === 'CHAINE_7' || lot.lotType === 'DECAPAGE' || lot.lotType === 'ROUTE') ? 'chaîne(s)' : 'engin(s)';
            const blocAjoutHtml = lot.lotType === 'HOMOGENE'
                ? `<div style="display:flex; align-items:center; gap:6px;">
                       <select id="lot-add-sel-${lot.lotId}" style="flex:1; min-width:0; padding:4px 6px; background:#1c1917; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                           ${optsAjout || '<option value="">Aucun engin compatible libre</option>'}
                       </select>
                       <button class="ui mini green button" style="margin:0;" onclick="modifierLotVip('${lot.lotId}', 'ADD')" ${!optsAjout ? 'disabled' : ''}>➕ Ajouter</button>
                   </div>`
                : `<div style="display:flex; align-items:center; gap:6px;">
                       <input type="number" id="lot-add-chains-${lot.lotId}" min="1" max="${Math.max(1, maxChainesAjout)}" value="${maxChainesAjout > 0 ? Math.min(3, maxChainesAjout) : 1}" style="width:58px; padding:4px 6px; background:#1c1917; color:#34d399; border:1px solid #57534e; border-radius:4px; text-align:center; font-weight:700;" ${maxChainesAjout <= 0 ? 'disabled' : ''}>
                       <span style="color:#a8a29e; font-size:0.82em;">${uniteSplit} (max ${maxChainesAjout})</span>
                       <button class="ui mini green button" style="margin:0;" onclick="modifierLotVip('${lot.lotId}', 'ADD_CHAINS')" ${maxChainesAjout <= 0 ? 'disabled' : ''}>➕ Ajouter</button>
                   </div>`;

            const nbMembresLot = lot.membres.length;
            let titreLotAffiche = lot.lotNom;
            if (lot.lotType === 'CHAINE_7') {
                const nbCh = Math.floor(nbMembresLot / 7);
                const estNomAuto = /^Chaîne Extraction 7\/7/i.test(lot.lotNom);
                titreLotAffiche = estNomAuto
                    ? `${nbCh}× Chaîne${nbCh > 1 ? 's' : ''} complète${nbCh > 1 ? 's' : ''} 7/7 (${nbMembresLot} engins)`
                    : `${lot.lotNom} — ${nbCh}× Chaîne${nbCh > 1 ? 's' : ''} 7/7 (${nbMembresLot} engins)`;
            } else if (lot.lotType === 'DECAPAGE') {
                const nbEq = Math.floor(nbMembresLot / 3);
                const estNomAuto = /^Équipe Décapage/i.test(lot.lotNom);
                titreLotAffiche = estNomAuto
                    ? `${nbEq}× Équipe${nbEq > 1 ? 's' : ''} Décapage 3/3 (${nbMembresLot} engins)`
                    : `${lot.lotNom} — ${nbEq}× Équipe${nbEq > 1 ? 's' : ''} 3/3 (${nbMembresLot} engins)`;
            }

            let btnRehabLotHtml = '';
            if (lot.lotType === 'DECAPAGE' && pIdx >= 0 && parcObj && parcObj.estSondee && parcObj.estOuverte && (parseFloat(parcObj.reserveReelle ?? parcObj.reserveMinerai) || 0) <= 0 && !parcObj.enCoursRehab && !parcObj.enRehabilitation) {
                const profLot = parseInt(parcObj.profondeurMetres, 10) || 20;
                const cfgObjLot = (typeof CONFIG !== 'undefined' && CONFIG) ? CONFIG : {};
                const etatObjLot = (typeof etat !== 'undefined' && etat) ? etat : {};
                const hasRseLot = Array.isArray(etatObjLot.cadres) && etatObjLot.cadres.includes('RSE');
                const multRehabLot = parseFloat(etatObjLot.multNiveau) || 1;
                const coutBrutLot = Math.round(((parseFloat(cfgObjLot.coutRehabilitationBase) || 3500) + profLot * (parseFloat(cfgObjLot.coutRehabilitationParMetre) || 150)) * multRehabLot);
                const coutRehabLot = hasRseLot ? Math.round(coutBrutLot * 0.75) : coutBrutLot;
                btnRehabLotHtml = `<button type="button" class="ui mini green button" style="margin:0;" onclick="lancerRehabDepuisLotVip(${parcObj.id})">🌱 Réhabiliter (${coutRehabLot.toLocaleString()} €)</button>`;
            }

            let infoDebitLotHtml = '';
            const actifsLot = lot.membres.filter(m => m.statut === 'ACTIF');
            if (lot.lotType === 'CHAINE_7' || lot.lotType === 'DECAPAGE') {
                const modDebit = lot.lotType === 'CHAINE_7'
                    ? new Array('Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage')
                    : new Array('Décapage', 'Excavation', 'Transport');
                const regParEtape = new Map();
                const maxParEtape = new Map();
                for (const m of modDebit) {
                    regParEtape.set(m, 0);
                    maxParEtape.set(m, 0);
                }
                for (const m of actifsLot) {
                    const et = normCatLot(m.categorie);
                    if (!maxParEtape.has(et)) continue;
                    const vMax = parseFloat(m.vitesse_max_th) || 0;
                    const vReg = Math.min(vMax, parseFloat(m.vitesse_reglee_th) || vMax);
                    regParEtape.set(et, (regParEtape.get(et) || 0) + vReg);
                    maxParEtape.set(et, (maxParEtape.get(et) || 0) + vMax);
                }
                const debitActuelLot = Math.round(Math.min(...Array.from(regParEtape.values())));
                const debitMaxLot = Math.round(Math.min(...Array.from(maxParEtape.values())));
                const colDebit = debitActuelLot > 0 ? '#34d399' : '#f87171';
                infoDebitLotHtml = ` • <strong style="color:${colDebit};">⚡ ${debitActuelLot.toLocaleString()} t/h</strong> <span style="color:#38bdf8;">(max ${debitMaxLot.toLocaleString()} t/h)</span>`;
            } else if (lot.lotType === 'SONDAGE') {
                const cfgLotFor = (typeof CONFIG !== 'undefined' && CONFIG) ? CONFIG : {};
                const nivLotFor = (typeof etat !== 'undefined' && etat.niveau) ? Math.min(10, Math.max(1, parseInt(etat.niveau, 10) || 1)) : 1;
                const palLotFor = (nivLotFor - 1) * (parseFloat(cfgLotFor.profondeurParNiveauMetres) || 100);
                const maxFP = (parseFloat(cfgLotFor.profondeurMaxForagePetit) || 20) + palLotFor;
                const maxFM = (parseFloat(cfgLotFor.profondeurMaxForageMoyen) || 40) + palLotFor;
                const maxFG = Math.min(1000, (parseFloat(cfgLotFor.profondeurMaxForageGeant) || 60) + palLotFor);
                const profMaxLot = actifsLot.reduce((mx, m) => {
                    const g = (m.gabarit || 'Petit').toLowerCase();
                    const cap = g.includes('g') ? maxFG : (g === 'moyen' ? maxFM : maxFP);
                    return Math.max(mx, cap);
                }, 0);
                const vitBaseMh = Math.max(0.5, parseFloat(cfgLotFor.vitesseForageMetresHeure) || 5);
                const estVipForLot = Boolean(typeof etat !== 'undefined' && etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());
                const multVipForLot = estVipForLot ? (1 / Math.max(0.2, 1 - (parseFloat(cfgLotFor.vipBonusVitesseForagePct) || 0.20))) : 1;
                const hasGeoForLot = Boolean(typeof etat !== 'undefined' && Array.isArray(etat.cadres) && etat.cadres.includes('GEOLOGUE'));
                const multGeoForLot = hasGeoForLot ? (1 / 0.7) : 1;
                const puissLotFor = actifsLot.reduce((acc, m) => {
                    const vMax = Math.max(1, parseFloat(m.vitesse_max_th) || 1);
                    const vReg = Math.min(vMax, parseFloat(m.vitesse_reglee_th) || vMax);
                    return acc + Math.max(0.2, vReg / vMax);
                }, 0);
                const vitesseForageMh = +(vitBaseMh * puissLotFor * multVipForLot * multGeoForLot).toFixed(1);
                const colForMh = vitesseForageMh > 0 ? '#34d399' : '#f87171';
                infoDebitLotHtml = ` • <strong style="color:#38bdf8;">🛢️ ${profMaxLot} m</strong> • <strong style="color:${colForMh};">⏱️ ${vitesseForageMh.toLocaleString()} m/h</strong>`;
            } else {
                const vitHomReg = Math.round(actifsLot.reduce((s, m) => s + (parseFloat(m.vitesse_reglee_th) || parseFloat(m.vitesse_max_th) || 0), 0));
                const vitHomMax = Math.round(actifsLot.reduce((s, m) => s + (parseFloat(m.vitesse_max_th) || 0), 0));
                infoDebitLotHtml = ` • <strong style="color:#34d399;">⚡ ${vitHomReg.toLocaleString()} t/h</strong> <span style="color:#38bdf8;">(max ${vitHomMax.toLocaleString()} t/h)</span>`;
            }

            const badgeAlertesLot = badgeArretMotif +
                (nbPannesLot > 0 ? ` <span class="ui red mini label">🚨 ${nbPannesLot} panne(s)</span>` : '') +
                (nbRepLot > 0 ? ` <span class="ui orange mini label">🔧 ${nbRepLot} en atelier</span>` : '');
            window._vipLotsOpenState = window._vipLotsOpenState || new Set();
            const estDeplie = window._vipLotsOpenState.has(String(lot.lotId));

            return `
                <div class="ui inverted segment" style="border:1px solid #78350f; margin-bottom:12px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; ${estDeplie ? 'margin-bottom:10px; border-bottom:1px solid #44403c; padding-bottom:8px;' : ''}">
                        <div style="display:flex; align-items:center; flex-wrap:wrap; gap:6px;">
                            <button type="button" class="ui mini basic yellow button" style="margin:0; padding:4px 8px;" onclick="toggleDetailsLotVip('${lot.lotId}')">
                                ${estDeplie ? '▲ Replier' : `▼ Détails (${nbMembresLot})`}
                            </button>
                            <span class="ui ${badge.color} mini label">${badge.label}</span>
                            <strong style="color:#fbbf24; font-size:1.05em;">${titreLotAffiche}</strong>
                            <button type="button" class="ui mini basic grey button" style="margin:0; padding:3px 7px;" title="Renommer ce lot" onclick="renommerLotVip('${lot.lotId}', '${String(lot.lotNom).replace(/'/g, "\\'")}')">✏️</button>${badgeAlertesLot}
                            <span style="color:#a8a29e; font-size:0.86em;">(${lieuActuel} • Usure max ${usureMax}%${infoDebitLotHtml})</span>
                        </div>
                        <div style="display:flex; align-items:center; flex-wrap:wrap; gap:6px;">
                            ${btnRehabLotHtml}
                            <select id="lot-dest-${lot.lotId}" style="padding:4px 8px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">${optsDest}</select>
                            <button class="ui mini yellow button" style="margin:0;" onclick="actionLotVip('${lot.lotId}', 'MOVE', document.getElementById('lot-dest-${lot.lotId}').value)" ${lot.membres.every(m => m.statut !== 'ACTIF') ? 'disabled' : ''}>🚀 Déplacer le lot</button>
                            ${nbPannesLot > 0 ? `<button class="ui mini red button" style="margin:0;" onclick="actionLotVip('${lot.lotId}', 'FIX_BREAKDOWN')">🚨 Réparer pannes (${nbPannesLot})</button>` : ''}
                            ${lot.lotType !== 'SONDAGE' ? `<button class="ui mini green button" style="margin:0;" onclick="actionLotVip('${lot.lotId}', 'SYNC_SPEED')">⚡ Synchro t/h</button>` : ''}
                            <button class="ui mini blue button" style="margin:0;" onclick="actionLotVip('${lot.lotId}', 'REPAIR')" ${usureMax <= 0 ? 'disabled' : ''}>🔧 Réviser tout</button>
                            <button class="ui mini red button" style="margin:0;" onclick="dissoudreLotVip('${lot.lotId}', '${String(lot.lotNom).replace(/'/g, "\\'")}')">💥 Dissoudre</button>
                        </div>
                    </div>

                    <div id="lot-body-${lot.lotId}" style="display:${estDeplie ? 'block' : 'none'};">
                        <div style="margin-bottom:10px;">${listeDetails}</div>

                        <div style="display:flex; flex-direction:column; gap:8px; background:#141210; padding:8px 10px; border-radius:6px; border:1px solid #292524;">
                            <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;">
                                <div style="display:flex; align-items:center; gap:6px;">
                                    ${blocAjoutHtml}
                                </div>

                                <div style="display:flex; align-items:center; justify-content:center; flex-wrap:wrap; gap:6px; flex:1; min-width:260px;">
                                    ${membresPourSelect.length > 0 ? `
                                        <select id="lot-rem-sel-${lot.lotId}" onchange="selectionnerEnginDansLot('${lot.lotId}', this.value)" style="max-width:260px; min-width:150px; padding:4px 6px; background:#1c1917; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                                            ${optsRetirer}
                                        </select>
                                        <button type="button" class="ui mini orange button" style="margin:0;" title="Retirer les engins cochés ou l'engin sélectionné" onclick="modifierLotVip('${lot.lotId}', 'REMOVE')">➖ Enlever</button>
                                        ${(nbPannesLot + nbRepLot) > 0 ? `<button type="button" class="ui mini teal button" style="margin:0;" title="Sortir l'engin sélectionné (panne/atelier) et le remplacer par un engin libre équivalent" onclick="modifierLotVip('${lot.lotId}', 'REPLACE_DEFECTIVE')">🔄 Remplacer</button>` : ''}
                                    ` : ''}
                                </div>

                                <div style="display:flex; align-items:center; justify-content:flex-end; gap:6px; margin-left:auto;">
                                    <input type="number" id="lot-split-qty-${lot.lotId}" min="1" max="${Math.max(1, lot.membres.length - 1)}" value="1" style="width:58px; padding:4px 6px; background:#1c1917; color:#fbbf24; border:1px solid #57534e; border-radius:4px; text-align:center; font-weight:700;">
                                    <span style="color:#a8a29e; font-size:0.82em;">${uniteSplit}</span>
                                    <button type="button" class="ui mini purple button" style="margin:0;" onclick="modifierLotVip('${lot.lotId}', 'SPLIT')" ${lot.membres.length < 2 ? 'disabled' : ''}>✂️ Diviser</button>
                                </div>
                            </div>

                            ${lot.lotType !== 'HOMOGENE' ? `
                            <div style="display:flex; flex-wrap:wrap; align-items:center; gap:6px; padding-top:6px; border-top:1px dashed #292524;">
                                <span style="color:#a8a29e; font-size:0.82em; font-weight:700;">➕ Ajouter engin(s) libre(s) (Ctrl+clic pour plusieurs) :</span>
                                <select id="lot-add-sel-${lot.lotId}" multiple size="2" style="flex:1; min-width:220px; padding:3px 6px; background:#1c1917; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                                    ${optsAjout || '<option value="">Aucun engin libre au dépôt ou sur ce secteur</option>'}
                                </select>
                                <button type="button" class="ui mini green button" style="margin:0;" onclick="modifierLotVip('${lot.lotId}', 'ADD')" ${!optsAjout ? 'disabled' : ''}>➕ Ajouter sélection</button>
                            </div>` : ''}
                        </div>
                    </div>
                </div>
            `;
        }).join('');

    container.innerHTML = `
        <div class="ui inverted segment" style="border:1px solid #b45309; margin-bottom:18px;">
            <h4 style="color:#fbbf24; margin-bottom:12px;">👑 Assembler un Lot ou une Chaîne Clé en Main (1 Clic)</h4>
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(190px, 1fr)); gap:10px; align-items:end;">
                <div>
                    <label style="display:block; font-size:0.82em; color:#a8a29e; margin-bottom:4px;">Type d'équipe / lot</label>
                    <select id="vip-lot-create-type" onchange="basculerFormCreationLotVip()" style="width:100%; padding:7px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                        <option value="CHAINE_7">⚙️ Chaîne Extraction 7/7 Complète</option>
                        <option value="ROUTE">🛣️ Équipe Route &amp; Piste (3 engins : Bulldozer + Niveleuse + Compacteur)</option>
                        <option value="DECAPAGE">🚜 Équipe Décapage &amp; Réhabilitation (3 engins)</option>
                        <option value="SONDAGE">🧭 Équipe Sondage (Carottage)</option>
                        <option value="HOMOGENE">📦 Lot Homogène (Même modèle &amp; même % usure)</option>
                    </select>
                </div>

                <div>
                    <label style="display:block; font-size:0.82em; color:#a8a29e; margin-bottom:4px;">Emplacement source</label>
                    <select id="vip-lot-create-sector" onchange="majMaxQuantiteLotVip()" style="width:100%; padding:7px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                        ${optsSecteurs}
                    </select>
                </div>

                <div id="vip-lot-create-gab-wrap">
                    <label style="display:block; font-size:0.82em; color:#a8a29e; margin-bottom:4px;">Gabarit (optionnel)</label>
                    <select id="vip-lot-create-gab" onchange="majMaxQuantiteLotVip()" style="width:100%; padding:7px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                        <option value="">Tous gabarits</option>
                        <option value="Petit">Petit</option>
                        <option value="Moyen">Moyen</option>
                        <option value="Géant">Géant</option>
                    </select>
                </div>

                <div id="vip-lot-create-model-wrap" style="display:none;">
                    <label style="display:block; font-size:0.82em; color:#a8a29e; margin-bottom:4px;">Modèle homogène dispo</label>
                    <select id="vip-lot-create-model" onchange="majMaxQuantiteLotVip()" style="width:100%; padding:7px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                        ${optsModelesHomogenes || '<option value="">Aucun doublon même usure</option>'}
                    </select>
                </div>

                <div>
                    <label id="vip-lot-create-qty-label" style="display:block; font-size:0.82em; color:#a8a29e; margin-bottom:4px;">Quantité (chaînes ou engins)</label>
                    <input type="number" id="vip-lot-create-qty" min="1" max="50" value="1" style="width:100%; padding:7px; background:#141210; color:#fbbf24; border:1px solid #57534e; border-radius:4px; font-weight:800; text-align:center;">
                </div>

                <div>
                    <label style="display:block; font-size:0.82em; color:#a8a29e; margin-bottom:4px;">Nom personnalisé (optionnel)</label>
                    <input type="text" id="vip-lot-create-name" maxlength="80" placeholder="Ex: Équipe Nord..." style="width:100%; padding:7px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                </div>

                <div>
                    <button type="button" class="ui fluid green button" style="margin:0;" onclick="creerLotVipAuto()">➕ Créer le lot</button>
                </div>
            </div>
        </div>

        <h4 style="color:#fbbf24; margin-bottom:10px;">📦 Mes Lots &amp; Chaînes Actifs (${lotsMap.size})</h4>
        ${barreSousMenusLotsHtml}
        ${cartesLotsHtml}
    `;
    majMaxQuantiteLotVip();
}

function changerSousMenuLotsVip(subTabId) {
    window._vipLotsSubTab = subTabId;
    rendreMesLotsVip();
}

function toggleDetailsLotVip(lotId) {
    window._vipLotsOpenState = window._vipLotsOpenState || new Set();
    const key = String(lotId);
    if (window._vipLotsOpenState.has(key)) window._vipLotsOpenState.delete(key);
    else window._vipLotsOpenState.add(key);
    rendreMesLotsVip();
}

function toggleCategorieLotVip(lotId, catNom) {
    window._vipLotCatOpenState = window._vipLotCatOpenState || new Set();
    const key = `${lotId}:${catNom}`;
    if (window._vipLotCatOpenState.has(key)) window._vipLotCatOpenState.delete(key);
    else window._vipLotCatOpenState.add(key);
    rendreMesLotsVip();
}

function selectionnerEnginDansLot(lotId, fleetId) {
    const sel = document.getElementById(`lot-rem-sel-${lotId}`);
    if (sel) sel.value = String(fleetId);
    document.querySelectorAll(`.lot-member-badge-${CSS.escape(String(lotId))}`).forEach(el => {
        el.style.outline = String(el.getAttribute('data-mid')) === String(fleetId) ? '2px solid #fbbf24' : 'none';
    });
}

function majMaxQuantiteLotVip() {
    if (!eqData) return;

    const type = document.getElementById('vip-lot-create-type')?.value || 'CHAINE_7';
    const pSrc = parseInt(document.getElementById('vip-lot-create-sector')?.value ?? '-1', 10);
    const gab = document.getElementById('vip-lot-create-gab')?.value || '';
    const qtyInput = document.getElementById('vip-lot-create-qty');
    const qtyLabel = document.getElementById('vip-lot-create-qty-label');
    if (!qtyInput) return;

    const flotte = Array.isArray(eqData.myFleet) ? eqData.myFleet : new Array();
    const libres = flotte.filter(f => f.statut === 'ACTIF' && !f.lot_id && parseInt(f.parcelle_index, 10) === pSrc);
    const normCat = (cat) => {
        const c = (cat || '').toLowerCase();
        if (c.includes('forag')) return 'Forage';
        if (c.includes('décap') || c.includes('decap')) return 'Décapage';
        if (c.includes('niveleus')) return 'Niveleuse';
        if (c.includes('compact')) return 'Compacteur';
        if (c.includes('transport')) return 'Transport';
        if (c.includes('charg')) return 'Chargement';
        if (c.includes('trém') || c.includes('trem')) return 'Trémie';
        if (c.includes('convoy')) return 'Convoyeur';
        if (c.includes('traitement')) return 'Traitement';
        if (c.includes('lavage')) return 'Lavage';
        if (c.includes('excav') || c.includes('pelle')) return 'Excavation';
        return cat || 'Autre';
    };

    let maxDispo = 0;
    if (type === 'HOMOGENE') {
        const modSel = document.getElementById('vip-lot-create-model');
        const catId = parseInt(modSel?.value, 10) || 0;
        const optSel = modSel?.options.item(modSel.selectedIndex);
        const parcMod = optSel && optSel.getAttribute('data-parc') !== null ? parseInt(optSel.getAttribute('data-parc'), 10) : pSrc;
        const candidats = flotte.filter(f => f.statut === 'ACTIF' && !f.lot_id && parseInt(f.parcelle_index, 10) === parcMod && parseInt(f.catalog_id, 10) === catId);
        const parUsure = new Map();
        for (const c of candidats) {
            const u = Math.round(parseFloat(c.usure_actuelle) || 0);
            parUsure.set(u, (parUsure.get(u) || 0) + 1);
        }
        maxDispo = parUsure.size > 0 ? Math.max(...parUsure.values()) : 0;
    } else if (type === 'SONDAGE') {
        maxDispo = libres.filter(f => normCat(f.categorie) === 'Forage' && (!gab || (f.gabarit || 'Moyen') === gab)).length;
    } else {
        const maillons = type === 'ROUTE'
            ? new Array('Décapage', 'Niveleuse', 'Compacteur')
            : type === 'DECAPAGE'
                ? new Array('Décapage', 'Excavation', 'Transport')
                : new Array('Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage');
        const comptes = maillons.map(m =>
            libres.filter(f => normCat(f.categorie) === m && (!gab || (f.gabarit || 'Moyen') === gab)).length
        );
        maxDispo = comptes.length > 0 ? Math.min(...comptes) : 0;
    }

    const plafond = Math.max(0, maxDispo);
    qtyInput.max = String(Math.max(1, plafond));
    qtyInput.value = String(plafond > 0 ? plafond : 1);
    if (qtyLabel) {
        qtyLabel.innerHTML = plafond > 0
            ? `Quantité (<strong style="color:#34d399;">max ${plafond} dispo</strong>)`
            : `Quantité (<span style="color:#f87171;">0 dispo</span>)`;
    }
}

function basculerFormCreationLotVip() {
    const type = document.getElementById('vip-lot-create-type')?.value || 'CHAINE_7';
    const gabWrap = document.getElementById('vip-lot-create-gab-wrap');
    const modWrap = document.getElementById('vip-lot-create-model-wrap');
    if (gabWrap) gabWrap.style.display = type === 'HOMOGENE' ? 'none' : 'block';
    if (modWrap) modWrap.style.display = type === 'HOMOGENE' ? 'block' : 'none';
    majMaxQuantiteLotVip();
}

async function creerLotVipAuto() {
    const lotType = document.getElementById('vip-lot-create-type')?.value || 'CHAINE_7';
    let parcelleSource = parseInt(document.getElementById('vip-lot-create-sector')?.value ?? '-1', 10);
    const gabaritFiltre = document.getElementById('vip-lot-create-gab')?.value || '';
    const quantiteLots = parseInt(document.getElementById('vip-lot-create-qty')?.value, 10) || 1;
    const lotNom = document.getElementById('vip-lot-create-name')?.value || '';
    let catalogId = null;

    if (lotType === 'HOMOGENE') {
        const modSel = document.getElementById('vip-lot-create-model');
        catalogId = parseInt(modSel?.value, 10) || null;
        const optSel = modSel?.options[modSel.selectedIndex];
        if (optSel && optSel.getAttribute('data-parc') !== null) {
            parcelleSource = parseInt(optSel.getAttribute('data-parc'), 10);
        }
    }

    const res = await fetch('/api/equipment/vip-lots/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lotType, lotNom, parcelleSource, quantiteLots, catalogId, gabaritFiltre })
    });
    const data = await res.json();
    notifierEq(data);
    await chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') await chargerEtatJeu();
}

async function actionLotVip(lotId, action, parcelleIndex = null) {
    const res = await fetch('/api/equipment/vip-lots/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lotId, action, parcelleIndex })
    });
    const data = await res.json();
    notifierEq(data);
    await chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') await chargerEtatJeu();
}

async function retirerEnginUniqueLotVip(lotId, fleetId) {
    const res = await fetch('/api/equipment/vip-lots/modify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lotId, action: 'REMOVE', fleetIds: Array.of(parseInt(fleetId, 10)) })
    });
    const data = await res.json();
    notifierEq(data);
    await chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') await chargerEtatJeu();
}

async function remplacerEnginUniqueLotVip(lotId, fleetId) {
    const res = await fetch('/api/equipment/vip-lots/modify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lotId, action: 'REPLACE_DEFECTIVE', fleetIds: Array.of(parseInt(fleetId, 10)) })
    });
    const data = await res.json();
    notifierEq(data);
    await chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') await chargerEtatJeu();
}

async function modifierLotVip(lotId, action) {
    let payload = { lotId, action };
    if (action === 'ADD') {
        const selAdd = document.getElementById(`lot-add-sel-${lotId}`);
        const idsMulti = selAdd
            ? Array.from(selAdd.selectedOptions).map(o => parseInt(o.value, 10)).filter(id => !isNaN(id) && id > 0)
            : new Array();
        if (idsMulti.length === 0) return;
        payload.fleetIds = idsMulti;
    } else if (action === 'ADD_CHAINS') {
        const elChains = document.getElementById(`lot-add-chains-${lotId}`);
        payload.chainCount = elChains ? (parseInt(elChains.value, 10) || 1) : 1;
    } else if (action === 'REMOVE') {
        const coches = Array.from(document.querySelectorAll(`.lot-rem-chk-${CSS.escape(String(lotId))}:checked`))
            .map(chk => parseInt(chk.value, 10))
            .filter(id => !isNaN(id) && id > 0);
        if (coches.length > 0) {
            payload.fleetIds = coches;
        } else {
            const idRem = parseInt(document.getElementById(`lot-rem-sel-${lotId}`)?.value, 10);
            if (!idRem) return;
            payload.fleetIds = Array.of(idRem);
        }
    } else if (action === 'REPLACE_DEFECTIVE') {
        const flotteLot = (Array.isArray(eqData?.myFleet) ? eqData.myFleet : []).filter(m => String(m.lot_id) === String(lotId));
        const cochesDef = Array.from(document.querySelectorAll(`.lot-rem-chk-${CSS.escape(String(lotId))}:checked`))
            .map(chk => parseInt(chk.value, 10))
            .filter(id => {
                const eng = flotteLot.find(m => Number(m.id) === id);
                return eng && eng.statut !== 'ACTIF';
            });
        const idSel = parseInt(document.getElementById(`lot-rem-sel-${lotId}`)?.value, 10);
        const engSel = flotteLot.find(m => Number(m.id) === idSel);
        const cibleDef = cochesDef.at(0)
            || (engSel && engSel.statut !== 'ACTIF' ? idSel : null)
            || flotteLot.find(m => m.statut === 'EN_PANNE')?.id
            || flotteLot.find(m => m.statut === 'EN_REPARATION')?.id;
        if (!cibleDef) return;
        payload.fleetIds = Array.of(parseInt(cibleDef, 10));
    } else if (action === 'SPLIT') {
        payload.splitCount = parseInt(document.getElementById(`lot-split-qty-${lotId}`)?.value, 10) || 1;
    }

    const res = await fetch('/api/equipment/vip-lots/modify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });
    const data = await res.json();
    notifierEq(data);
    await chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') await chargerEtatJeu();
}

async function renommerLotVip(lotId, nomActuel) {
    const nouveauNom = prompt('Nouveau nom pour ce lot / cette équipe VIP (80 caractères max) :', nomActuel || '');
    if (!nouveauNom || !nouveauNom.trim() || nouveauNom.trim() === nomActuel) return;
    const res = await fetch('/api/equipment/vip-lots/modify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lotId, action: 'RENAME', nouveauNom: nouveauNom.trim() })
    });
    const data = await res.json();
    notifierEq(data);
    await chargerModuleMateriel();
    if (typeof chargerEtatJeu === 'function') await chargerEtatJeu();
}

async function lancerRehabDepuisLotVip(parcelleId) {
    if (typeof actionMine === 'function') {
        await actionMine('rehabiliter', parcelleId);
        await chargerModuleMateriel();
    }
}

async function dissoudreLotVip(lotId, lotNom) {
    if (!confirm(`💥 Dissoudre le lot "${lotNom}" ?\n\nTous ses engins resteront à leur emplacement actuel et redeviendront gérables individuellement.`)) return;
    await modifierLotVip(lotId, 'DISSOLVE');
}



