let CONFIG = {};
let etat = {};
let market = {};
let parcelles = [];

// FORMATAGE UNIVERSEL AUTOMATIQUE DE TOUS LES NOMBRES (fr-FR : espaces milliers + virgule décimale)
function fmtNum(valeur, unite = '', decimales = null) {
    const num = Number(valeur);
    if (!isFinite(num)) return `0${unite ? ' ' + unite : ''}`;
    const opts = decimales === null
        ? { maximumFractionDigits: 2 }
        : { minimumFractionDigits: decimales, maximumFractionDigits: decimales };
    return `${num.toLocaleString('fr-FR', opts)}${unite ? ' ' + unite : ''}`;
}

(() => {
    const origToLocaleString = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = function (locales, options) {
        return origToLocaleString.call(this, locales || 'fr-FR', options);
    };
})();

// ÉCHELLE UNIVERSELLE DES GRANDS NOMBRES (k, M, Md, Bn, Bd, Tr, Qa, Qi)
function formaterNombreCompact(valeur, unite = '', decimales = 2) {
    const num = Number(valeur);
    if (!isFinite(num)) return `0${unite ? ' ' + unite : ''}`;
    const abs = Math.abs(num);
    const suffixeUnite = unite ? ` ${unite}` : '';

    if (abs < 100000) {
        const arrondi = decimales === 0 ? Math.round(num) : +num.toFixed(decimales);
        return `${arrondi.toLocaleString('fr-FR')}${suffixeUnite}`;
    }

    const paliers = [
        { seuil: 1e18, suffixe: 'Qi' },
        { seuil: 1e15, suffixe: 'Qa' },
        { seuil: 1e12, suffixe: 'Bn' },
        { seuil: 1e9, suffixe: 'Md' },
        { seuil: 1e6, suffixe: 'M' },
        { seuil: 1e3, suffixe: 'k' }
    ];

    for (const p of paliers) {
        if (abs >= p.seuil) {
            const valReduite = (num / p.seuil).toLocaleString('fr-FR', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
            });
            return `${valReduite} ${p.suffixe}${unite || ''}`;
        }
    }
    return `${Math.round(num).toLocaleString('fr-FR')}${suffixeUnite}`;
}

function htmlNombreCompact(valeur, unite = '', decimales = 0) {
    const num = Number(valeur) || 0;
    const exact = `${(decimales === 0 ? Math.round(num) : +num.toFixed(decimales)).toLocaleString('fr-FR')}${unite ? ' ' + unite : ''}`;
    const compact = formaterNombreCompact(num, unite, decimales);
    if (compact === exact) return exact;
    return `<span title="Valeur exacte : ${exact}" style="cursor:help; border-bottom:1px dotted rgba(251,191,36,0.45);">${compact}</span>`;
}

// 1. GRAPHIQUE MAISON 100 % NATIF (OR, CARBURANT & EAU)

function dessinerGraphiqueCours(historique, canvasId = 'chartCoursOr', couleur = '#fbbf24') {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !historique || historique.length === 0) return;

    const ctx = canvas.getContext('2d');
    const w = canvas.width = Math.max(300, canvas.parentElement.clientWidth - 28);
    const h = canvas.height = 185;
    ctx.clearRect(0, 0, w, h);

    const vals = historique.map(p => parseFloat(p.cours));
    const padL = 52;
    const padR = 56;
    const padT = 18;
    const padB = 24;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const min = Math.min(...vals) * 0.98;
    const max = Math.max(...vals) * 1.02 || 1;
    const range = max - min || 1;

    ctx.font = '11px sans-serif';
    for (let i = 0; i <= 4; i++) {
        const y = padT + (i / 4) * plotH;
        const val = max - (i / 4) * range;
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(120, 113, 108, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = '#a8a29e';
        ctx.fillText(val.toFixed(2) + ' €', 6, y + 4);
    }

    const stepX = vals.length > 1 ? plotW / (vals.length - 1) : plotW / 2;
    const pts = vals.map((v, i) => ({
        x: padL + (vals.length > 1 ? i * stepX : plotW / 2),
        y: padT + (1 - (v - min) / range) * plotH
    }));

    if (pts.length > 1) {
        const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
        grad.addColorStop(0, couleur + '44');
        grad.addColorStop(1, couleur + '03');
        ctx.beginPath();
        ctx.moveTo(pts.at(0).x, padT + plotH);
        pts.forEach(p => ctx.lineTo(p.x, p.y));
        ctx.lineTo(pts.at(-1).x, padT + plotH);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
    }

    ctx.beginPath();
    pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
    ctx.strokeStyle = couleur;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.stroke();

    const heuresCycle = Math.max(1, parseInt(CONFIG.cycleMarcheHeures, 10) || 4);
    const finCycleMs = (market.clients && market.clients.length > 0 && market.clients.at(0).expires_at)
        ? new Date(market.clients.at(0).expires_at).getTime()
        : (Math.ceil(Date.now() / (heuresCycle * 3600000)) * heuresCycle * 3600000);
    const dernierTickMs = finCycleMs - (heuresCycle * 3600000);

    const pasLabel = w < 650 ? 2 : 1;
    pts.forEach((p, i) => {
        const isLast = i === pts.length - 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, isLast ? 4.5 : 3, 0, Math.PI * 2);
        ctx.fillStyle = isLast ? '#ffffff' : couleur;
        ctx.fill();
        if (isLast) {
            ctx.strokeStyle = couleur;
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.fillStyle = couleur;
            ctx.font = 'bold 11px sans-serif';
            const suffixeTaux = (canvasId === 'chartCoursPromoteur' && market.tauxPromoteur)
                ? ` (${Math.round(parseFloat(market.tauxPromoteur) * 100)}%)`
                : '';
            ctx.fillText(vals.at(i).toFixed(2) + '€' + suffixeTaux, p.x - (suffixeTaux ? 26 : -8), p.y - (suffixeTaux ? 8 : -4));
            ctx.font = '11px sans-serif';
        }
        if (i % pasLabel === 0 || isLast) {
            const pointMs = dernierTickMs - ((pts.length - 1 - i) * heuresCycle * 3600000);
            const heureAxe = new Date(pointMs).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
            ctx.fillStyle = '#a8a29e';
            ctx.fillText(heureAxe, p.x - 14, h - 6);
        }
    });
}

function afficherToast(msg, isError = false) {
    const box = document.getElementById('game-toast');
    if (!box) return;
    box.className = isError ? 'ui red message' : 'ui green message';
    box.style.position = 'fixed';
    box.style.top = '16px';
    box.style.left = '16px';
    box.style.transform = 'none';
    box.style.bottom = 'auto';
    box.style.right = 'auto';
    box.style.margin = '0';
    box.style.zIndex = '10000';
    box.style.maxWidth = '420px';
    box.style.width = 'auto';
    box.style.textAlign = 'left';
    box.style.pointerEvents = 'none';
    box.style.backgroundColor = isError ? 'rgba(153, 27, 27, 0.95)' : 'rgba(6, 95, 70, 0.95)';
    box.style.borderRadius = '8px';
    box.style.padding = '12px 18px';
    box.style.fontWeight = '700';
    box.style.boxShadow = '0 8px 24px rgba(0,0,0,0.8)';
    box.innerText = msg;
    box.style.display = 'block';
    clearTimeout(window._toastTimer);
    window._toastTimer = setTimeout(() => { box.style.display = 'none'; }, 4500);
}

// 2. CHARGEMENT COMPLET DEPUIS LE SERVEUR
async function chargerEtatJeu() {
    try {
        const res = await fetch('/api/game/state');
        if (res.status === 401) {
            window.location.href = '/index.html';
            return;
        }
        const data = await res.json();
        CONFIG = data.config;
        etat = data.mine;
        etat.fleetAll = data.fleet || [];
        etat.rentalsAll = data.rentals || [];
        market = data.market;
        parcelles = data.mine.parcelles;

        const setTxt = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.innerText = val;
        };

        setTxt('stat-username', data.user.username);
        if (['super_admin', 'admin', 'moderator'].includes(data.user.role)) {
            const btnAdm = document.getElementById('btn-admin-link');
            if (btnAdm) btnAdm.style.display = 'inline-flex';
        }

        setTxt('info-heure-cloture', `${CONFIG.heureClotureJour}h00`);
        setTxt('info-cycle-heures', CONFIG.cycleMarcheHeures);
        setTxt('desc-mineur', `Extrait ${CONFIG.prodMineurTonnes}t/j | Salaire : ${CONFIG.salaireMineurJour} €/j`);
        setTxt('btn-embaucher', `Recruter (${CONFIG.coutMineur} €)`);
        setTxt('desc-foreuse', `Extrait ${CONFIG.prodForeuseTonnes}t/j | Carburant : ${CONFIG.carburantForeuseJour} €/j`);
        setTxt('btn-foreuse', `Acheter (${CONFIG.coutForeuse} €)`);
        setTxt('btn-reparer', `Réviser (${CONFIG.coutRevision} €)`);
        setTxt('btn-prime', `Prime (${CONFIG.coutPrime} €)`);
        const estVipCfg = Boolean(etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());
        const bonusVipConc = parseInt(CONFIG.vipBonusConcessions, 10) || 5;
        const maxActives = parseInt(CONFIG.maxConcessionsActives, 10) || 5;
        const nbOuvertes = parcelles.filter((p, idx) => !p.enCoursRehab && (p.estOuverte || idx === 0 || idx === etat.parcelleActive) && (parseFloat(p.reserveReelle) || 0) > 0).length;
        const pctOuv = Math.round((parseFloat(CONFIG.tauxOuvertureFossePct) || 0.12) * 100);
        const coutMktBase = parseFloat(CONFIG.coutUniteMarketing) || 1500;
        setTxt('btn-marketing', `📢 Régionale +10 pts (${fmtNum(coutMktBase, '€', 0)})`);
        setTxt('btn-marketing-5', `📣 Nationale +50 pts (-5% • ${fmtNum(Math.round(coutMktBase * 5 * 0.95), '€', 0)})`);
        setTxt('btn-marketing-10', `🌍 Internationale +100 pts (-10% • ${fmtNum(Math.round(coutMktBase * 10 * 0.90), '€', 0)})`);
        setTxt('desc-prospection', `Carottage : ${CONFIG.coutCarottage} € | Ouverture fosse (décapage) : ${pctOuv}% de la valeur en or | Concessions ouvertes : ${nbOuvertes} / ${maxActives}${estVipCfg ? ` (👑 +${bonusVipConc} VIP)` : ''}`);
        setTxt('desc-taxe', `Redevance minière : ${Math.round(CONFIG.taxeMiniere * 100)}%`);

        const selectCadence = document.getElementById('cadence');
        if (selectCadence) selectCadence.value = String(etat.cadence);

        const sliderMarge = document.getElementById('negoc-marge');
        if (sliderMarge && CONFIG.margeNegociationMax) {
            const maxPctSlider = Math.round(parseFloat(CONFIG.margeNegociationMax) * 100);
            sliderMarge.min = String(-maxPctSlider);
            sliderMarge.max = String(maxPctSlider);
        }

        if (Array.isArray(parcelles) && parcelles.some(p => p && p.enLocationPdg)) {
            fetch('/api/game/parcel-leases').then(r => r.ok ? r.json() : null).then(dBaux => {
                if (dBaux && Array.isArray(dBaux.mesOffres)) {
                    window._mesOffresBauxCache = dBaux.mesOffres;
                    dessinerCarte();
                }
            }).catch(() => {});
        }

        majAffichage(data.logs);
        if (window._courseModalOpenType) {
            ouvrirModaleCourbeCours(window._courseModalOpenType);
        }

        if (etat.pendingEvent) {

            afficherModaleEvenement(etat.pendingEvent);
        }

        if (typeof chargerModuleHolding === 'function' && !window._holdingSyncEnCours) {
            window._holdingSyncEnCours = true;
            chargerModuleHolding()
                .then(() => { afficherTutoriel(); })
                .finally(() => { window._holdingSyncEnCours = false; });
        }
    } catch (err) {
        console.error('Erreur chargement jeu :', err);
    }
}

function majAffichage(logs = null) {
    if (logs) etat.logs = logs;
    const pActive = parcelles.at(etat.parcelleActive) || parcelles.at(0);
    document.getElementById('stat-jour').innerText = etat.jour;
    const nivActuel = Math.max(1, parseInt(etat.niveau) || 1);
    const rangEnt = nivActuel > 10 ? (nivActuel - 10) : 0;
    const prestigePts = parseInt(etat.prestigePoints) || 0;
    const multNiv = 1;
    const bonusPrestigePct = +(prestigePts * (parseFloat(CONFIG.bonusOrParPointPrestigePct) || 0.002) * 100).toFixed(1);
    const elStatNiv = document.getElementById('stat-niveau');
    if (elStatNiv) {
        elStatNiv.innerText = rangEnt > 0
            ? `Niv. 10 • Ent. ${rangEnt} • ${prestigePts} pts`
            : `Niv. ${nivActuel}/10 • ${prestigePts} pts`;
    }
    const elNavTokens = document.getElementById('nav-vip-tokens');
    if (elNavTokens) elNavTokens.innerText = formaterNombreCompact(parseInt(etat.vipTokens, 10) || 0, '', 0);
    majBadgeVipHeader();
    const elStatArg = document.getElementById('stat-argent');
    if (elStatArg) elStatArg.innerHTML = htmlNombreCompact(etat.argent, '€', 0);

    const elStatStock = document.getElementById('stat-stock');
    if (elStatStock) elStatStock.innerHTML = htmlNombreCompact(etat.stockOr, 'g', 0);
    document.getElementById('stat-cours').innerText = market.coursOr.toFixed(2) + ' €/g';
    const coursCarb = parseFloat(market.coursCarburant) || parseFloat(CONFIG.coursCarburantInitial) || 1.85;
    const carbRef = parseFloat(CONFIG.coursCarburantInitial) || 1.85;
    const diffCarbPct = Math.round(((coursCarb - carbRef) / carbRef) * 100);
    const elStatCarb = document.getElementById('stat-carburant');
    if (elStatCarb) elStatCarb.innerText = `${coursCarb.toFixed(2)} €/L`;
    const elBourseCarb = document.getElementById('bourse-carburant-val');
    if (elBourseCarb) elBourseCarb.innerText = `${coursCarb.toFixed(2)} €/L`;
    const elImpactCarb = document.getElementById('bourse-carburant-impact');
    if (elImpactCarb) {
        const signe = diffCarbPct > 0 ? '+' : '';
        const col = diffCarbPct > 0 ? '#f87171' : (diffCarbPct < 0 ? '#34d399' : '#38bdf8');
        elImpactCarb.innerHTML = `Variation vs base (${carbRef.toFixed(2)} €/L) : <strong style="color:${col};">${signe}${diffCarbPct}%</strong> sur la facture carburant.`;
    }

    const coursEau = parseFloat(market.coursEau) || parseFloat(CONFIG.coursEauInitial) || 2.40;
    const eauRef = parseFloat(CONFIG.coursEauInitial) || 2.40;
    const diffEauPct = Math.round(((coursEau - eauRef) / eauRef) * 100);
    const elStatEau = document.getElementById('stat-eau');
    if (elStatEau) elStatEau.innerText = `${coursEau.toFixed(2)} €/m³`;
    const elBourseEau = document.getElementById('bourse-eau-val');
    if (elBourseEau) elBourseEau.innerText = `${coursEau.toFixed(2)} €/m³`;
    const elImpactEau = document.getElementById('bourse-eau-impact');
    if (elImpactEau) {
        const signeE = diffEauPct > 0 ? '+' : '';
        const colE = diffEauPct > 0 ? '#f87171' : (diffEauPct < 0 ? '#34d399' : '#22d3ee');
        const consoT = parseFloat(CONFIG.consoEauParTonneLavage) || 2.5;
        elImpactEau.innerHTML = `Variation vs base (${eauRef.toFixed(2)} €/m³) : <strong style="color:${colE};">${signeE}${diffEauPct}%</strong> (${consoT} m³/t lavée).`;
    }
    document.getElementById('stat-mkt').innerText = Math.round(etat.marketingPoints) + ' pts';

    const cadresKpi = Array.isArray(etat.cadres) ? etat.cadres : [];
    const vipKpiActif = Boolean(etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());
    const turboKpiActif = Boolean(etat.turboActif && etat.turboUntil && new Date(etat.turboUntil).getTime() > Date.now());
    let multOrKpi = 1.0 + (bonusPrestigePct / 100);
    if (cadresKpi.includes('METALLURGISTE')) multOrKpi += 0.10;
    if (cadresKpi.length >= 6) multOrKpi += (parseFloat(CONFIG.bonusTrombinoscopeCompletPct) || 0.15);
    if (vipKpiActif) multOrKpi += (parseFloat(CONFIG.vipBonusOrPct) || 0.10);
    if (turboKpiActif) multOrKpi += (parseFloat(CONFIG.vipBonusTurboPct) || 0.20);

    const conducteursKpi = parseInt(etat.conducteurs) || 0;
    const mecaniciensKpi = parseInt(etat.mecaniciens) || 0;
    const chefsKpi = parseInt(etat.chefsEquipe) || 0;
    const totalOuvKpi = conducteursKpi + mecaniciensKpi;
    const chefsReqKpi = totalOuvKpi > 0 ? Math.ceil(totalOuvKpi / (parseInt(CONFIG.ouvriersParChef) || 8)) : 0;
    const multChefKpi = chefsKpi < chefsReqKpi ? (1 - (parseFloat(CONFIG.malusManqueChefPct) || 0.20)) : 1.0;

    let prodTotaleGh = 0;
    let nbFossesOuvertes = 0;
    const maxFosses = parseInt(CONFIG.maxConcessionsActives, 10) || 5;
    if (Array.isArray(parcelles)) {
        parcelles.forEach((sec, idx) => {
            const estOuv = !sec.enCoursRehab && (sec.estOuverte !== undefined ? sec.estOuverte : (idx === 0 || sec.id === etat.parcelleActive)) && (parseFloat(sec.reserveReelle) || 0) > 0;
            if (estOuv) {
                nbFossesOuvertes += 1;
                const expEauSecMs = sec.permisEauExpireAt ? new Date(sec.permisEauExpireAt).getTime() : 0;
                const permisEauSecOk = (sec.permisEauStatut === 'ACCORDE' && expEauSecMs > Date.now()) || (idx === 0 && !sec.permisEauStatut);
                if (sec.estSondee) {
                    const stSec = calculerStatsSecteur(idx);
                    if (!stSec.estEnRoute && !stSec.estEnDecapage) {
                        const debitSecEffectif = (permisEauSecOk ? stSec.debitChaine : 0) + stSec.debitMineurs;
                        prodTotaleGh += (debitSecEffectif * multChefKpi) * (parseFloat(sec.pureteReelle) || 0) * multOrKpi;
                    }
                }
            }
        });
    }

    const elProdTot = document.getElementById('kpi-prod-totale');
    if (elProdTot) {
        const bonusBadges = [
            vipKpiActif ? `👑+${Math.round((parseFloat(CONFIG.vipBonusOrPct) || 0.10) * 100)}%` : '',
            turboKpiActif ? `⚡+${Math.round((parseFloat(CONFIG.vipBonusTurboPct) || 0.20) * 100)}%` : ''
        ].filter(Boolean).join(' ');
        const prodTotaleStr = prodTotaleGh >= 10000
            ? `${(prodTotaleGh / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg/h`
            : `${prodTotaleGh.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} g/h`;
        elProdTot.innerHTML = bonusBadges
            ? `<div title="${Math.round(prodTotaleGh).toLocaleString('fr-FR')} g/h">${prodTotaleStr}</div><div style="color:#fbbf24; font-size:0.65em; margin-top:2px;">(${bonusBadges})</div>`
            : `<span title="${Math.round(prodTotaleGh).toLocaleString('fr-FR')} g/h">${prodTotaleStr}</span>`;
    }
    const elConc = document.getElementById('kpi-concessions');
    if (elConc) elConc.innerText = `${nbFossesOuvertes} / ${maxFosses}`;
    document.getElementById('kpi-engins').innerText = (parseInt(etat.foreuses, 10) || 0).toLocaleString('fr-FR');
    document.getElementById('kpi-moral').innerText = Math.round(etat.moral) + '%';
    document.getElementById('kpi-usure').innerText = Math.round(etat.usure) + '%';

    document.getElementById('exp-mineurs').innerText = etat.mineurs;

    const elOrJour = document.getElementById('stat-or-jour');
    if (elOrJour) {
        const orAujVal = parseFloat(etat.orAujourdhui) || 0;
        elOrJour.innerHTML = `+${htmlNombreCompact(orAujVal, 'g', 0)}`;
    }

    const nbMineurs = parseInt(etat.mineurs) || 0;
    const totalTonnesMineurs = +(nbMineurs * (parseFloat(CONFIG.prodMineurTonnes) || 1.5)).toFixed(1);
    const totalSalaireMineurs = Math.round(nbMineurs * (parseFloat(CONFIG.salaireMineurJour) || 120));
    const elTotalMineur = document.getElementById('desc-mineur-total');
    if (elTotalMineur) {
        const stActif = calculerStatsSecteur(etat.parcelleActive);
        const cadenceVal = parseFloat(etat.cadence) || 1;
        const moralVal = parseFloat(etat.moral) || 100;
        const cadresList = Array.isArray(etat.cadres) ? etat.cadres : [];
        let multOr = 1.0 + (bonusPrestigePct / 100);
        if (cadresList.includes('METALLURGISTE')) multOr += 0.10;
        if (cadresList.length >= 6) multOr += (parseFloat(CONFIG.bonusTrombinoscopeCompletPct) || 0.15);
        if (vipKpiActif) multOr += (parseFloat(CONFIG.vipBonusOrPct) || 0.10);
        if (turboKpiActif) multOr += (parseFloat(CONFIG.vipBonusTurboPct) || 0.20);

        const conducteurs = parseInt(etat.conducteurs) || 0;
        const mecaniciens = parseInt(etat.mecaniciens) || 0;
        const chefsEquipe = parseInt(etat.chefsEquipe) || 0;
        const totalOuvriers = conducteurs + mecaniciens;
        const chefsRequis = totalOuvriers > 0 ? Math.ceil(totalOuvriers / (parseInt(CONFIG.ouvriersParChef) || 8)) : 0;
        const multProdChef = chefsEquipe < chefsRequis ? (1 - (parseFloat(CONFIG.malusManqueChefPct) || 0.20)) : 1.0;

        const debitReelMineursTh = +(stActif.debitMineurs * multProdChef).toFixed(2);
        const pureteAct = parseFloat(pActive.pureteReelle) || 0;
        const orMineursHeure = +(debitReelMineursTh * pureteAct * multOr).toFixed(2);
        const orMineursJour = +(orMineursHeure * 24).toFixed(1);

        let infoExtraction = '';
        if (stActif.estEnDecapage) {
            infoExtraction = `<span style="color:#fb923c;">🚧 En pause (décapage des terres stériles en cours sur ${pActive.nom})</span>`;
        } else if (moralVal < 25) {
            infoExtraction = `<span style="color:#f87171;">🚨 Grève (moral &lt; 25%) : 0 g/h</span>`;
        } else {
            infoExtraction = `<span style="color:#34d399;">⛏️ Extraction réelle : <strong>${debitReelMineursTh} t/h</strong> (≈ <strong>${orMineursHeure} g/h</strong> | <strong>${orMineursJour} g/j</strong> à ${pureteAct} g/t, cadence ${cadenceVal}x, moral ${Math.round(moralVal)}%)</span>`;
        }

        elTotalMineur.innerHTML = `
            <div>📊 Total équipe (${nbMineurs} mineurs) : ${totalTonnesMineurs} t/j théorique | Masse salariale : ${totalSalaireMineurs.toLocaleString()} €/j</div>
            <div style="margin-top:3px;">${infoExtraction}</div>
        `;
    }

    document.getElementById('exp-foreuses').innerText = etat.foreuses;
    document.getElementById('exp-usure').innerText = Math.round(etat.usure) + '%';

    const btnEmb = document.getElementById('btn-embaucher');
    if (btnEmb) {
        if ((parseInt(etat.mineurs) || 0) >= 10) {
            btnEmb.disabled = true;
            btnEmb.innerText = 'Plafond atteint (10/10)';
        } else {
            btnEmb.disabled = false;
            btnEmb.innerText = `Recruter (${CONFIG.coutMineur} €)`;
        }
    }
    const btnLic = document.getElementById('btn-licencier');
    if (btnLic) {
        btnLic.disabled = (parseInt(etat.mineurs) || 0) <= 0;
    }

    const detNiv = parseInt(etat.detecteurNiveau) || 0;
    const nomsDet = ['Batée manuelle (Niv. 0)', 'Détecteur VLF Standard (Niv. 1)', 'Détecteur Multi-Fréquences Pro (Niv. 2)', 'Détecteur Induction Pulsée (Niv. 3)'];
    const bonusActuelPct = detNiv > 0 ? Math.round((parseFloat(CONFIG[`bonusDetecteur${detNiv}Pct`]) || 0) * 100) : 0;
    const elLblDet = document.getElementById('label-detecteur-actuel');
    if (elLblDet) {
        elLblDet.innerText = `${nomsDet.at(detNiv) || nomsDet.at(0)}${bonusActuelPct > 0 ? ` (+${bonusActuelPct}%)` : ''}`;
    }
    const btnDet = document.getElementById('btn-ameliorer-detecteur');
    if (btnDet) {
        if (detNiv >= 3) {
            btnDet.disabled = true;
            btnDet.className = 'ui mini green button';
            btnDet.innerText = '✅ Niveau Max (3/3)';
        } else {
            const nextNiv = detNiv + 1;
            const coutNext = Math.round(parseFloat(CONFIG[`coutDetecteur${nextNiv}`]) || 0);
            const bonusNext = Math.round((parseFloat(CONFIG[`bonusDetecteur${nextNiv}Pct`]) || 0) * 100);
            btnDet.disabled = false;
            btnDet.className = 'ui mini blue button';
            btnDet.innerText = `⬆️ Niv. ${nextNiv} (+${bonusNext}%) — ${coutNext.toLocaleString()} €`;
        }
    }

    const selSectOrp = document.getElementById('select-parcelle-orpailleurs');
    if (selSectOrp && Array.isArray(parcelles)) {
        const idxActifOrp = parseInt(etat.parcelleActive, 10) || 0;
        const ouvertes = parcelles
            .map((p, idx) => ({ p, idx }))
            .filter(({ p, idx }) =>
                p.estSondee &&
                !p.enCoursRehab &&
                (p.estOuverte !== undefined ? p.estOuverte : (idx === 0 || idx === idxActifOrp)) &&
                (parseFloat(p.reserveReelle) || 0) > 0
            );
        const idxSelectionne = ouvertes.some(o => o.idx === idxActifOrp)
            ? idxActifOrp
            : (ouvertes.at(0)?.idx ?? idxActifOrp);
        selSectOrp.innerHTML = ouvertes.map(({ p, idx }) => {
            const infoDecap = p.estDecapee === false ? ' [🚧 Décapage]' : ` (${p.pureteReelle} g/t)`;
            const sel = idx === idxSelectionne ? 'selected' : '';
            return `<option value="${idx}" ${sel}>${p.nom}${infoDecap}</option>`;
        }).join('');
    }
    document.getElementById('coffre-grammes').innerText = Math.round(etat.stockOr).toLocaleString() + ' g';
    document.getElementById('mkt-my').innerText = etat.marketingPoints.toFixed(1) + ' pts';
    document.getElementById('mkt-avg').innerText = market.moyenneMarketingSecteur + ' pts';
    document.getElementById('mkt-max').innerText = market.leaderMarketingSecteur + ' pts';
    document.getElementById('mkt-ratio').innerText = market.ratioMarketing + 'x';
    const ratioMktCalc = parseFloat(market.ratioMarketing) || 1.0;
    const bonusTolPct = +(Math.max(-0.02, Math.min(0.06, (ratioMktCalc - 1) * 0.03)) * 100).toFixed(1);
    const elBonusTol = document.getElementById('mkt-bonus-tol');
    if (elBonusTol) {
        elBonusTol.innerText = `${bonusTolPct >= 0 ? '+' : ''}${bonusTolPct}%`;
        elBonusTol.style.color = bonusTolPct >= 0 ? '#34d399' : '#f87171';
    }
    document.getElementById('mkt-etude-statut').innerHTML = market.etudeDebloquee
        ? '<span class="ui green label">Débloquée (Infos clients visibles)</span>'
        : `<span class="ui orange label">Requis : ${CONFIG.seuilEtudeMarche} pts</span>`;

    const nbPannes = Array.isArray(etat.fleetAll) ? etat.fleetAll.filter(f => f.statut === 'EN_PANNE').length : 0;
    if (nbPannes > 0) {
        document.getElementById('conseil-assistante').innerText = `« 🚨 Alerte Patron : ${nbPannes} engin(s) en panne bloquent la production ! Rendez-vous dans Matériel pour réparer. »`;
    } else if (pActive && pActive.reserveReelle < 250) {
        document.getElementById('conseil-assistante').innerText = `« ⚠️ Attention Patron, le filon de ${pActive.nom} (${Math.round(pActive.reserveReelle)} t) est presque épuisé ! »`;
    } else if (etat.usure > 60) {
        document.getElementById('conseil-assistante').innerText = `« 🔧 Nos engins sont usés à ${Math.round(etat.usure)}%. Une révision préventive évitera une panne lors du prochain relevé horaire. »`;
    } else {
        const prodAssistStr = prodTotaleGh >= 10000
            ? `${(prodTotaleGh / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg/h`
            : `${prodTotaleGh.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} g/h`;
        const prodJourAssistStr = formaterNombreCompact(Math.round(prodTotaleGh * 24), 'g', 0);
        document.getElementById('conseil-assistante').innerText = `« ✅ Exploitation en régime continu : extraction calculée toutes les heures piles (${prodAssistStr}, soit ~${prodJourAssistStr}/j). »`;
    }

    if (logs) {
        const box = document.getElementById('journal-log');
        box.innerHTML = logs.map(l => {
            const h = new Date(l.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
            return `<div style="padding:5px 8px; background:rgba(0,0,0,0.28); border-radius:4px; line-height:1.35;"><span style="color:#fbbf24; font-weight:700;">[${h}]</span> ${l.details}</div>`;
        }).join('');
    }
    const elFraisSem = document.getElementById('kpi-frais-semaine');

    const elFacture = document.getElementById('kpi-facture-attente');
    const btnFacture = document.getElementById('btn-payer-facture');
    const montantFact = Math.round(etat.factureEnAttente || 0);
    const majPct = Math.round((parseFloat(CONFIG.penaliteRetardFacturePct) || 0.20) * 100);
    if (elFraisSem) elFraisSem.innerHTML = htmlNombreCompact(Math.round(etat.fraisSemaine || 0), '€', 0);
    if (elFacture) {
        if (montantFact > 0 && etat.factureEcheanceAt) {
            const restMs = Math.max(0, new Date(etat.factureEcheanceAt).getTime() - Date.now());
            const totH = Math.ceil(restMs / 3600000);
            const jRest = Math.floor(totH / 24);
            const hRest = totH % 24;
            const delaiStr = restMs <= 0 ? '⚠️ Saisie imminente' : (jRest > 0 ? `⏳ ${jRest}j ${hRest}h avant +${majPct}%` : `⏳ ${hRest}h avant +${majPct}%`);
            elFacture.innerHTML = `${montantFact.toLocaleString()} € <div style="font-size:0.72em; color:#f87171; font-weight:700;">${delaiStr}</div>`;
        } else {
            elFacture.innerText = `${montantFact.toLocaleString()} €`;
        }
    }
    if (btnFacture) {
        btnFacture.style.display = montantFact > 0 ? 'inline-block' : 'none';
        if (montantFact > 0) btnFacture.innerText = `🧾 Payer (${montantFact.toLocaleString()} €)`;
    }

    const profMaxActuelle = Math.min(1000, nivActuel * 100);
    const elPresNiv = document.getElementById('prestige-niv-label');
    if (elPresNiv) {
        elPresNiv.innerText = rangEnt > 0
            ? `Niveau 10 (1 000 m) • Rang Entreprise ${rangEnt}`
            : `Niveau ${nivActuel}/10 (Fosses jusqu'à ${profMaxActuelle} m)`;
    }
    const elPresBadge = document.getElementById('prestige-bonus-badge');
    if (elPresBadge) elPresBadge.innerText = `${prestigePts} pt(s) (+${bonusPrestigePct}% Or)`;

    const seuilPrestige = parseFloat(CONFIG.seuilPrestigeActuel) || 10000000;
    const prochainLibelle = (nivActuel + 1) > 10 ? `Rang Entreprise ${(nivActuel + 1) - 10}` : `Niveau ${nivActuel + 1}/10 (${Math.min(1000, (nivActuel + 1) * 100)} m)`;
    const elPresDesc = document.getElementById('prestige-desc');
    if (elPresDesc) {
        elPresDesc.innerHTML = `Objectif pour <strong>${prochainLibelle}</strong> : <strong>${Math.round(seuilPrestige).toLocaleString()} €</strong> en trésorerie.<br>Vous conservez <strong>100% de votre flotte, votre équipe et votre capital</strong>, débloquez des gisements plus profonds et gagnez <strong>+100 pts Prestige</strong>.`;
    }
    const btnPres = document.getElementById('btn-changer-niveau');
    if (btnPres) {
        const peutChanger = (parseFloat(etat.argent) || 0) >= seuilPrestige;
        btnPres.disabled = !peutChanger;
        btnPres.innerText = peutChanger
            ? `🚀 Passer au ${prochainLibelle} (+100 pts Prestige)`
            : `🔒 Requis : ${Math.round(seuilPrestige).toLocaleString()} €`;
    }

    rendreDetailFrais();
    afficherTutoriel();
    dessinerCarte();
    dessinerClientsMarche();
    if (typeof rendreChantierSecteur === 'function') rendreChantierSecteur(secteurInspecteIdx);
}

function ouvrirModaleCourbeCours(type = 'OR') {
    const modal = document.getElementById('courseChartModal');
    if (!modal) return;
    const t = String(type || 'OR').toUpperCase();
    window._courseModalOpenType = t;

    const titleEl = document.getElementById('courseModalTitle');
    const subEl = document.getElementById('courseModalSubtitle');

    let hist = [];
    let couleur = '#fbbf24';

    if (t === 'CARBURANT') {
        const coursCarb = parseFloat(market.coursCarburant) || parseFloat(CONFIG.coursCarburantInitial) || 1.85;
        const carbRef = parseFloat(CONFIG.coursCarburantInitial) || 1.85;
        const diffPct = Math.round(((coursCarb - carbRef) / carbRef) * 100);
        const col = diffPct > 0 ? '#f87171' : (diffPct < 0 ? '#34d399' : '#38bdf8');
        if (titleEl) titleEl.innerHTML = `⛽ Cours du Carburant (<span style="color:#38bdf8;">${coursCarb.toFixed(2)} €/L</span>)`;
        if (subEl) subEl.innerHTML = `Variation vs base (${carbRef.toFixed(2)} €/L) : <strong style="color:${col};">${diffPct > 0 ? '+' : ''}${diffPct}%</strong> sur la facture carburant.`;
        hist = (Array.isArray(market.historiqueCarburant) && market.historiqueCarburant.length > 0)
            ? market.historiqueCarburant
            : [{ label: 'Actuel', cours: coursCarb }];
        couleur = '#38bdf8';
    } else if (t === 'EAU') {
        const coursEau = parseFloat(market.coursEau) || parseFloat(CONFIG.coursEauInitial) || 2.40;
        const eauRef = parseFloat(CONFIG.coursEauInitial) || 2.40;
        const diffPct = Math.round(((coursEau - eauRef) / eauRef) * 100);
        const col = diffPct > 0 ? '#f87171' : (diffPct < 0 ? '#34d399' : '#22d3ee');
        const consoT = parseFloat(CONFIG.consoEauParTonneLavage) || 2.5;
        if (titleEl) titleEl.innerHTML = `💧 Cours de l'Eau Industrielle (<span style="color:#22d3ee;">${coursEau.toFixed(2)} €/m³</span>)`;
        if (subEl) subEl.innerHTML = `Variation vs base (${eauRef.toFixed(2)} €/m³) : <strong style="color:${col};">${diffPct > 0 ? '+' : ''}${diffPct}%</strong> (${consoT} m³/t lavée).`;
        hist = (Array.isArray(market.historiqueEau) && market.historiqueEau.length > 0)
            ? market.historiqueEau
            : [{ label: 'Actuel', cours: coursEau }];
        couleur = '#22d3ee';
    } else {
        const coursOr = parseFloat(market.coursOr) || parseFloat(CONFIG.coursOrInitial) || 60;
        if (titleEl) titleEl.innerHTML = `🥇 Cours Mondial de l'Or (<span class="gold-text">${coursOr.toFixed(2)} €/g</span>)`;
        if (subEl) subEl.innerHTML = `Cotation officielle mondiale actualisée à chaque cycle de marché.`;
        hist = (Array.isArray(market.historique) && market.historique.length > 0)
            ? market.historique
            : [{ label: 'Actuel', cours: coursOr }];
        couleur = '#fbbf24';
    }

    modal.classList.add('open');
    requestAnimationFrame(() => {
        dessinerGraphiqueCours(hist, 'chartCoursModalCanvas', couleur);
    });
}

function fermerModaleCourbeCours() {
    window._courseModalOpenType = null;
    const modal = document.getElementById('courseChartModal');
    if (modal) modal.classList.remove('open');
}

function toggleDetailFrais() {
    const box = document.getElementById('detail-frais-box');
    if (!box) return;
    box.style.display = box.style.display === 'none' ? 'block' : 'none';
    rendreDetailFrais();
}

function rendreDetailFrais() {
    const box = document.getElementById('detail-frais-box');
    if (!box || box.style.display === 'none') return;

    const mineurs = parseInt(etat.mineurs) || 0;
    const conducteurs = parseInt(etat.conducteurs) || 0;
    const mecaniciens = parseInt(etat.mecaniciens) || 0;
    const chefsEquipe = parseInt(etat.chefsEquipe) || 0;
    const cadres = Array.isArray(etat.cadres) ? etat.cadres : [];

    const salMineursJ = mineurs * (parseFloat(CONFIG.salaireMineurJour) || 120);
    const salCondJ = conducteurs * (parseFloat(CONFIG.salaireConducteurJour) || 160);
    const salMecaJ = mecaniciens * (parseFloat(CONFIG.salaireMecanoJour) || 210);
    const salChefsJ = chefsEquipe * (parseFloat(CONFIG.salaireChefJour) || 320);
    const salCadresJ = cadres.length * (parseFloat(CONFIG.salaireCadreJour) || 550);
    const totalSalairesJ = salMineursJ + salCondJ + salMecaJ + salChefsJ + salCadresJ;

    const fleetAll = [
        ...(Array.isArray(etat.fleetAll) ? etat.fleetAll : []).map(f => ({ ...f, _kind: 'FLEET' })),
        ...(Array.isArray(etat.rentalsAll) ? etat.rentalsAll : []).map(r => ({ ...r, _kind: 'RENTAL' }))
    ].sort((a, b) => (parseFloat(b.vitesse_reglee_th) || 3) - (parseFloat(a.vitesse_reglee_th) || 3));

    const estFixe = (cat) => {
        const c = (cat || '').toLowerCase();
        return c.includes('trém') || c.includes('trem') || c.includes('convoy') || c.includes('traitement') || c.includes('lavage');
    };

    let condDispo = conducteurs;
    let mecaDispo = mecaniciens;
    const reqCond = parseInt(CONFIG.conducteursRequisParEngin) || 2;

    let carburantJ = 0;
    let loyersJ = 0;

    for (const item of fleetAll) {
        if (parseInt(item.parcelle_index) < 0) {
            if (item._kind === 'RENTAL') loyersJ += (parseFloat(item.loyer_jour) || 0);
            continue;
        }
        let ratio = 0;
        if (estFixe(item.categorie)) {
            if (mecaDispo >= 1) { mecaDispo -= 1; ratio = 1; }
        } else {
            const aff = Math.min(reqCond, condDispo);
            condDispo -= aff;
            ratio = aff / reqCond;
        }
        const vReg = parseFloat(item.vitesse_reglee_th) || 3;
        const vMax = parseFloat(item.vitesse_max_th) || 5;
        const ratioVit = Math.max(0.1, vReg / vMax);

        if (ratio > 0) {
            const cAct = parseFloat(market.coursCarburant) || parseFloat(CONFIG.coursCarburantInitial) || 1.85;
            const cInit = parseFloat(CONFIG.coursCarburantInitial) || 1.85;
            carburantJ += (parseFloat(item.carburant_jour) || 0) * ratioVit * ratio * (cAct / cInit);
        }
        if (item._kind === 'RENTAL') {
            loyersJ += (parseFloat(item.loyer_jour) || 0);
        }
    }

    let debitLavageTotalTh = 0;
    if (Array.isArray(parcelles)) {
        parcelles.forEach((sec, sIdx) => {
            const estOuv = sec.estSondee && !sec.enCoursRehab && (sec.estOuverte !== undefined ? sec.estOuverte : (sIdx === 0 || sec.id === etat.parcelleActive)) && (parseFloat(sec.reserveReelle) || 0) > 0;
            if (estOuv) {
                const stS = calculerStatsSecteur(sIdx);
                if (!stS.estEnDecapage) debitLavageTotalTh += stS.debitChaine;
            }
        });
    }
    const estVipFrais = Boolean(etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());
    const multConsoVipFrais = estVipFrais ? Math.max(0.2, 1 - (parseFloat(CONFIG.vipReductionConsoPct) || 0.05)) : 1.0;
    carburantJ *= multConsoVipFrais;

    const consoEauT = parseFloat(CONFIG.consoEauParTonneLavage) || 2.5;
    const coursEauAct = parseFloat(market.coursEau) || parseFloat(CONFIG.coursEauInitial) || 2.40;
    const eauJ = debitLavageTotalTh * 24 * consoEauT * coursEauAct * multConsoVipFrais;

    const totalJour = totalSalairesJ + carburantJ + eauJ + loyersJ;
    const totalHeure = totalJour / 24;
    const infoVipFrais = estVipFrais ? `<span style="color:#34d399; font-size:0.85em; margin-left:6px;">(👑 Remise VIP -${Math.round((parseFloat(CONFIG.vipReductionConsoPct) || 0.05) * 100)}% carburant/eau incluse)</span>` : '';

    box.innerHTML = `
        <div style="font-weight:700; color:#fbbf24; margin-bottom:6px;">📋 Ventilation des charges d'exploitation :${infoVipFrais}</div>
        <div style="display:grid; grid-template-columns:1fr auto; gap:4px 12px;">
            <span>⛏️ Orpailleurs (${mineurs}) :</span><strong>${Math.round(salMineursJ).toLocaleString()} €/j (${(salMineursJ / 24).toFixed(2)} €/h)</strong>
            <span>🚜 Conducteurs (${conducteurs}) :</span><strong>${Math.round(salCondJ).toLocaleString()} €/j (${(salCondJ / 24).toFixed(2)} €/h)</strong>
            <span>🔧 Mécaniciens (${mecaniciens}) :</span><strong>${Math.round(salMecaJ).toLocaleString()} €/j (${(salMecaJ / 24).toFixed(2)} €/h)</strong>
            <span>👷 Chefs d'équipe (${chefsEquipe}) :</span><strong>${Math.round(salChefsJ).toLocaleString()} €/j (${(salChefsJ / 24).toFixed(2)} €/h)</strong>
            <span>🏛️ Directeurs / Cadres (${cadres.length}) :</span><strong>${Math.round(salCadresJ).toLocaleString()} €/j (${(salCadresJ / 24).toFixed(2)} €/h)</strong>
            <span>⛽ Carburant engins actifs :</span><strong>${Math.round(carburantJ).toLocaleString()} €/j (${(carburantJ / 24).toFixed(2)} €/h)</strong>
            <span>💧 Eau industrielle (Lavage) :</span><strong>${Math.round(eauJ).toLocaleString()} €/j (${(eauJ / 24).toFixed(2)} €/h)</strong>
            <span>🤝 Loyers locations :</span><strong>${Math.round(loyersJ).toLocaleString()} €/j (${(loyersJ / 24).toFixed(2)} €/h)</strong>
        </div>
        <div style="margin-top:8px; padding-top:6px; border-top:1px solid #44403c; display:flex; justify-content:space-between; color:#fbbf24;">
            <span>Rythme actuel : <strong>${totalHeure.toFixed(2)} €/h</strong> (${Math.round(totalJour).toLocaleString()} €/j)</span>
            <span>Cumul semaine : <strong>${Math.round(etat.fraisSemaine || 0).toLocaleString()} €</strong></span>
        </div>
    `;
}

const POLE_PAR_ONGLET = {
    mine: 'mine',
    rh: 'mine',
    prospection: 'exploitation',
    baux: 'exploitation',
    materiel: 'exploitation',
    research: 'exploitation',
    'bourse-groupes': 'finance',
    clients: 'finance',
    banque: 'finance',
    holding: 'monde',
    consortium: 'monde',
    classement: 'monde',
    forum: 'monde'
};


function basculerMenuDeroulant(ev, btn) {
    if (ev) ev.stopPropagation();
    const drop = btn.closest('.gm-drop');
    if (!drop) return;
    const etaitOuvert = drop.classList.contains('open');
    document.querySelectorAll('.gm-drop.open').forEach(d => d.classList.remove('open'));
    if (!etaitOuvert) drop.classList.add('open');
}

document.addEventListener('click', (ev) => {
    if (!ev.target.closest('.gm-drop')) {
        document.querySelectorAll('.gm-drop.open').forEach(d => d.classList.remove('open'));
    }
});

function selectionnerPole(poleKey, ouvrirPremier = false) {
    ['mine', 'exploitation', 'finance', 'monde'].forEach(k => {
        const btn = document.getElementById(`pole-btn-${k}`);
        if (btn) {
            if (k === poleKey) {
                btn.style.background = 'linear-gradient(180deg, #fbbf24 0%, #d97706 100%)';
                btn.style.color = '#141210';
                btn.style.fontWeight = '800';
            } else {
                btn.style.background = 'transparent';
                btn.style.color = '#d6d3d1';
                btn.style.fontWeight = '700';
            }
        }
    });

    if (ouvrirPremier && poleKey) {
        const premierLien = document.querySelector(`#subnav-${poleKey} .item`);
        if (premierLien) premierLien.click();
    }
}

function allerVersMissionTutoriel(ongletCible) {
    if (ongletCible === 'vip') {
        selectionnerPole(null, false);
        changerOnglet('vip', document.getElementById('nav-vip'));
        if (typeof chargerModuleVip === 'function') chargerModuleVip();
        return;
    }
    const pole = POLE_PAR_ONGLET[ongletCible] || 'mine';
    selectionnerPole(pole, false);
    const menuEl = document.querySelector(`.pole-subnav .item[data-tab="${ongletCible}"]`);

    changerOnglet(ongletCible, menuEl);
    if (ongletCible === 'materiel' && typeof chargerModuleMateriel === 'function') chargerModuleMateriel();
    if (ongletCible === 'rh' && typeof chargerModuleRH === 'function') chargerModuleRH();
    if (ongletCible === 'research' && typeof chargerModuleResearch === 'function') chargerModuleResearch();
    if (ongletCible === 'banque' && typeof chargerModuleBanque === 'function') chargerModuleBanque();
    if ((ongletCible === 'holding' || ongletCible === 'bourse-groupes') && typeof chargerModuleHolding === 'function') chargerModuleHolding();
    if (ongletCible === 'consortium' && typeof chargerModuleConsortium === 'function') chargerModuleConsortium();
    if (ongletCible === 'classement' && typeof chargerClassement === 'function') chargerClassement();
    if (ongletCible === 'forum' && typeof chargerModuleForum === 'function') chargerModuleForum();
}

window._dailyMissionsOpen = false;

function toggleContratsQuotidiens() {
    window._dailyMissionsOpen = !window._dailyMissionsOpen;
    afficherTutoriel();
}

async function reclamerContratQuotidien(missionId) {
    const res = await fetch('/api/game/claim-daily', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ missionId })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerEtatJeu();
}

function afficherTutoriel() {
    const banner = document.getElementById('tutorial-banner');
    if (!banner) return;

    const step = parseInt(etat.tutorialStep, 10) || 1;
    const dailies = Array.isArray(etat.dailyMissions) ? etat.dailyMissions : [];
    const nbDailiesDone = dailies.filter(d => d.reclame).length;
    const nbDailiesReady = dailies.filter(d => d.pret && !d.reclame).length;

    const primeBase = parseFloat(CONFIG.recompenseTutorielEtape) || 2500;
    const bonusPrestigeBase = parseInt(CONFIG.bonusPrestigeMissionCarriere, 10) || 25;
    const bonusJetonsBase = parseInt(CONFIG.bonusJetonsMissionBase, 10) || 5;
    const bonusJetonsFin = parseInt(CONFIG.bonusJetonsMissionFinale, 10) || 50;
    const mults = new Array(1, 1, 1.5, 1.5, 1.5, 2, 2.5, 5, 8, 12, 20, 30, 50);
    const multJetons = new Array(1, 1, 2, 2, 2, 2, 3, 4, 5, 6, 7, 9);
    const gain = Math.round(primeBase * (mults.at(step - 1) || 1));
    const gainPrestige = step >= 8 ? bonusPrestigeBase * (step - 7) : 0;
    const gainJetons = step === 13 ? bonusJetonsFin : Math.round(bonusJetonsBase * (multJetons.at(step - 1) || 1));

    const nivMissionUi = Math.max(1, parseInt(etat.niveau, 10) || 1);
    const nbSondees = Array.isArray(parcelles) ? parcelles.filter(p => p.estSondee).length : 0;
    const nbRoutesConstruites = Array.isArray(parcelles)
        ? parcelles.filter((p, idx) => (idx > 0 || nivMissionUi > 1) && p.estSondee && p.estOuverte && p.estRouteConstruite === true).length
        : 0;
    const nbPermisEau = Array.isArray(parcelles)
        ? parcelles.filter((p, idx) => idx > 0 && ['EN_INSTRUCTION', 'ACCORDE'].includes(p.permisEauStatut)).length
        : 0;
    const nbBauxActifs = Array.isArray(parcelles)
        ? parcelles.filter(p => p.isLeased || p.enLocationPdg).length
        : 0;
    const nbEnginsActifs = Array.isArray(etat.fleetAll)
        ? etat.fleetAll.filter(f => f.statut === 'ACTIF' && parseInt(f.parcelle_index, 10) >= 0).length
        : 0;
    const cadres = Array.isArray(etat.cadres) ? etat.cadres : [];
    const rdObj = (etat.researchLevels && typeof etat.researchLevels === 'object') ? etat.researchLevels : {};
    const totalRd = Object.values(rdObj).reduce((acc, v) => acc + (parseInt(v, 10) || 0), 0);
    const nbOuvertes = Array.isArray(parcelles)
        ? parcelles.filter((p, idx) => !p.enCoursRehab && (p.estOuverte !== undefined ? p.estOuverte : (idx === 0 || idx === etat.parcelleActive)) && (parseFloat(p.reserveReelle) || 0) > 0).length
        : 0;
    const holdCache = typeof _holdingStateCache !== 'undefined' ? _holdingStateCache : null;
    const nbFiliales = holdCache && Array.isArray(holdCache.subsidiaries) ? holdCache.subsidiaries.length : 0;
    const nbActions = holdCache && Array.isArray(holdCache.myPortfolio)
        ? holdCache.myPortfolio.reduce((acc, sh) => acc + (parseInt(sh.actions_detenues, 10) || 0), 0)
        : 0;
    const aHolding = Boolean(holdCache && holdCache.myHolding);

    const missions = [
        {
            titre: 'Prospection géologique',
            desc: 'Allez dans Prospection & Chantiers et sondez au moins 1 nouvelle parcelle vierge.',
            pret: nbSondees >= 2,
            onglet: 'prospection'
        },
        {
            titre: 'Renforcer l’équipe',
            desc: 'Recrutez au moins 1 mineur supplémentaire (objectif : 6 mineurs actifs).',
            pret: (parseInt(etat.mineurs, 10) || 0) >= 6,
            onglet: 'mine'
        },
        {
            titre: 'Équiper la flotte',
            desc: 'Achetez un 2e engin neuf dans Matériel & Flotte (objectif : 2 engins en flotte).',
            pret: (parseInt(etat.foreuses, 10) || 0) >= 2,
            onglet: 'materiel'
        },
        {
            titre: 'Construction de piste d’accès',
            desc: 'Ouvrez une 2e concession sondée (B à L) et construisez sa piste d’accès avec un Bulldozer, une Niveleuse et un Compacteur.',
            pret: nbRoutesConstruites >= 1 || nivMissionUi > 1,
            onglet: 'prospection'
        },
        {
            titre: 'Permis d’utilisation des eaux',
            desc: 'Déposez une demande de permis d’eau sur une parcelle sondée (B à L) pour autoriser le lavage industriel.',
            pret: nbPermisEau >= 1,
            onglet: 'prospection'
        },
        {
            titre: 'Notoriété commerciale',
            desc: 'Lancez une campagne marketing dans Acheteurs & Ventes (objectif : 20 pts).',
            pret: (parseFloat(etat.marketingPoints) || 0) >= 20,
            onglet: 'clients'
        },
        {
            titre: 'Première offre de vente d’or',
            desc: 'Déposez une offre de vente à un acheteur international dans Acheteurs & Ventes.',
            pret: (Array.isArray(etat.pendingOrders) && etat.pendingOrders.length > 0) || (Array.isArray(etat.logs) && etat.logs.some(l => (l.details || '').includes('Vente de ') || (l.details || '').includes('Offre de vente déposée'))),
            onglet: 'clients'
        },
        {
            titre: 'Chaîne industrielle complète (7/7)',
            desc: `Déployez au moins 7 engins actifs sur vos chantiers (actuel : ${nbEnginsActifs}/7).`,
            pret: nbEnginsActifs >= 7,
            onglet: 'prospection'
        },
        {
            titre: 'État-Major & Innovation R&D',
            desc: `Recrutez 2 Cadres de Direction (${cadres.length}/2) et débloquez 1 niveau R&D (${totalRd}/1).`,
            pret: cadres.length >= 2 && totalRd >= 1,
            onglet: 'rh'
        },
        {
            titre: 'Concessions & Baux entre PDG',
            desc: `Signez ou proposez 1 bail de parcelle contre royalties, ou exploitez 3 concessions ouvertes (${nbOuvertes}/3).`,
            pret: nbBauxActifs >= 1 || nbOuvertes >= 3,
            onglet: 'baux'
        },
        {
            titre: 'Alliance & Coopération',
            desc: `Rejoignez ou fondez un Consortium et contribuez à hauteur de 50 000 € (${Math.round(etat.contribConsortium || 0).toLocaleString()} €).`,
            pret: Boolean(etat.dansConsortium) && (parseFloat(etat.contribConsortium) || 0) >= 50000,
            onglet: 'consortium'
        },
        {
            titre: 'Filiales & Bourse des Entreprises',
            desc: 'Fondez 1 Filiale minière (Niv. 3+) dans Maison-Mère & Filiales ou achetez au moins 10 actions en Bourse des Entreprises.',
            pret: nbFiliales >= 1 || nbActions >= 10,
            onglet: 'holding'
        },
        {
            titre: 'Magnat de l’Or & Maison-Mère',
            desc: `Constituez votre Maison-Mère (Holding) ou accumulez 500 000 €, 200 pts Prestige (${parseInt(etat.prestigePoints, 10) || 0}/200) et 1 achat VIP (${parseInt(etat.vipShopPurchases, 10) || 0}/1).`,
            pret: aHolding || ((parseFloat(etat.argent) || 0) >= 500000 && (parseInt(etat.prestigePoints, 10) || 0) >= 200 && (parseInt(etat.vipShopPurchases, 10) || 0) >= 1),
            onglet: 'holding'
        }
    ];

    const recompenseExtras = [
        gainPrestige > 0 ? `+${gainPrestige} pts Prestige` : '',
        gainJetons > 0 ? `+${gainJetons} 🪙 VIP` : ''
    ].filter(Boolean).join(' • ');

    const headerCarriereHtml = step <= 13
        ? (() => {
            const m = missions.at(step - 1);
            const btnHtml = m.pret
                ? `<button class="ui green button" onclick="reclamerTutoriel()">🎁 Valider & Encaisser</button>`
                : `<button class="ui yellow button" onclick="allerVersMissionTutoriel('${m.onglet}')">👉 Voir</button>`;
            return `
                <div>
                    <span class="ui yellow label">🎓 Mission Carrière ${step} / 13</span>
                    <strong style="color:#fbbf24; margin-left:8px; font-size:1.05em;">${m.titre} — +${gain.toLocaleString()} €${recompenseExtras ? ` (${recompenseExtras})` : ''}</strong>
                    <p style="color:#d6d3d1; margin-top:6px; margin-bottom:0;">${m.desc}</p>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                    <button type="button" class="ui ${nbDailiesReady > 0 ? 'green' : 'teal'} button" onclick="toggleContratsQuotidiens()">
                        📋 Contrats du Jour (${nbDailiesDone}/${dailies.length || 4})${nbDailiesReady > 0 ? ` • 🎁 ${nbDailiesReady} prêt(s)` : ''} ${window._dailyMissionsOpen ? '▲' : '▼'}
                    </button>
                    <a href="/regles.html#guide" class="ui blue button">📘 Guide</a>
                    ${btnHtml}
                </div>
            `;
        })()
        : `
            <div>
                <span class="ui green label">🏆 Carrière Accomplie (13/13)</span>
                <strong style="color:#fbbf24; margin-left:8px; font-size:1.05em;">Contrats Quotidiens du Jour ${etat.jour}</strong>
                <p style="color:#d6d3d1; margin-top:4px; margin-bottom:0;">Complétez vos 3 objectifs quotidiens chaque jour pour gagner des primes et des points de Prestige.</p>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                <button type="button" class="ui ${nbDailiesReady > 0 ? 'green' : 'teal'} button" onclick="toggleContratsQuotidiens()">
                    📋 Contrats du Jour (${nbDailiesDone}/${dailies.length || 4})${nbDailiesReady > 0 ? ` • 🎁 ${nbDailiesReady} prêt(s)` : ''} ${window._dailyMissionsOpen ? '▲' : '▼'}
                </button>
                <a href="/regles.html#guide" class="ui blue button">📘 Guide</a>
            </div>
        `;

    const dailiesBoxHtml = window._dailyMissionsOpen && dailies.length > 0
        ? `<div style="margin-top:12px; padding-top:12px; border-top:1px solid #44403c; display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:10px;">
            ${dailies.map(d => {
                const pct = Math.min(100, Math.round((Math.min(d.actuel, d.cible) / Math.max(1, d.cible)) * 100));
                const actionBtn = d.reclame
                    ? `<span class="ui green mini label">✅ Encaissé aujourd'hui</span>`
                    : d.pret
                    ? `<button class="ui mini green button" style="margin:0;" onclick="reclamerContratQuotidien(${d.id})">🎁 Encaisser (+${d.gainEuros.toLocaleString()} € & +${d.gainPrestige} pts)</button>`
                    : d.actionOnglet === 'votes'
                    ? `<div style="display:flex; justify-content:space-between; align-items:center; gap:6px;"><span style="font-size:0.84em; color:#a8a29e;">Progression : <strong style="color:#fbbf24;">0 / 1 vote</strong></span><button type="button" class="ui mini blue button" style="margin:0;" onclick="ouvrirOngletVoteJeuxAlternatifs()">🗳️ Voter</button></div>`
                    : `<span style="font-size:0.84em; color:#a8a29e;">Progression : <strong style="color:#fbbf24;">${d.actuel} / ${d.cible} ${d.unite}</strong> (${pct}%)</span>`;
                return `
                    <div style="background:#141210; border:1px solid ${d.pret && !d.reclame ? '#10b981' : '#292524'}; border-radius:6px; padding:10px;">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px;">
                            <strong style="color:#fbbf24; font-size:0.95em;">📋 ${d.titre}</strong>
                            <span style="color:#34d399; font-weight:700; font-size:0.84em;">+${d.gainEuros.toLocaleString()} € • +${d.gainPrestige} pts</span>
                        </div>
                        <p style="font-size:0.84em; color:#d6d3d1; margin:0 0 8px 0;">${d.desc}</p>
                        <div style="background:#292524; height:6px; border-radius:3px; overflow:hidden; margin-bottom:8px;">
                            <div style="background:${d.reclame || d.pret ? '#10b981' : '#fbbf24'}; width:${d.reclame ? 100 : pct}%; height:100%;"></div>
                        </div>
                        <div>${actionBtn}</div>
                    </div>
                `;
            }).join('')}
           </div>`
        : '';

    banner.innerHTML = `
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:12px;">
            ${headerCarriereHtml}
        </div>
        ${dailiesBoxHtml}
    `;
    banner.style.display = 'block';
}

async function reclamerTutoriel() {
    const res = await fetch('/api/game/claim-tutorial', { method: 'POST' });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerEtatJeu();
}
function calculerStatsSecteur(idx) {
    const p = parcelles.at(idx);
    const fleetAll = [
        ...(Array.isArray(etat.fleetAll) ? etat.fleetAll : []).map(f => ({ ...f, targetType: 'FLEET' })),
        ...(Array.isArray(etat.rentalsAll) ? etat.rentalsAll : []).map(r => ({ ...r, targetType: 'RENTAL' }))
    ];
    const affectes = fleetAll.filter(e => parseInt(e.parcelle_index) === idx);

    const debits = { Decapage: 0, Niveleuse: 0, Compacteur: 0, Excavation: 0, Transport: 0, Chargement: 0, Tremie: 0, Convoyeur: 0, Traitement: 0, Lavage: 0 };
    const counts = { Decapage: 0, Niveleuse: 0, Compacteur: 0, Excavation: 0, Transport: 0, Chargement: 0, Tremie: 0, Convoyeur: 0, Traitement: 0, Lavage: 0 };

    const nbPannesSecteur = affectes.filter(e => e.statut === 'EN_PANNE' || e.statut === 'EN_REPARATION').length;

    const estFixeCat = (cat) => {
        const c = (cat || '').toLowerCase();
        return c.includes('trém') || c.includes('trem') || c.includes('convoy') || c.includes('traitement') || c.includes('lavage');
    };
    const tousActifsGlobal = fleetAll
        .filter(e => parseInt(e.parcelle_index) >= 0 && (!e.statut || e.statut === 'ACTIF'))
        .sort((a, b) => (parseFloat(b.vitesse_reglee_th) || 3) - (parseFloat(a.vitesse_reglee_th) || 3));

    let condDispo = parseInt(etat.conducteurs) || 0;
    let mecaDispo = parseInt(etat.mecaniciens) || 0;
    const reqCond = parseInt(CONFIG.conducteursRequisParEngin) || 2;
    let manqueEmployesSecteur = false;
    const ratioParEngin = new Map();

    for (const item of tousActifsGlobal) {
        const isSec = parseInt(item.parcelle_index) === idx;
        const key = `${item.targetType}:${item.id}`;
        if (estFixeCat(item.categorie)) {
            if (mecaDispo >= 1) { mecaDispo -= 1; ratioParEngin.set(key, 1); }
            else { ratioParEngin.set(key, 0); if (isSec) manqueEmployesSecteur = true; }
        } else {
            const aff = Math.min(reqCond, condDispo);
            condDispo -= aff;
            ratioParEngin.set(key, aff / reqCond);
            if (isSec && aff < reqCond) manqueEmployesSecteur = true;
        }
    }

    for (const e of affectes) {
        const estActif = !e.statut || e.statut === 'ACTIF';
        const ratio = estActif ? (ratioParEngin.get(`${e.targetType}:${e.id}`) || 0) : 0;
        const v = (parseFloat(e.vitesse_reglee_th) || 0) * ratio;
        const cat = (e.categorie || '').toLowerCase();
        if (cat.includes('forag') || cat.includes('levag') || cat.includes('grue')) continue;
        if (cat.includes('décap') || cat.includes('decap')) { debits.Decapage += v; counts.Decapage += 1; }
        else if (cat.includes('niveleus')) { debits.Niveleuse += v; counts.Niveleuse += 1; }
        else if (cat.includes('compact')) { debits.Compacteur += v; counts.Compacteur += 1; }
        else if (cat.includes('transport')) { debits.Transport += v; counts.Transport += 1; }
        else if (cat.includes('charg')) { debits.Chargement += v; counts.Chargement += 1; }
        else if (cat.includes('trém') || cat.includes('trem')) { debits.Tremie += v; counts.Tremie += 1; }
        else if (cat.includes('convoy')) { debits.Convoyeur += v; counts.Convoyeur += 1; }
        else if (cat.includes('traitement')) { debits.Traitement += v; counts.Traitement += 1; }
        else if (cat.includes('lavage')) { debits.Lavage += v; counts.Lavage += 1; }
        else { debits.Excavation += v; counts.Excavation += 1; }
    }

    const pannesAffectees = affectes.filter(e => e.statut === 'EN_PANNE' || e.statut === 'EN_REPARATION');
    const pisteBloqueeOpt3 = pannesAffectees.some(e => (parseInt(e.panne_gravite, 10) || 1) >= 3);
    if (pisteBloqueeOpt3) {
        debits.Decapage = 0; debits.Niveleuse = 0; debits.Compacteur = 0; debits.Excavation = 0; debits.Transport = 0; debits.Chargement = 0;
        debits.Tremie = 0; debits.Convoyeur = 0; debits.Traitement = 0; debits.Lavage = 0;
    } else {
        for (const pa of pannesAffectees) {
            if ((parseInt(pa.panne_gravite, 10) || 1) === 2) {
                const cPa = (pa.categorie || '').toLowerCase();
                if (cPa.includes('décap') || cPa.includes('decap')) debits.Decapage = 0;
                else if (cPa.includes('niveleus')) debits.Niveleuse = 0;
                else if (cPa.includes('compact')) debits.Compacteur = 0;
                else if (cPa.includes('transport')) debits.Transport = 0;
                else if (cPa.includes('charg')) debits.Chargement = 0;
                else if (cPa.includes('trém') || cPa.includes('trem')) debits.Tremie = 0;
                else if (cPa.includes('convoy')) debits.Convoyeur = 0;
                else if (cPa.includes('traitement')) debits.Traitement = 0;
                else if (cPa.includes('lavage')) debits.Lavage = 0;
                else if (!cPa.includes('forag') && !cPa.includes('levag') && !cPa.includes('grue')) debits.Excavation = 0;
            }
        }
    }

    const nivCalcRoute = Math.max(1, parseInt(etat.niveau, 10) || 1);
    const coeffNivRoute = Math.pow(Math.max(1, parseFloat(CONFIG.multTonnageEnginParNiveau) || 1.25), nivCalcRoute - 1);
    const palierRouteUi = (nivCalcRoute - 1) * (parseFloat(CONFIG.profondeurParNiveauMetres) || 100);
    const maxPRoute = (parseFloat(CONFIG.profondeurMaxForagePetit) || 20) + palierRouteUi;
    const maxMRoute = (parseFloat(CONFIG.profondeurMaxForageMoyen) || 40) + palierRouteUi;
    const profRoute = parseInt(p?.profondeurMetres, 10) || 20;
    const multTailleRoute = profRoute <= maxPRoute ? 1 : (profRoute <= maxMRoute ? (parseFloat(CONFIG.multDebitParcelleMoyen) || 1.5) : (parseFloat(CONFIG.multDebitParcelleGeant) || 2.2));
    const plafondRouteMh = Math.max(20, Math.round((parseFloat(CONFIG.maxDebitRouteBaseMh) || 60) * coeffNivRoute * multTailleRoute));
    const estEnRoute = Boolean(p && p.estSondee && p.estOuverte && p.estRouteConstruite === false && (parseFloat(p.routeRestanteMetres) || 0) > 0);
    let debitBullRouteMh = 0;
    for (const e of affectes) {
        if (e.statut && e.statut !== 'ACTIF') continue;
        const cB = (e.categorie || '').toLowerCase();
        if (!cB.includes('décap') && !cB.includes('decap')) continue;
        const ratioEqB = ratioParEngin.get(`${e.targetType}:${e.id}`) || 0;
        const vMinB = parseFloat(e.vitesse_min_th) || 30;
        const vMaxB = parseFloat(e.vitesse_max_th) || 75;
        const vRegB = parseFloat(e.vitesse_reglee_th) || vMinB;
        const pctB = vMaxB > vMinB ? Math.max(0, Math.min(1, (vRegB - vMinB) / (vMaxB - vMinB))) : 1;
        const gabB = (e.gabarit || 'Moyen').toLowerCase();
        const rMinB = (gabB === 'petit' ? 12 : gabB.includes('g') ? 55 : 25) * coeffNivRoute;
        const rMaxB = (gabB === 'petit' ? 25 : gabB.includes('g') ? 110 : 55) * coeffNivRoute;
        debitBullRouteMh += (rMinB + pctB * (rMaxB - rMinB)) * ratioEqB;
    }
    debitBullRouteMh = Math.round(debitBullRouteMh);
    const debitRouteMh = +Math.min(plafondRouteMh, Math.min(debitBullRouteMh, debits.Niveleuse, debits.Compacteur)).toFixed(1);

    const debitDecapage = Math.min(debits.Decapage, debits.Excavation, debits.Transport);
    const estEnDecapage = !estEnRoute && p && p.estDecapee === false && (parseFloat(p.sterilesRestants) || 0) > 0;
    const totalOuv = (parseInt(etat.conducteurs) || 0) + (parseInt(etat.mecaniciens) || 0);
    const chefsReq = totalOuv > 0 ? Math.ceil(totalOuv / (parseInt(CONFIG.ouvriersParChef) || 8)) : 0;
    if ((parseInt(etat.chefsEquipe) || 0) < chefsReq && affectes.length > 0) {
        manqueEmployesSecteur = true;
    }

    const debitAmont = Math.min(debits.Excavation, debits.Transport, debits.Chargement, debits.Tremie, debits.Convoyeur);
    const debitTraitement = Math.min(debitAmont, debits.Traitement);
    const debitChaine = Math.min(debitTraitement, debits.Lavage);
    const debitMax = Math.max(debits.Excavation, debits.Transport, debits.Chargement, debits.Tremie, debits.Convoyeur, debits.Traitement, debits.Lavage);
    const estEquilibre = debitChaine > 0 && debitChaine === debitMax;

    let debitMineurs = 0;
    if (!estEnRoute && !estEnDecapage && p && idx === (parseInt(etat.parcelleActive, 10) || 0) && (parseFloat(p.reserveReelle) || 0) > 0 && (parseFloat(etat.moral) || 100) >= 25) {
        const detNiv = parseInt(etat.detecteurNiveau) || 0;
        let multDet = 1.0;
        if (detNiv === 1) multDet += (parseFloat(CONFIG.bonusDetecteur1Pct) || 0);
        else if (detNiv === 2) multDet += (parseFloat(CONFIG.bonusDetecteur2Pct) || 0);
        else if (detNiv >= 3) multDet += (parseFloat(CONFIG.bonusDetecteur3Pct) || 0);
        const prodJour = (parseInt(etat.mineurs) || 0) * (parseFloat(CONFIG.prodMineurTonnes) || 1.5);
        debitMineurs = +((prodJour / 24) * (parseFloat(etat.cadence) || 1) * ((parseFloat(etat.moral) || 100) / 100) * multDet).toFixed(2);
    }

    const totalTerreTh = estEnRoute ? 0 : estEnDecapage ? debitDecapage : +(debitChaine + debitMineurs).toFixed(2);
    return { affectes, debits, counts, estEnRoute, debitRouteMh, plafondRouteMh, debitBullRouteMh, debitDecapage, estEnDecapage, debitChaine, debitMax, estEquilibre, debitMineurs, totalTerreTh, nbPannesSecteur, pisteBloqueeOpt3, manqueEmployesSecteur, ratioParEngin };
}

function formaterDureeHeuresMin(dureeHeures) {
    const totMin = Math.max(1, Math.round((parseFloat(dureeHeures) || 0) * 60));
    const h = Math.floor(totMin / 60);
    const m = totMin % 60;
    if (h <= 0) return `${m}m`;
    return m > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${h}h 00m`;
}

function formaterTypeMinerai(code) {
    const c = String(code || 'ALLUVIONNAIRE').toUpperCase();
    const map = {
        ALLUVIONNAIRE: { label: '🪨 Alluvionnaire', color: '#a8a29e' },
        ARGILEUX: { label: '🧱 Terre Argileuse', color: '#fb923c' },
        QUARTZ: { label: '💎 Quartz Filonien', color: '#38bdf8' },
        SULFURE: { label: '🧪 Minerai Sulfuré', color: '#c084fc' },
        CONGLOMERAT: { label: '🌋 Conglomérat', color: '#f87171' }
    };
    return map[c] || map.ALLUVIONNAIRE;
}

function formaterDateFinPrecise(finMs) {
    if (!finMs || finMs <= 0) return '';
    const d = new Date(finMs);
    const heure = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const jour = d.toDateString() === new Date().toDateString()
        ? `Aujourd'hui ${heure}`
        : `${d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })} à ${heure}`;
    return `📅 Fin : ${jour}`;
}

function dessinerCarte() {
    const grid = document.getElementById('mapGrid');
    if (!grid) return;
    grid.innerHTML = '';
    const ancreHeureBaseMs = market.lastHourlyTick
        ? new Date(market.lastHourlyTick).getTime()
        : (Math.floor(Date.now() / 3600000) * 3600000);
    const heuresDejaEcoulees = Math.min(1, Math.max(0, (Date.now() - ancreHeureBaseMs) / 3600000));

    const idxOrpRaw = parseInt(etat.parcelleActive, 10) || 0;
    const pOrpRaw = parcelles.at(idxOrpRaw);
    const estOrpRawValide = pOrpRaw && pOrpRaw.estSondee && !pOrpRaw.enCoursRehab && (parseFloat(pOrpRaw.reserveReelle) || 0) > 0;
    const idxFallbackOrp = parcelles.findIndex((sec, sIdx) =>
        sec && sec.estSondee && !sec.enCoursRehab &&
        (sec.estOuverte !== undefined ? sec.estOuverte : (sIdx === 0)) &&
        (parseFloat(sec.reserveReelle) || 0) > 0
    );
    const idxOrpailleursActif = estOrpRawValide ? idxOrpRaw : idxFallbackOrp;

    parcelles.forEach((p, i) => {
        try {
        const div = document.createElement('div');
        const estSecteurOrpailleurs = idxOrpailleursActif >= 0 && i === idxOrpailleursActif;
        const estSecteurInspecte = i === (parseInt(secteurInspecteIdx, 10) || 0);
        div.className = 'pit-tile' + (estSecteurOrpailleurs ? ' active' : '');
        if (estSecteurInspecte) {
            div.style.boxShadow = estSecteurOrpailleurs
                ? '0 0 0 2px #10b981, 0 0 0 4px #fbbf24'
                : '0 0 0 2px #fbbf24';
        }

        const prof = parseInt(p.profondeurMetres) || Math.min(60, 10 + Math.round((i * 50) / 11));
        const palierProfCard = (Math.min(10, Math.max(1, parseInt(etat.niveau) || 1)) - 1) * (parseFloat(CONFIG.profondeurParNiveauMetres) || 100);
        const maxP = (parseFloat(CONFIG.profondeurMaxForagePetit) || 20) + palierProfCard;
        const maxM = (parseFloat(CONFIG.profondeurMaxForageMoyen) || 40) + palierProfCard;
        const badgeForeuse = prof <= maxP ? 'Foreuse Petit' : prof <= maxM ? 'Foreuse Moyen' : 'Foreuse Géant';

        if (p.enLocationPdg) {
            const bailLive = Array.isArray(window._mesOffresBauxCache)
                ? window._mesOffresBauxCache.find(b => Number(b.owner_parcelle_index) === i)
                : null;
            const royPctAff = Math.round((parseFloat(bailLive?.royalty_pct ?? p.locationRoyaltyPct) || 0.15) * 100);
            const estLouee = (bailLive?.statut || p.locationStatut) === 'EN_COURS';
            const estSondeeBail = bailLive ? Boolean(bailLive.est_sondee) : Boolean(p.estSondee);
            const pureteBail = parseFloat(bailLive?.purete_reelle ?? p.pureteReelle) || 0;
            const resRestBail = Math.round(parseFloat(bailLive?.reserve_restante ?? p.reserveReelle) || 0);
            const resInitBail = Math.max(resRestBail, Math.round(parseFloat(bailLive?.reserve_initiale ?? p.reserveReelle) || 1));
            const royRecuesOr = +(parseFloat(bailLive?.total_royalties_or) || 0).toFixed(2);
            const acompteBail = Math.round(parseFloat(bailLive?.acompte_euros ?? p.locationAcompteEuros) || 0);
            const pctAvancement = estSondeeBail && resInitBail > 0
                ? Math.max(0, Math.min(100, Math.round((resRestBail / resInitBail) * 100)))
                : 100;

            const stadeInfoHtml = !estSondeeBail
                ? `<div style="font-size:0.82em; color:#a8a29e;">⚪ Parcelle vierge (forage à la charge du locataire)</div>`
                : `
                    <div style="font-size:0.82em; color:#d6d3d1;">✨ Teneur : <strong style="color:#fbbf24;">${pureteBail} g/t</strong> • Réserve : <strong>${fmtNum(resRestBail, 't', 0)}</strong> / ${fmtNum(resInitBail, 't', 0)}</div>
                    <div style="background:#292524; height:5px; border-radius:3px; overflow:hidden; margin:4px 0;">
                        <div style="background:${estLouee ? '#a855f7' : '#f59e0b'}; width:${pctAvancement}%; height:100%;"></div>
                    </div>
                `;

            const gainsInfoHtml = estLouee
                ? `<div style="font-size:0.82em; color:#34d399; font-weight:700; margin-top:2px;">🪙 Royalties reçues : <strong>+${fmtNum(royRecuesOr, 'g', 2)}</strong>${acompteBail > 0 ? ` • Acompte : +${fmtNum(acompteBail, '€', 0)}` : ''}</div>`
                : (acompteBail > 0 ? `<div style="font-size:0.82em; color:#34d399; margin-top:2px;">💶 Acompte demandé : <strong>${fmtNum(acompteBail, '€', 0)}</strong></div>` : '');

            div.style.border = estLouee ? '2px solid #a855f7' : '2px solid #f59e0b';
            div.style.background = estLouee
                ? 'linear-gradient(180deg, rgba(88, 28, 135, 0.28) 0%, #1c1917 100%)'
                : 'linear-gradient(180deg, rgba(180, 83, 9, 0.25) 0%, #1c1917 100%)';
            div.innerHTML = `
                <div class="ui ${estLouee ? 'purple' : 'orange'} label">${estLouee ? '🤝 LOUÉE À PDG' : '📜 EN OFFRE BAIL'} • ${prof}m</div>
                <h4 style="margin:4px 0; color:${estLouee ? '#c084fc' : '#fbbf24'};">${p.nom}</h4>
                <div style="font-size:0.84em; color:#d6d3d1;">${estLouee ? `Locataire : <strong>${bailLive?.renter_name || p.locationRenterName || 'PDG'}</strong>` : 'En attente d’un preneur'}</div>
                <div style="font-size:0.84em; color:#fbbf24; margin-top:2px;">👑 Royalties : <strong>${royPctAff}% de l’or récolté</strong></div>
                <div style="margin-top:5px; padding:5px 6px; background:rgba(0,0,0,0.32); border-radius:4px;">
                    ${stadeInfoHtml}
                    ${gainsInfoHtml}
                </div>
                <div style="margin-top:6px;">
                    <button type="button" class="ui mini basic ${estLouee ? 'purple' : 'orange'} button" style="margin:0; padding:4px 8px;" onclick="event.stopPropagation(); allerVersMissionTutoriel('baux')">📜 Gérer dans Baux PDG</button>
                </div>
            `;
            grid.appendChild(div);
            return;
        }


        if (p.isLeased) {
            div.style.border = '2px solid #9333ea';
            div.style.background = 'linear-gradient(180deg, rgba(88, 28, 135, 0.22) 0%, #1c1917 100%)';
        }

        const badgeBailLocataire = p.isLeased
            ? `<div style="background:rgba(168,85,247,0.18); border:1px solid #9333ea; border-radius:4px; padding:2px 6px; margin-bottom:4px; font-size:0.76em; color:#e9d5ff; font-weight:700;">🤝 BAIL ${p.ownerName} • Royalties ${Math.round((parseFloat(p.royaltyPct) || 0.15) * 100)}%</div>`
            : '';

        if (p.estSondee) {
            const estOuverte = p.estOuverte !== undefined ? p.estOuverte : (i === 0 || i === etat.parcelleActive);
            const coursOr = parseFloat(market.coursOr) || parseFloat(CONFIG.coursOrInitial) || 60;
            const tauxOuv = parseFloat(CONFIG.tauxOuvertureFossePct) || 0.12;
            const multCarte = parseFloat(etat.multNiveau) || 1;
            const coutOuv = Math.round((parseFloat(p.reserveReelle) || 0) * (parseFloat(p.pureteReelle) || 0) * coursOr * tauxOuv * multCarte);

            const infoTerre = formaterTypeMinerai(p.typeMinerai);
            if (!estOuverte && !p.enCoursRehab) {
                const estRes = p.estimationReserve || Math.round(parseFloat(p.reserveReelle) || 0);
                const delaiH = parseInt(CONFIG.delaiNouveauFilonHeures) || 24;
                div.innerHTML = `
                    ${badgeBailLocataire}
                    <div class="ui blue label">SONDÉ • ${prof}m</div>
                    <h4 style="margin:4px 0; color:#f5f5f4;">${p.nom}</h4>
                    <div style="font-size:0.82em; color:${infoTerre.color}; font-weight:700;">${infoTerre.label}</div>
                    <div style="font-size:0.86em; color:#d6d3d1;">📦 Est. : <strong>~${Number(estRes).toLocaleString()} t</strong> à traiter</div>
                    <div style="font-size:0.86em; color:#fbbf24;">✨ Teneur : <strong>~${p.estimationPurete} g/t</strong></div>
                    <div style="display:flex; flex-direction:column; gap:5px; margin-top:8px;">
                        <button class="ui mini green button" style="margin:0;" onclick="event.stopPropagation(); actionMine('parcelle', ${p.id})">⛏️ Ouvrir (${coutOuv.toLocaleString()} €)</button>
                        <button class="ui mini red basic button" style="margin:0;" onclick="event.stopPropagation(); actionMine('refuser_fosse', ${p.id})">❌ Refuser (${delaiH}h)</button>
                    </div>
                `;
            } else {
                const st = calculerStatsSecteur(i);
                const nbOrp = estSecteurOrpailleurs ? (parseInt(etat.mineurs) || 0) : 0;
                const badgeOrp = (estSecteurOrpailleurs && !p.enCoursRehab)
                    ? `<div style="color:${nbOrp > 0 ? '#34d399' : '#fbbf24'}; font-size:0.82em; margin-top:2px; font-weight:700;">👷 Orpailleurs affectés : ${nbOrp}/10 (${st.debitMineurs} t/h)</div>`
                    : '';

                const totOuvCarte = (parseInt(etat.conducteurs) || 0) + (parseInt(etat.mecaniciens) || 0);
                const chefsReqCarte = totOuvCarte > 0 ? Math.ceil(totOuvCarte / (parseInt(CONFIG.ouvriersParChef) || 8)) : 0;
                const multChefCarte = (parseInt(etat.chefsEquipe) || 0) < chefsReqCarte ? (1 - (parseFloat(CONFIG.malusManqueChefPct) || 0.20)) : 1.0;

                const hasRseEau = Array.isArray(etat.cadres) && etat.cadres.includes('RSE');
                const nivEauTuile = Math.max(1, parseInt(etat.niveau, 10) || 1);
                const resEauTuile = Math.max(0, parseFloat(p.reserveReelle) || 0);
                const coutEauBase = (parseFloat(CONFIG.coutDossierPermisEau) || 1500) * nivEauTuile + Math.round(resEauTuile * 0.25);
                const coutPermisEau = hasRseEau ? Math.round(coutEauBase * 0.75) : Math.round(coutEauBase);
                const expEauMs = p.permisEauExpireAt ? new Date(p.permisEauExpireAt).getTime() : 0;
                const instEauMs = p.permisEauInstructionFinAt ? new Date(p.permisEauInstructionFinAt).getTime() : 0;
                const carenceEauMs = p.permisEauProchaineDemandeAt ? new Date(p.permisEauProchaineDemandeAt).getTime() : 0;
                const permisEauValide = (p.permisEauStatut === 'ACCORDE' && expEauMs > Date.now()) || (i === 0 && !p.permisEauStatut);

                const estEpuiseBadge = (parseFloat(p.reserveReelle) || 0) <= 0.05;
                let badgeTop = `<div class="ui green label">ACTIF • ${prof}m</div>`;
                if (p.enCoursRehab) badgeTop = `<div class="ui teal label">🌱 RÉHAB • ${prof}m</div>`;
                else if (estEpuiseBadge) badgeTop = `<div class="ui red label">ÉPUISÉ • ${prof}m</div>`;
                else if (st.estEnRoute) badgeTop = `<div class="ui orange label">🛣️ ROUTE • ${prof}m</div>`;
                else if (st.estEnDecapage) badgeTop = `<div class="ui orange label">🚧 DÉCAPAGE • ${prof}m</div>`;

                const alertesTuile = [
                    st.pisteBloqueeOpt3
                        ? `<div style="color:#ef4444; font-weight:800; margin-top:2px;">🛑 PISTE BLOQUÉE (Option 3) — Grue / Remorquage requis</div>`
                        : st.nbPannesSecteur > 0
                        ? `<div style="color:#f87171; font-weight:700; margin-top:2px;">🚨 ${st.nbPannesSecteur} engin(s) en panne</div>`
                        : '',
                    st.manqueEmployesSecteur ? `<div style="color:#fb923c; font-weight:700; margin-top:2px;">⚠️ Manque d'employés</div>` : ''
                ].join('');

                let blocPermisEauTuile = '';
                if (!p.enCoursRehab && (parseFloat(p.reserveReelle) || 0) > 0) {
                    if (permisEauValide) {
                        let finEauTxt = ' (inclus)';
                        if (expEauMs > Date.now()) {
                            const hRestEau = Math.max(1, Math.round((expEauMs - Date.now()) / 3600000));
                            const dEau = new Date(expEauMs);
                            const dateStr = dEau.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
                            const heureStr = dEau.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
                            finEauTxt = ` (~${hRestEau}h • exp. ${dateStr} ${heureStr})`;
                        }
                        blocPermisEauTuile = `<div style="color:#22d3ee; font-size:0.78em; margin-top:3px;">💧 Permis eau : <strong>OK</strong>${finEauTxt}</div>`;
                    } else if (p.permisEauStatut === 'EN_INSTRUCTION') {
                        const minInst = Math.max(1, Math.ceil((instEauMs - Date.now()) / 60000));
                        blocPermisEauTuile = `<div style="color:#fbbf24; font-size:0.78em; margin-top:3px;">⏳ Permis eau en instruction (~${minInst} min)</div>`;
                    } else if (p.permisEauStatut === 'REFUSE' && carenceEauMs > Date.now()) {
                        const minCar = Math.max(1, Math.ceil((carenceEauMs - Date.now()) / 60000));
                        blocPermisEauTuile = `<div style="color:#f87171; font-size:0.78em; margin-top:3px;">❌ Permis eau refusé (nouveau dossier dans ${minCar} min)</div>`;
                    } else {
                        const lblBtnEau = p.permisEauStatut === 'ACCORDE' ? '🔄 Renouveler permis eau' : '💧 Demander permis eau';
                        blocPermisEauTuile = `
                            <div style="margin-top:4px;">
                                <div style="color:#f87171; font-size:0.78em; font-weight:700;">⚠️ Permis eau requis pour le lavage</div>
                                <button class="ui mini teal button" style="margin-top:3px; padding:4px 8px;" onclick="event.stopPropagation(); demanderPermisEau(${p.id})">${lblBtnEau} (${coutPermisEau.toLocaleString()} €)</button>
                            </div>
                        `;
                    }
                }

                const debitLiveSec = (st.estEnRoute || st.estEnDecapage) ? 0 : +(((permisEauValide ? st.debitChaine : 0) + st.debitMineurs) * multChefCarte).toFixed(2);
                const resLiveInit = Math.max(0, parseFloat(p.reserveReelle) || 0);
                const estEpuiseLive = !p.enCoursRehab && resLiveInit <= 0.05;

                if (estEpuiseLive && (parseFloat(p.reserveReelle) || 0) > 0 && !window._reloadSecteurFinEnCours) {
                    window._reloadSecteurFinEnCours = true;
                    setTimeout(() => {
                        chargerEtatJeu().finally(() => {
                            setTimeout(() => { window._reloadSecteurFinEnCours = false; }, 5000);
                        });
                    }, 800);
                }

                let blocEtat = '';
                let infoTeneurHtml = p.enCoursRehab
                    ? `<div style="font-size:0.86em; color:#34d399;">Remise en état écologique</div>`
                    : `<div style="font-size:0.8em; color:${infoTerre.color}; font-weight:700;">${infoTerre.label}</div>
                       <div style="font-size:0.88em;"><span class="secteur-live-tonnes" data-tonnes="${resLiveInit}" data-debit="${debitLiveSec}" data-start="${Date.now()}">${Math.round(resLiveInit).toLocaleString()}</span> t (${p.pureteReelle} g/t)</div>`;

                if (p.enCoursRehab) {
                    const rest = Math.max(0, parseFloat(p.remblaiRestant) || 0);
                    const tot = Math.max(1, parseFloat(p.remblaiTotal) || rest);
                    const debitRehabReel = +(st.debitDecapage * multChefCarte).toFixed(2);
                    const restLive = Math.max(0, rest - debitRehabReel * heuresDejaEcoulees);
                    const pctRest = restLive <= 0.5 ? 0 : Math.max(1, Math.min(100, Math.round((restLive / tot) * 100)));
                    const secRest = (restLive > 0.5 && debitRehabReel > 0) ? Math.ceil((restLive / debitRehabReel) * 3600) : 0;
                    const finMs = (restLive > 0.5 && debitRehabReel > 0) ? (Date.now() + secRest * 1000) : 0;
                    const totMs = debitRehabReel > 0 ? Math.max(1000, (tot / debitRehabReel) * 3600 * 1000) : 1;

                    if (restLive <= 0.5 && !window._reloadSecteurFinEnCours) {
                        window._reloadSecteurFinEnCours = true;
                        setTimeout(() => {
                            chargerEtatJeu().finally(() => {
                                setTimeout(() => { window._reloadSecteurFinEnCours = false; }, 4000);
                            });
                        }, 500);
                    }

                    const hh = String(Math.floor(secRest / 3600)).padStart(2, '0');
                    const mm = String(Math.floor((secRest % 3600) / 60)).padStart(2, '0');
                    const ss = String(secRest % 60).padStart(2, '0');
                    const timerTxt = (finMs > 0 || debitRehabReel > 0) ? `⏳ Fin dans ${hh}h ${mm}m ${ss}s` : 'Requis : 🚜 + ⛏️ + 🚛';

                    blocEtat = `
                        <div style="color:#34d399; font-weight:700; margin-top:2px;">🌱 Remblai : <span class="secteur-live-tonnes" data-tonnes="${restLive}" data-debit="${debitRehabReel}" data-start="${Date.now()}">${Math.round(restLive).toLocaleString()}</span> / ${Math.round(tot).toLocaleString()} t</div>
                        <div style="background:#292524; height:6px; border-radius:3px; margin:3px 0; overflow:hidden;">
                            <div class="secteur-live-bar" style="background:#10b981; width:${pctRest}%; height:100%; transition:width 0.5s linear;"></div>
                        </div>
                        <div class="secteur-live-timer" data-fin="${finMs}" data-tot="${totMs}" style="color:${(finMs > 0 || debitRehabReel > 0) ? '#34d399' : '#f87171'}; font-weight:700;">${timerTxt}</div>
                        <div style="font-size:0.84em; color:#a8a29e;">${formaterDateFinPrecise(finMs)}</div>
                        ${alertesTuile}
                    `;
                } else if (st.estEnRoute) {
                    const restM = Math.max(0, parseFloat(p.routeRestanteMetres) || 0);
                    const totM = Math.max(1, parseFloat(p.routeTotalMetres) || restM);
                    const pctRestM = restM <= 0 ? 0 : Math.max(1, Math.min(100, Math.round((restM / totM) * 100)));
                    const debitRouteReelMh = +Math.min(st.plafondRouteMh, st.debitRouteMh * multChefCarte).toFixed(1);
                    const secRestM = debitRouteReelMh > 0 ? Math.ceil((restM / debitRouteReelMh) * 3600) : 0;
                    const finMsM = debitRouteReelMh > 0 ? (Date.now() + secRestM * 1000) : 0;
                    const totMsM = debitRouteReelMh > 0 ? Math.max(1000, (totM / debitRouteReelMh) * 3600 * 1000) : 1;

                    const hhM = String(Math.floor(secRestM / 3600)).padStart(2, '0');
                    const mmM = String(Math.floor((secRestM % 3600) / 60)).padStart(2, '0');
                    const ssM = String(secRestM % 60).padStart(2, '0');
                    const timerTxtM = debitRouteReelMh > 0 ? `⏳ Fin dans ${hhM}h ${mmM}m ${ssM}s (${debitRouteReelMh} m/h)` : 'Requis : 🚜 + 🚧 Niveleuse + 🛞 Compacteur';

                    blocEtat = `
                        <div style="color:#fbbf24; font-weight:700; margin-top:2px;">🛣️ Piste d'accès : <span class="secteur-live-tonnes" data-tonnes="${restM}" data-debit="${debitRouteReelMh}" data-start="${Date.now()}">${Math.round(restM).toLocaleString()}</span> / ${Math.round(totM).toLocaleString()} m</div>
                        <div style="background:#292524; height:6px; border-radius:3px; margin:3px 0; overflow:hidden;">
                            <div class="secteur-live-bar" style="background:#eab308; width:${pctRestM}%; height:100%; transition:width 0.5s linear;"></div>
                        </div>
                        <div class="secteur-live-timer" data-fin="${finMsM}" data-tot="${totMsM}" style="color:${debitRouteReelMh > 0 ? '#34d399' : '#f87171'}; font-weight:700;">${timerTxtM}</div>
                        <div style="font-size:0.84em; color:#a8a29e;">${formaterDateFinPrecise(finMsM)}</div>
                        ${alertesTuile}
                    `;
                } else if (st.estEnDecapage) {
                    const rest = Math.max(0, parseFloat(p.sterilesRestants) || 0);
                    const tot = Math.max(1, parseFloat(p.sterilesTotal) || rest);
                    const pctRest = rest <= 0 ? 0 : Math.max(1, Math.min(100, Math.round((rest / tot) * 100)));
                    const debitDecapReel = +(st.debitDecapage * multChefCarte).toFixed(2);
                    const secRest = debitDecapReel > 0 ? Math.ceil((rest / debitDecapReel) * 3600) : 0;
                    const finMs = debitDecapReel > 0 ? (Date.now() + secRest * 1000) : 0;
                    const totMs = debitDecapReel > 0 ? Math.max(1000, (tot / debitDecapReel) * 3600 * 1000) : 1;

                    const hh = String(Math.floor(secRest / 3600)).padStart(2, '0');
                    const mm = String(Math.floor((secRest % 3600) / 60)).padStart(2, '0');
                    const ss = String(secRest % 60).padStart(2, '0');
                    const timerTxt = debitDecapReel > 0 ? `⏳ Fin dans ${hh}h ${mm}m ${ss}s` : 'Requis : 🚜 + ⛏️ + 🚛';

                    blocEtat = `
                        <div style="color:#fb923c; font-weight:700; margin-top:2px;">🚧 Stériles : <span class="secteur-live-tonnes" data-tonnes="${rest}" data-debit="${debitDecapReel}" data-start="${Date.now()}">${Math.round(rest).toLocaleString()}</span> / ${Math.round(tot).toLocaleString()} t</div>
                        <div style="background:#292524; height:6px; border-radius:3px; margin:3px 0; overflow:hidden;">
                            <div class="secteur-live-bar" style="background:#f97316; width:${pctRest}%; height:100%; transition:width 0.5s linear;"></div>
                        </div>
                        <div class="secteur-live-timer" data-fin="${finMs}" data-tot="${totMs}" style="color:${debitDecapReel > 0 ? '#34d399' : '#f87171'}; font-weight:700;">${timerTxt}</div>
                        <div style="font-size:0.84em; color:#a8a29e;">${formaterDateFinPrecise(finMs)}</div>
                        ${alertesTuile}
                    `;
                } else {
                    const resEpuis = (parseFloat(p.reserveReelle) || 0) <= 0;
                    const badgeEquilibre = resEpuis
                        ? `<span style="color:#34d399;">🌱 Prêt pour réhabilitation</span>`
                        : st.affectes.length === 0 && nbOrp === 0
                        ? `<span style="color:#a8a29e;">Aucun engin</span>`
                        : st.debitChaine === 0 && nbOrp === 0
                        ? `<span style="color:#f87171;">⚠️ Chaîne incomplète</span>`
                        : st.estEquilibre
                        ? `<span style="color:#34d399;">⚖️ Rendement synchro</span>`
                        : `<span style="color:#fbbf24;">⚠️ Débits déséquilibrés</span>`;

                    const resRest = resLiveInit;
                    const resInit = Math.max(parseFloat(p.reserveReelle) || 0, parseFloat(p.reserveInitiale) || parseFloat(CONFIG.reserveParcelleMax) || 2500);
                    const pctRest = resRest <= 0 ? 0 : Math.max(1, Math.min(100, Math.round((resRest / resInit) * 100)));
                    const barColor = pctRest <= 20 ? '#ef4444' : pctRest <= 50 ? '#f59e0b' : '#10b981';

                    const debitExtractReel = +(((permisEauValide ? st.debitChaine : 0) + st.debitMineurs) * multChefCarte).toFixed(2);
                    const secRest = (resRest > 0 && debitExtractReel > 0) ? Math.ceil((resRest / debitExtractReel) * 3600) : 0;
                    const finMs = (resRest > 0 && debitExtractReel > 0) ? (Date.now() + secRest * 1000) : 0;
                    const totMs = debitExtractReel > 0 ? Math.max(1000, (resInit / debitExtractReel) * 3600 * 1000) : 1;

                    let finFosseStr = !permisEauValide ? '⏸️ Lavage industriel en attente permis' : 'À l’arrêt';
                    if (resRest <= 0) {
                        finFosseStr = 'Fosse épuisée';
                    } else if (debitExtractReel > 0) {
                        const hh = String(Math.floor(secRest / 3600)).padStart(2, '0');
                        const mm = String(Math.floor((secRest % 3600) / 60)).padStart(2, '0');
                        const ss = String(secRest % 60).padStart(2, '0');
                        finFosseStr = `⏳ Fin dans ${hh}h ${mm}m ${ss}s`;
                    }

                    const badgeStatutReel = !permisEauValide
                        ? `<span style="color:#f87171;">⏸️ Lavage bloqué (sans permis eau)</span>`
                        : badgeEquilibre;

                    blocEtat = `
                        <div style="color:#fbbf24; font-weight:700;">⚙️ Débit : ${debitExtractReel} t/h</div>
                        <div>${badgeStatutReel}</div>
                        ${alertesTuile}
                        <div style="margin-top:5px;">
                            <div style="background:#292524; height:6px; border-radius:3px; overflow:hidden; margin-bottom:3px;">
                                <div class="secteur-live-bar" style="background:${barColor}; width:${pctRest}%; height:100%; transition:width 0.5s linear;"></div>
                            </div>
                            <div class="secteur-live-timer" data-fin="${finMs}" data-tot="${totMs}" style="color:${permisEauValide ? '#38bdf8' : '#f87171'}; font-size:0.88em; font-weight:700;">${finFosseStr}</div>
                            <div style="font-size:0.82em; color:#a8a29e;">${formaterDateFinPrecise(finMs)}</div>
                        </div>
                    `;
                }
                const aEnginsExtraction = (st.counts.Chargement + st.counts.Tremie + st.counts.Convoyeur + st.counts.Traitement + st.counts.Lavage) > 0;
                const aEquipeRehab = st.counts.Decapage >= 1 && st.counts.Excavation >= 1 && st.counts.Transport >= 1 && !aEnginsExtraction;

                const btnChantier = p.enCoursRehab
                    ? `<button class="ui mini teal button" style="margin-top:6px;" onclick="event.stopPropagation(); ouvrirChantierSecteur(${i})">🏗️ Gérer le chantier</button>`
                    : estEpuiseLive
                    ? (() => {

                        const hasRse = Array.isArray(etat.cadres) && etat.cadres.includes('RSE');
                        const multRehab = parseFloat(etat.multNiveau) || 1;
                        const coutBrut = Math.round(((parseFloat(CONFIG.coutRehabilitationBase) || 3500) + prof * (parseFloat(CONFIG.coutRehabilitationParMetre) || 150)) * multRehab);
                        const coutRehab = hasRse ? Math.round(coutBrut * 0.75) : coutBrut;
                        const infoRehab = aEnginsExtraction
                            ? `<div style="color:#f87171; font-size:0.78em; margin-top:4px;">⚠️ Retirez d'abord les engins d'extraction</div>`
                            : !aEquipeRehab
                            ? `<div style="color:#fb923c; font-size:0.78em; margin-top:4px;">Requis : 🚜 + ⛏️ + 🚛</div>`
                            : `<div style="color:#34d399; font-size:0.78em; margin-top:4px;">✅ Équipe réhabilitation prête</div>`;
                        return `
                            ${infoRehab}
                            <div style="display:flex; flex-direction:column; gap:5px; margin-top:6px;">
                                <button class="ui mini yellow button" style="margin:0;" onclick="event.stopPropagation(); ouvrirChantierSecteur(${i})">🏗️ Gérer le chantier</button>
                                <button class="ui mini green button" style="margin:0;" ${!aEquipeRehab ? 'disabled' : ''} onclick="event.stopPropagation(); actionMine('rehabiliter', ${p.id})">🌱 Réhabiliter (${coutRehab.toLocaleString()} €)</button>
                            </div>
                        `;
                    })()
                    : st.estEnRoute
                    ? `<button class="ui mini orange button" style="margin-top:6px;" onclick="event.stopPropagation(); ouvrirChantierSecteur(${i})">🛣️ Construire route</button>`
                    : st.estEnDecapage
                    ? `<button class="ui mini orange button" style="margin-top:6px;" onclick="event.stopPropagation(); ouvrirChantierSecteur(${i})">🚜 Décaper</button>`
                    : `<button class="ui mini yellow button" style="margin-top:6px;" onclick="event.stopPropagation(); ouvrirChantierSecteur(${i})">🏗️ Gérer le chantier</button>`;

                const alerteBailEpuise = (p.isLeased && p.reserveReelle <= 0 && !p.enCoursRehab)
                    ? `<div style="color:#f87171; font-size:0.78em; font-weight:700; margin-top:4px;">⚠️ Bail épuisé : réhabilitation obligatoire sous 3j (sinon amende +30%, -25 pts notoriété & -15 pts Prestige) !</div>`
                    : '';

                div.innerHTML = `
                    ${badgeBailLocataire}
                    ${badgeTop}
                    <h4 style="margin:4px 0; color:${p.id === etat.parcelleActive ? '#fbbf24' : '#f5f5f4'};">${p.nom}</h4>
                    ${infoTeneurHtml}
                    <div style="margin-top:6px; padding:6px; background:rgba(0,0,0,0.35); border-radius:4px; font-size:0.82em;">
                        ${badgeOrp}
                        ${blocPermisEauTuile}
                        ${blocEtat}
                    </div>
                    ${alerteBailEpuise}
                    ${btnChantier}
                `;
            }
        } else if (p.enAttenteNouveauFilon && p.nouveauFilonAt) {
            const finMs = Number(p.nouveauFilonAt);
            const restMs = Math.max(0, finMs - Date.now());
            const delaiH = parseInt(CONFIG.delaiNouveauFilonHeures) || 24;
            const totMs = Math.max(1000, delaiH * 3600 * 1000);
            const pctRest = restMs <= 0 ? 0 : Math.min(100, Math.max(1, Math.round((restMs / totMs) * 100)));
            const secRest = Math.ceil(restMs / 1000);
            const hR = String(Math.floor(secRest / 3600)).padStart(2, '0');
            const mR = String(Math.floor((secRest % 3600) / 60)).padStart(2, '0');
            const sR = String(secRest % 60).padStart(2, '0');

            const enginsSurAttente = [
                ...(Array.isArray(etat.fleetAll) ? etat.fleetAll.filter(f => parseInt(f.parcelle_index, 10) === i) : []),
                ...(Array.isArray(etat.rentalsAll) ? etat.rentalsAll.filter(r => parseInt(r.parcelle_index, 10) === i) : [])
            ];
            const blocEnginsAttente = enginsSurAttente.length > 0
                ? `<div style="font-size:0.78em; color:#fbbf24; font-weight:700; margin-top:6px;">🚜 ${enginsSurAttente.length} engin(s) encore sur zone (à retirer via Ma Flotte)</div>`
                : `<div style="font-size:0.76em; color:#78716c; margin-top:6px;">🔒 Aucun engin sur zone — Secteur gelé</div>`;

            div.innerHTML = `
                <div class="ui grey label">⏳ EN ATTENTE • ${prof} m</div>
                <h4 style="margin:4px 0; color:#a8a29e;">${p.nom}</h4>
                <div style="font-size:0.82em; color:#d6d3d1;">Filon refusé — Nouveau secteur :</div>
                <div style="background:#292524; height:6px; border-radius:3px; margin:5px 0; overflow:hidden;">
                    <div class="forage-live-bar" style="background:#38bdf8; width:${pctRest}%; height:100%; transition:width 0.5s linear;"></div>
                </div>
                <div id="forage-timer-${i}" data-prefix="Dispo dans" data-fin="${finMs}" data-tot="${totMs}" style="font-size:0.82em; color:#38bdf8; font-weight:700;">⏳ Dispo dans ${hR}h ${mR}m ${sR}s</div>
                <div style="font-size:0.78em; color:#a8a29e; margin-top:2px;">${formaterDateFinPrecise(finMs)}</div>
                ${blocEnginsAttente}
            `;
        } else if (p.enCoursForage && p.forageFinAt) {
            const finMs = Number(p.forageFinAt);
            const restMs = Math.max(0, finMs - Date.now());
            const totMs = Math.max(1, Number(p.forageTotalMs) || 3600000);
            const pctRest = restMs <= 0 ? 0 : Math.min(100, Math.max(1, Math.round((restMs / totMs) * 100)));
            const secRest = Math.ceil(restMs / 1000);
            const hR = String(Math.floor(secRest / 3600)).padStart(2, '0');
            const mR = String(Math.floor((secRest % 3600) / 60)).padStart(2, '0');
            const sR = String(secRest % 60).padStart(2, '0');
            const estVipForage = Boolean(etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());
            const badgeVipForage = estVipForage ? `<div style="margin-top:2px;">👑 +${Math.round((parseFloat(CONFIG.vipBonusVitesseForagePct) || 0.20) * 100)}%</div>` : '';

            const nbForSec = Math.max(1, parseInt(p.forageNbForeuses, 10) || 1);
            div.innerHTML = `
                <div class="ui orange label" style="line-height:1.3;">🛢️ FORAGE (${nbForSec} foreuse${nbForSec > 1 ? 's' : ''}) • ${prof} m${badgeVipForage}</div>
                <h4 style="margin:4px 0; color:#fbbf24;">${p.nom}</h4>
                <div style="font-size:0.82em; color:#fb923c; font-weight:700;">Carottage restant (${pctRest}%)</div>
                <div style="background:#292524; height:6px; border-radius:3px; margin:5px 0; overflow:hidden;">
                    <div class="forage-live-bar" style="background:#f97316; width:${pctRest}%; height:100%; transition:width 0.5s linear;"></div>
                </div>
                <div id="forage-timer-${i}" data-fin="${finMs}" data-tot="${totMs}" style="font-size:0.82em; color:#34d399; font-weight:700;">⏳ Fin dans ${hR}h ${mR}m ${sR}s</div>
                <div style="font-size:0.78em; color:#a8a29e; margin-top:2px;">${formaterDateFinPrecise(finMs)}</div>
                <button class="ui mini yellow basic button" style="margin-top:6px;" onclick="event.stopPropagation(); ouvrirChantierSecteur(${i})">🏗️ Gérer le matériel</button>
            `;
        } else {
            const vitForage = Math.max(0.5, parseFloat(CONFIG.vitesseForageMetresHeure) || 5);
            const hasGeo = Array.isArray(etat.cadres) && etat.cadres.includes('GEOLOGUE');
            const estVipCarte = Boolean(etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());
            const multVipForage = estVipCarte ? Math.max(0.2, 1 - (parseFloat(CONFIG.vipBonusVitesseForagePct) || 0.20)) : 1;
            const nivReqTuile = prof <= maxP ? 1 : (prof <= maxM ? 2 : 3);
            const foreusesTuileList = [
                ...(Array.isArray(etat.fleetAll) ? etat.fleetAll : []),
                ...(Array.isArray(etat.rentalsAll) ? etat.rentalsAll : [])
            ].filter(e => parseInt(e.parcelle_index, 10) === i && (e.categorie || '').toLowerCase().includes('forag'));
            const foreusesSurTuile = foreusesTuileList.length;
            const puissTuile = foreusesTuileList.reduce((acc, f) => {
                const g = (f.gabarit || '').toLowerCase();
                const nivGab = g.includes('g') ? 3 : (g === 'moyen' ? 2 : 1);
                return acc + (1 + Math.max(0, nivGab - nivReqTuile) * 0.5);
            }, 0);
            const diviseurFor = Math.max(1, puissTuile);
            let dureeH = Math.max(1, +(((prof / vitForage) * multVipForage * (hasGeo ? 0.7 : 1)) / diviseurFor).toFixed(1));

            const nivCarTuile = Math.max(1, parseInt(etat.niveau, 10) || 1);
            const coutCarBrutTuile = (parseFloat(CONFIG.coutCarottage) || 400) * nivCarTuile + (prof * 15);
            const coutCarAfficheTuile = hasGeo ? Math.round(coutCarBrutTuile * 0.7) : coutCarBrutTuile;

            div.innerHTML = `
                ${badgeBailLocataire}
                <div class="ui label">VIERGE • ${prof} m</div>
                <h4 style="margin:4px 0; color:#a8a29e;">${p.nom}</h4>
                <div style="font-size:0.82em; color:#fbbf24; margin-bottom:2px;">🛢️ Requis : ${badgeForeuse}${foreusesSurTuile > 0 ? ` (${foreusesSurTuile} affectée${foreusesSurTuile > 1 ? 's' : ''})` : ''}</div>
                <div style="font-size:0.82em; color:#a8a29e;">Sonder : ${coutCarAfficheTuile.toLocaleString()} € (⏳ ~${formaterDureeHeuresMin(dureeH)}${estVipCarte ? ' 👑' : ''})</div>
                <button class="ui mini orange button" style="margin-top:6px;" onclick="event.stopPropagation(); ouvrirChantierSecteur(${i})">🛢️ Sonder</button>
            `;
        }

        div.onclick = () => {
            if (p.enAttenteNouveauFilon && p.nouveauFilonAt && Date.now() < Number(p.nouveauFilonAt)) {
                afficherToast(`⏳ ${p.nom} est en attente d'un nouveau filon : aucune opération possible avant la fin du compte à rebours.`, true);
                return;
            }
            ouvrirChantierSecteur(i);
        };
        grid.appendChild(div);
        } catch (errTile) {
            console.error(`Erreur rendu tuile secteur ${i} :`, errTile);
        }
    });

    const tabBaux = document.getElementById('tab-baux');
    if (tabBaux && tabBaux.style.display !== 'none' && typeof chargerPanneauBauxParcelles === 'function') {
        chargerPanneauBauxParcelles();
    }
}

function majSliderMarge() {
    const val = parseInt(document.getElementById('negoc-marge').value);
    document.getElementById('negoc-marge-label').innerText = (val > 0 ? '+' : '') + val + '%';
    dessinerClientsMarche();
}

function dessinerClientsMarche() {
    const tbody = document.getElementById('clients-list');
    if (!tbody || !market.clients) return;

    const margePct = parseInt(document.getElementById('negoc-marge').value) || 0;
    const marge = margePct / 100;
    const multMkt = parseFloat(etat.multNiveau) || 1;
    const estVipClients = Boolean(etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());

    tbody.innerHTML = market.clients.map(c => {
        const prixBaseNiv = c.prix_base_gramme * multMkt;
        const prixOffre = (prixBaseNiv * (1 + marge)).toFixed(2);
        const maxVendable = Math.min(Math.floor(etat.stockOr), Math.floor(c.demande_grammes));

        let badgeType = 'blue';
        if (c.type_client === 'Particulier') badgeType = 'green';
        if (c.type_client === 'Événementiel') badgeType = 'orange';

        const margeMaxClient = parseFloat(c.marge_acceptee_max) || 0;
        const margePctArrondi = Math.round(margeMaxClient * 100);
        const prixMaxVip = (prixBaseNiv * (1 + margePctArrondi / 100)).toFixed(2);
        const badgePrixVip = estVipClients
            ? `<div style="font-size:0.8em; color:#fbbf24; font-weight:700; margin-top:2px;">👑 (${prixMaxVip} €/g)</div>`
            : '';

        const infoEtude = market.etudeDebloquee && c.marge_acceptee_max !== null
            ? `<span class="money-text">+${margePctArrondi}%</span>${badgePrixVip}`
            : `<span style="color:#78716c;">🔒 Étude requise</span>`;

        return `
            <tr>
                <td><strong>${c.nom}</strong></td>
                <td><span class="ui ${badgeType} label">${c.type_client}</span></td>
                <td>${c.secteur}</td>
                <td><strong>${Math.round(c.demande_grammes).toLocaleString()} g</strong></td>
                <td>${prixBaseNiv.toFixed(2)} €/g</td>
                <td class="gold-text">${prixOffre} €/g</td>
                <td>${infoEtude}</td>
                <td>
                    <div class="ui action input" style="min-width: 140px;">
                        <input type="number" id="qte-client-${c.id}" min="1" max="${maxVendable}" value="${maxVendable > 0 ? maxVendable : ''}" placeholder="g">
                        <button class="ui yellow mini button" onclick="vendreAuClient(${c.id})" ${maxVendable <= 0 ? 'disabled' : ''}>📋 Offrir</button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
    dessinerOffresEnAttente();

}

async function actionMine(type, payload = null) {
    const res = await fetch('/api/game/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, payload })
    });
    const data = await res.json();
    if (data.success) {
        afficherToast(data.message, false);
        await chargerEtatJeu();
    } else {
        afficherToast(data.error, true);
    }
}

async function demanderPermisEau(parcelleIndex) {
    const res = await fetch('/api/game/request-water-permit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parcelleIndex })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerEtatJeu();
}

async function vendreAuClient(clientId) {
    const input = document.getElementById('qte-client-' + clientId);
    const quantiteGrammes = parseFloat(input.value);
    const margeDemandee = (parseInt(document.getElementById('negoc-marge').value) || 0) / 100;

    const res = await fetch('/api/game/sell-client', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, quantiteGrammes, margeDemandee })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    await chargerEtatJeu();
}

function dessinerOffresEnAttente() {
    const tbody = document.getElementById('pending-orders-list');
    if (!tbody) return;
    const orders = Array.isArray(etat.pendingOrders) ? etat.pendingOrders : [];
    if (orders.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#a8a29e;">Aucune offre de vente en attente pour le prochain cycle de 4h.</td></tr>';
        return;
    }

    let totalQte = 0;
    let totalMontant = 0;
    let sommeMargePonderee = 0;

    const rowsHtml = orders.map(o => {
        const qte = parseFloat(o.quantite_grammes) || 0;
        const prixU = parseFloat(o.prix_unitaire) || 0;
        const marge = parseFloat(o.marge_demandee) || 0;
        const mPct = Math.round(marge * 100);
        const totalLigne = qte * prixU;

        totalQte += qte;
        totalMontant += totalLigne;
        sommeMargePonderee += qte * marge;

        return `
            <tr>
                <td><strong>${o.client_nom}</strong></td>
                <td class="gold-text"><strong>${qte.toLocaleString()} g</strong></td>
                <td>${prixU.toFixed(2)} €/g</td>
                <td>${mPct >= 0 ? '+' : ''}${mPct}%</td>
                <td class="money-text"><strong>${Math.round(totalLigne).toLocaleString()} €</strong></td>
                <td><button class="ui mini red button" onclick="annulerOffreVente(${o.id})">↩️ Annuler</button></td>
            </tr>
        `;
    }).join('');

    const prixMoyen = totalQte > 0 ? (totalMontant / totalQte) : 0;
    const margeMoyPct = totalQte > 0 ? Math.round((sommeMargePonderee / totalQte) * 100) : 0;

    const totalRowHtml = `
        <tr style="background:rgba(251, 191, 36, 0.14); border-top:2px solid #d97706;">
            <td><strong style="color:#fbbf24;">📊 TOTAL (${orders.length} offre${orders.length > 1 ? 's' : ''})</strong></td>
            <td class="gold-text"><strong>${Math.round(totalQte).toLocaleString()} g</strong></td>
            <td><strong style="color:#38bdf8;">${prixMoyen.toFixed(2)} €/g</strong> <small style="color:#a8a29e;">(moy.)</small></td>
            <td><strong>${margeMoyPct >= 0 ? '+' : ''}${margeMoyPct}%</strong></td>
            <td class="money-text"><strong style="font-size:1.05em;">${Math.round(totalMontant).toLocaleString()} €</strong></td>
            <td></td>
        </tr>
    `;

    tbody.innerHTML = rowsHtml + totalRowHtml;
}


async function annulerOffreVente(orderId) {
    const res = await fetch('/api/game/cancel-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerEtatJeu();
}

window._salesHistPage = { CLIENTS: 1, PDG: 1, PROMOTEUR: 1 };

async function chargerHistoriqueVentes(type = 'CLIENTS', page = 1) {
    const cat = (type || 'CLIENTS').toUpperCase();
    const tbodyId = cat === 'CLIENTS' ? 'sales-history-list' : `sales-history-list-${cat}`;
    const tbody = document.getElementById(tbodyId);
    if (!tbody) return;
    const targetPage = Math.max(1, parseInt(page, 10) || 1);
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#a8a29e;">Chargement de l’historique...</td></tr>';

    const res = await fetch(`/api/game/sales-logs?type=${cat}&page=${targetPage}`);
    if (!res.ok) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#f87171;">Erreur de chargement.</td></tr>';
        return;
    }
    const payload = await res.json();
    const rows = Array.isArray(payload) ? payload : (payload.rows || []);
    window._salesLogsCache = rows;
    const curPage = payload.page || targetPage;
    const totPages = payload.totalPages || 1;
    const totRows = payload.total ?? rows.length;
    window._salesHistPage[cat] = curPage;

    const elPageInfo = document.getElementById(`sales-hist-page-info-${cat}`);
    if (elPageInfo) elPageInfo.innerText = `Page ${curPage} / ${totPages} (${totRows})`;
    const btnPrev = document.getElementById(`btn-hist-prev-${cat}`);
    if (btnPrev) btnPrev.disabled = curPage <= 1;
    const btnNext = document.getElementById(`btn-hist-next-${cat}`);
    if (btnNext) btnNext.disabled = curPage >= totPages;

    if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#a8a29e;">Aucune opération enregistrée dans cette catégorie pour le moment.</td></tr>';
        return;
    }

    tbody.innerHTML = rows.map((r, idx) => {
        const dt = new Date(r.resolved_at || r.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        const qteOffre = parseFloat(r.quantite_grammes) || 0;
        const qteVendue = parseFloat(r.quantite_vendue) || 0;
        const prixU = parseFloat(r.prix_unitaire) || 0;
        const mPct = Math.round((parseFloat(r.marge_demandee) || 0) * 100);
        const net = parseFloat(r.montant_net) || 0;
        const st = (r.statut || '').toUpperCase();

        let badge = `<span class="ui label">${st}</span>`;
        if (st === 'VENDU' || st === 'PARTIEL') {
            badge = `<span class="ui green label">${st === 'PARTIEL' ? '⚠️ Partiel' : '✅ Vendu'}</span>`;
        } else if (st === 'ACHAT_PDG') {
            badge = `<span class="ui blue label">🪙 Acheté</span>`;
        } else if (st === 'REFUSE') {
            badge = `<span class="ui red label">❌ Refusé</span>`;
        } else if (st === 'EN_ATTENTE') {
            badge = `<span class="ui yellow label">⏳ En attente</span>`;
        }

        const resumeGain = net > 0
            ? `<strong class="money-text">+${Math.round(net).toLocaleString()} €</strong> (${qteVendue.toLocaleString()} g)`
            : net < 0
            ? `<strong style="color:#38bdf8;">${Math.round(net).toLocaleString()} €</strong> (+${qteVendue.toLocaleString()} g)`
            : `<span style="color:#a8a29e;">0 € (${qteVendue.toLocaleString()} g)</span>`;

        return `
            <tr>
                <td style="color:#a8a29e; font-size:0.88em;">${dt}</td>
                <td><strong>${r.client_nom}</strong></td>
                <td class="gold-text">${qteOffre.toLocaleString()} g</td>
                <td>${prixU.toFixed(2)} €/g (${mPct >= 0 ? '+' : ''}${mPct}%)</td>
                <td>${resumeGain}</td>
                <td>
                    ${r.statut !== 'EN_ATTENTE'
                        ? `<span onclick="ouvrirDetailVenteClient(${idx})" title="Cliquez pour voir le détail de la résolution" style="cursor:pointer; display:inline-flex; align-items:center; gap:4px;">${badge}<small style="color:#fbbf24;">🔍</small></span>`
                        : badge}
                </td>
            </tr>
        `;
    }).join('');
}

window._salesLogsCache = [];

function ouvrirDetailVenteClient(index) {
    const r = (window._salesLogsCache || []).at(index);
    if (!r) return;

    const qteInit = parseFloat(r.quantite_grammes) || 0;
    const qteVendue = parseFloat(r.quantite_vendue) || 0;
    const qteRestituee = Math.max(0, +(qteInit - qteVendue).toFixed(1));
    const prixU = parseFloat(r.prix_unitaire) || 0;
    const mPct = Math.round((parseFloat(r.marge_demandee) || 0) * 100);
    const net = parseFloat(r.montant_net) || 0;
    const dateRes = r.resolved_at ? new Date(r.resolved_at).toLocaleString('fr-FR') : '---';
    const brutEstime = +(qteVendue * prixU).toFixed(2);
    const taxeEstimee = Math.max(0, +(brutEstime - net).toFixed(2));
    const lignesMotif = (r.motif_resolution || '').split('\n');
    const explication = lignesMotif[0]
        ? lignesMotif[0]
        : 'Vente archivée avant la mise en place du détail automatique de résolution (partage au prorata selon tarif et notoriété mondiale).';
    const blocConcurrenceHtml = lignesMotif[1]
        ? `<div style="background:rgba(251,191,36,0.10); border-left:4px solid #fbbf24; padding:10px 12px; border-radius:6px; color:#fef3c7; font-size:0.88em; line-height:1.45; margin-bottom:14px;">${lignesMotif[1]}</div>`
        : '';

    let overlay = document.getElementById('modal-detail-vente');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'modal-detail-vente';
        overlay.className = 'modal-overlay';
        overlay.onclick = (e) => { if (e.target === overlay) overlay.style.display = 'none'; };
        document.body.appendChild(overlay);
    }

    overlay.innerHTML = `
        <div class="modal-box" style="max-width:480px; border:1px solid #fbbf24;">
            <h3 style="color:#fbbf24; margin-top:0; border-bottom:1px solid #44403c; padding-bottom:10px;">
                📋 Détail de la Vente — ${r.client_nom}
            </h3>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; font-size:0.92em; margin-bottom:14px;">
                <div style="background:#1c1917; padding:8px 10px; border-radius:6px;">
                    <div style="color:#a8a29e; font-size:0.82em;">Statut</div>
                    <strong style="color:#f5f5f4;">${r.statut}</strong>
                </div>
                <div style="background:#1c1917; padding:8px 10px; border-radius:6px;">
                    <div style="color:#a8a29e; font-size:0.82em;">Clôture</div>
                    <strong style="color:#f5f5f4;">${dateRes}</strong>
                </div>
                <div style="background:#1c1917; padding:8px 10px; border-radius:6px;">
                    <div style="color:#a8a29e; font-size:0.82em;">Quantité proposée / vendue</div>
                    <strong style="color:#34d399;">${qteVendue.toLocaleString()} g</strong> / ${qteInit.toLocaleString()} g
                </div>
                <div style="background:#1c1917; padding:8px 10px; border-radius:6px;">
                    <div style="color:#a8a29e; font-size:0.82em;">Or restitué au coffre</div>
                    <strong style="color:#fb923c;">${qteRestituee.toLocaleString()} g</strong>
                </div>
                <div style="background:#1c1917; padding:8px 10px; border-radius:6px;">
                    <div style="color:#a8a29e; font-size:0.82em;">Tarif négocié</div>
                    <strong style="color:#fbbf24;">${prixU.toFixed(2)} €/g (${mPct >= 0 ? '+' : ''}${mPct}%)</strong>
                </div>
                <div style="background:#1c1917; padding:8px 10px; border-radius:6px;">
                    <div style="color:#a8a29e; font-size:0.82em;">Montant net encaissé</div>
                    <strong style="color:#34d399;">+${Math.round(net).toLocaleString()} €</strong>${qteVendue > 0 ? `<div style="color:#a8a29e; font-size:0.78em;">Brut : ${Math.round(brutEstime).toLocaleString()} € • Taxe : -${Math.round(taxeEstimee).toLocaleString()} €</div>` : ''}
                </div>
            </div>
            ${blocConcurrenceHtml}
            <div style="background:rgba(56,189,248,0.1); border-left:4px solid #38bdf8; padding:10px 12px; border-radius:6px; color:#e0f2fe; font-size:0.9em; line-height:1.45; margin-bottom:14px;">
                <strong>💡 Analyse du marché (Prix & Notoriété) :</strong><br>${explication}
            </div>
            <button type="button" class="ui fluid yellow button" onclick="document.getElementById('modal-detail-vente').style.display='none'">Fermer</button>
        </div>
    `;
    overlay.style.display = 'flex';
}

function afficherModaleEvenement(ev) {
    const modal = document.getElementById('eventModal');
    document.getElementById('eventTitle').innerText = '⚠️ ' + ev.titre;
    document.getElementById('eventDesc').innerText = ev.desc;
    const choicesDiv = document.getElementById('eventChoices');
    choicesDiv.innerHTML = '';

    ev.choix.forEach(c => {
        const btn = document.createElement('button');
        btn.className = 'ui fluid yellow button';
        btn.innerText = c.texte;
        btn.onclick = async () => {
            await fetch('/api/game/event-choice', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ choiceId: c.id })
            });
            modal.classList.remove('open');
            await chargerEtatJeu();
        };
        choicesDiv.appendChild(btn);
    });
    modal.classList.add('open');
}

function majBadgeVipHeader() {
    const badge = document.getElementById('nav-vip-status-badge');
    if (!badge) return;
    const finMs = etat.vipUntil ? new Date(etat.vipUntil).getTime() : 0;
    const restMs = finMs - Date.now();
    const turboFinMs = etat.turboUntil ? new Date(etat.turboUntil).getTime() : 0;
    const turboRestMs = turboFinMs - Date.now();

    const morceaux = [];
    if (etat.vipActif && restMs > 0) {
        const totMin = Math.floor(restMs / 60000);
        const jours = Math.floor(totMin / 1440);
        const heures = Math.floor((totMin % 1440) / 60);
        const mins = totMin % 60;
        const tempsStr = jours > 0 ? `${jours}j ${String(heures).padStart(2, '0')}h` : `${heures}h ${String(mins).padStart(2, '0')}m`;
        morceaux.push(`👑 VIP (${tempsStr})`);
    }
    if (etat.turboActif && turboRestMs > 0) {
        const totMinT = Math.floor(turboRestMs / 60000);
        const hT = Math.floor(totMinT / 60);
        const mT = totMinT % 60;
        morceaux.push(`⚡ Turbo +${Math.round((parseFloat(CONFIG.vipBonusTurboPct) || 0.20) * 100)}% (${hT}h${String(mT).padStart(2, '0')})`);
    }

    if (morceaux.length > 0) {
        badge.style.background = 'rgba(245, 158, 11, 0.16)';
        badge.style.border = '1px solid #fbbf24';
        badge.style.color = '#fbbf24';
        badge.innerText = morceaux.join(' • ');
    } else {
        badge.style.background = '#292524';
        badge.style.border = '1px solid #57534e';
        badge.style.color = '#a8a29e';
        badge.innerText = 'Statut Standard';
    }
}

function changerOnglet(nomOnglet, elMenu) {
    document.querySelectorAll('.tab-section').forEach(el => el.style.display = 'none');
    document.getElementById('tab-' + nomOnglet).style.display = 'block';
    document.querySelectorAll('.pole-subnav .item').forEach(el => {
        el.classList.remove('active');
        el.style.background = 'transparent';
        el.style.color = '#a8a29e';
        el.style.borderBottom = '2px solid transparent';
        el.style.padding = '5px 12px';
        el.style.borderRadius = '6px';
        el.style.fontWeight = '600';
    });
    if (elMenu && elMenu.classList.contains('item')) {
        elMenu.classList.add('active');
        elMenu.style.background = 'rgba(251,191,36,0.14)';
        elMenu.style.color = '#fbbf24';
        elMenu.style.fontWeight = '800';
    }
    document.querySelectorAll('.gm-drop.open').forEach(d => d.classList.remove('open'));

    const btnTchat = document.getElementById('nav-tchat');
    if (btnTchat) {
        if (nomOnglet === 'tchat') {
            btnTchat.style.background = 'linear-gradient(180deg, #fbbf24 0%, #d97706 100%)';
            btnTchat.style.color = '#141210';
            btnTchat.style.fontWeight = '800';
        } else {
            btnTchat.style.background = 'transparent';
            btnTchat.style.color = '#d6d3d1';
            btnTchat.style.fontWeight = '700';
        }
    }

    const poleAssocie = POLE_PAR_ONGLET[nomOnglet];
    if (poleAssocie) {
        selectionnerPole(poleAssocie, false);
    } else if (nomOnglet === 'vip' || nomOnglet === 'tchat') {
        selectionnerPole(null, false);
    }
    if (nomOnglet === 'baux' && typeof chargerPanneauBauxParcelles === 'function') {
        chargerPanneauBauxParcelles();
    }
    if (nomOnglet === 'clients') {
        styliserSousOngletsVentes('.clients-subnav-btn', document.querySelector('.clients-subnav-btn.yellow') || document.querySelector('.clients-subnav-btn'));
        styliserSousOngletsVentes('.pdg-subnav-btn', document.querySelector('.pdg-subnav-btn.yellow') || document.querySelector('.pdg-subnav-btn'));
        styliserSousOngletsVentes('.prom-subnav-btn', document.querySelector('.prom-subnav-btn.yellow') || document.querySelector('.prom-subnav-btn'));
        chargerHistoriqueVentes('CLIENTS', window._salesHistPage.CLIENTS || 1);
        chargerHistoriqueVentes('PDG', window._salesHistPage.PDG || 1);
        chargerHistoriqueVentes('PROMOTEUR', window._salesHistPage.PROMOTEUR || 1);
        chargerMarcheOrPdg();
        majApercuPromoteur();
    }
}

function styliserSousOngletsVentes(selector, btnActif) {
    document.querySelectorAll(selector).forEach(b => {
        b.classList.remove('yellow');
        b.style.background = '#1c1917';
        b.style.color = '#d6d3d1';
        b.style.border = '1px solid #44403c';
        b.style.borderBottom = '2px solid transparent';
        b.style.fontSize = '0.88em';
        b.style.padding = '7px 14px';
    });
    if (btnActif) {
        btnActif.style.background = '#292524';
        btnActif.style.color = '#fbbf24';
        btnActif.style.border = '1px solid #78350f';
        btnActif.style.borderBottom = '2px solid #fbbf24';
    }
}

function afficherSousOngletClients(subId, btnEl) {
    document.querySelectorAll('.clients-subtab').forEach(el => el.style.display = 'none');
    const cible = document.getElementById(subId);
    if (cible) cible.style.display = 'block';
    styliserSousOngletsVentes('.clients-subnav-btn', btnEl);
    if (subId === 'sub-clients-encours') dessinerOffresEnAttente();
    if (subId === 'sub-clients-historique') chargerHistoriqueVentes('CLIENTS', window._salesHistPage.CLIENTS || 1);
}

function afficherSousOngletPdg(subId, btnEl) {
    document.querySelectorAll('.pdg-subtab').forEach(el => el.style.display = 'none');
    const cible = document.getElementById(subId);
    if (cible) cible.style.display = 'block';
    styliserSousOngletsVentes('.pdg-subnav-btn', btnEl);
    if (subId === 'sub-pdg-mes-ventes' || subId === 'sub-pdg-les-ventes') chargerMarcheOrPdg();
    if (subId === 'sub-pdg-historique') chargerHistoriqueVentes('PDG', window._salesHistPage.PDG || 1);
}

function afficherSousOngletPromoteur(subId, btnEl) {
    document.querySelectorAll('.prom-subtab').forEach(el => el.style.display = 'none');
    const cible = document.getElementById(subId);
    if (cible) cible.style.display = 'block';
    styliserSousOngletsVentes('.prom-subnav-btn', btnEl);
    if (subId === 'sub-prom-vente') majApercuPromoteur();
    if (subId === 'sub-prom-courbe') {
        const coursPromActuel = +((parseFloat(market.coursOr) || 60) * (parseFloat(market.tauxPromoteur) || 0.82)).toFixed(2);
        const histProm = (Array.isArray(market.historiquePromoteur) && market.historiquePromoteur.length > 0)
            ? market.historiquePromoteur
            : [{ label: 'Actuel', cours: coursPromActuel }];
        dessinerGraphiqueCours(histProm, 'chartCoursPromoteur', '#34d399');
    }
    if (subId === 'sub-prom-historique') chargerHistoriqueVentes('PROMOTEUR', window._salesHistPage.PROMOTEUR || 1);
}

function afficherSousOngletVentes(subId, btnEl) {
    document.querySelectorAll('.sales-subtab').forEach(el => el.style.display = 'none');
    const cible = document.getElementById(subId);
    if (cible) cible.style.display = 'block';
    document.querySelectorAll('.sales-subnav-btn').forEach(b => b.classList.remove('yellow'));
    if (btnEl) btnEl.classList.add('yellow');
    if (subId === 'sub-vente-clients') chargerHistoriqueVentes('CLIENTS', window._salesHistPage.CLIENTS || 1);
    if (subId === 'sub-vente-pdg') {
        const elPrix = document.getElementById('gold-market-prix');
        if (elPrix && !elPrix.dataset.edited) {
            elPrix.value = (parseFloat(market.coursOr) || parseFloat(CONFIG.coursOrInitial) || 60).toFixed(2);
        }
        majApercuLotOrPdg();
        chargerMarcheOrPdg();
        chargerHistoriqueVentes('PDG', window._salesHistPage.PDG || 1);
    }
    if (subId === 'sub-vente-promoteur') {
        majApercuPromoteur();
        const coursPromActuel = +((parseFloat(market.coursOr) || 60) * (parseFloat(market.tauxPromoteur) || 0.82)).toFixed(2);
        const histProm = (Array.isArray(market.historiquePromoteur) && market.historiquePromoteur.length > 0)
            ? market.historiquePromoteur
            : [{ label: 'Actuel', cours: coursPromActuel }];
        dessinerGraphiqueCours(histProm, 'chartCoursPromoteur', '#34d399');
        chargerHistoriqueVentes('PROMOTEUR', window._salesHistPage.PROMOTEUR || 1);
    }
}

function majApercuLotOrPdg() {
    const qte = Math.max(0, Math.floor(parseFloat(document.getElementById('gold-market-qte')?.value) || 0));
    const prixGr = Math.max(0, parseFloat(document.getElementById('gold-market-prix')?.value) || 0);
    const total = Math.round(qte * prixGr);
    const elApercu = document.getElementById('gold-market-total-apercu');
    if (elApercu) elApercu.innerText = `${total.toLocaleString()} €`;
}

function majApercuPromoteur() {
    const coursOr = parseFloat(market.coursOr) || parseFloat(CONFIG.coursOrInitial) || 60;
    const tauxProm = parseFloat(market.tauxPromoteur) || 0.82;
    const prixGr = +(coursOr * tauxProm).toFixed(2);
    const elPct = document.getElementById('prom-taux-pct');
    const elPrix = document.getElementById('prom-prix-gramme');
    const elQte = document.getElementById('prom-qte-grammes');
    const elGain = document.getElementById('prom-gain-estime');

    if (elPct) elPct.innerText = `${Math.round(tauxProm * 100)}%`;
    if (elPrix) elPrix.innerText = `${prixGr.toFixed(2)} €/g`;
    if (elQte && elGain) {
        const qte = Math.max(0, Math.floor(parseFloat(elQte.value) || 0));
        const taxeBase = parseFloat(CONFIG.taxeMiniere) || 0.08;
        const hasDAF = Array.isArray(etat.cadres) && etat.cadres.includes('DAF');
        const taxe = hasDAF ? Math.max(0, taxeBase - 0.02) : taxeBase;
        const netEstime = Math.round(qte * prixGr * (1 - taxe));
        elGain.innerText = `${netEstime.toLocaleString()} €`;
    }
}

async function vendreAuPromoteur() {
    const quantiteGrammes = parseFloat(document.getElementById('prom-qte-grammes')?.value || 0);
    const res = await fetch('/api/game/sell-promoter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantiteGrammes })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        majApercuPromoteur();
        await chargerHistoriqueVentes('PROMOTEUR', 1);
    }
}

function confirmerChangementNiveau() {
    const nivActuel = Math.max(1, parseInt(etat.niveau) || 1);
    const prochain = nivActuel + 1;
    const lib = prochain > 10 ? `Rang Entreprise ${prochain - 10}` : `Niveau Géologique ${prochain}/10 (fosses jusqu'à ${Math.min(1000, prochain * 100)} m)`;
    if (!confirm(`🏆 EXPANSION — PASSAGE AU ${lib.toUpperCase()}\n\n• Vous conservez 100% de votre flotte d'engins, votre personnel, vos cadres et votre capital.\n• Vous débloquez des gisements plus profonds et plus vastes (jusqu'à 1 000 m).\n• Vous gagnez au moins +100 Points de Prestige (bonus permanent sur votre production d'or).\n\nConfirmer le passage au ${lib} ?`)) return;
    actionMine('changer_niveau');
}

window._rankCache = { joueurs: [], alliances: [], myCid: 0, maxMembres: 10, hof: [], referrals: null, votes: null };
window._rankSort = {
    general: { col: 'niveau', dir: 'desc' },
    industrie: { col: 'foreuses', dir: 'desc' },
    alliances: { col: 'niveau_alliance', dir: 'desc' },
    pantheon: { col: 'season_number', dir: 'desc' }
};

function afficherSousOngletClassement(subId, btnEl) {
    document.querySelectorAll('.rank-subtab').forEach(el => el.style.display = 'none');
    const cible = document.getElementById(subId);
    if (cible) cible.style.display = 'block';
    document.querySelectorAll('.rank-subnav-btn').forEach(b => b.classList.remove('yellow'));
    if (btnEl) btnEl.classList.add('yellow');
    rendreTableauxClassement();
}

function trierClassement(groupe, col) {
    const st = window._rankSort[groupe];
    if (!st) return;
    if (st.col === col) {
        st.dir = st.dir === 'desc' ? 'asc' : 'desc';
    } else {
        st.col = col;
        st.dir = (col === 'username' || col === 'nom' || col === 'rank_position') ? 'asc' : 'desc';
    }
    rendreTableauxClassement();
}

function appliquerTriListe(liste, col, dir, secondaire = null) {
    const mult = dir === 'asc' ? 1 : -1;
    return [...liste].sort((a, b) => {
        const va = a[col];
        const vb = b[col];
        if (typeof va === 'string' || typeof vb === 'string') {
            return String(va || '').localeCompare(String(vb || ''), 'fr', { sensitivity: 'base' }) * mult;
        }
        const diff = ((parseFloat(va) || 0) - (parseFloat(vb) || 0)) * mult;
        if (diff !== 0) return diff;
        if (secondaire) {
            return ((parseFloat(b[secondaire]) || 0) - (parseFloat(a[secondaire]) || 0));
        }
        return 0;
    });
}

function synchroniserFiltreNiveauClassement(val) {
    const selGen = document.getElementById('rank-level-filter');
    const selInd = document.getElementById('rank-level-filter-ind');
    if (selGen && selGen.value !== val) selGen.value = val;
    if (selInd && selInd.value !== val) selInd.value = val;
    rendreTableauxClassement();
}

function majIndicateursTriClassement() {
    document.querySelectorAll('[id^="sort-ind-"]').forEach(el => { el.innerText = '↕'; });
    Object.entries(window._rankSort).forEach(([grp, st]) => {
        const ind = document.getElementById(`sort-ind-${grp}-${st.col}`);
        if (ind) ind.innerText = st.dir === 'asc' ? '▲' : '▼';
    });
}

function rendreTableauxClassement() {
    majIndicateursTriClassement();
    const myName = (document.getElementById('stat-username')?.innerText || '').trim().toLowerCase();
    const filtre = (document.getElementById('rank-search-input')?.value || '').trim().toLowerCase();
    const nivFiltre = document.getElementById('rank-level-filter')?.value || 'ALL';
    const monNivActuel = Math.min(10, Math.max(1, parseInt(etat.niveau, 10) || 1));

    const joueursFiltres = (window._rankCache.joueurs || []).filter(j => {
        const nivJ = Math.min(10, Math.max(1, parseInt(j.niveau, 10) || 1));
        if (nivFiltre === 'MINE' && nivJ !== monNivActuel) return false;
        if (nivFiltre !== 'ALL' && nivFiltre !== 'MINE' && nivJ !== parseInt(nivFiltre, 10)) return false;
        if (!filtre) return true;
        return (j.username || '').toLowerCase().includes(filtre) || (j.consortium_tag || '').toLowerCase().includes(filtre);
    });

    // 1. Général & Fortune
    const tbodyGen = document.getElementById('ranking-list');
    if (tbodyGen) {
        const stG = window._rankSort.general;
        const triesG = appliquerTriListe(joueursFiltres, stG.col, stG.dir, stG.col === 'niveau' ? 'prestige_points' : 'patrimoine');
        tbodyGen.innerHTML = triesG.length === 0
            ? '<tr><td colspan="7" style="text-align:center; color:#a8a29e;">Aucun PDG trouvé.</td></tr>'
            : triesG.map((j, idx) => {
                const estMoi = myName && (j.username || '').toLowerCase() === myName;
                const medaille = idx === 0 ? '🥇 #1' : idx === 1 ? '🥈 #2' : idx === 2 ? '🥉 #3' : `#${idx + 1}`;
                const dot = j.is_online ? '🟢 ' : '';
                const tagHtml = j.consortium_tag ? `<span class="ui purple mini label" style="margin-right:4px;">[${j.consortium_tag}]</span>` : '';
                const badgeVip = j.vip_actif ? `<span class="ui yellow mini label" style="margin-left:6px; vertical-align:middle;">👑 VIP</span>` : '';
                const pseudoEsc = String(j.username || '').replace(/'/g, "\\'");
                return `
                    <tr style="${estMoi ? 'background:rgba(251,191,36,0.12);' : ''}">
                        <td><strong>${medaille}</strong></td>
                        <td>${dot}${tagHtml}<strong onclick="if(typeof ouvrirProfilJoueur==='function') ouvrirProfilJoueur('${pseudoEsc}')" style="cursor:pointer; text-decoration:underline dotted; ${j.vip_actif ? 'color:#fbbf24;' : ''}">${j.username}</strong>${badgeVip}</td>
                        <td><span class="ui purple mini label">${(j.niveau || 1) > 10 ? `Niv. 10 • Ent. ${(j.niveau || 1) - 10}` : `Niv. ${j.niveau || 1}/10`}</span> <strong>${formaterNombreCompact(j.prestige_points || 0, 'pts', 0)}</strong></td>
                        <td style="color:#38bdf8; font-weight:800;">${htmlNombreCompact(j.patrimoine || 0, '€', 0)}</td>
                        <td class="money-text">${htmlNombreCompact(j.argent || 0, '€', 0)}</td>
                        <td class="gold-text">${htmlNombreCompact(j.stock_or || 0, 'g', 0)}</td>
                        <td>J${j.jour}</td>
                    </tr>
                `;
            }).join('');
    }

    // 2. Exploitation, Flotte & R&D
    const tbodyInd = document.getElementById('industry-ranking-list');
    if (tbodyInd) {
        const stI = window._rankSort.industrie;
        const triesI = appliquerTriListe(joueursFiltres, stI.col, stI.dir, 'niveau');
        const rdParNiv = parseInt(CONFIG.niveauxRdParNiveauJoueur, 10) || 5;
        tbodyInd.innerHTML = triesI.length === 0
            ? '<tr><td colspan="8" style="text-align:center; color:#a8a29e;">Aucune donnée industrielle.</td></tr>'
            : triesI.map((j, idx) => {
                const estMoi = myName && (j.username || '').toLowerCase() === myName;
                const medaille = idx === 0 ? '🥇 #1' : idx === 1 ? '🥈 #2' : idx === 2 ? '🥉 #3' : `#${idx + 1}`;
                const tagHtml = j.consortium_tag ? `<span class="ui purple mini label" style="margin-right:4px;">[${j.consortium_tag}]</span>` : '';
                const badgeVip = j.vip_actif ? ' 👑' : '';
                const maxRdJoueur = 5 * Math.min(10, Math.max(1, parseInt(j.niveau, 10) || 1)) * rdParNiv;
                return `
                    <tr style="${estMoi ? 'background:rgba(52,211,153,0.12);' : ''}">
                        <td><strong>${medaille}</strong></td>
                        <td>${tagHtml}<strong style="${j.vip_actif ? 'color:#fbbf24;' : ''}">${j.username}</strong>${badgeVip}</td>
                        <td><strong>${j.foreuses || 0}</strong> engin(s)</td>
                        <td><span class="ui green mini label">${j.fosses_ouvertes || 0}</span></td>
                        <td style="color:#38bdf8; font-weight:700;">${j.profondeur_max || 0} m</td>
                        <td>${j.total_effectifs || 0} pers.</td>
                        <td><span class="ui blue mini label">Niv. ${j.total_rd || 0}/${maxRdJoueur}</span></td>
                        <td>${Math.round(j.marketing_points || 10)} pts</td>
                    </tr>
                `;
            }).join('');
    }

    // 3. Consortiums / Alliances
    const tbodyAlliance = document.getElementById('alliance-ranking-list');
    if (tbodyAlliance) {
        const stA = window._rankSort.alliances;
        const nivAllianceFiltre = document.getElementById('rank-alliance-level-filter')?.value || 'ALL';
        const alliancesFiltrees = (window._rankCache.alliances || []).filter(c => {
            if (nivAllianceFiltre === 'ALL') return true;
            return (parseInt(c.niveau_alliance, 10) || 1) === parseInt(nivAllianceFiltre, 10);
        });
        const triesA = appliquerTriListe(alliancesFiltrees, stA.col, stA.dir, 'prestige_alliance');
        const myCid = window._rankCache.myCid || 0;
        tbodyAlliance.innerHTML = triesA.length === 0
            ? '<tr><td colspan="7" style="text-align:center; color:#a8a29e;">Aucun Consortium fondé sur ce serveur pour le moment.</td></tr>'
            : triesA.map((c, idx) => {
                const estMonAlliance = myCid > 0 && Number(c.id) === myCid;
                const medaille = idx === 0 ? '🥇 #1' : idx === 1 ? '🥈 #2' : idx === 2 ? '🥉 #3' : `#${idx + 1}`;
                return `
                    <tr style="${estMonAlliance ? 'background:rgba(168,85,247,0.14);' : ''}">
                        <td><strong>${medaille}</strong></td>
                        <td>
                            <span class="ui purple mini label">[${c.tag}]</span>
                            <strong style="${estMonAlliance ? 'color:#fbbf24;' : ''}">${c.nom}</strong>
                            ${estMonAlliance ? '<span class="ui green mini label" style="margin-left:4px;">Mon Alliance</span>' : ''}
                            ${c.description ? `<br><small style="color:#a8a29e;">${c.description}</small>` : ''}
                        </td>
                        <td><span class="ui yellow mini label">⭐ Niv. ${c.niveau_alliance || 1} / 5</span></td>
                        <td>${c.leader_name || '---'}</td>
                        <td><strong>${c.nb_membres}</strong> / ${c.max_membres || window._rankCache.maxMembres || 10}</td>
                        <td class="money-text">${Math.round(parseFloat(c.tresorerie) || 0).toLocaleString()} €</td>
                        <td><strong style="color:#fbbf24;">${parseInt(c.prestige_alliance, 10) || 0} pts</strong></td>
                    </tr>
                `;
            }).join('');
    }

    // 4. Panthéon
    const tbodyHof = document.getElementById('hall-of-fame-list');
    if (tbodyHof) {
        const stP = window._rankSort.pantheon;
        const triesP = appliquerTriListe(window._rankCache.hof || [], stP.col, stP.dir, 'rank_position');
        tbodyHof.innerHTML = triesP.length === 0
            ? '<tr><td colspan="6" style="text-align:center; color:#a8a29e;">La Saison 1 est toujours en cours — aucun champion archivé pour le moment.</td></tr>'
            : triesP.map(r => `
                <tr>
                    <td><strong>Saison ${r.season_number}</strong><br><small style="color:#a8a29e;">${r.region_name}</small></td>
                    <td><strong>#${r.rank_position}</strong></td>
                    <td><strong>${r.username}</strong></td>
                    <td><span class="ui purple mini label">Niv. ${r.niveau_atteint}</span></td>
                    <td>${r.prestige_points} pts</td>
                    <td class="money-text">${Math.round(r.patrimoine_final).toLocaleString()} €</td>
                </tr>
            `).join('');
    }
}

function copierLienParrainage(url) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(() => {
            afficherToast('📋 Lien de parrainage copié dans le presse-papiers !', false);
        }).catch(() => {
            prompt('Copiez votre lien de parrainage :', url);
        });
    } else {
        prompt('Copiez votre lien de parrainage :', url);
    }
}

function rendrePanneauParrainage() {
    const box = document.getElementById('referral-panel-container');
    if (!box) return;
    const refData = window._rankCache.referrals;
    if (!refData) {
        box.innerHTML = '<p style="color:#a8a29e;">Chargement de votre espace parrainage...</p>';
        return;
    }

    const r = refData.recompenses || {};
    const lienInvite = `${window.location.origin}/?ref=${encodeURIComponent(refData.referralCode || '')}`;
    const mesFilleuls = Array.isArray(refData.mesFilleuls) ? refData.mesFilleuls : [];
    const topParrains = Array.isArray(refData.classementParrains) ? refData.classementParrains : [];
    const nbValides = mesFilleuls.filter(f => f.referral_rewarded).length;
    const totalEuros = mesFilleuls.reduce((s, f) => s + (parseFloat(f.prime_parrain_euros) || 0), 0);
    const totalJetons = mesFilleuls.reduce((s, f) => s + (parseInt(f.jetons_parrain, 10) || 0), 0);
    const totalPrestige = mesFilleuls.reduce((s, f) => s + (parseInt(f.prestige_parrain, 10) || 0), 0);

    const rowsFilleuls = mesFilleuls.length === 0
        ? '<tr><td colspan="5" style="text-align:center; color:#a8a29e;">Vous n’avez pas encore invité de PDG. Partagez votre lien ci-dessus !</td></tr>'
        : mesFilleuls.map(f => {
            const dt = new Date(f.created_at).toLocaleDateString('fr-FR');
            const statutHtml = f.referral_rewarded
                ? `<span class="ui green mini label">✅ Validé</span>`
                : !f.is_verified
                ? `<span class="ui grey mini label">📧 E-mail non validé</span>`
                : `<span class="ui orange mini label">⏳ Jour ${f.jour || 1} / ${r.jourFilleulRequis || 2}</span>`;
            const gainsHtml = f.referral_rewarded
                ? `<span class="money-text">+${Math.round(parseFloat(f.prime_parrain_euros) || 0).toLocaleString()} €</span> • <strong style="color:#fbbf24;">+${f.jetons_parrain || 0} 🪙</strong> • <strong style="color:#c084fc;">+${f.prestige_parrain || 0} pts</strong>`
                : '<span style="color:#a8a29e;">En attente du palier</span>';
            return `
                <tr>
                    <td><strong>${f.username}</strong></td>
                    <td style="color:#a8a29e;">${dt}</td>
                    <td>Niv. ${f.niveau || 1} • Jour ${f.jour || 1}</td>
                    <td>${statutHtml}</td>
                    <td>${gainsHtml}</td>
                </tr>
            `;
        }).join('');

    const myName = (document.getElementById('stat-username')?.innerText || '').trim().toLowerCase();
    const rowsTop = topParrains.length === 0
        ? '<tr><td colspan="6" style="text-align:center; color:#a8a29e;">Aucun parrainage enregistré sur ce serveur pour le moment. Soyez le #1 !</td></tr>'
        : topParrains.map((p, idx) => {
            const estMoi = myName && (p.username || '').toLowerCase() === myName;
            const medaille = idx === 0 ? '🥇 #1' : idx === 1 ? '🥈 #2' : idx === 2 ? '🥉 #3' : `#${idx + 1}`;
            const tagHtml = p.consortium_tag ? `<span class="ui purple mini label" style="margin-right:4px;">[${p.consortium_tag}]</span>` : '';
            const badgeVip = p.vip_actif ? ' 👑' : '';
            return `
                <tr style="${estMoi ? 'background:rgba(52,211,153,0.14);' : ''}">
                    <td><strong>${medaille}</strong></td>
                    <td>${tagHtml}<strong style="${p.vip_actif ? 'color:#fbbf24;' : ''}">${p.username}</strong>${badgeVip}</td>
                    <td><span class="ui green mini label">✅ ${p.filleuls_valides || 0} validé(s)</span> <small style="color:#a8a29e;">/ ${p.filleuls_inscrits || 0}</small></td>
                    <td class="money-text">${Math.round(parseFloat(p.total_euros_gagnes) || 0).toLocaleString()} €</td>
                    <td style="color:#fbbf24; font-weight:700;">+${parseInt(p.total_jetons_gagnes, 10) || 0} 🪙</td>
                    <td style="color:#c084fc; font-weight:700;">+${parseInt(p.total_prestige_gagne, 10) || 0} pts</td>
                </tr>
            `;
        }).join('');

    box.innerHTML = `
        <h3 class="ui dividing header mine-header">🎁 Programme de Parrainage & Classement des Recruteurs</h3>
        ${refData.parrainName ? `<div style="margin-bottom:10px; font-size:0.9em; color:#38bdf8;">🤝 Vous avez été parrainé par <strong>${refData.parrainName}</strong>.</div>` : ''}

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:12px; margin-bottom:16px;">
            <div style="background:#141210; border:1px solid #059669; border-radius:8px; padding:12px;">
                <div style="color:#34d399; font-weight:800; margin-bottom:6px;">👑 Récompenses Parrain (par filleul validé)</div>
                <div style="color:#f5f5f4; font-size:0.95em;">
                    • <strong class="money-text">+${(r.primeParrainEuros || 0).toLocaleString()} €</strong> en trésorerie<br>
                    • <strong style="color:#fbbf24;">+${r.jetonsParrain || 0} 🪙 Jetons VIP</strong><br>
                    • <strong style="color:#c084fc;">+${r.prestigeParrain || 0} pts Prestige</strong>
                </div>
            </div>
            <div style="background:#141210; border:1px solid #d97706; border-radius:8px; padding:12px;">
                <div style="color:#fbbf24; font-weight:800; margin-bottom:6px;">🎉 Bonus de Bienvenue Filleul (au Jour ${r.jourFilleulRequis || 2})</div>
                <div style="color:#f5f5f4; font-size:0.95em;">
                    • <strong class="money-text">+${(r.primeFilleulEuros || 0).toLocaleString()} €</strong> de dotation initiale<br>
                    • <strong style="color:#fbbf24;">+${r.jetonsFilleul || 0} 🪙 Jetons VIP</strong> offerts<br>
                    <small style="color:#a8a29e;">Débloqué dès que votre filleul valide son e-mail et atteint le Jour ${r.jourFilleulRequis || 2}.</small>
                </div>
            </div>
        </div>

        <div style="background:#1c1917; border:1px solid #44403c; border-radius:8px; padding:12px; margin-bottom:18px;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
                <span style="color:#fbbf24; font-weight:800;">🔗 Votre Lien & Code d'Invitation Personnel : <span class="ui yellow label">${refData.referralCode}</span></span>
                <span style="font-size:0.86em; color:#34d399; font-weight:700;">Bilan : ${nbValides} validé(s) • +${Math.round(totalEuros).toLocaleString()} € • +${totalJetons} 🪙 • +${totalPrestige} pts</span>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <input type="text" readonly value="${lienInvite}" onclick="this.select()" style="flex:1; min-width:220px; padding:8px 10px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:6px; font-weight:600;">
                <button type="button" class="ui green button" style="margin:0;" onclick="copierLienParrainage('${lienInvite.replace(/'/g, "\\'")}')">📋 Copier le lien</button>
            </div>
        </div>

        <h4 style="color:#fbbf24; margin-bottom:8px;">🏆 Top 25 des Meilleurs Parrains du Serveur</h4>
        <table class="ui table" style="margin-bottom:20px;">
            <thead>
                <tr>
                    <th>Rang</th>
                    <th>Parrain (PDG)</th>
                    <th>Filleuls Validés</th>
                    <th>Primes Encaissées</th>
                    <th>Jetons VIP</th>
                    <th>Prestige</th>
                </tr>
            </thead>
            <tbody>${rowsTop}</tbody>
        </table>

        <h4 style="color:#38bdf8; margin-bottom:8px;">👥 Mes Filleuls Invités (${mesFilleuls.length})</h4>
        <table class="ui table">
            <thead>
                <tr>
                    <th>Filleul</th>
                    <th>Inscription</th>
                    <th>Progression</th>
                    <th>Statut</th>
                    <th>Récompense Parrain</th>
                </tr>
            </thead>
            <tbody>${rowsFilleuls}</tbody>
        </table>
    `;
}

function ouvrirOngletVoteJeuxAlternatifs() {
    allerVersMissionTutoriel('classement');
    setTimeout(() => {
        const btnSub = document.getElementById('btn-sub-rank-votes');
        afficherSousOngletClassement('sub-rank-votes', btnSub);
    }, 50);
}

async function reclamerVoteJeuxAlternatifs() {
    const btn = document.getElementById('btn-claim-vote-jac');
    if (btn) btn.disabled = true;
    try {
        let clientIpv4 = '';
        let clientIpv6 = '';
        const ipifyEndpoint = window._rankCache.votes?.ipifyUrl;
        const ipv6Endpoint = ipifyEndpoint ? ipifyEndpoint.replace('api.ipify.org', 'api64.ipify.org') : '';
        await Promise.all([
            ipifyEndpoint ? fetch(ipifyEndpoint).then(r => r.ok ? r.json() : null).then(j => { if (j?.ip) clientIpv4 = String(j.ip).trim(); }).catch(() => {}) : Promise.resolve(),
            ipv6Endpoint ? fetch(ipv6Endpoint).then(r => r.ok ? r.json() : null).then(j => { if (j?.ip) clientIpv6 = String(j.ip).trim(); }).catch(() => {}) : Promise.resolve()
        ]);

        const res = await fetch('/api/game/votes/claim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clientIpv4, clientIpv6 })
        });
        const data = await res.json();
        afficherToast(data.message || data.error, !data.success);
        if (data.success) {
            await chargerEtatJeu();
            await chargerClassement();
        }
    } catch (e) {
        afficherToast('Erreur réseau lors de la vérification du vote.', true);
    } finally {
        if (btn) btn.disabled = false;
    }
}

function rendrePanneauVotes() {
    const box = document.getElementById('votes-panel-container');
    if (!box) return;
    const vData = window._rankCache.votes;
    if (!vData) {
        box.innerHTML = '<p style="color:#a8a29e;">Chargement de l’espace de vote Jeux-Alternatifs...</p>';
        return;
    }

    const r = vData.recompenses || {};
    const st = vData.mesStats || {};
    const voteUrl = vData.voteUrl || 'https://jeux-alternatifs.com';
    const topVoteurs = Array.isArray(vData.classementVoteurs) ? vData.classementVoteurs : [];
    const myName = (document.getElementById('stat-username')?.innerText || '').trim().toLowerCase();

    const btnHeaderVote = document.getElementById('nav-vote-btn');
    if (btnHeaderVote) {
        if (vData.aVoteAujourdhui) {
            btnHeaderVote.className = 'ui basic green mini button';
            btnHeaderVote.innerText = '✅ Voté';
        } else {
            btnHeaderVote.className = 'ui green mini button';
            btnHeaderVote.innerText = '🗳️ Voter';
        }
    }

    const rowsVoteurs = topVoteurs.length === 0
        ? '<tr><td colspan="6" style="text-align:center; color:#a8a29e;">Aucun vote enregistré ce mois-ci. Soyez le #1 à soutenir Gold Mine !</td></tr>'
        : topVoteurs.map((v, idx) => {
            const estMoi = myName && (v.username || '').toLowerCase() === myName;
            const medaille = idx === 0 ? '🥇 #1' : idx === 1 ? '🥈 #2' : idx === 2 ? '🥉 #3' : `#${idx + 1}`;
            const tagHtml = v.consortium_tag ? `<span class="ui purple mini label" style="margin-right:4px;">[${v.consortium_tag}]</span>` : '';
            const badgeVip = v.vip_actif ? ' 👑' : '';
            return `
                <tr style="${estMoi ? 'background:rgba(56,189,248,0.14);' : ''}">
                    <td><strong>${medaille}</strong></td>
                    <td>${tagHtml}<strong style="${v.vip_actif ? 'color:#fbbf24;' : ''}">${v.username}</strong>${badgeVip}</td>
                    <td><span class="ui blue mini label">🗳️ ${v.votes_mois || 0} vote(s)</span></td>
                    <td><strong>${v.total_votes || 0}</strong> vote(s)</td>
                    <td class="money-text">+${Math.round(parseFloat(v.total_euros) || 0).toLocaleString()} €</td>
                    <td style="color:#fbbf24; font-weight:700;">+${parseInt(v.total_jetons, 10) || 0} 🪙</td>
                </tr>
            `;
        }).join('');

    box.innerHTML = `
        <h3 class="ui dividing header mine-header">🗳️ Vote Quotidien sur Jeux-Alternatifs & Classement des Voteurs</h3>
        <p style="color:#d6d3d1; margin-bottom:14px;">
            Soutenez <strong>Gold Mine</strong> chaque jour sur le portail <strong>Jeux-Alternatifs</strong> pour faire grimper le jeu dans le classement et recevez immédiatement votre récompense quotidienne !
        </p>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(250px, 1fr)); gap:12px; margin-bottom:16px;">
            <div style="background:#141210; border:1px solid #0284c7; border-radius:8px; padding:12px;">
                <div style="color:#38bdf8; font-weight:800; margin-bottom:6px;">🎁 Récompense par Vote Validé (1× / jour)</div>
                <div style="color:#f5f5f4; font-size:0.95em;">
                    • <strong class="money-text">+${(r.euros || 0).toLocaleString()} €</strong> en trésorerie<br>
                    • <strong style="color:#fbbf24;">+${r.jetons || 0} 🪙 Jetons VIP</strong><br>
                    • <strong style="color:#c084fc;">+${r.prestige || 0} pts Prestige</strong>
                </div>
            </div>

            <div style="background:#141210; border:1px solid #44403c; border-radius:8px; padding:12px;">
                <div style="color:#fbbf24; font-weight:800; margin-bottom:6px;">📊 Vos Statistiques de Soutien</div>
                <div style="color:#f5f5f4; font-size:0.95em;">
                    • Ce mois-ci : <strong style="color:#38bdf8;">${st.votesMois || 0} vote(s)</strong> • Total : <strong>${st.totalVotes || 0} vote(s)</strong><br>
                    • Cumul gagné : <strong class="money-text">+${(st.totalEuros || 0).toLocaleString()} €</strong> • <strong style="color:#fbbf24;">+${st.totalJetons || 0} 🪙</strong> • <strong style="color:#c084fc;">+${st.totalPrestige || 0} pts</strong>
                </div>
            </div>
        </div>

        <div style="background:#1c1917; border:1px solid ${vData.aVoteAujourdhui ? '#059669' : '#d97706'}; border-radius:8px; padding:14px; margin-bottom:18px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px;">
            ${vData.aVoteAujourdhui
                ? `<div style="color:#34d399; font-weight:800; font-size:1.02em;">✅ Votre vote quotidien d'aujourd'hui est déjà validé et crédité ! Revenez demain pour un nouveau vote.</div>`
                : `<div>
                       <div style="color:#fbbf24; font-weight:800; margin-bottom:4px;">Comment valider votre vote en 10 secondes :</div>
                       <div style="color:#d6d3d1; font-size:0.88em;">1️⃣ Cliquez sur <strong>Ouvrir la page de vote</strong> et validez votre vote sur Jeux-Alternatifs.<br>2️⃣ Revenez ici et cliquez sur <strong>Vérifier & Réclamer ma récompense</strong>.</div>
                   </div>
                   <div style="display:flex; flex-wrap:wrap; gap:8px;">
                       <a href="${voteUrl}" target="_blank" rel="noopener noreferrer" class="ui blue button" style="margin:0;">1️⃣ Ouvrir la page de vote</a>
                       <button type="button" id="btn-claim-vote-jac" class="ui green button" style="margin:0;" onclick="reclamerVoteJeuxAlternatifs()">2️⃣ Vérifier &amp; Réclamer</button>
                   </div>`
            }
        </div>

        <h4 style="color:#38bdf8; margin-bottom:8px;">🏆 Top 25 des Meilleurs Voteurs (Mois en cours &amp; Global)</h4>
        <table class="ui table">
            <thead>
                <tr>
                    <th>Rang</th>
                    <th>PDG</th>
                    <th>Votes ce mois</th>
                    <th>Votes Totaux</th>
                    <th>Trésorerie Gagnée</th>
                    <th>Jetons VIP</th>
                </tr>
            </thead>
            <tbody>${rowsVoteurs}</tbody>
        </table>
    `;
}

async function chargerClassement() {
    const [res, resHof, resCon, resRef, resVotes] = await Promise.all([
        fetch('/api/game/ranking'),
        fetch('/api/game/hall-of-fame'),
        fetch('/api/consortium'),
        fetch('/api/game/referrals'),
        fetch('/api/game/votes')
    ]);

    if (res.ok) {
        window._rankCache.joueurs = await res.json();
    }

    if (resHof.ok) {
        const dataHof = await resHof.json();
        window._rankCache.hof = dataHof.hallOfFame || [];
        const s = dataHof.season;
        const elSeason = document.getElementById('world-season-status');
        if (elSeason && s) {
            const pctActuel = Math.round((s.ratioSature || 0) * 100);
            const pctSeuil = Math.round((s.seuilPct || 0.7) * 100);
            elSeason.innerHTML = `
                <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
                    <span><strong>Saison ${s.seasonNumber}</strong> — <span style="color:#fbbf24;">${s.regionName}</span></span>
                    <span>Saturation mondiale : <strong style="color:#38bdf8;">${s.totalSatures} / ${s.totalActifs} PDG</strong> au Niv. ${s.niveauCible}+ (<strong>${pctActuel}%</strong> / seuil ${pctSeuil}%)</span>
                </div>
                <div style="background:#292524; height:8px; border-radius:4px; overflow:hidden;">
                    <div style="background:#38bdf8; width:${Math.min(100, pctActuel)}%; height:100%;"></div>
                </div>
                <small style="color:#a8a29e; display:block; margin-top:6px;">Lorsque ${pctSeuil}% des PDG actifs (min. ${s.minActifs}) atteignent les fosses de 1 000 m (Niv. ${s.niveauCible}), les champions entrent au Panthéon et un Nouveau Monde démarre pour tous.</small>
            `;
        }
    }

    if (resCon.ok) {
        const dataCon = await resCon.json();
        window._rankCache.alliances = Array.isArray(dataCon.allConsortiums) ? dataCon.allConsortiums : [];
        window._rankCache.myCid = dataCon.myConsortium ? Number(dataCon.myConsortium.consortium_id) : 0;
        window._rankCache.maxMembres = dataCon.maxMembres || 10;
    }

    if (resRef && resRef.ok) {
        window._rankCache.referrals = await resRef.json();
    }

    if (resVotes && resVotes.ok) {
        window._rankCache.votes = await resVotes.json();
    }

    rendreTableauxClassement();
    rendrePanneauParrainage();
    rendrePanneauVotes();
}

async function deconnexion() {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/index.html';
}

setInterval(() => {
    const heureClot = parseInt(CONFIG.heureClotureJour, 10) || 0;
    const now = new Date();
    const cibleCloture = new Date();
    cibleCloture.setHours(heureClot, 0, 0, 0);
    if (now >= cibleCloture) cibleCloture.setDate(cibleCloture.getDate() + 1);
    const diffSec = Math.floor((cibleCloture - now) / 1000);
    const h = String(Math.floor(diffSec / 3600)).padStart(2, '0');
    const m = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
    const hCible = String(heureClot).padStart(2, '0');
    const elCloture = document.getElementById('countdown-cloture');
    if (elCloture) elCloture.innerText = `⏳ Bilan ${hCible}h00 (dans ${h}h${m})`;
    majBadgeVipHeader();

    const cycleH = Math.max(1, parseInt(CONFIG.cycleMarcheHeures, 10) || 4);
    const exp = (market.clients && market.clients.length > 0 && market.clients.at(0).expires_at)
        ? new Date(market.clients.at(0).expires_at)
        : new Date(Math.ceil(now.getTime() / (cycleH * 3600000)) * cycleH * 3600000);
    const diffMkt = Math.max(0, Math.floor((exp - now) / 1000));
    const mh = String(Math.floor(diffMkt / 3600)).padStart(2, '0');
    const mm = String(Math.floor((diffMkt % 3600) / 60)).padStart(2, '0');
    const ms = String(diffMkt % 60).padStart(2, '0');
    const heureClotureStr = exp.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).replace(':', 'h');

    const elMkt = document.getElementById('countdown-marche');
    if (elMkt) elMkt.innerText = `Renouvellement à ${heureClotureStr} (dans ${mh}h${mm})`;

    const elClientsCd = document.getElementById('clients-cloture-countdown');
    if (elClientsCd) {
        elClientsCd.innerText = `(Prochaine clôture : ${heureClotureStr} • ⏳ ${mh}h ${mm}m ${ms}s)`;
    }

    document.querySelectorAll('[id^="forage-timer-"]').forEach(el => {
        const finMs = Number(el.getAttribute('data-fin')) || 0;
        const totMs = Math.max(1000, Number(el.getAttribute('data-tot')) || 3600000);
        const restMs = Math.max(0, finMs - Date.now());
        if (restMs <= 0 && !window._reloadForageEnCours) {
            window._reloadForageEnCours = true;
            chargerEtatJeu().finally(() => { window._reloadForageEnCours = false; });
            return;
        }
        const secRest = Math.ceil(restMs / 1000);
        const hR = String(Math.floor(secRest / 3600)).padStart(2, '0');
        const mR = String(Math.floor((secRest % 3600) / 60)).padStart(2, '0');
        const sR = String(secRest % 60).padStart(2, '0');
        const prefixeTimer = el.dataset.prefix || 'Fin dans';
        el.innerText = `⏳ ${prefixeTimer} ${hR}h ${mR}m ${sR}s`;

        const bar = el.parentElement ? el.parentElement.querySelector('.forage-live-bar') : null;
        if (bar) {
            const pct = Math.max(0, Math.min(100, (restMs / totMs) * 100));
            bar.style.width = `${pct.toFixed(2)}%`;
        }
    });

    document.querySelectorAll('.secteur-live-timer').forEach(el => {
        const finMs = Number(el.getAttribute('data-fin')) || 0;
        if (finMs <= 0) return;
        const totMs = Math.max(1000, Number(el.getAttribute('data-tot')) || 3600000);
        const restMs = Math.max(0, finMs - Date.now());
        if (restMs <= 0) {
            el.innerText = '✅ Étape terminée';
            if (!window._reloadSecteurFinEnCours) {
                window._reloadSecteurFinEnCours = true;
                chargerEtatJeu().finally(() => {
                    setTimeout(() => { window._reloadSecteurFinEnCours = false; }, 4000);
                });
            }
            return;
        }
        const secRest = Math.ceil(restMs / 1000);
        const hR = String(Math.floor(secRest / 3600)).padStart(2, '0');
        const mR = String(Math.floor((secRest % 3600) / 60)).padStart(2, '0');
        const sR = String(secRest % 60).padStart(2, '0');
        el.innerText = `⏳ Fin dans ${hR}h ${mR}m ${sR}s`;

        const bar = el.parentElement ? el.parentElement.querySelector('.secteur-live-bar') : null;
        if (bar) {
            const pct = Math.max(0, Math.min(100, (restMs / totMs) * 100));
            bar.style.width = `${pct.toFixed(2)}%`;
        }
    });

    document.querySelectorAll('.secteur-live-tonnes').forEach(el => {
        const tonnesInit = parseFloat(el.getAttribute('data-tonnes')) || 0;
        const debitTh = parseFloat(el.getAttribute('data-debit')) || 0;
        const startMs = parseInt(el.getAttribute('data-start'), 10) || Date.now();
        if (debitTh <= 0 || tonnesInit <= 0) return;

        const heuresPassees = Math.max(0, (Date.now() - startMs) / 3600000);
        const tonnesActuelles = Math.max(0, tonnesInit - debitTh * heuresPassees);
        el.innerText = Math.round(tonnesActuelles).toLocaleString();
    });

    const heureCourante = Math.floor(Date.now() / 3600000);
    if (window._derniereHeureSync === undefined) window._derniereHeureSync = heureCourante;
    if (heureCourante > window._derniereHeureSync && !window._syncEnCours) {
        window._derniereHeureSync = heureCourante;
        window._syncEnCours = true;
        chargerEtatJeu().finally(() => { window._syncEnCours = false; });
    }
}, 1000);

setInterval(() => {
    if (document.visibilityState === 'visible' && !window._syncEnCours) {
        window._syncEnCours = true;
        chargerEtatJeu().finally(() => { window._syncEnCours = false; });
    }
}, 3 * 60 * 1000);

let secteurInspecteIdx = 0;
let etapeChantierFiltre = 'TOUTES';
window._chantierTiroirs = { assigned: false, available: false };
window._vipAssignedSelectedKeys = window._vipAssignedSelectedKeys || new Set();
window._vipDepotSelectedKeys = window._vipDepotSelectedKeys || new Set();

function appliquerEtatTiroirsChantier() {
    const bodyAss = document.getElementById('sector-assigned-body');
    const arrAss = document.getElementById('sector-assigned-arrow');
    if (bodyAss && arrAss) {
        const ouvert = Boolean(window._chantierTiroirs.assigned);
        bodyAss.style.display = ouvert ? 'block' : 'none';
        arrAss.innerText = ouvert ? '▲ Replier' : '▼ Déplier';
    }
    const bodyAv = document.getElementById('sector-available-body');
    const arrAv = document.getElementById('sector-available-arrow');
    if (bodyAv && arrAv) {
        const ouvert = Boolean(window._chantierTiroirs.available);
        bodyAv.style.display = ouvert ? 'block' : 'none';
        arrAv.innerText = ouvert ? '▲ Replier' : '▼ Déplier';
    }
}

function toggleTiroirChantier(cle) {
    window._chantierTiroirs[cle] = !window._chantierTiroirs[cle];
    appliquerEtatTiroirsChantier();
}

function filtrerEtapeChantier(etapeKey) {
    etapeChantierFiltre = (etapeChantierFiltre === etapeKey) ? 'TOUTES' : etapeKey;
    rendreChantierSecteur(secteurInspecteIdx);
}

function correspondEtapeEngin(categorie, etapeKey) {
    if (!etapeKey || etapeKey === 'TOUTES') return true;
    const cat = (categorie || '').toLowerCase();
    if (etapeKey === 'Forage') return cat.includes('forag');
    if (etapeKey === 'Decapage') return cat.includes('décap') || cat.includes('decap');
    if (etapeKey === 'Niveleuse') return cat.includes('niveleus');
    if (etapeKey === 'Compacteur') return cat.includes('compact');
    if (etapeKey === 'Transport') return cat.includes('transport');
    if (etapeKey === 'Chargement') return cat.includes('charg');
    if (etapeKey === 'Tremie') return cat.includes('trém') || cat.includes('trem');
    if (etapeKey === 'Convoyeur') return cat.includes('convoy');
    if (etapeKey === 'Traitement') return cat.includes('traitement');
    if (etapeKey === 'Lavage') return cat.includes('lavage');
    if (etapeKey === 'Excavation') {
        return !cat.includes('forag') && !cat.includes('levag') && !cat.includes('grue') &&
               !cat.includes('décap') && !cat.includes('decap') && !cat.includes('niveleus') && !cat.includes('compact') &&
               !cat.includes('transport') && !cat.includes('charg') && !cat.includes('trém') && !cat.includes('trem') &&
               !cat.includes('convoy') && !cat.includes('traitement') && !cat.includes('lavage');
    }
    return true;
}

function ouvrirChantierSecteur(idx) {
    if (secteurInspecteIdx !== idx) etapeChantierFiltre = 'TOUTES';
    secteurInspecteIdx = idx;
    dessinerCarte();
    rendreChantierSecteur(idx);
}

function rendreChantierSecteur(idx) {
    const panel = document.getElementById('sector-chantier-panel');
    if (!panel || !Array.isArray(parcelles)) return;

    const p = parcelles.at(idx);
    if (!p) {
        panel.style.display = 'none';
        return;
    }

    const st = calculerStatsSecteur(idx);
    const nivSiteUi = Math.max(1, parseInt(etat.niveau, 10) || 1);
    const coeffNivSiteUi = Math.pow(Math.max(1, parseFloat(CONFIG.multTonnageEnginParNiveau) || 2.0), nivSiteUi - 1);
    const palierSiteUi = (nivSiteUi - 1) * (parseFloat(CONFIG.profondeurParNiveauMetres) || 100);
    const maxProfPUi = (parseFloat(CONFIG.profondeurMaxForagePetit) || 20) + palierSiteUi;
    const maxProfMUi = (parseFloat(CONFIG.profondeurMaxForageMoyen) || 40) + palierSiteUi;
    const profSiteUi = parseInt(p.profondeurMetres, 10) || 20;
    const tailleSiteLabelUi = profSiteUi <= maxProfPUi ? 'Petit' : (profSiteUi <= maxProfMUi ? 'Moyen' : 'Géant');
    const multTailleSiteUi = tailleSiteLabelUi === 'Petit'
        ? 1
        : tailleSiteLabelUi === 'Moyen'
            ? (parseFloat(CONFIG.multDebitParcelleMoyen) || 1.5)
            : (parseFloat(CONFIG.multDebitParcelleGeant) || 2.2);
    const debitBaseSiteUi = Math.max(10, parseFloat(CONFIG.maxDebitParcelleBaseTh) || 150);
    const plancherUnEnginSiteUi = Math.max(60, Math.round(60 * coeffNivSiteUi));
    const plafondTailleSiteThUi = Math.max(plancherUnEnginSiteUi, Math.round(debitBaseSiteUi * coeffNivSiteUi * multTailleSiteUi));
    const badgeGabaritParcelleUi = `<span style="color:#38bdf8; font-weight:700;">📐 Parcelle ${tailleSiteLabelUi} (max ${plafondTailleSiteThUi.toLocaleString()} t/h)</span>`;
    const estEnRehab = p.estSondee && (p.enCoursRehab === true || (parseFloat(p.reserveReelle) || 0) <= 0);
    const etapesAutorisees = !p.estSondee
        ? ['Forage']
        : st.estEnRoute
        ? ['Decapage', 'Niveleuse', 'Compacteur']
        : (st.estEnDecapage || estEnRehab)
        ? ['Decapage', 'Excavation', 'Transport']
        : ['Excavation', 'Transport', 'Chargement', 'Tremie', 'Convoyeur', 'Traitement', 'Lavage'];

    const fleetAll = [
        ...(Array.isArray(etat.fleetAll) ? etat.fleetAll : []).map(f => ({ ...f, targetType: 'FLEET' })),
        ...(Array.isArray(etat.rentalsAll) ? etat.rentalsAll : []).map(r => ({ ...r, targetType: 'RENTAL' }))
    ];
    const profSecteurCible = parseInt(p.profondeurMetres, 10) || 20;
    const palierProfDepot = (Math.min(10, Math.max(1, parseInt(etat.niveau, 10) || 1)) - 1) * (parseFloat(CONFIG.profondeurParNiveauMetres) || 100);
    const maxForP = (parseFloat(CONFIG.profondeurMaxForagePetit) || 20) + palierProfDepot;
    const maxForM = (parseFloat(CONFIG.profondeurMaxForageMoyen) || 40) + palierProfDepot;
    const maxForG = Math.min(1000, (parseFloat(CONFIG.profondeurMaxForageGeant) || 60) + palierProfDepot);

    const autres = fleetAll
        .filter(e => {
            if (e.targetType === 'FLEET' && e.statut !== 'ACTIF') return false;
            if (e.targetType === 'RENTAL' && e.statut !== 'EN_COURS') return false;
            const pIdx = (e.parcelle_index === null || e.parcelle_index === undefined) ? -1 : parseInt(e.parcelle_index, 10);
            if (!isNaN(pIdx) && pIdx >= 0) return false;
            if ((e.categorie || '').toLowerCase().includes('forag')) {
                let g = (e.gabarit || '').toLowerCase();
                if (!g) {
                    const nomL = (e.nom || '').toLowerCase();
                    if (nomL.includes('60m') || nomL.includes('géant') || nomL.includes('geant')) g = 'géant';
                    else if (nomL.includes('40m') || nomL.includes('moyen') || nomL.includes('hydraulique')) g = 'moyen';
                    else g = 'petit';
                }
                const capMax = g.includes('g') ? maxForG : (g === 'moyen' ? maxForM : maxForP);
                if (capMax < profSecteurCible) return false;
            }
            if (etapeChantierFiltre !== 'TOUTES') {
                return correspondEtapeEngin(e.categorie, etapeChantierFiltre);
            }
            return etapesAutorisees.some(et => correspondEtapeEngin(e.categorie, et));
        })
        .sort((a, b) => (parseFloat(b.vitesse_reglee_th) || 0) - (parseFloat(a.vitesse_reglee_th) || 0));

    panel.style.display = 'block';
    const gridEl = document.getElementById('sector-debits-grid');
    gridEl.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fit, minmax(125px, 1fr)); gap:8px; margin-bottom:12px;';
    const alertEl = document.getElementById('sector-bottleneck-alert');
    alertEl.style.cssText = 'display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:12px;';

    if (!p.estSondee) {
        const prof = parseInt(p.profondeurMetres, 10) || 20;
        const palierProf = (Math.min(10, Math.max(1, parseInt(etat.niveau, 10) || 1)) - 1) * (parseFloat(CONFIG.profondeurParNiveauMetres) || 100);
        const maxP = (parseFloat(CONFIG.profondeurMaxForagePetit) || 20) + palierProf;
        const maxM = (parseFloat(CONFIG.profondeurMaxForageMoyen) || 40) + palierProf;
        const maxG = Math.min(1000, (parseFloat(CONFIG.profondeurMaxForageGeant) || 60) + palierProf);
        const gabRequis = prof <= maxP ? `Petit (≤ ${maxP} m)` : prof <= maxM ? `Moyen (≤ ${maxM} m)` : `Géant (≤ ${maxG} m)`;

        const foreusesSec = st.affectes.filter(e => (e.categorie || '').toLowerCase().includes('forag'));
        const foreusesCompat = foreusesSec.filter(f => {
            let g = (f.gabarit || '').toLowerCase();
            if (!g) {
                const nomL = (f.nom || '').toLowerCase();
                if (nomL.includes('60m') || nomL.includes('géant') || nomL.includes('geant')) g = 'géant';
                else if (nomL.includes('40m') || nomL.includes('moyen') || nomL.includes('hydraulique')) g = 'moyen';
                else g = 'petit';
            }
            const cap = g.includes('g') ? maxG : (g === 'moyen' ? maxM : maxP);
            return cap >= prof;
        });

        const vitForage = Math.max(0.5, parseFloat(CONFIG.vitesseForageMetresHeure) || 5);
        const hasGeo = Array.isArray(etat.cadres) && etat.cadres.includes('GEOLOGUE');
        const estVipFor = Boolean(etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());
        const multVipFor = estVipFor ? Math.max(0.2, 1 - (parseFloat(CONFIG.vipBonusVitesseForagePct) || 0.20)) : 1;
        const nivReqChantier = prof <= maxP ? 1 : (prof <= maxM ? 2 : 3);
        const puissChantier = foreusesCompat.reduce((acc, f) => {
            let g = (f.gabarit || '').toLowerCase();
            if (!g) {
                const nomL = (f.nom || '').toLowerCase();
                if (nomL.includes('60m') || nomL.includes('géant') || nomL.includes('geant')) g = 'géant';
                else if (nomL.includes('40m') || nomL.includes('moyen') || nomL.includes('hydraulique')) g = 'moyen';
                else g = 'petit';
            }
            const nivGab = g.includes('g') ? 3 : (g === 'moyen' ? 2 : 1);
            return acc + (1 + Math.max(0, nivGab - nivReqChantier) * 0.5);
        }, 0);
        const diviseur = Math.max(1, puissChantier);
        const dureeEstH = Math.max(1, +(((prof / vitForage) * multVipFor * (hasGeo ? 0.7 : 1)) / diviseur).toFixed(1));

        let statutForageTxt = `À l'arrêt — Affectez au moins 1 foreuse ${gabRequis}`;
        if (p.enCoursForage && p.forageFinAt && Date.now() < Number(p.forageFinAt)) {
            const restMin = Math.max(1, Math.ceil((Number(p.forageFinAt) - Date.now()) / 60000));
            statutForageTxt = `🛢️ Forage en cours (${foreusesCompat.length} foreuse(s) • fin dans ~${Math.floor(restMin / 60)}h${String(restMin % 60).padStart(2, '0')})`;
        } else if (p.enAttenteNouveauFilon) {
            statutForageTxt = `⏳ Nouveau filon en préparation`;
        }

        document.getElementById('sector-chantier-title').innerHTML = `
            <div>🛢️ Carottage Géologique — ${p.nom} (${prof} m) | ${badgeGabaritParcelleUi} | Pureté : <span style="color:#a8a29e;">❓ Inconnue</span> | Réserve : <span style="color:#a8a29e;">❓ Inconnue</span></div>
            <div style="font-size:0.86em; color:#fb923c; margin-top:4px;">${statutForageTxt}</div>
        `;

        const nivCarChantier = Math.max(1, parseInt(etat.niveau, 10) || 1);
        const coutCarBrutChantier = (parseFloat(CONFIG.coutCarottage) || 400) * nivCarChantier + (prof * 15);
        const coutCarAfficheChantier = hasGeo ? Math.round(coutCarBrutChantier * 0.7) : coutCarBrutChantier;

        gridEl.innerHTML = `
            <div style="background:#1c1917; padding:10px; border-radius:6px; border:1px solid #44403c; border-bottom:3px solid #38bdf8; text-align:center;">
                <div style="font-size:0.8em; color:#a8a29e;">📏 Profondeur & Gabarit</div>
                <div style="font-size:1.1em; font-weight:800; color:#38bdf8; margin:2px 0;">${prof} m</div>
                <div style="font-size:0.78em; color:#d6d3d1;">Requis : ${gabRequis}</div>
            </div>
            <div style="background:#1c1917; padding:10px; border-radius:6px; border:1px solid #44403c; border-bottom:3px solid ${foreusesCompat.length > 0 ? '#34d399' : '#ef4444'}; text-align:center;">
                <div style="font-size:0.8em; color:#a8a29e;">🛢️ Foreuses compatibles</div>
                <div style="font-size:1.1em; font-weight:800; color:${foreusesCompat.length > 0 ? '#34d399' : '#f87171'}; margin:2px 0;">${foreusesCompat.length} active(s)</div>
                <div style="font-size:0.78em; color:#d6d3d1;">Vitesse : ${diviseur}x</div>
            </div>
            <div style="background:#1c1917; padding:10px; border-radius:6px; border:1px solid #44403c; border-bottom:3px solid #fbbf24; text-align:center;">
                <div style="font-size:0.8em; color:#a8a29e;">⏳ Durée estimée</div>
                <div style="font-size:1.1em; font-weight:800; color:#fbbf24; margin:2px 0;">~${formaterDureeHeuresMin(dureeEstH)}</div>
                <div style="font-size:0.78em; color:#d6d3d1;">Coût : ${coutCarAfficheChantier.toLocaleString()} €</div>
            </div>
        `;

        if (p.enCoursForage) {
            alertEl.innerHTML = `<span class="ui orange label">🛢️ Carottage en cours avec ${foreusesCompat.length} foreuse(s) — Ajoutez d'autres foreuses compatibles ci-dessous pour accélérer immédiatement le forage !</span>`;
        } else if (foreusesCompat.length === 0) {
            alertEl.innerHTML = `<span class="ui red label">⛔ Aucune foreuse ${gabRequis} affectée sur ${p.nom} : sélectionnez une foreuse compatible dans le tiroir ci-dessous.</span>`;
        } else {
            alertEl.innerHTML = `
                <span class="ui green label">✅ ${foreusesCompat.length} foreuse(s) prête(s) sur ${p.nom} (durée estimée : ~${formaterDureeHeuresMin(dureeEstH)})</span>
                <button class="ui mini orange button" onclick="actionMine('parcelle', ${p.id})">🛢️ Lancer le carottage (${coutCarAfficheChantier.toLocaleString()} €)</button>
            `;
        }
    } else if (st.estEnRoute) {
        const restM = Math.round(parseFloat(p.routeRestanteMetres) || 0);
        const totM = Math.max(1, Math.round(parseFloat(p.routeTotalMetres) || restM));
        const pctM = Math.min(100, Math.round(((totM - restM) / totM) * 100));
        const heuresEstM = st.debitRouteMh > 0 ? `~${Math.ceil(restM / st.debitRouteMh)}h restantes` : 'À l’arrêt';

        document.getElementById('sector-chantier-title').innerHTML = `🛣️ Construction de la Piste d'Accès — ${p.nom} (${tailleSiteLabelUi}) | Restant : ${restM.toLocaleString()} / ${totM.toLocaleString()} m (${pctM}%) | Cadence : ${st.debitRouteMh} / ${st.plafondRouteMh.toLocaleString()} m/h max (${heuresEstM})`;

        const maillonsRoute = [
            { key: 'Decapage', nom: '1. 🚜 Bulldozer', val: st.debitBullRouteMh, nb: st.counts.Decapage },
            { key: 'Niveleuse', nom: '2. 🚧 Niveleuse', val: st.debits.Niveleuse, nb: st.counts.Niveleuse },
            { key: 'Compacteur', nom: '3. 🛞 Compacteur', val: st.debits.Compacteur, nb: st.counts.Compacteur }
        ];

        const maxRouteVal = Math.max(st.debitBullRouteMh, st.debits.Niveleuse, st.debits.Compacteur);
        const isSynchroRoute = st.debitRouteMh > 0 && st.debitRouteMh === maxRouteVal;

        gridEl.innerHTML = maillonsRoute.map(m => {
            const isMin = m.val === st.debitRouteMh;
            const isSelected = etapeChantierFiltre === m.key;
            const borderColor = m.val === 0 ? '#ef4444' : isSynchroRoute ? '#34d399' : isMin ? '#fbbf24' : '#f97316';
            const statusRoute = m.val === 0 ? '🚨 Manquant' : isSynchroRoute ? '⚖️ Synchro' : isMin ? '⚠️ Limitant' : '⚠️ Surrégime';
            return `
                <div onclick="filtrerEtapeChantier('${m.key}')" title="Cliquer pour voir/régler les engins de cette étape" style="cursor:pointer; background:${isSelected ? '#292524' : '#1c1917'}; padding:8px 10px; border-radius:6px; border:${isSelected ? '2px solid #fbbf24' : '1px solid #44403c'}; border-bottom:3px solid ${borderColor}; text-align:center;">
                    <div style="font-size:0.82em; color:#a8a29e;">${m.nom} (${m.nb})</div>
                    <div style="font-size:1.15em; font-weight:800; color:${m.val === 0 ? '#f87171' : '#fbbf24'}; margin:2px 0;">${m.val} m/h</div>
                    <div style="font-size:0.75em; color:#d6d3d1;">${statusRoute}</div>
                </div>
            `;
        }).join('');

        if (st.debitRouteMh <= 0) {
            alertEl.innerHTML = `<span class="ui red label">🛣️ Construction de piste bloquée (0 m/h) : affectez 1 Bulldozer + 1 Niveleuse + 1 Compacteur avec leurs conducteurs pour tracer les ${restM.toLocaleString()} m de piste d'accès (limite réaliste : ${st.plafondRouteMh.toLocaleString()} m/h max) !</span>`;
        } else {
            alertEl.innerHTML = `<span class="ui orange label">🛣️ Terrassement routier en cours à ${st.debitRouteMh} m/h (plafond chaussée : ${st.plafondRouteMh.toLocaleString()} m/h) — Temps estimé avant décapage : ${Math.ceil(restM / st.debitRouteMh)} heure(s).</span>`;
        }
    } else if (st.estEnDecapage) {
        const rest = Math.round(parseFloat(p.sterilesRestants) || 0);
        const tot = Math.max(1, Math.round(parseFloat(p.sterilesTotal) || rest));
        const pct = Math.min(100, Math.round(((tot - rest) / tot) * 100));
        const heuresEst = st.debitDecapage > 0 ? `~${Math.ceil(rest / st.debitDecapage)}h restantes` : 'À l’arrêt';

        const heuresMinDecapUi = Math.max(0.25, parseFloat(CONFIG.dureeMinChantierHeures) || 0.5);
        const nivDecapUi = Math.max(1, parseInt(etat.niveau, 10) || 1);
        const coeffDecapUi = Math.pow(Math.max(1, parseFloat(CONFIG.multTonnageEnginParNiveau) || 2.0), nivDecapUi - 1);
        const debitMaxDecapUi = Math.min(plafondTailleSiteThUi, Math.max(Math.round(60 * coeffDecapUi), Math.round(rest / heuresMinDecapUi)));
        document.getElementById('sector-chantier-title').innerHTML = `🚧 Décapage — ${p.nom} (${tailleSiteLabelUi}) | Stériles restants : ${rest} / ${tot} t (${pct}%) | Vitesse : ${st.debitDecapage} / ${debitMaxDecapUi.toLocaleString()} t/h max (${heuresEst})`;

        const maillonsDecap = [
            { key: 'Decapage', nom: '1. 🚜 Bulldozer', val: st.debits.Decapage, nb: st.counts.Decapage },
            { key: 'Excavation', nom: '2. ⛏️ Excavation', val: st.debits.Excavation, nb: st.counts.Excavation },
            { key: 'Transport', nom: '3. 🚛 Camion benne', val: st.debits.Transport, nb: st.counts.Transport }
        ];

        const maxDecap = Math.max(st.debits.Decapage, st.debits.Excavation, st.debits.Transport);
        const isSynchroDecap = st.debitDecapage > 0 && st.debitDecapage === maxDecap;

        gridEl.innerHTML = maillonsDecap.map(m => {
            const isMin = m.val === st.debitDecapage;
            const isSelected = etapeChantierFiltre === m.key;
            const borderColor = m.val === 0 ? '#ef4444' : isSynchroDecap ? '#34d399' : isMin ? '#fbbf24' : '#f97316';
            const statusDecap = m.val === 0 ? '🚨 Manquant' : isSynchroDecap ? '⚖️ Synchro' : isMin ? '⚠️ Limitant' : '⚠️ Surrégime';
            return `
                <div onclick="filtrerEtapeChantier('${m.key}')" title="Cliquer pour voir/régler les engins de cette étape" style="cursor:pointer; background:${isSelected ? '#292524' : '#1c1917'}; padding:8px 10px; border-radius:6px; border:${isSelected ? '2px solid #fbbf24' : '1px solid #44403c'}; border-bottom:3px solid ${borderColor}; text-align:center;">
                    <div style="font-size:0.82em; color:#a8a29e;">${m.nom} (${m.nb})</div>
                    <div style="font-size:1.15em; font-weight:800; color:${m.val === 0 ? '#f87171' : '#fbbf24'}; margin:2px 0;">${m.val} t/h</div>
                    <div style="font-size:0.75em; color:#d6d3d1;">${statusDecap}</div>
                </div>
            `;
        }).join('');

        if (st.debitDecapage <= 0) {
            alertEl.innerHTML = `<span class="ui red label">🚧 Décapage bloqué (0 t/h) : affectez 1 Bulldozer (Décapage) + 1 Excavatrice + 1 Camion benne avec leurs conducteurs pour évacuer les ${rest} t de terre stérile !</span>`;
        } else {
            alertEl.innerHTML = `<span class="ui orange label">🚧 Décapage en cours à ${st.debitDecapage} t/h — Temps estimé avant ouverture de la fosse : ${Math.ceil(rest / st.debitDecapage)} heure(s).</span>`;
        }
    } else if (estEnRehab) {
        const rest = Math.round(parseFloat(p.remblaiRestant) || 0);
        const tot = Math.max(1, Math.round(parseFloat(p.remblaiTotal) || rest));
        const heuresMinRehabUi = Math.max(0.25, parseFloat(CONFIG.dureeMinChantierHeures) || 0.5);
        const nivRehabUi = Math.max(1, parseInt(etat.niveau, 10) || 1);
        const coeffRehabUi = Math.pow(Math.max(1, parseFloat(CONFIG.multTonnageEnginParNiveau) || 2.0), nivRehabUi - 1);
        const debitMaxRehabUi = Math.min(plafondTailleSiteThUi, Math.max(Math.round(60 * coeffRehabUi), Math.round(rest / heuresMinRehabUi)));
        const titrePhase = p.enCoursRehab
            ? `🌱 Réhabilitation en cours — ${p.nom} (${tailleSiteLabelUi}) | Remblai : ${rest} / ${tot} t | Vitesse : ${st.debitDecapage} / ${debitMaxRehabUi.toLocaleString()} t/h max (${st.debitDecapage > 0 ? '~' + Math.ceil(rest / st.debitDecapage) + 'h' : 'À l’arrêt'})`
            : `🌱 Préparation réhabilitation — ${p.nom} (${tailleSiteLabelUi}) | Plafond : ${plafondTailleSiteThUi.toLocaleString()} t/h max (Fosse épuisée)`;
        document.getElementById('sector-chantier-title').innerHTML = titrePhase;

        const maillonsRehab = [
            { key: 'Decapage', nom: '1. 🚜 Bulldozer', val: st.debits.Decapage, nb: st.counts.Decapage },
            { key: 'Excavation', nom: '2. ⛏️ Excavation', val: st.debits.Excavation, nb: st.counts.Excavation },
            { key: 'Transport', nom: '3. 🚛 Camion benne', val: st.debits.Transport, nb: st.counts.Transport }
        ];
        const maxRehab = Math.max(st.debits.Decapage, st.debits.Excavation, st.debits.Transport);
        const isSynchroRehab = st.debitDecapage > 0 && st.debitDecapage === maxRehab;

        gridEl.innerHTML = maillonsRehab.map(m => {
            const isMin = m.val === st.debitDecapage;
            const isSelected = etapeChantierFiltre === m.key;
            const borderColor = m.val === 0 ? '#ef4444' : isSynchroRehab ? '#34d399' : isMin ? '#fbbf24' : '#f97316';
            const statusRehab = m.val === 0 ? '🚨 Manquant' : isSynchroRehab ? '⚖️ Synchro' : isMin ? '⚠️ Limitant' : '⚠️ Surrégime';
            return `
                <div onclick="filtrerEtapeChantier('${m.key}')" title="Cliquer pour voir/régler les engins de cette étape" style="cursor:pointer; background:${isSelected ? '#292524' : '#1c1917'}; padding:8px 10px; border-radius:6px; border:${isSelected ? '2px solid #fbbf24' : '1px solid #44403c'}; border-bottom:3px solid ${borderColor}; text-align:center;">
                    <div style="font-size:0.82em; color:#a8a29e;">${m.nom} (${m.nb})</div>
                    <div style="font-size:1.15em; font-weight:800; color:${m.val === 0 ? '#f87171' : '#fbbf24'}; margin:2px 0;">${m.val} t/h</div>
                    <div style="font-size:0.75em; color:#d6d3d1;">${statusRehab}</div>
                </div>
            `;
        }).join('');
        const nbEnginsExtractionRestants = st.counts.Chargement + st.counts.Tremie + st.counts.Convoyeur + st.counts.Traitement + st.counts.Lavage;
        const aTrioRehab = st.counts.Decapage >= 1 && st.counts.Excavation >= 1 && st.counts.Transport >= 1;
        alertEl.innerHTML = p.enCoursRehab
            ? `<span class="ui teal label">🌱 Réhabilitation écologique en cours à ${st.debitDecapage} t/h — Alignez les 3 étapes (Bulldozer + Excavatrice + Camion benne) pour optimiser la vitesse !</span>`
            : nbEnginsExtractionRestants > 0
            ? `<span class="ui red label">⚠️ Retirez encore les ${nbEnginsExtractionRestants} ancien(s) engin(s) d'extraction/lavage (Chargement, Trémie, Convoyeur, Traitement ou Lavage) avant de lancer la réhabilitation !</span>`
            : st.nbPannesSecteur > 0
            ? `<span class="ui red label">🚨 ${st.nbPannesSecteur} engin(s) en panne sur ce secteur : réparez-le(s) dans Matériel ou remplacez-le(s) !</span>`
            : !aTrioRehab
            ? `<span class="ui orange label">🚜 Affectez au moins 1 Bulldozer + 1 Excavatrice + 1 Camion benne (avec leurs conducteurs) pour préparer la réhabilitation !</span>`
            : st.debitDecapage <= 0
            ? `<span class="ui red label">⚠️ Débit à 0 t/h : vérifiez que vos engins ont bien leurs conducteurs dans RH & Direction !</span>`
            : `<span class="ui green label">✅ Équipe de réhabilitation prête (${st.debitDecapage} t/h) ! Cliquez sur « 🌱 Réhabiliter » sur la tuile de ${p.nom} pour lancer le nivellement.</span>`;
    } else {
        const expEauChantierTitreMs = p.permisEauExpireAt ? new Date(p.permisEauExpireAt).getTime() : 0;
        const permisEauChantierTitreOk = (p.permisEauStatut === 'ACCORDE' && expEauChantierTitreMs > Date.now()) || (idx === 0 && !p.permisEauStatut);
        const debitChantierAffiche = permisEauChantierTitreOk ? st.totalTerreTh : 0;
        const resRestante = Math.max(0, parseFloat(p.reserveReelle) || 0);
        let tempsFinStr = !permisEauChantierTitreOk ? '⏸️ En attente du permis d’eau' : 'À l’arrêt';
        if (resRestante <= 0) {
            tempsFinStr = 'Fosse épuisée';
        } else if (debitChantierAffiche > 0) {
            const hRest = resRestante / debitChantierAffiche;
            const dateFin = new Date(Date.now() + hRest * 3600 * 1000);
            const heureFin = dateFin.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
            const jourStr = dateFin.toDateString() === new Date().toDateString()
                ? `Aujourd'hui ${heureFin}`
                : `${dateFin.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })} à ${heureFin}`;

            if (hRest < 1) {
                tempsFinStr = `~${Math.max(1, Math.round(hRest * 60))} min (${heureFin})`;
            } else if (hRest < 24) {
                const h = Math.floor(hRest);
                const m = Math.round((hRest - h) * 60);
                tempsFinStr = `~${h}h${String(m).padStart(2, '0')} (${jourStr})`;
            } else {
                const j = Math.floor(hRest / 24);
                const h = Math.round(hRest % 24);
                tempsFinStr = `~${j}j ${h}h (${jourStr})`;
            }
        }

        const estOuverteChantier = p.estOuverte !== undefined ? p.estOuverte : (idx === 0 || idx === etat.parcelleActive);
        const pureteAffichee = estOuverteChantier
            ? `${p.pureteReelle} g/t`
            : `~${p.estimationPurete ?? p.pureteReelle} g/t <small style="color:#a8a29e;">(estimée)</small>`;
        const reserveAffichee = estOuverteChantier
            ? `${Math.round(resRestante).toLocaleString()} t`
            : `~${Math.round(parseFloat(p.estimationReserve) || resRestante).toLocaleString()} t <small style="color:#a8a29e;">(estimée)</small>`;

        const heuresMinChantierUi = Math.max(0.25, parseFloat(CONFIG.dureeMinChantierHeures) || 0.5);
        const nivUi = Math.max(1, parseInt(etat.niveau, 10) || 1);
        const coeffNivUi = Math.pow(Math.max(1, parseFloat(CONFIG.multTonnageEnginParNiveau) || 2.0), nivUi - 1);
        const plancherUnEnginUi = Math.max(60, Math.round(60 * coeffNivUi));
        const debitMaxParcelleUi = Math.min(plafondTailleSiteThUi, Math.max(plancherUnEnginUi, Math.round(resRestante / heuresMinChantierUi)));

        const infoTerreChantier = formaterTypeMinerai(p.typeMinerai);
        document.getElementById('sector-chantier-title').innerHTML = `
            <div>🏗️ Chantier — ${p.nom} (${tailleSiteLabelUi}) • <span style="color:${infoTerreChantier.color};">${infoTerreChantier.label}</span> | Débit : ${debitChantierAffiche} / ${debitMaxParcelleUi.toLocaleString()} t/h max | Pureté : ${pureteAffichee} | Réserve : ${reserveAffichee}</div>
            <div style="font-size:0.86em; color:${permisEauChantierTitreOk ? '#38bdf8' : '#f87171'}; margin-top:4px;">⏳ Fin estimée : ${tempsFinStr}</div>
        `;

        const maillons = [
            { key: 'Excavation', nom: '1. ⛏️ Excavation', val: st.debits.Excavation, nb: st.counts.Excavation },
            { key: 'Transport', nom: '2. 🚛 Transport', val: st.debits.Transport, nb: st.counts.Transport },
            { key: 'Chargement', nom: '3. 🏗️ Chargement', val: st.debits.Chargement, nb: st.counts.Chargement },
            { key: 'Tremie', nom: '4. 📥 Trémie', val: st.debits.Tremie, nb: st.counts.Tremie },
            { key: 'Convoyeur', nom: '5. ➿ Convoyeur', val: st.debits.Convoyeur, nb: st.counts.Convoyeur },
            { key: 'Traitement', nom: '6. ⚙️ Traitement', val: st.debits.Traitement, nb: st.counts.Traitement },
            { key: 'Lavage', nom: '7. 💧 Lavage', val: st.debits.Lavage, nb: st.counts.Lavage }
        ];

        gridEl.innerHTML = maillons.map(m => {
            const isMin = m.val === st.debitChaine;
            const isSelected = etapeChantierFiltre === m.key;
            const borderColor = m.val === 0 ? '#ef4444' : isMin && st.estEquilibre ? '#34d399' : isMin ? '#fbbf24' : '#f97316';
            const statusTxt = m.val === 0 ? '🚨 Manquant' : st.estEquilibre ? '⚖️ Synchro' : isMin ? '⚠️ Limitant' : '⚠️ Surrégime';
            return `
                <div onclick="filtrerEtapeChantier('${m.key}')" title="Cliquer pour voir/régler les engins de cette étape" style="cursor:pointer; background:${isSelected ? '#292524' : '#1c1917'}; padding:8px 10px; border-radius:6px; border:${isSelected ? '2px solid #fbbf24' : '1px solid #44403c'}; border-bottom:3px solid ${borderColor}; text-align:center;">
                    <div style="font-size:0.8em; color:#a8a29e; white-space:nowrap;">${m.nom} (${m.nb})</div>
                    <div style="font-size:1.15em; font-weight:800; color:${m.val === 0 ? '#f87171' : '#fbbf24'}; margin:2px 0;">${m.val} t/h</div>
                    <div style="font-size:0.75em; color:#d6d3d1;">${statusTxt}</div>
                </div>
            `;
        }).join('');

        const hasRseChantier = Array.isArray(etat.cadres) && etat.cadres.includes('RSE');
        const nivEauChantier = Math.max(1, parseInt(etat.niveau, 10) || 1);
        const resEauChantier = Math.max(0, parseFloat(p.reserveReelle) || 0);
        const coutEauChantierBase = (parseFloat(CONFIG.coutDossierPermisEau) || 1500) * nivEauChantier + Math.round(resEauChantier * 0.25);
        const coutPermisChantier = hasRseChantier ? Math.round(coutEauChantierBase * 0.75) : Math.round(coutEauChantierBase);
        const expEauChantierMs = p.permisEauExpireAt ? new Date(p.permisEauExpireAt).getTime() : 0;
        const instEauChantierMs = p.permisEauInstructionFinAt ? new Date(p.permisEauInstructionFinAt).getTime() : 0;
        const carenceEauChantierMs = p.permisEauProchaineDemandeAt ? new Date(p.permisEauProchaineDemandeAt).getTime() : 0;
        const permisEauChantierOk = (p.permisEauStatut === 'ACCORDE' && expEauChantierMs > Date.now()) || (idx === 0 && !p.permisEauStatut);

        if (!permisEauChantierOk) {
            if (p.permisEauStatut === 'EN_INSTRUCTION') {
                const minInstC = Math.max(1, Math.ceil((instEauChantierMs - Date.now()) / 60000));
                alertEl.innerHTML = `<span class="ui orange label">⏳ Permis d'utilisation des eaux en cours d'instruction (décision dans ~${minInstC} min) — Lavage industriel en pause.</span>`;
            } else if (p.permisEauStatut === 'REFUSE' && carenceEauChantierMs > Date.now()) {
                const minCarC = Math.max(1, Math.ceil((carenceEauChantierMs - Date.now()) / 60000));
                alertEl.innerHTML = `<span class="ui red label">❌ Permis d'utilisation des eaux refusé — Nouvelle demande possible dans ${minCarC} min.</span>`;
            } else {
                const lblBtnC = p.permisEauStatut === 'ACCORDE' ? '🔄 Renouveler le permis eau' : '💧 Demander le permis eau';
                alertEl.innerHTML = `
                    <span class="ui red label">⚠️ Permis d'utilisation des eaux requis pour activer le Lavage (7. 💧 Lavage) !</span>
                    <button class="ui mini teal button" onclick="demanderPermisEau(${p.id})">${lblBtnC} (${coutPermisChantier.toLocaleString()} €)</button>
                `;
            }
        } else if (st.debitChaine <= 0) {
            alertEl.innerHTML = `<span class="ui red label">🚨 Chaîne incomplète (0 t/h mécanisé) : il faut les 7 étapes dans l'ordre (⛏️ Excavation → 🚛 Transport → 🏗️ Chargement → 📥 Trémie → ➿ Convoyeur → ⚙️ Traitement → 💧 Lavage) !</span>`;
        } else if (!st.estEquilibre) {
            const orHeure = +(st.totalTerreTh * p.pureteReelle).toFixed(2);
            alertEl.innerHTML = `<span class="ui orange label">⚠️ Rendements déséquilibrés : la chaîne est bridée à ${st.debitChaine} t/h (Total avec mineurs : ${st.totalTerreTh} t/h ≈ ${orHeure} g/h). Alignez les 7 étapes sur ${st.debitChaine} t/h pour économiser carburant et usure !</span>`;
        } else {
            const orHeure = +(st.totalTerreTh * p.pureteReelle).toFixed(2);
            alertEl.innerHTML = `<span class="ui green label">⚖️ Chaîne parfaitement synchronisée à ${st.debitChaine} t/h (Total terre traitée : ${st.totalTerreTh} t/h ≈ ${orHeure} g d'or brut / heure)</span>`;
        }

        const typeTerreReq = String(p.typeMinerai || 'ALLUVIONNAIRE').toUpperCase();
        const machinesIncompat = st.affectes.filter(e => {
            const cLow = (e.categorie || '').toLowerCase();
            if (!cLow.includes('traitement') && !cLow.includes('lavage')) return false;
            return String(e.type_minerai || 'ALLUVIONNAIRE').toUpperCase() !== typeTerreReq;
        });
        if (machinesIncompat.length > 0) {
            const malusPctAff = Math.round((parseFloat(CONFIG.malusIncompatibiliteMineraiPct) || 0.50) * 100);
            const usurePlusAff = Math.round(((parseFloat(CONFIG.multUsureIncompatibiliteMinerai) || 1.60) - 1) * 100);
            const infoTerreAtt = formaterTypeMinerai(typeTerreReq);
            alertEl.innerHTML += `<div style="width:100%; margin-top:4px;"><span class="ui orange label">⚠️ Machine(s) de Traitement/Lavage non adaptée(s) au ${infoTerreAtt.label} : rendement or -${malusPctAff}% & usure +${usurePlusAff}% !</span></div>`;
        }
    }

    if (etapeChantierFiltre !== 'TOUTES') {
        alertEl.innerHTML += `<div style="width:100%; margin-top:4px;"><button class="ui mini yellow button" onclick="filtrerEtapeChantier('TOUTES')">🌐 Voir toutes les étapes (${etapeChantierFiltre})</button></div>`;
    }

    const enginsAvecCadence = st.affectes.filter(e => {
        const c = (e.categorie || '').toLowerCase();
        return !c.includes('forag') && !c.includes('levag') && !c.includes('grue');
    });

    if (p.estSondee && enginsAvecCadence.length > 0) {
        const vipVariateurActif = Boolean(etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());
        if (vipVariateurActif) {
            const sommeReglee = enginsAvecCadence.reduce((acc, e) => acc + (parseFloat(e.vitesse_reglee_th) || 0), 0);
            const sommeMax = enginsAvecCadence.reduce((acc, e) => acc + (parseFloat(e.vitesse_max_th) || 60), 0) || 1;
            const pctInit = Math.max(10, Math.min(100, Math.round((sommeReglee / sommeMax) * 100)));
            window._vipKnobPct = window._vipKnobPct || {};
            window._vipKnobPct[idx] = pctInit;
            const angleInit = -135 + ((pctInit - 10) / 90) * 270;
            alertEl.innerHTML += `
                <div style="width:100%; margin-top:6px; padding:10px 14px; background:rgba(245, 158, 11, 0.12); border:1px solid #b45309; border-radius:6px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px;">
                    <div style="display:flex; align-items:center; gap:12px;">
                        <div id="vip-knob-${idx}" data-pct="${pctInit}" onmousedown="demarrerRotationVariateurVip(event, ${idx})" ontouchstart="demarrerRotationVariateurVip(event, ${idx})" onwheel="moletteVariateurVip(event, ${idx})" title="Glissez vers le haut/bas ou utilisez la molette pour tourner le variateur (10% à 100%)" style="width:56px; height:56px; border-radius:50%; background:radial-gradient(circle at 35% 35%, #44403c, #141210); border:2px solid #fbbf24; box-shadow:0 0 12px rgba(251,191,36,0.35), inset 0 2px 4px rgba(255,255,255,0.15); position:relative; cursor:ns-resize; user-select:none; touch-action:none; flex-shrink:0;">
                            <div id="vip-knob-dial-${idx}" style="width:100%; height:100%; position:absolute; top:0; left:0; transform:rotate(${angleInit}deg); pointer-events:none;">
                                <div style="width:4px; height:12px; background:#fbbf24; border-radius:2px; margin:3px auto 0; box-shadow:0 0 6px #fbbf24;"></div>
                            </div>
                            <div id="vip-knob-val-${idx}" style="position:absolute; inset:0; display:flex; align-items:center; justify-content:center; font-size:0.78em; font-weight:900; color:#fbbf24; pointer-events:none;">${pctInit}%</div>
                        </div>
                        <div>
                            <div style="color:#fbbf24; font-weight:800; font-size:0.9em;">👑 Variateur Rotatif VIP (${p.nom})</div>
                            <small style="color:#a8a29e;">Tournez le bouton (glisser haut/bas ou molette) pour régler toute la chaîne</small>
                        </div>
                    </div>
                    <div style="display:flex; flex-wrap:wrap; align-items:center; gap:6px;">
                        <button class="ui mini green button" style="margin:0;" onclick="reglerVitesseSecteurVip(${idx}, 'SYNC')" title="Aligne automatiquement toutes les étapes sur le débit maximal équilibré">⚖️ Auto-Synchro</button>
                        <button class="ui mini teal button" style="margin:0;" onclick="reglerVitesseSecteurVip(${idx}, 'BALANCE_SURPLUS')" title="Renvoie automatiquement les engins en excédent au dépôt et synchronise le reste à 100%">🅿️ Équilibrer Surplus</button>
                        <button class="ui mini yellow basic button" style="margin:0;" onclick="definirVariateurRotatifVip(${idx}, 50, true)">50%</button>
                        <button class="ui mini yellow basic button" style="margin:0;" onclick="definirVariateurRotatifVip(${idx}, 75, true)">75%</button>
                        <button class="ui mini yellow basic button" style="margin:0;" onclick="definirVariateurRotatifVip(${idx}, 100, true)">100%</button>
                        <div style="display:inline-flex; align-items:center; gap:4px; margin-left:4px;">
                            <input type="number" id="vip-knob-input-${idx}" min="10" max="100" value="${pctInit}" oninput="definirVariateurRotatifVip(${idx}, this.value, false)" onkeydown="if(event.key==='Enter') definirVariateurRotatifVip(${idx}, this.value, true)" style="width:58px; padding:4px 6px; border-radius:4px; background:#141210; color:#fbbf24; border:1px solid #78350f; font-weight:700;">
                            <span style="color:#d6d3d1; font-size:0.85em;">%</span>
                            <button class="ui mini yellow button" style="margin:0;" onclick="definirVariateurRotatifVip(${idx}, document.getElementById('vip-knob-input-${idx}').value, true)">OK</button>
                        </div>
                    </div>
                </div>
            `;
        } else {
            alertEl.innerHTML += `
                <div style="width:100%; margin-top:6px; padding:6px 12px; background:#1c1917; border:1px dashed #57534e; border-radius:6px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
                    <span style="color:#a8a29e; font-size:0.84em;">🔒 <strong>Variateur Global & Auto-Synchro de chaîne</strong> disponible avec le Pass VIP</span>
                    <button class="ui mini yellow basic button" style="margin:0;" onclick="allerVersMissionTutoriel('vip')">👑 Découvrir le Pass VIP</button>
                </div>
            `;
        }
    }

    const estVipChantier = Boolean(etat.vipActif && etat.vipUntil && new Date(etat.vipUntil).getTime() > Date.now());
    const uniteHeaderRegime = st.estEnRoute ? 'm/h' : 't/h';
    const theadRow = document.getElementById('sector-assigned-thead-row');
    if (theadRow) {
        theadRow.innerHTML = estVipChantier
            ? `<th style="width:36px; text-align:center;"></th><th>Engin &amp; Maillon</th><th>Régime (${uniteHeaderRegime})</th><th>Usure / État</th><th>Déplacer vers</th>`
            : `<th>Engin &amp; Maillon</th><th>Régime (${uniteHeaderRegime})</th><th>Usure / État</th><th>Déplacer vers</th>`;
    }

    const lotsSurSecteurMap = new Map();
    if (estVipChantier) {
        for (const e of st.affectes) {
            if (e.targetType === 'FLEET' && e.lot_id) {
                if (!lotsSurSecteurMap.has(e.lot_id)) {
                    lotsSurSecteurMap.set(e.lot_id, { lotId: e.lot_id, lotNom: e.lot_nom || 'Lot VIP', count: 0 });
                }
                lotsSurSecteurMap.get(e.lot_id).count += 1;
            }
        }
    }

    const bulkBar = document.getElementById('vip-bulk-sector-bar');
    const bulkSel = document.getElementById('vip-bulk-target-sector');
    const bulkSpeedGrp = document.getElementById('vip-bulk-speed-group');
    const optionsSecteurs = `<option value="-1">🅿️ Au dépôt (Désaffecter)</option>` + parcelles.map((sec, sIdx) => `<option value="${sIdx}" ${sIdx === idx ? 'selected' : ''}>${sec.nom}</option>`).join('');
    if (bulkSel) bulkSel.innerHTML = optionsSecteurs;
    if (bulkSpeedGrp) bulkSpeedGrp.style.display = enginsAvecCadence.length > 0 ? 'inline-flex' : 'none';
    if (bulkBar) bulkBar.style.display = (estVipChantier && st.affectes.some(e => !e.lot_id)) ? 'flex' : 'none';

    let lotsBarSec = document.getElementById('vip-sector-lots-active-bar');
    if (!lotsBarSec && bulkBar && bulkBar.parentNode) {
        lotsBarSec = document.createElement('div');
        lotsBarSec.id = 'vip-sector-lots-active-bar';
        bulkBar.parentNode.insertBefore(lotsBarSec, bulkBar);
    }
    if (lotsBarSec) {
        if (estVipChantier && lotsSurSecteurMap.size > 0) {
            lotsBarSec.style.cssText = 'display:flex; flex-direction:column; gap:6px; background:rgba(168,85,247,0.12); border:1px solid #7e22ce; border-radius:6px; padding:8px 12px; margin-bottom:10px;';
            lotsBarSec.innerHTML = Array.from(lotsSurSecteurMap.values()).map(l => {
                const nomPropre = String(l.lotNom || 'Lot VIP').replace(/\s*\(\d+\s*engins?\)\s*$/i, '').trim();
                return `
                <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
                    <span style="color:#e9d5ff; font-weight:800; font-size:0.88em;">📦 ${nomPropre} (${l.count} engin(s))</span>
                    <div style="display:inline-flex; align-items:center; gap:6px;">
                        <select id="chantier-lot-dest-${l.lotId}" style="padding:4px 8px; background:#1c1917; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">${optionsSecteurs}</select>
                        <button type="button" class="ui mini purple button" style="margin:0;" onclick="deplacerLotVipDepuisChantier('${l.lotId}', document.getElementById('chantier-lot-dest-${l.lotId}').value)">🚀 Déplacer tout le lot</button>
                    </div>
                </div>
            `;
            }).join('');
        } else {
            lotsBarSec.style.display = 'none';
            lotsBarSec.innerHTML = '';
        }
    }

    const tbody = document.getElementById('sector-assigned-tbody');
    const affectesFiltres = (etapeChantierFiltre === 'TOUTES'
        ? [...st.affectes]
        : st.affectes.filter(e => correspondEtapeEngin(e.categorie, etapeChantierFiltre))
    ).sort((a, b) => {
        const prio = (s) => (s === 'EN_PANNE' ? 0 : s === 'EN_REPARATION' ? 1 : 2);
        return prio(a.statut) - prio(b.statut) || (Number(a.id) - Number(b.id));
    });

    if (affectesFiltres.length === 0) {
        tbody.innerHTML = `<tr><td colspan="${estVipChantier ? 5 : 4}" style="text-align:center;color:#a8a29e;">Aucun engin affecté à ce secteur${etapeChantierFiltre !== 'TOUTES' ? ' pour l’étape ' + etapeChantierFiltre : ''}.</td></tr>`;
    } else {
        tbody.innerHTML = affectesFiltres.map(e => {
            const vMin = parseFloat(e.vitesse_min_th) || 2;
            const vMax = parseFloat(e.vitesse_max_th) || 5;
            const vReg = parseFloat(e.vitesse_reglee_th) || vMin;
            const pct = Math.round((vReg / vMax) * 100);
            const keyAssVip = `${e.targetType}:${e.id}`;
            const estCocheAss = estVipChantier && window._vipAssignedSelectedKeys.has(keyAssVip);
            const estForeuseRow = (e.categorie || '').toLowerCase().includes('forag');
            const estDansLotRow = Boolean(e.targetType === 'FLEET' && e.lot_id);
            const tdCheck = estVipChantier
                ? `<td style="text-align:center;">${estDansLotRow ? '📦' : `<input type="checkbox" class="vip-assigned-chk" data-key="${keyAssVip}" data-type="${e.targetType}" data-id="${e.id}" data-forage="${estForeuseRow ? '1' : '0'}" data-vmin="${vMin}" data-vmax="${vMax}" ${estCocheAss ? 'checked' : ''} onchange="basculerCaseVipSecteur('${keyAssVip}', this.checked)">`}</td>`
                : '';
            const gabAffiche = e.gabarit || ((e.nom || '').toLowerCase().includes('60m') ? 'Géant' : (e.nom || '').toLowerCase().includes('40m') ? 'Moyen' : 'Petit');
            const badgeLoc = e.targetType === 'RENTAL' ? ' <span class="ui blue mini label">Loué</span>' : '';
            const ratioEq = st.ratioParEngin ? (st.ratioParEngin.get(`${e.targetType}:${e.id}`) ?? 1) : 1;
            const catLowRow = (e.categorie || '').toLowerCase();
            const estFixeRow = catLowRow.includes('trém') || catLowRow.includes('trem') || catLowRow.includes('convoy') || catLowRow.includes('traitement') || catLowRow.includes('lavage');
            const badgeManqueEq = ratioEq <= 0
                ? `<div style="margin-top:3px;"><span class="ui red mini label">${estFixeRow ? '⚠️ Sans mécano (0/1)' : '⚠️ Sans conducteur (0/2)'}</span></div>`
                : ratioEq < 1
                ? `<div style="margin-top:3px;"><span class="ui orange mini label">⚠️ Équipage partiel (1/2)</span></div>`
                : '';
            const estVoirieRow = catLowRow.includes('niveleus') || catLowRow.includes('compact');
            const estBullRouteRow = st.estEnRoute && (catLowRow.includes('décap') || catLowRow.includes('decap'));
            let dispMin = vMin, dispMax = vMax, dispVal = vReg, dispPct = pct;
            if (estBullRouteRow) {
                const nivB = Math.max(1, parseInt(etat.niveau, 10) || 1);
                const coeffB = Math.pow(Math.max(1, parseFloat(CONFIG.multTonnageEnginParNiveau) || 1.25), nivB - 1);
                const gabLowB = (e.gabarit || 'Moyen').toLowerCase();
                dispMin = Math.round((gabLowB === 'petit' ? 12 : gabLowB.includes('g') ? 55 : 25) * coeffB);
                dispMax = Math.round((gabLowB === 'petit' ? 25 : gabLowB.includes('g') ? 110 : 55) * coeffB);
                const ratioPos = vMax > vMin ? Math.max(0, Math.min(1, (vReg - vMin) / (vMax - vMin))) : 1;
                dispVal = Math.round(dispMin + ratioPos * (dispMax - dispMin));
                dispPct = Math.round((dispVal / Math.max(1, dispMax)) * 100);
            }
            const uniteEnginRow = (estVoirieRow || estBullRouteRow) ? 'm/h' : 't/h';
            const tdRegime = estForeuseRow
                ? `<td><span class="ui orange mini label">🛢️ Sondage (m/h)</span>${badgeLoc}<br><small style="color:#a8a29e;">Gabarit ${gabAffiche}</small></td>`
                : `<td>
                        <div style="display:flex; align-items:center; gap:6px;">
                            <input type="number" id="spd-${e.targetType}-${e.id}" min="${dispMin}" max="${dispMax}" value="${dispVal}" style="width:72px; padding:4px;">
                            <span>${uniteEnginRow} (${dispPct}%)</span>
                            <button class="ui mini yellow button" onclick="reglerVitesseEngin('${e.targetType}', ${e.id}, document.getElementById('spd-${e.targetType}-${e.id}').value, ${estBullRouteRow ? 'true' : 'false'})">OK</button>
                        </div>
                        <small style="color:#a8a29e;">Plage : ${dispMin} à ${dispMax} ${uniteEnginRow}</small>
                   </td>`;
            const estEnPanneRow = e.statut === 'EN_PANNE';
            const estEnRepRow = e.statut === 'EN_REPARATION';
            const usurePctRow = Math.round(e.usure_actuelle || 0);
            const badgeEtatRow = estEnPanneRow
                ? `<div style="margin-top:4px;"><span class="ui red mini label">🚨 EN PANNE</span></div>${e.panne_motif ? `<small style="color:#fca5a5; display:block; margin-top:2px;">${e.panne_motif}</small>` : ''}`
                : estEnRepRow
                ? `<div style="margin-top:4px;"><span class="ui orange mini label">🔧 EN ATELIER</span></div>`
                : '';
            const badgeLotRow = estDansLotRow ? `<div style="margin-top:3px;"><span class="ui purple mini label">📦 ${e.lot_nom || 'Lot VIP'}</span></div>` : '';
            const tdDeplacerRow = estEnPanneRow
                ? `<td><button type="button" class="ui mini red button" style="margin:0;" onclick="allerVersMissionTutoriel('materiel')">🔧 Réparer / Évacuer</button></td>`
                : estDansLotRow
                ? `<td><span style="color:#c084fc; font-size:0.82em;">Géré par le lot ci-dessus</span></td>`
                : `<td><select onchange="affecterEnginSecteur('${e.targetType}', ${e.id}, this.value)">${optionsSecteurs}</select></td>`;
            return `
                <tr style="${estEnPanneRow ? 'background:rgba(239,68,68,0.14);' : ''}">
                    ${tdCheck}
                    <td><strong>${e.nom}</strong><br><small style="color:#a8a29e;">${e.categorie} (${e.gabarit || 'Moyen'})</small>${badgeLotRow}${badgeManqueEq}</td>
                    ${tdRegime}
                    <td>Usure : <strong style="color:${estEnPanneRow || usurePctRow >= 80 ? '#f87171' : '#f5f5f4'};">${usurePctRow}%</strong>${badgeEtatRow}</td>
                    ${tdDeplacerRow}
                </tr>
            `;
        }).join('');
    }
    majCompteurSelectionVipSecteur();

    const countAssEl = document.getElementById('sector-assigned-count');
    if (countAssEl) countAssEl.innerText = affectesFiltres.length;

    const typesLotsEtape = !p.estSondee
        ? new Array('SONDAGE', 'HOMOGENE')
        : st.estEnRoute
            ? new Array('ROUTE', 'HOMOGENE')
            : (st.estEnDecapage || estEnRehab)
                ? new Array('DECAPAGE', 'HOMOGENE')
                : new Array('CHAINE_7', 'HOMOGENE');

    const lotsDepotMap = new Map();
    const autresLibresHorsLot = new Array();
    for (const e of autres) {
        if (estVipChantier && e.targetType === 'FLEET' && e.lot_id) {
            const typeL = e.lot_type || 'HOMOGENE';
            if (!typesLotsEtape.includes(typeL)) continue;
            if (!lotsDepotMap.has(e.lot_id)) {
                lotsDepotMap.set(e.lot_id, { lotId: e.lot_id, lotNom: e.lot_nom || 'Lot VIP', lotType: typeL, count: 0 });
            }
            lotsDepotMap.get(e.lot_id).count += 1;
        } else if (!e.lot_id) {
            autresLibresHorsLot.push(e);
        }
    }

    const countAvEl = document.getElementById('sector-available-count');
    if (countAvEl) {
        countAvEl.innerText = lotsDepotMap.size > 0
            ? `${autresLibresHorsLot.length} libre(s) + ${lotsDepotMap.size} lot(s)`
            : `${autresLibresHorsLot.length}`;
    }

    const availEl = document.getElementById('sector-available-fleet');
    const optsLotsEtape = Array.from(lotsDepotMap.values()).map(l =>
        `<option value="${l.lotId}">📦 ${l.lotNom} (${l.count} engins)</option>`
    ).join('');

    const blocSelectLotLigneDoree = lotsDepotMap.size > 0
        ? `<div style="display:inline-flex; align-items:center; gap:5px; background:#141210; padding:3px 6px; border-radius:4px; border:1px solid #7e22ce;">
               <span style="color:#e9d5ff; font-size:0.84em; font-weight:700;">Lot étape :</span>
               <select id="vip-depot-lot-select-${idx}" style="padding:3px 6px; background:#1c1917; color:#e9d5ff; border:1px solid #7e22ce; border-radius:3px; font-weight:700; max-width:230px;">${optsLotsEtape}</select>
               <button type="button" class="ui mini purple button" style="margin:0; padding:4px 8px;" onclick="deplacerLotVipDepuisChantier(document.getElementById('vip-depot-lot-select-${idx}').value, ${idx})">🚀 Déployer lot</button>
           </div>`
        : `<span style="color:#a8a29e; font-size:0.82em;">(Aucun lot VIP au dépôt pour cette étape)</span>`;

    if (autresLibresHorsLot.length === 0 && lotsDepotMap.size === 0) {
        availEl.innerHTML = `<span style="color:#a8a29e; font-size:0.9em;">Aucun engin disponible au dépôt${etapeChantierFiltre !== 'TOUTES' ? ' pour l’étape ' + etapeChantierFiltre : ''} (désaffectez un engin d’un autre secteur pour le rapatrier au dépôt).</span>`;
    } else {
        const barreVipDepot = estVipChantier ? `
            <div style="width:100%; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; padding:8px 10px; margin-bottom:8px; background:rgba(245,158,11,0.12); border:1px solid #b45309; border-radius:6px;">
                <div style="display:flex; flex-wrap:wrap; align-items:center; gap:10px;">
                    ${autresLibresHorsLot.length > 0 ? `
                        <label style="display:flex; align-items:center; gap:6px; color:#fbbf24; font-weight:700; cursor:pointer; margin:0;">
                            <input type="checkbox" id="vip-check-all-depot" onchange="toggleToutesCasesVipDepot(this.checked)">
                            <span>👑 Tout sélectionner (<span id="vip-depot-selected-count">0</span> / ${autresLibresHorsLot.length})</span>
                        </label>
                        <div style="display:inline-flex; align-items:center; gap:4px; background:#141210; padding:3px 6px; border-radius:4px; border:1px solid #78350f;">
                            <span style="color:#d6d3d1; font-size:0.84em;">Quantité :</span>
                            <input type="number" id="vip-depot-qty-input" min="0" max="${autresLibresHorsLot.length}" placeholder="Nb" onkeydown="if(event.key==='Enter') selectionnerNombreVipDepot(this.value)" style="width:56px; padding:3px 5px; background:#1c1917; color:#fbbf24; border:1px solid #57534e; border-radius:3px; font-weight:700; text-align:center;">
                            <button type="button" class="ui mini yellow button" style="margin:0; padding:4px 8px;" onclick="selectionnerNombreVipDepot(document.getElementById('vip-depot-qty-input').value)">Cocher</button>
                        </div>
                    ` : ''}
                    ${blocSelectLotLigneDoree}
                </div>
                ${autresLibresHorsLot.length > 0 ? `<button class="ui mini green button" style="margin:0;" onclick="affecterSelectionVipDepot(${idx})">➕ Affecter la sélection à ${p.nom}</button>` : ''}
            </div>
        ` : '';

        availEl.innerHTML = barreVipDepot + autresLibresHorsLot.map(e => {
            const estFor = (e.categorie || '').toLowerCase().includes('forag');
            const infoCap = estFor ? `Gabarit ${e.gabarit || 'Moyen'}` : `${e.vitesse_reglee_th} t/h`;
            if (estVipChantier) {
                const keyDepVip = `${e.targetType}:${e.id}`;
                const estCocheDep = window._vipDepotSelectedKeys.has(keyDepVip);
                return `
                    <div style="display:inline-flex; align-items:center; gap:6px; margin:2px; padding:4px 8px; background:#1c1917; border:1px solid #44403c; border-radius:5px;">
                        <input type="checkbox" class="vip-depot-chk" data-key="${keyDepVip}" data-type="${e.targetType}" data-id="${e.id}" ${estCocheDep ? 'checked' : ''} onchange="basculerCaseVipDepot('${keyDepVip}', this.checked)">
                        <button class="ui mini blue button" style="margin:0;" onclick="affecterEnginSecteur('${e.targetType}', ${e.id}, ${idx})">
                            ➕ ${e.nom} (${infoCap} • Usure ${Math.round(e.usure_actuelle || 0)}%)
                        </button>
                    </div>
                `;
            }
            return `
                <button class="ui mini blue button" style="margin:2px;" onclick="affecterEnginSecteur('${e.targetType}', ${e.id}, ${idx})">
                    ➕ ${e.nom} (${infoCap} • Usure ${Math.round(e.usure_actuelle || 0)}%)
                </button>
            `;
        }).join('');
        majCompteurSelectionVipDepot();
    }
    appliquerEtatTiroirsChantier();
}

async function reglerVitesseEngin(targetType, targetId, vitesseTh, estRouteBull = false) {
    const res = await fetch('/api/equipment/set-speed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetType, targetId, vitesseTh, estRouteBull })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerEtatJeu();
}

window._vipKnobPct = window._vipKnobPct || {};

function definirVariateurRotatifVip(idx, pct, appliquer = false) {
    const val = Math.max(10, Math.min(100, Math.round(pct)));
    window._vipKnobPct[idx] = val;
    const knob = document.getElementById(`vip-knob-${idx}`);
    const dial = document.getElementById(`vip-knob-dial-${idx}`);
    const label = document.getElementById(`vip-knob-val-${idx}`);
    const inputEl = document.getElementById(`vip-knob-input-${idx}`);
    if (knob) knob.setAttribute('data-pct', String(val));
    if (dial) dial.style.transform = `rotate(${-135 + ((val - 10) / 90) * 270}deg)`;
    if (label) label.innerText = `${val}%`;
    if (inputEl && document.activeElement !== inputEl) inputEl.value = String(val);
    if (appliquer) reglerVitesseSecteurVip(idx, 'PCT', val);
}

function demarrerRotationVariateurVip(ev, idx) {
    ev.preventDefault();
    const startY = ev.touches ? ev.touches.at(0).clientY : ev.clientY;
    const startPct = window._vipKnobPct[idx] || 80;
    let dernierPct = startPct;

    const onMove = (moveEv) => {
        const curY = moveEv.touches ? moveEv.touches.at(0).clientY : moveEv.clientY;
        const deltaY = startY - curY;
        dernierPct = Math.max(10, Math.min(100, Math.round(startPct + deltaY * 0.6)));
        definirVariateurRotatifVip(idx, dernierPct, false);
    };

    const onEnd = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onEnd);
        window.removeEventListener('touchmove', onMove);
        window.removeEventListener('touchend', onEnd);
        if (dernierPct !== startPct) {
            reglerVitesseSecteurVip(idx, 'PCT', dernierPct);
        }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd);
}

function moletteVariateurVip(ev, idx) {
    ev.preventDefault();
    const curPct = window._vipKnobPct[idx] || 80;
    const pas = ev.deltaY < 0 ? 5 : -5;
    const nextPct = Math.max(10, Math.min(100, curPct + pas));
    if (nextPct === curPct) return;
    definirVariateurRotatifVip(idx, nextPct, false);
    clearTimeout(window._vipWheelTimer);
    window._vipWheelTimer = setTimeout(() => {
        reglerVitesseSecteurVip(idx, 'PCT', nextPct);
    }, 350);
}

async function reglerVitesseSecteurVip(parcelleIndex, mode, pct = 100) {
    const res = await fetch('/api/equipment/set-sector-speed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parcelleIndex, mode, pct })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerEtatJeu();
}

async function deplacerLotVipDepuisChantier(lotId, parcelleIndex) {
    const res = await fetch('/api/equipment/vip-lots/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lotId, action: 'MOVE', parcelleIndex })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        if (typeof chargerModuleMateriel === 'function') chargerModuleMateriel();
        await chargerEtatJeu();
    }
}

async function affecterEnginSecteur(targetType, targetId, parcelleIndex) {
    const res = await fetch('/api/equipment/assign-sector', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetType, targetId, parcelleIndex })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerEtatJeu();
}

function basculerCaseVipSecteur(key, checked) {
    if (checked) window._vipAssignedSelectedKeys.add(key);
    else window._vipAssignedSelectedKeys.delete(key);
    majCompteurSelectionVipSecteur();
}

function toggleToutesCasesVipSecteur(checked) {
    document.querySelectorAll('.vip-assigned-chk').forEach(chk => {
        chk.checked = checked;
        const k = chk.getAttribute('data-key');
        if (k) {
            if (checked) window._vipAssignedSelectedKeys.add(k);
            else window._vipAssignedSelectedKeys.delete(k);
        }
    });
    majCompteurSelectionVipSecteur();
}

function selectionnerNombreVipSecteur(nb) {
    const checks = Array.from(document.querySelectorAll('.vip-assigned-chk'));
    const cible = Math.max(0, Math.min(checks.length, parseInt(nb, 10) || 0));
    checks.forEach((chk, i) => {
        const isChecked = i < cible;
        chk.checked = isChecked;
        const k = chk.getAttribute('data-key');
        if (k) {
            if (isChecked) window._vipAssignedSelectedKeys.add(k);
            else window._vipAssignedSelectedKeys.delete(k);
        }
    });
    majCompteurSelectionVipSecteur();
}

function majCompteurSelectionVipSecteur() {
    const checks = Array.from(document.querySelectorAll('.vip-assigned-chk'));
    const nbCoches = checks.filter(c => c.checked).length;
    const elCount = document.getElementById('vip-bulk-selected-count');
    if (elCount) elCount.innerText = String(nbCoches);
    const elTotal = document.getElementById('vip-bulk-total-count');
    if (elTotal) elTotal.innerText = String(checks.length);
    const toutesCoches = checks.length > 0 && nbCoches === checks.length;
    const chkAll = document.getElementById('vip-check-all-assigned');
    if (chkAll) chkAll.checked = toutesCoches;
    const chkAllBar = document.getElementById('vip-check-all-assigned-bar');
    if (chkAllBar) chkAllBar.checked = toutesCoches;
}

function basculerCaseVipDepot(key, checked) {
    if (checked) window._vipDepotSelectedKeys.add(key);
    else window._vipDepotSelectedKeys.delete(key);
    majCompteurSelectionVipDepot();
}

function toggleToutesCasesVipDepot(checked) {
    document.querySelectorAll('.vip-depot-chk').forEach(chk => {
        chk.checked = checked;
        const k = chk.getAttribute('data-key');
        if (k) {
            if (checked) window._vipDepotSelectedKeys.add(k);
            else window._vipDepotSelectedKeys.delete(k);
        }
    });
    majCompteurSelectionVipDepot();
}

function selectionnerNombreVipDepot(nb) {
    const checks = Array.from(document.querySelectorAll('.vip-depot-chk'));
    const cible = Math.max(0, Math.min(checks.length, parseInt(nb, 10) || 0));
    checks.forEach((chk, i) => {
        const isChecked = i < cible;
        chk.checked = isChecked;
        const k = chk.getAttribute('data-key');
        if (k) {
            if (isChecked) window._vipDepotSelectedKeys.add(k);
            else window._vipDepotSelectedKeys.delete(k);
        }
    });
    majCompteurSelectionVipDepot();
}

function majCompteurSelectionVipDepot() {
    const checks = Array.from(document.querySelectorAll('.vip-depot-chk'));
    const nbCoches = checks.filter(c => c.checked).length;
    const elCount = document.getElementById('vip-depot-selected-count');
    if (elCount) elCount.innerText = String(nbCoches);
    const chkAll = document.getElementById('vip-check-all-depot');
    if (chkAll) chkAll.checked = checks.length > 0 && nbCoches === checks.length;
}

async function affecterSelectionVipDepot(parcelleIndex) {
    const selection = Array.from(document.querySelectorAll('.vip-depot-chk:checked'));
    if (selection.length === 0) {
        afficherToast('⚠️ Cochez au moins un engin au dépôt avant de lancer l’affectation groupée VIP.', true);
        return;
    }
    let okCount = 0;
    for (const chk of selection) {
        const res = await fetch('/api/equipment/assign-sector', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                targetType: chk.getAttribute('data-type'),
                targetId: parseInt(chk.getAttribute('data-id'), 10),
                parcelleIndex: parseInt(parcelleIndex, 10)
            })
        });
        const data = await res.json();
        if (data.success) okCount += 1;
    }
    if (okCount > 0) window._vipDepotSelectedKeys.clear();
    afficherToast(`👑 Affectation groupée VIP : ${okCount}/${selection.length} engin(s) affecté(s) au secteur.`, okCount === 0);
    await chargerEtatJeu();
}

async function executerActionGroupeeVipSecteur(mode) {
    const selection = Array.from(document.querySelectorAll('.vip-assigned-chk:checked'));
    if (selection.length === 0) {
        afficherToast('⚠️ Cochez au moins un engin avant de lancer une action groupée VIP.', true);
        return;
    }
    let okCount = 0;
    if (mode === 'MOVE') {
        const dest = document.getElementById('vip-bulk-target-sector')?.value ?? '-1';
        for (const chk of selection) {
            const res = await fetch('/api/equipment/assign-sector', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    targetType: chk.getAttribute('data-type'),
                    targetId: parseInt(chk.getAttribute('data-id'), 10),
                    parcelleIndex: parseInt(dest, 10)
                })
            });
            const data = await res.json();
            if (data.success) okCount += 1;
        }
        if (okCount > 0) window._vipAssignedSelectedKeys.clear();
        afficherToast(`👑 Action groupée VIP : ${okCount}/${selection.length} engin(s) déplacé(s).`, okCount === 0);
    } else if (mode === 'SPEED') {
        const enginsCadenceSel = selection.filter(chk => chk.getAttribute('data-forage') !== '1');
        if (enginsCadenceSel.length === 0) {
            afficherToast('⚠️ Les foreuses / carotteuses n’ont pas de variateur de cadence t/h.', true);
            return;
        }
        const pct = Math.max(10, Math.min(100, parseFloat(document.getElementById('vip-bulk-speed-pct')?.value) || 100));
        for (const chk of enginsCadenceSel) {
            const vMin = parseFloat(chk.getAttribute('data-vmin')) || 2;
            const vMax = parseFloat(chk.getAttribute('data-vmax')) || 5;
            const cibleTh = Math.max(vMin, Math.min(vMax, +(vMin + ((vMax - vMin) * (pct - 10)) / 90).toFixed(1)));
            const res = await fetch('/api/equipment/set-speed', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    targetType: chk.getAttribute('data-type'),
                    targetId: parseInt(chk.getAttribute('data-id'), 10),
                    vitesseTh: cibleTh
                })
            });
            const data = await res.json();
            if (data.success) okCount += 1;
        }
        if (okCount > 0) window._vipAssignedSelectedKeys.clear();
        afficherToast(`👑 Action groupée VIP : régime réglé à ${pct}% sur ${okCount}/${selection.length} engin(s).`, okCount === 0);
    }
    await chargerEtatJeu();
}

async function chargerMarcheOrPdg() {
    const tbodyAutres = document.getElementById('gold-market-pdg-list');
    const tbodyMoi = document.getElementById('gold-market-my-list');
    if (!tbodyAutres && !tbodyMoi) return;
    const res = await fetch('/api/game/gold-market');
    if (!res.ok) return;
    const lots = await res.json();
    const myName = document.getElementById('stat-username')?.innerText || '';
    const pasPct = parseFloat(CONFIG.pasEnchereMinPct) || 0.05;

    const mesLots = Array.isArray(lots) ? lots.filter(l => l.seller_name === myName) : [];
    const autresLots = Array.isArray(lots) ? lots.filter(l => l.seller_name !== myName) : [];

    if (tbodyMoi) {
        if (mesLots.length === 0) {
            tbodyMoi.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#a8a29e;">Vous n’avez aucun lot d’or en vente actuellement.</td></tr>';
        } else {
            tbodyMoi.innerHTML = mesLots.map(l => {
                const qte = parseFloat(l.quantite_grammes) || 0;
                const prix = parseFloat(l.prix_actuel) || 0;
                const prixGr = qte > 0 ? (prix / qte).toFixed(2) : '0.00';
                const finStr = new Date(l.expires_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
                const badgeMode = l.mode_vente === 'VENTE_DIRECTE'
                    ? '<span class="ui green label">🏷️ Direct</span>'
                    : '<span class="ui orange label">🔨 Enchère</span>';
                const infoBidder = l.mode_vente === 'ENCHERE'
                    ? (l.bidder_name
                        ? `<br><small style="color:#38bdf8;">Meneur : ${l.bidder_name}</small> <button type="button" class="ui mini basic blue button" style="padding:2px 6px; margin-left:4px;" onclick="ouvrirDetailEncheresLot(${l.id}, ${Math.round(qte)})">🔍 Détails</button>`
                        : '<br><small style="color:#a8a29e;">Aucune offre</small>')
                    : '';
                const btnPub = `<button class="ui mini yellow button" style="margin-right:4px;" onclick="diffuserPubLotOr(${l.id}, ${Math.round(qte)}, '${prixGr}')">📣 Pub</button>`;
                const btn = (l.mode_vente === 'ENCHERE' && l.highest_bidder_id)
                    ? `${btnPub}<button type="button" class="ui mini blue button" onclick="ouvrirDetailEncheresLot(${l.id}, ${Math.round(qte)})">🔍 Voir les offres</button>`
                    : `${btnPub}<button class="ui mini red button" onclick="actionLotOrPdg(${l.id}, 'CANCEL')">↩️ Retirer</button>`;
                return `
                    <tr>
                        <td>${badgeMode}</td>
                        <td class="gold-text"><strong>${qte.toLocaleString()} g</strong></td>
                        <td>${prixGr} €/g</td>
                        <td class="money-text"><strong>${Math.round(prix).toLocaleString()} €</strong>${infoBidder}</td>
                        <td style="font-size:0.86em; color:#a8a29e;">${finStr}</td>
                        <td style="white-space:nowrap;">${btn}</td>
                    </tr>
                `;
            }).join('');
        }
    }

    if (tbodyAutres) {
        if (autresLots.length === 0) {
            tbodyAutres.innerHTML = '<tr><td colspan="7" style="text-align:center; color:#a8a29e;">Aucun lot d’or proposé par les autres PDG actuellement.</td></tr>';
        } else {
            tbodyAutres.innerHTML = autresLots.map(l => {
                const qte = parseFloat(l.quantite_grammes) || 0;
                const prix = parseFloat(l.prix_actuel) || 0;
                const prixGr = qte > 0 ? (prix / qte).toFixed(2) : '0.00';
                const finStr = new Date(l.expires_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

                if (l.mode_vente === 'VENTE_DIRECTE') {
                    const maxG = Math.max(1, Math.floor(qte));
                    const defautG = Math.min(maxG, 50);
                    return `
                        <tr>
                            <td><strong>${l.seller_name}</strong></td>
                            <td><span class="ui green label">🏷️ Direct</span></td>
                            <td class="gold-text"><strong>${qte.toLocaleString()} g</strong></td>
                            <td>${prixGr} €/g</td>
                            <td class="money-text"><strong>${Math.round(prix).toLocaleString()} €</strong></td>
                            <td style="font-size:0.86em; color:#a8a29e;">${finStr}</td>
                            <td>
                                <div style="display:flex; align-items:center; flex-wrap:wrap; gap:5px;">
                                    <input type="number" id="buy-part-qte-${l.id}" min="1" max="${maxG}" value="${defautG}" style="width:74px; padding:4px 6px; background:#141210; color:#fbbf24; border:1px solid #57534e; border-radius:4px; font-weight:700;" title="Quantité souhaitée (1 à ${maxG} g)">
                                    <span style="color:#a8a29e; font-size:0.82em;">g</span>
                                    <button class="ui mini green button" style="margin:0;" onclick="acheterOrPartiel(${l.id}, document.getElementById('buy-part-qte-${l.id}').value)">💶 Acheter</button>
                                    <button class="ui mini basic green button" style="margin:0;" onclick="actionLotOrPdg(${l.id}, 'BUY')">Tout (${Math.round(prix).toLocaleString()} €)</button>
                                </div>
                            </td>
                        </tr>
                    `;
                }

                const minBid = l.highest_bidder_id ? Math.ceil(prix * (1 + pasPct)) : Math.ceil(prix);
                const infoBidder = l.bidder_name ? `<br><small style="color:#38bdf8;">Meneur : ${l.bidder_name}</small>` : '<br><small style="color:#a8a29e;">Aucune offre</small>';
                return `
                    <tr>
                        <td><strong>${l.seller_name}</strong></td>
                        <td><span class="ui orange label">🔨 Enchère</span></td>
                        <td class="gold-text"><strong>${qte.toLocaleString()} g</strong></td>
                        <td>${prixGr} €/g</td>
                        <td class="gold-text"><strong>${Math.round(prix).toLocaleString()} €</strong>${infoBidder}</td>
                        <td style="font-size:0.86em; color:#a8a29e;">${finStr}</td>
                        <td>
                            <div class="ui action input" style="min-width:140px;">
                                <input type="number" id="bid-gold-${l.id}" min="${minBid}" value="${minBid}" style="width:95px; padding:4px;">
                                <button class="ui mini orange button" onclick="actionLotOrPdg(${l.id}, 'BID', document.getElementById('bid-gold-${l.id}').value)">🔨 Enchérir</button>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }
    }
}

async function ouvrirDetailEncheresLot(listingId, qte) {
    let overlay = document.getElementById('modal-detail-encheres');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'modal-detail-encheres';
        overlay.className = 'modal-overlay';
        overlay.onclick = (e) => { if (e.target === overlay) overlay.style.display = 'none'; };
        document.body.appendChild(overlay);
    }

    overlay.innerHTML = `
        <div class="modal-box" style="max-width:460px; border:1px solid #fbbf24;">
            <h3 style="color:#fbbf24; margin-top:0; border-bottom:1px solid #44403c; padding-bottom:10px;">
                🔨 Enchères en cours — Lot de ${Number(qte).toLocaleString()} g
            </h3>
            <div style="text-align:center; color:#a8a29e; padding:16px;">Chargement des offres...</div>
        </div>
    `;
    overlay.style.display = 'flex';

    const res = await fetch(`/api/game/gold-market/${listingId}/bids`);
    const bids = res.ok ? await res.json() : [];

    const rowsHtml = bids.length === 0
        ? `<tr><td colspan="4" style="text-align:center; color:#a8a29e;">Aucune offre enregistrée pour le moment.</td></tr>`
        : bids.map((b, idx) => {
            const dt = new Date(b.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
            const montant = parseFloat(b.montant) || 0;
            const prixGr = qte > 0 ? (montant / qte).toFixed(2) : '0.00';
            const badgeTop = idx === 0 ? '<span class="ui green mini label">🥇 Meneur</span> ' : '';
            return `
                <tr style="${idx === 0 ? 'background:rgba(16,185,129,0.12);' : ''}">
                    <td>${badgeTop}<strong>${b.bidder_name}</strong></td>
                    <td class="money-text"><strong>${Math.round(montant).toLocaleString()} €</strong></td>
                    <td style="color:#fbbf24;">${prixGr} €/g</td>
                    <td style="color:#a8a29e; font-size:0.84em;">${dt}</td>
                </tr>
            `;
        }).join('');

    overlay.innerHTML = `
        <div class="modal-box" style="max-width:500px; border:1px solid #fbbf24;">
            <h3 style="color:#fbbf24; margin-top:0; border-bottom:1px solid #44403c; padding-bottom:10px;">
                🔨 Historique des Enchères — Lot de ${Number(qte).toLocaleString()} g (${bids.length} offre${bids.length > 1 ? 's' : ''})
            </h3>
            <div style="max-height:300px; overflow-y:auto; margin-bottom:14px;">
                <table class="ui table" style="margin:0;">
                    <thead>
                        <tr><th>PDG</th><th>Montant</th><th>Prix/g</th><th>Date</th></tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
            </div>
            <button type="button" class="ui fluid yellow button" onclick="document.getElementById('modal-detail-encheres').style.display='none'">Fermer</button>
        </div>
    `;
}

async function publierLotOrPdg() {
    const modeVente = document.getElementById('gold-market-mode').value;
    const quantiteGrammes = parseFloat(document.getElementById('gold-market-qte').value);
    const prixParGramme = parseFloat(document.getElementById('gold-market-prix').value);
    const dureeHeures = parseInt(document.getElementById('gold-market-duree').value);

    const res = await fetch('/api/game/gold-market/list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modeVente, quantiteGrammes, prixParGramme, dureeHeures })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerMarcheOrPdg();
    }
}

async function actionLotOrPdg(listingId, action, montantEnchere = null) {
    const res = await fetch('/api/game/gold-market/buy-or-bid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listingId, action, montantEnchere })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerMarcheOrPdg();
        await chargerHistoriqueVentes('PDG', 1);
        await chargerBandeauPubsOr();
    }
}

async function acheterOrPartiel(listingId, quantiteGrammes) {
    const qte = parseFloat(quantiteGrammes);
    if (!qte || qte < 1) {
        afficherToast('Indiquez une quantité valide (minimum 1 g).', true);
        return;
    }
    const res = await fetch('/api/gold-ads/buy-partial', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listingId, quantiteGrammes: qte })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerMarcheOrPdg();
        await chargerHistoriqueVentes('PDG', 1);
        await chargerBandeauPubsOr();
    }
}

async function diffuserPubLotOr(listingId, qte, prixGr) {
    const dureeStr = prompt('Durée d’affichage de la publicité sur le bandeau haut (1 à 24 heures — 500 €/h + 2 pts Notoriété) :', '4');
    if (!dureeStr) return;
    const dureeHeures = Math.max(1, Math.min(24, parseInt(dureeStr, 10) || 4));
    const slogan = prompt('Slogan publicitaire affiché sous le menu (110 caractères max) :', `Lingots disponibles (${qte} g à ${prixGr} €/g) — Achat à la carte !`);
    if (slogan === null) return;

    const res = await fetch('/api/gold-ads/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listingId, dureeHeures, slogan })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerBandeauPubsOr();
    }
}

window._goldAdsList = [];
window._goldAdsIndex = 0;

function naviguerBandeauPubOr(delta) {
    if (!Array.isArray(window._goldAdsList) || window._goldAdsList.length === 0) return;
    const len = window._goldAdsList.length;
    window._goldAdsIndex = (window._goldAdsIndex + delta + len) % len;
    rendreBandeauPubsOr();
    demarrerRotationPubsOr();
}

function rendreBandeauPubsOr() {
    const wrap = document.getElementById('gold-ads-banner-wrap');
    const content = document.getElementById('gold-ads-banner-content');
    if (!wrap || !content) return;

    const ads = Array.isArray(window._goldAdsList) ? window._goldAdsList : [];
    if (ads.length === 0) {
        wrap.style.display = 'none';
        return;
    }

    if (window._goldAdsIndex >= ads.length) window._goldAdsIndex = 0;
    const ad = ads.at(window._goldAdsIndex);
    const myName = (document.getElementById('stat-username')?.innerText || '').trim();
    const estMonAnnonce = myName && ad.seller_name === myName;
    const maxG = Math.max(1, Math.floor(parseFloat(ad.quantite_grammes) || 0));
    const defautG = Math.min(maxG, 50);

    const navHtml = ads.length > 1
        ? `<div style="display:inline-flex; align-items:center; gap:4px;">
               <button type="button" class="ui mini basic yellow button" style="margin:0; padding:3px 7px;" onclick="naviguerBandeauPubOr(-1)">◀</button>
               <span style="color:#a8a29e; font-size:0.8em; font-weight:700;">${window._goldAdsIndex + 1}/${ads.length}</span>
               <button type="button" class="ui mini basic yellow button" style="margin:0; padding:3px 7px;" onclick="naviguerBandeauPubOr(1)">▶</button>
           </div>`
        : '';

    const estPubParcelle = ad.type_pub === 'PARCELLE' || ad.mode_vente === 'BAIL_PARCELLE';
    const royAdPct = Math.round((parseFloat(ad.royalty_pct) || 0) * 100);

    const actionHtml = estMonAnnonce
        ? `<span class="ui yellow mini label">Votre annonce en diffusion</span>`
        : estPubParcelle
        ? `<div style="display:inline-flex; align-items:center; gap:5px; flex-wrap:wrap;">
               <button type="button" class="ui mini purple button" style="margin:0; padding:4px 10px;" onclick="signerBailParcelle(${ad.lease_id})">🤝 Louer (${royAdPct}% roy.)</button>
               <button type="button" class="ui mini basic purple button" style="margin:0; padding:4px 8px;" onclick="allerVersMissionTutoriel('baux')">🗺️ Voir Baux</button>
           </div>`
        : ad.mode_vente === 'VENTE_DIRECTE'
        ? `<div style="display:inline-flex; align-items:center; gap:5px; flex-wrap:wrap;">
               <input type="number" id="banner-ad-qte-${ad.listing_id}" min="1" max="${maxG}" value="${defautG}" style="width:68px; padding:3px 6px; background:#141210; color:#fbbf24; border:1px solid #b45309; border-radius:4px; font-weight:800; text-align:center;">
               <span style="color:#d6d3d1; font-size:0.82em;">g</span>
               <button type="button" class="ui mini green button" style="margin:0; padding:4px 10px;" onclick="acheterOrPartiel(${ad.listing_id}, document.getElementById('banner-ad-qte-${ad.listing_id}').value)">🪙 Acheter</button>
           </div>`
        : `<button type="button" class="ui mini orange button" style="margin:0; padding:4px 10px;" onclick="allerVersMissionTutoriel('clients'); afficherSousOngletVentes('sub-vente-pdg');">🔨 Voir l'enchère</button>`;

    const badgeTypePub = estPubParcelle
        ? `<span class="ui purple mini label" style="margin:0;">📣 BAIL PARCELLE</span>`
        : `<span class="ui yellow mini label" style="margin:0;">📣 ANNONCE OR</span>`;
    const acPubEur = Math.round(parseFloat(ad.acompte_euros) || 0);
    const detailsPub = estPubParcelle
        ? `(${ad.parcelle_nom || 'Parcelle'} • ${fmtNum(ad.profondeur_metres || 20, 'm', 0)} • ${fmtNum(royAdPct, '%', 0)} roy.${acPubEur > 0 ? ` • acompte ${fmtNum(acPubEur, '€', 0)}` : ''})`
        : `(${fmtNum(maxG, 'g', 0)} dispo • ${fmtNum(ad.prix_gramme, '€/g', 2)})`;

    if (!wrap.dataset.hoverBound) {
        wrap.dataset.hoverBound = '1';
        wrap.addEventListener('mouseenter', () => { window._goldAdsPaused = true; });
        wrap.addEventListener('mouseleave', () => { window._goldAdsPaused = false; });
    }

    wrap.style.display = 'flex';
    wrap.style.alignItems = 'center';
    wrap.style.height = '44px';
    wrap.style.overflow = 'hidden';
    content.style.width = '100%';
    content.style.display = 'flex';
    content.style.alignItems = 'center';
    content.style.justifyContent = 'space-between';
    content.style.flexWrap = 'nowrap';
    content.style.whiteSpace = 'nowrap';
    content.style.gap = '8px';
    content.innerHTML = `
        <div style="display:flex; align-items:center; gap:8px; flex:1; min-width:0; overflow:hidden; white-space:nowrap;">
            <span style="flex-shrink:0;">${badgeTypePub}</span>
            <strong style="color:#fbbf24; flex-shrink:0;">${ad.seller_name}</strong>
            <span style="color:#f5f5f4; font-size:0.9em; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0;" title="${ad.slogan}">« ${ad.slogan} »</span>
            <span style="color:#34d399; font-weight:800; font-size:0.88em; flex-shrink:0;">${detailsPub}</span>
        </div>
        <div style="display:flex; align-items:center; gap:6px; flex-shrink:0; white-space:nowrap;">
            ${actionHtml.replace(/flex-wrap:wrap;/g, 'flex-wrap:nowrap;')}
            ${navHtml}
        </div>
    `;
}

async function chargerBandeauPubsOr() {
    try {
        const res = await fetch('/api/gold-ads');
        if (!res.ok) return;
        const data = await res.json();
        window._goldAdsList = Array.isArray(data.ads) ? data.ads : [];
        rendreBandeauPubsOr();
    } catch (e) {}
}

function demarrerRotationPubsOr() {
    clearInterval(window._goldAdsTimer);
    window._goldAdsTimer = setInterval(() => {
        const wrap = document.getElementById('gold-ads-banner-wrap');
        const inputFocus = wrap && wrap.contains(document.activeElement) && document.activeElement.tagName === 'INPUT';
        if (!window._goldAdsPaused && !inputFocus && Array.isArray(window._goldAdsList) && window._goldAdsList.length > 1) {
            const len = window._goldAdsList.length;
            window._goldAdsIndex = (window._goldAdsIndex + 1) % len;
            rendreBandeauPubsOr();
        }
    }, 8000);
}
demarrerRotationPubsOr();

setInterval(() => {
    if (document.visibilityState === 'visible') chargerBandeauPubsOr();
}, 45000);

function libelleStadeBail(l) {
    if (!l.est_sondee) return '<span class="ui grey mini label">⚪ Vierge (forage requis)</span>';
    if (!l.est_ouverte) return `<span class="ui blue mini label">🔍 Sondée (${l.purete_reelle} g/t • ~${Math.round(parseFloat(l.reserve_restante) || 0).toLocaleString()} t)</span>`;
    if (!l.est_decapee && (parseFloat(l.steriles_restants) || 0) > 0) {
        return `<span class="ui orange mini label">🚧 Ouverte — Décapage requis (${Math.round(parseFloat(l.steriles_restants) || 0)} t)</span>`;
    }
    return `<span class="ui green mini label">⛏️ Prête à extraire (${l.purete_reelle} g/t • ${Math.round(parseFloat(l.reserve_restante) || 0).toLocaleString()} t)</span>`;
}

async function chargerPanneauBauxParcelles() {
    const container = document.getElementById('parcel-leases-container');
    if (!container) return;

    let panel = document.getElementById('parcel-leases-panel');
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'parcel-leases-panel';
        panel.className = 'ui segment mine-card';
        panel.style.borderLeft = '4px solid #a855f7';
        container.appendChild(panel);
    }

    const res = await fetch('/api/game/parcel-leases');
    if (!res.ok) return;
    const data = await res.json();

    const minRoyPct = Math.round((parseFloat(CONFIG.royaltyParcelleMinPct) || 0.05) * 100);
    const maxRoyPct = Math.round((parseFloat(CONFIG.royaltyParcelleMaxPct) || 0.50) * 100);
    const maxAcomptePct = Math.round((parseFloat(CONFIG.acompteParcelleMaxPct) || 0.20) * 100);
    const maxDebitTh = Math.max(50, Math.round(parseFloat(CONFIG.debitMinParcelleMaxTh) || 500));

    const parcsLouables = (parcelles || []).filter((p, idx) =>
        idx > 0 &&
        idx !== parseInt(etat.parcelleActive, 10) &&
        !p.isLeased &&
        !p.enLocationPdg &&
        !p.enCoursForage &&
        !p.enCoursRehab &&
        !p.enAttenteNouveauFilon &&
        (parseFloat(p.reserveReelle) || 0) > 0
    );

    const optionsLouables = parcsLouables.map(p => {
        const stadeTxt = !p.estSondee
            ? '⚪ Vierge'
            : !p.estOuverte
            ? `🔍 Sondée (${p.pureteReelle} g/t)`
            : (!p.estDecapee && (parseFloat(p.sterilesRestants) || 0) > 0)
            ? '🚧 Décapage requis'
            : `⛏️ Prête (${p.pureteReelle} g/t)`;
        return `<option value="${p.id}">${p.nom} (${p.profondeurMetres || 20} m • ${stadeTxt})</option>`;
    }).join('');

    const rowsDispo = (data.disponibles || []).length === 0
        ? '<tr><td colspan="8" style="text-align:center; color:#a8a29e;">Aucune concession proposée à la location par les autres PDG actuellement.</td></tr>'
        : data.disponibles.map(l => {
            const royPct = Math.round((parseFloat(l.royalty_pct) || 0.15) * 100);
            const acEur = Math.round(parseFloat(l.acompte_euros) || 0);
            const acPct = Math.round((parseFloat(l.acompte_pct) || 0) * 100);
            const debitReq = Math.max(0, Math.round(parseFloat(l.debit_min_th) || 0));
            const badgeDebit = debitReq > 0
                ? `<span class="ui blue mini label">⚙️ ≥ ${debitReq.toLocaleString()} t/h</span>`
                : '<span style="color:#a8a29e;">Libre</span>';
            const badgeAcompte = acEur > 0
                ? `<span class="money-text"><strong>${acEur.toLocaleString()} €</strong></span> <small style="color:#a8a29e;">(${acPct}%)</small>`
                : '<span style="color:#a8a29e;">0 € (Gratuit)</span>';
            return `
                <tr>
                    <td><strong>${l.owner_name}</strong></td>
                    <td><strong>${l.parcelle_nom}</strong> (${l.profondeur_metres} m)</td>
                    <td>${libelleStadeBail(l)}</td>
                    <td>${l.est_sondee ? `<strong class="gold-text">${Math.round(parseFloat(l.reserve_restante) || 0).toLocaleString()} t</strong>` : '<span style="color:#a8a29e;">À sonder</span>'}</td>
                    <td><span class="ui purple label">👑 ${royPct}% or récolté</span></td>
                    <td>${badgeDebit}</td>
                    <td>${badgeAcompte}</td>
                    <td><button class="ui mini green button" onclick="signerBailParcelle(${l.id})">🤝 Prendre en bail</button></td>
                </tr>
            `;
        }).join('');

    const mesOffresAttente = (data.mesOffres || []).filter(l => l.statut !== 'EN_COURS');
    const mesOffresLouees = (data.mesOffres || []).filter(l => l.statut === 'EN_COURS');
    const mesLocationsActives = Array.isArray(data.mesBaux) ? data.mesBaux : [];

    const rowsMesOffres = mesOffresAttente.length === 0
        ? '<tr><td colspan="5" style="text-align:center; color:#a8a29e;">Vous n’avez aucune annonce en attente de preneur actuellement.</td></tr>'
        : mesOffresAttente.map(l => {
            const royPct = Math.round((parseFloat(l.royalty_pct) || 0.15) * 100);
            const acEur = Math.round(parseFloat(l.acompte_euros) || 0);
            const debitReq = Math.max(0, Math.round(parseFloat(l.debit_min_th) || 0));
            const infoAc = acEur > 0 ? ` • Acompte ${acEur.toLocaleString()} €` : '';
            const infoDeb = debitReq > 0 ? ` • Débit ≥ ${debitReq.toLocaleString()} t/h` : '';
            const nomEsc = String(l.parcelle_nom || 'Parcelle').replace(/'/g, "\\'");
            const btnPubBail = `<button type="button" class="ui mini yellow button" style="margin-right:4px;" onclick="diffuserPubBailParcelle(${l.id}, '${nomEsc}', ${l.profondeur_metres || 20}, ${royPct})">📣 Pub</button>`;
            return `
                <tr>
                    <td><strong>${l.parcelle_nom}</strong> (${l.profondeur_metres} m)</td>
                    <td>${libelleStadeBail(l)}</td>
                    <td><strong class="gold-text">${royPct}%</strong>${infoAc}${infoDeb}</td>
                    <td><span class="ui orange mini label">⏳ En attente</span></td>
                    <td style="white-space:nowrap;">${btnPubBail}<button class="ui mini red button" onclick="annulerOuResilierBail(${l.id})">↩️ Retirer</button></td>
                </tr>
            `;
        }).join('');

    const rowsLocationsEnCours = [
        ...mesOffresLouees.map(l => {
            const royPct = Math.round((parseFloat(l.royalty_pct) || 0.15) * 100);
            const acEur = Math.round(parseFloat(l.acompte_euros) || 0);
            const debitReq = Math.max(0, Math.round(parseFloat(l.debit_min_th) || 0));
            const infoAc = acEur > 0 ? ` • Acompte ${acEur.toLocaleString()} €` : '';
            const infoDeb = debitReq > 0 ? ` • Débit ≥ ${debitReq.toLocaleString()} t/h` : '';
            return `
                <tr>
                    <td><span class="ui purple mini label">Propriétaire</span> <strong>${l.parcelle_nom}</strong> (${l.profondeur_metres} m)</td>
                    <td>${libelleStadeBail(l)}</td>
                    <td>Locataire : <strong>${l.renter_name || 'PDG'}</strong></td>
                    <td><strong class="gold-text">${royPct}%</strong> (${+(parseFloat(l.total_royalties_or) || 0).toFixed(1)} g reçus${infoAc}${infoDeb})</td>
                    <td><span style="color:#34d399; font-size:0.85em; font-weight:700;">✅ Bail actif</span></td>
                </tr>
            `;
        }),
        ...mesLocationsActives.map(l => {
            const royPct = Math.round((parseFloat(l.royalty_pct) || 0.15) * 100);
            const acEur = Math.round(parseFloat(l.acompte_euros) || 0);
            const debitReq = Math.max(0, Math.round(parseFloat(l.debit_min_th) || 0));
            const infoAc = acEur > 0 ? ` • Acompte ${acEur.toLocaleString()} €` : '';
            const infoDeb = debitReq > 0 ? ` • Débit ≥ ${debitReq.toLocaleString()} t/h` : '';
            return `
                <tr>
                    <td><span class="ui blue mini label">Locataire</span> <strong>${l.parcelle_nom}</strong> (${l.profondeur_metres} m)</td>
                    <td>${libelleStadeBail(l)}</td>
                    <td>Propriétaire : <strong>${l.owner_name}</strong></td>
                    <td><strong style="color:#fbbf24;">${royPct}%</strong> (${+(parseFloat(l.total_royalties_or) || 0).toFixed(1)} g reversés${infoAc}${infoDeb})</td>
                    <td><button class="ui mini orange button" onclick="annulerOuResilierBail(${l.id})">🔚 Résilier (si intacte)</button></td>
                </tr>
            `;
        })
    ].join('');

    window._bauxSubTab = window._bauxSubTab || 'sub-baux-offres';
    const nbDispo = (data.disponibles || []).length;
    const nbMesOffres = mesOffresAttente.length;
    const nbEnCours = mesOffresLouees.length + mesLocationsActives.length;

    panel.innerHTML = `
        <h3 class="ui dividing header mine-header">🤝 Location de Concessions entre PDG & Royalties sur la Récolte</h3>
        <p style="color:#d6d3d1; font-size:0.9em; margin-bottom:12px;">
            Louez vos parcelles (vierges, sondées ou prêtes à extraire) en échange d’un pourcentage d’or versé automatiquement dans votre coffre à chaque récolte, d’un débit minimum exigé (t/h) et d’un acompte optionnel à la signature (sur parcelles sondées).
            <br><small style="color:#fbbf24;">⚖️ Obligation environnementale : le locataire doit réhabiliter la fosse dans les 3 jours suivant son épuisement, sous peine d’une amende de +30% sur le coût de réhabilitation, -25 pts de notoriété et -15 pts de Prestige.</small>
        </p>

        <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:8px; margin-bottom:16px; background:#141210; padding:6px; border-radius:8px; border:1px solid #44403c;">
            <button type="button" id="btn-baux-offres" class="ui small ${window._bauxSubTab === 'sub-baux-offres' ? 'yellow' : ''} button baux-subnav-btn" style="width:100%; margin:0;" onclick="afficherSousOngletBaux('sub-baux-offres', this)">🌍 Les Offres (${nbDispo})</button>
            <button type="button" id="btn-baux-mes-offres" class="ui small ${window._bauxSubTab === 'sub-baux-mes-offres' ? 'yellow' : ''} button baux-subnav-btn" style="width:100%; margin:0;" onclick="afficherSousOngletBaux('sub-baux-mes-offres', this)">📜 Mes Offres (${nbMesOffres})</button>
            <button type="button" id="btn-baux-encours" class="ui small ${window._bauxSubTab === 'sub-baux-encours' ? 'yellow' : ''} button baux-subnav-btn" style="width:100%; margin:0;" onclick="afficherSousOngletBaux('sub-baux-encours', this)">🤝 Locations en Cours (${nbEnCours})</button>
        </div>

        <!-- PAGE 1 : LES OFFRES DES AUTRES PDG -->
        <div id="sub-baux-offres" class="baux-subtab" style="display:${window._bauxSubTab === 'sub-baux-offres' ? 'block' : 'none'};">
            <h4 style="color:#fbbf24; margin:8px 0;">🌍 Concessions Disponibles à la Location</h4>
            <table class="ui table">
                <thead>
                    <tr>
                        <th>Propriétaire</th>
                        <th>Concession</th>
                        <th>Stade actuel</th>
                        <th>Réserve</th>
                        <th>Royalties</th>
                        <th>Débit min.</th>
                        <th>Acompte signature</th>
                        <th>Action</th>
                    </tr>
                </thead>
                <tbody>${rowsDispo}</tbody>
            </table>
        </div>

        <!-- PAGE 2 : MES OFFRES (PUBLIER + ANNONCES EN ATTENTE) -->
        <div id="sub-baux-mes-offres" class="baux-subtab" style="display:${window._bauxSubTab === 'sub-baux-mes-offres' ? 'block' : 'none'};">
            <div style="background:#1c1917; border:1px solid #44403c; border-radius:8px; padding:12px; margin-bottom:14px; display:flex; flex-wrap:wrap; align-items:center; gap:10px;">
                <strong style="color:#c084fc;">📜 Proposer une de mes parcelles :</strong>
                <select id="lease-parcelle-select" onchange="majApercuAcompteBail()" style="padding:6px 10px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:5px;">
                    ${optionsLouables || '<option value="">Aucune parcelle disponible (retirez d’abord vos engins)</option>'}
                </select>
                <label style="color:#d6d3d1; font-size:0.9em;">Royalties (${minRoyPct}–${maxRoyPct}%) :</label>
                <input type="number" id="lease-royalty-input" min="${minRoyPct}" max="${maxRoyPct}" value="15" oninput="majApercuAcompteBail()" style="width:68px; padding:6px; background:#141210; color:#fbbf24; border:1px solid #57534e; border-radius:5px; font-weight:700;">
                <span style="color:#fbbf24; font-weight:700;">%</span>
                <label style="color:#d6d3d1; font-size:0.9em;">Débit min. (0–${maxDebitTh} t/h) :</label>
                <input type="number" id="lease-debit-input" min="0" max="${maxDebitTh}" value="0" style="width:74px; padding:6px; background:#141210; color:#38bdf8; border:1px solid #57534e; border-radius:5px; font-weight:700;" title="Cadence minimale d'exploitation exigée du locataire (0 = libre)">
                <span style="color:#38bdf8; font-weight:700;">t/h</span>
                <label style="color:#d6d3d1; font-size:0.9em;">Acompte signature (0–${maxAcomptePct}%) :</label>
                <input type="number" id="lease-acompte-input" min="0" max="${maxAcomptePct}" value="5" oninput="majApercuAcompteBail()" style="width:64px; padding:6px; background:#141210; color:#34d399; border:1px solid #57534e; border-radius:5px; font-weight:700;">
                <span style="color:#34d399; font-weight:700;">%</span>
                <span id="lease-acompte-apercu" style="font-size:0.86em; color:#34d399; font-weight:700;"></span>
                <button type="button" class="ui purple button" ${!optionsLouables ? 'disabled' : ''} onclick="publierBailParcelle()">📤 Mettre en location</button>
            </div>

            <h4 style="color:#c084fc; margin:8px 0;">📋 Mes Annonces en Attente de Preneur</h4>
            <table class="ui table">
                <thead>
                    <tr>
                        <th>Concession</th>
                        <th>Stade</th>
                        <th>Conditions</th>
                        <th>Statut</th>
                        <th>Gestion</th>
                    </tr>
                </thead>
                <tbody>${rowsMesOffres}</tbody>
            </table>
        </div>

        <!-- PAGE 3 : LOCATIONS EN COURS (PROPRIÉTAIRE & LOCATAIRE) -->
        <div id="sub-baux-encours" class="baux-subtab" style="display:${window._bauxSubTab === 'sub-baux-encours' ? 'block' : 'none'};">
            <h4 style="color:#38bdf8; margin:8px 0;">🤝 Contrats de Location Actifs</h4>
            <table class="ui table">
                <thead>
                    <tr>
                        <th>Rôle &amp; Concession</th>
                        <th>Stade</th>
                        <th>Partenaire</th>
                        <th>Royalties</th>
                        <th>Gestion</th>
                    </tr>
                </thead>
                <tbody>${rowsLocationsEnCours || '<tr><td colspan="5" style="text-align:center; color:#a8a29e;">Aucun bail en cours actuellement (ni en tant que propriétaire, ni en tant que locataire).</td></tr>'}</tbody>
            </table>
        </div>
    `;
    majApercuAcompteBail();
}

function afficherSousOngletBaux(subId, btnEl) {
    window._bauxSubTab = subId;
    document.querySelectorAll('.baux-subtab').forEach(el => { el.style.display = 'none'; });
    const cible = document.getElementById(subId);
    if (cible) cible.style.display = 'block';
    document.querySelectorAll('.baux-subnav-btn').forEach(b => b.classList.remove('yellow'));
    if (btnEl) btnEl.classList.add('yellow');
}

function majApercuAcompteBail() {
    const elApercu = document.getElementById('lease-acompte-apercu');
    const selEl = document.getElementById('lease-parcelle-select');
    const acEl = document.getElementById('lease-acompte-input');
    if (!elApercu || !selEl || !acEl) return;

    const pIdx = parseInt(selEl.value, 10);
    const p = !isNaN(pIdx) ? (parcelles || []).at(pIdx) : null;
    if (!p) {
        elApercu.innerText = '';
        return;
    }
    if (!p.estSondee) {
        acEl.disabled = true;
        elApercu.innerHTML = '<span style="color:#a8a29e;">(Parcelle vierge : acompte 0 €)</span>';
        return;
    }
    acEl.disabled = false;
    const acPct = Math.max(0, parseFloat(acEl.value) || 0) / 100;
    const coursOr = parseFloat(market.coursOr) || parseFloat(CONFIG.coursOrInitial) || 60;
    const valBrute = (parseFloat(p.reserveReelle) || 0) * (parseFloat(p.pureteReelle) || 0) * coursOr;
    const acompteEst = Math.round(valBrute * acPct);
    elApercu.innerHTML = `= <strong>${acompteEst.toLocaleString()} €</strong> à la signature <small style="color:#a8a29e;">(gisement est. ${Math.round(valBrute).toLocaleString()} €)</small>`;
}

async function publierBailParcelle() {
    const parcelleIndex = parseInt(document.getElementById('lease-parcelle-select')?.value, 10);
    const royaltyPct = parseFloat(document.getElementById('lease-royalty-input')?.value);
    const debitMinTh = Math.max(0, Math.round(parseFloat(document.getElementById('lease-debit-input')?.value) || 0));
    const acomptePct = parseFloat(document.getElementById('lease-acompte-input')?.value) || 0;
    if (isNaN(parcelleIndex)) return afficherToast('Sélectionnez une parcelle valide.', true);

    const res = await fetch('/api/game/parcel-leases/list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parcelleIndex, royaltyPct, debitMinTh, acomptePct })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerBandeauPubsOr();
    }
}

async function diffuserPubBailParcelle(leaseId, parcelleNom, profondeur, royPct) {
    const tarifH = Math.round(parseFloat(CONFIG.coutPubBandeauHeure) || 500);
    const dureeStr = prompt(`Durée d’affichage de l’annonce de bail sur le bandeau haut (1 à 24 heures — ${tarifH} €/h + 2 pts Notoriété) :`, '4');
    if (!dureeStr) return;
    const dureeHeures = Math.max(1, Math.min(24, parseInt(dureeStr, 10) || 4));
    const slogan = prompt('Slogan publicitaire affiché sous le menu (110 caractères max) :', `Concession ${parcelleNom} (${profondeur} m) à louer — ${royPct}% royalties seulement !`);
    if (slogan === null) return;

    const res = await fetch('/api/gold-ads/publish-lease', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leaseId, dureeHeures, slogan })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerBandeauPubsOr();
    }
}

async function signerBailParcelle(leaseId) {
    const res = await fetch('/api/game/parcel-leases/rent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leaseId })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerBandeauPubsOr();
    }
}

async function annulerOuResilierBail(leaseId) {
    const res = await fetch('/api/game/parcel-leases/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leaseId })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) await chargerEtatJeu();
}

chargerEtatJeu();
