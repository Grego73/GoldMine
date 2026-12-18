const bcrypt = require('bcrypt');
const { pool } = require('../config/db');
const { getGameConfig, genererParcellesInitiales } = require('../config/gameConfig');

const NOMS_ROBOTS_BASE = [
    'Yukon_Bot',
    'Klondike_AI',
    'Sierra_Mining_Bot',
    'Alaska_Gold_Corp',
    'Eldorado_Auto',
    'Dawson_Digger_AI',
    'Bering_Gold_Bot',
    'CrippleCreek_AI',
    'Kalgoorlie_Bot',
    'Witwatersrand_AI'
];

async function assurerRobotsServeur(clientDb, nbCible) {
    const cible = Math.max(0, Math.min(20, parseInt(nbCible, 10) || 0));
    const existRes = await clientDb.query(
        `SELECT id, username FROM users WHERE is_bot = TRUE ORDER BY id ASC`
    );
    const actuels = existRes.rows;
    if (actuels.length >= cible) return actuels.slice(0, cible);

    const cfg = getGameConfig();
    const argentDepart = parseFloat(cfg.argentDepart) || 15000;
    const parcellesInit = JSON.stringify(genererParcellesInitiales());
    const hashDummy = await bcrypt.hash('BotSystemLocked#2026!', 8);

    const nomsPris = new Set(actuels.map(r => r.username));
    const nouveaux = [...actuels];

    for (let i = 0; nouveaux.length < cible; i++) {
        const base = i < NOMS_ROBOTS_BASE.length ? NOMS_ROBOTS_BASE.at(i) : `MineBot_${i + 1}`;
        let nomCandidat = base;
        let suffixe = 2;
        while (nomsPris.has(nomCandidat)) {
            nomCandidat = `${base}_${suffixe}`;
            suffixe += 1;
        }
        nomsPris.add(nomCandidat);

        const emailBot = `${nomCandidat.toLowerCase()}@bot.goldmine.local`;
        const uRes = await clientDb.query(
            `INSERT INTO users (username, email, password_hash, role, is_verified, is_bot, profile_region, profile_motto, last_active_at)
             VALUES ($1, $2, $3, 'player', TRUE, TRUE, 'Secteur Automatisé IA', 'Exploitation minière autonome de test', NOW())
             ON CONFLICT (username) DO UPDATE SET is_bot = TRUE, is_verified = TRUE
             RETURNING id, username`,
            [nomCandidat, emailBot, hashDummy]
        );
        const uRow = uRes.rows.at(0);
        if (!uRow) continue;

        await clientDb.query(
            `INSERT INTO mines (user_id, argent, parcelles)
             VALUES ($1, $2, $3::jsonb)
             ON CONFLICT (user_id) DO NOTHING`,
            [uRow.id, argentDepart, parcellesInit]
        );
        nouveaux.push(uRow);
    }

    return nouveaux;
}

async function verifierEtEncaisserMissionsBot(clientDb, userId, username, cfg) {
    const actionsMissions = [];
    const mineRes = await clientDb.query('SELECT * FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
    if (mineRes.rows.length === 0) return actionsMissions;
    const mine = mineRes.rows.at(0);

    // 1. Vérification des Missions de Carrière (1 à 10)
    let step = parseInt(mine.tutorial_step, 10) || 1;
    const primeBaseTut = parseFloat(cfg.recompenseTutorielEtape) || 2500;
    const bonusPrestigeBase = parseInt(cfg.bonusPrestigeMissionCarriere, 10) || 25;
    const bonusJetonsFin = parseInt(cfg.bonusJetonsMissionFinale, 10) || 50;
    const multiplicateurs = [1, 1, 1.5, 1.5, 2.5, 5, 8, 12, 20, 40];

    while (step <= 10) {
        let ok = false;
        let nomMission = '';
        const parcs = Array.isArray(mine.parcelles) ? mine.parcelles : [];

        if (step === 1) {
            ok = parcs.filter(p => p.estSondee).length >= 2;
            nomMission = 'Prospection géologique (2 secteurs sondés)';
        } else if (step === 2) {
            ok = (parseInt(mine.mineurs, 10) || 0) >= 6;
            nomMission = 'Recrutement d’équipe (6 mineurs actifs)';
        } else if (step === 3) {
            const flRes = await clientDb.query('SELECT COUNT(*) FROM player_fleet WHERE owner_id = $1', [userId]);
            ok = (parseInt(flRes.rows.at(0).count, 10) || 0) >= 2;
            nomMission = 'Équipement lourd (2 engins dans la flotte)';
        } else if (step === 4) {
            ok = (parseFloat(mine.marketing_points) || 0) >= 20;
            nomMission = 'Campagne commerciale (20 pts de notoriété)';
        } else if (step === 5) {
            const vRes = await clientDb.query(`SELECT COUNT(*) FROM player_logs WHERE user_id = $1 AND category = 'FINANCE' AND (details LIKE '💰 Vente%' OR details LIKE '📋 Offre de vente déposée%')`, [userId]);
            ok = (parseInt(vRes.rows.at(0).count, 10) || 0) >= 1;
            nomMission = 'Première offre de vente d’or sur le marché';
        } else if (step === 6) {
            const flActRes = await clientDb.query(`SELECT COUNT(*) FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND parcelle_index >= 0`, [userId]);
            ok = (parseInt(flActRes.rows.at(0).count, 10) || 0) >= 7;
            nomMission = 'Chaîne industrielle complète (7 engins actifs sur chantier)';
        } else if (step === 7) {
            const cadres = Array.isArray(mine.cadres) ? mine.cadres : [];
            const rdObj = (mine.research_levels && typeof mine.research_levels === 'object') ? mine.research_levels : {};
            const totalRd = Object.values(rdObj).reduce((acc, v) => acc + (parseInt(v, 10) || 0), 0);
            ok = cadres.length >= 2 && totalRd >= 1;
            nomMission = 'État-Major & Innovation (2 Cadres + 1 niveau R&D)';
        } else if (step === 8) {
            const nbOuvertes = parcs.filter((p, idx) =>
                !p.enCoursRehab && (p.estOuverte !== undefined ? p.estOuverte : (idx === 0 || idx === mine.parcelle_active)) && (parseFloat(p.reserveReelle) || 0) > 0
            ).length;
            ok = (parseInt(mine.niveau, 10) || 1) >= 2 || nbOuvertes >= 3;
            nomMission = 'Expansion Géologique (Niveau 2 ou 3 concessions ouvertes)';
        } else if (step === 9) {
            const conRes = await clientDb.query('SELECT contribution_euros FROM consortium_members WHERE user_id = $1', [userId]);
            ok = conRes.rows.length > 0 && (parseFloat(conRes.rows.at(0).contribution_euros) || 0) >= 50000;
            nomMission = 'Alliance & Coopération (Membre d’un Consortium avec 50 000 € de contribution)';
        } else if (step === 10) {
            ok = (parseFloat(mine.argent) || 0) >= 500000 && (parseInt(mine.prestige_points, 10) || 0) >= 200;
            nomMission = 'Magnat de l’Or (500 000 € en trésorerie & 200 pts de Prestige)';
        }

        if (!ok) break;

        const gain = Math.round(primeBaseTut * (multiplicateurs.at(step - 1) || 1));
        const gainPrestige = step >= 6 ? bonusPrestigeBase * (step - 5) : 0;
        const gainJetons = step === 10 ? bonusJetonsFin : 0;

        await clientDb.query(
            `UPDATE mines
             SET argent = argent + $1,
                 prestige_points = COALESCE(prestige_points, 0) + $2,
                 vip_tokens = COALESCE(vip_tokens, 0) + $3,
                 tutorial_step = $4
             WHERE user_id = $5`,
            [gain, gainPrestige, gainJetons, step + 1, userId]
        );
        mine.argent = (parseFloat(mine.argent) || 0) + gain;
        mine.prestige_points = (parseInt(mine.prestige_points, 10) || 0) + gainPrestige;

        const msg = `🎓 Mission Carrière ${step}/10 validée (${nomMission}) : +${gain.toLocaleString()} €${gainPrestige > 0 ? ` (+${gainPrestige} pts Prestige)` : ''}${gainJetons > 0 ? ` (+${gainJetons} 🪙 Jetons VIP)` : ''} !`;
        await clientDb.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'TUTORIEL', $3)`,
            [userId, username, msg]
        );
        actionsMissions.push(`Mission ${step}/10 (+${gain.toLocaleString()} €)`);
        step += 1;
    }

    // 2. Vérification des 3 Contrats Quotidiens du jour
    const nivActuel = Math.max(1, parseInt(mine.niveau, 10) || 1);
    const jourActuel = parseInt(mine.jour, 10) || 1;
    const prefixeJour = `J${jourActuel}:`;
    const rawClaimed = String(mine.daily_missions_claimed || '');
    const claimedIds = rawClaimed.startsWith(prefixeJour)
        ? rawClaimed.slice(prefixeJour.length).split(',').filter(Boolean).map(n => parseInt(n, 10))
        : [];

    if (claimedIds.length < 3) {
        const primeBase = Math.round((parseFloat(cfg.recompenseContratQuotidienBase) || 4500) * nivActuel);
        const gainPrestige = parseInt(cfg.bonusPrestigeContratQuotidien, 10) || 5;
        const nouveauxClaimed = [...claimedIds];
        let bonusTotalEuros = 0;
        let bonusTotalPrestige = 0;

        if (!nouveauxClaimed.includes(1)) {
            const lastRapportRes = await clientDb.query(`
                SELECT details FROM player_logs
                WHERE user_id = $1 AND category = 'MINE' AND details LIKE '📊 Rapport du Jour %'
                ORDER BY created_at DESC LIMIT 1
            `, [userId]);
            const ordresAujRes = await clientDb.query(`
                SELECT COALESCE(SUM(quantite_grammes), 0) AS total_offert
                FROM market_sell_orders
                WHERE user_id = $1 AND created_at >= CURRENT_DATE
            `, [userId]);
            let stockDebutJour = 0;
            if (lastRapportRes.rows.length > 0) {
                const mStock = lastRapportRes.rows.at(0).details.match(/Stock coffre\s+([\d\s\u00a0\u202f]+)\s*g/i);
                if (mStock) stockDebutJour = parseFloat(mStock.at(1).replace(/[\s\u00a0\u202f]/g, '')) || 0;
            }
            const totalOffertAuj = parseFloat(ordresAujRes.rows.at(0).total_offert) || 0;
            const orAuj = Math.max(0, (parseFloat(mine.stock_or) || 0) + totalOffertAuj - stockDebutJour);
            const cibleOr = Math.max(15, Math.round(25 * nivActuel));

            if (orAuj >= cibleOr) {
                nouveauxClaimed.push(1);
                bonusTotalEuros += primeBase;
                bonusTotalPrestige += gainPrestige;
                actionsMissions.push(`Contrat Quota (${cibleOr}g)`);
                await clientDb.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'TUTORIEL', $3)`,
                    [userId, username, `📋 Contrat Quotidien J${jourActuel} validé (Quota d'Extraction ${cibleOr} g) : +${primeBase.toLocaleString()} € & +${gainPrestige} pts Prestige !`]
                );
            }
        }

        if (!nouveauxClaimed.includes(2)) {
            const ordRes = await clientDb.query(
                `SELECT COUNT(*) AS cnt FROM market_sell_orders WHERE user_id = $1 AND statut IN ('EN_ATTENTE', 'VENDU', 'PARTIEL')`,
                [userId]
            );
            if ((parseInt(ordRes.rows.at(0).cnt, 10) || 0) >= 1) {
                const g2 = Math.round(primeBase * 0.9);
                nouveauxClaimed.push(2);
                bonusTotalEuros += g2;
                bonusTotalPrestige += gainPrestige;
                actionsMissions.push('Contrat Marché');
                await clientDb.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'TUTORIEL', $3)`,
                    [userId, username, `📋 Contrat Quotidien J${jourActuel} validé (Trésorerie & Négociation) : +${g2.toLocaleString()} € & +${gainPrestige} pts Prestige !`]
                );
            }
        }

        if (!nouveauxClaimed.includes(3)) {
            if ((parseFloat(mine.usure) || 0) <= 35 && (parseFloat(mine.moral) || 0) >= 80) {
                const g3 = Math.round(primeBase * 1.1);
                nouveauxClaimed.push(3);
                bonusTotalEuros += g3;
                bonusTotalPrestige += gainPrestige;
                actionsMissions.push('Contrat Maintenance');
                await clientDb.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'TUTORIEL', $3)`,
                    [userId, username, `📋 Contrat Quotidien J${jourActuel} validé (Maintenance & Moral d’Équipe) : +${g3.toLocaleString()} € & +${gainPrestige} pts Prestige !`]
                );
            }
        }

        if (bonusTotalEuros > 0 || bonusTotalPrestige > 0) {
            await clientDb.query(
                `UPDATE mines
                 SET argent = argent + $1,
                     prestige_points = COALESCE(prestige_points, 0) + $2,
                     daily_missions_claimed = $3
                 WHERE user_id = $4`,
                [bonusTotalEuros, bonusTotalPrestige, `${prefixeJour}${nouveauxClaimed.join(',')}`, userId]
            );
        }
    }

    return actionsMissions;
}

async function executerContremaitresVip(clientDb) {

    const cfg = getGameConfig();
    const vipRes = await clientDb.query(`
        SELECT u.id, u.username, m.*
        FROM users u
        JOIN mines m ON m.user_id = u.id
        WHERE COALESCE(u.is_bot, FALSE) = FALSE
          AND COALESCE(u.is_banned, FALSE) = FALSE
          AND COALESCE(m.vip_bot_mode, 0) > 0
          AND m.vip_bot_until IS NOT NULL
          AND m.vip_bot_until > NOW()
        FOR UPDATE OF m
    `);
    if (vipRes.rows.length === 0) return 0;

    const mktRes = await clientDb.query('SELECT cours_or, taux_promoteur_actuel FROM market_state WHERE id = 1');
    const coursOr = parseFloat(mktRes.rows.at(0)?.cours_or) || parseFloat(cfg.coursOrInitial) || 60;
    const tauxPromo = parseFloat(mktRes.rows.at(0)?.taux_promoteur_actuel) || 0.82;
    const catRes = await clientDb.query('SELECT * FROM equipment_catalog WHERE actif = TRUE ORDER BY prix_neuf ASC');
    const catalogue = catRes.rows;
    const clientsRes = await clientDb.query('SELECT * FROM market_clients WHERE demande_grammes > 5 AND expires_at > NOW() ORDER BY prix_base_gramme DESC');
    const clientsDispos = clientsRes.rows;

    const coutConducteur = parseFloat(cfg.coutConducteur) || 600;
    const coutMecano = parseFloat(cfg.coutMecano) || 850;
    const coutChef = parseFloat(cfg.coutChef) || 1000;
    const tauxRev = parseFloat(cfg.tauxRevisionUsurePct) || 0.35;
    const taxeBase = parseFloat(cfg.taxeMiniere) || 0.05;
    const delaiRefusH = parseFloat(cfg.delaiNouveauFilonHeures) || 24;
    const tauxOuv = parseFloat(cfg.tauxOuvertureFossePct) || 0.30;

    const MAILLONS_CHAINE = ['Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage'];
    const normCat = (cat) => {
        const c = (cat || '').toLowerCase();
        if (c.includes('transport')) return 'Transport';
        if (c.includes('charg')) return 'Chargement';
        if (c.includes('trém') || c.includes('trem')) return 'Trémie';
        if (c.includes('convoy')) return 'Convoyeur';
        if (c.includes('traitement')) return 'Traitement';
        if (c.includes('lavage')) return 'Lavage';
        if (c.includes('excav') || c.includes('pelle')) return 'Excavation';
        return cat || 'Autre';
    };

    for (let idx = 0; idx < vipRes.rows.length; idx++) {
        const mine = vipRes.rows.at(idx);
        const mode = parseInt(mine.vip_bot_mode, 10) || 0;
        const minPurete = parseFloat(mine.vip_bot_min_purete) || parseFloat(cfg.vipBotDefautMinPurete) || 3.0;

        let argent = parseFloat(mine.argent) || 0;
        let stockOr = parseFloat(mine.stock_or) || 0;
        let conducteurs = parseInt(mine.conducteurs, 10) || 0;
        let mecaniciens = parseInt(mine.mecaniciens, 10) || 0;
        let chefsEquipe = parseInt(mine.chefs_equipe, 10) || 0;
        let moral = parseFloat(mine.moral) || 80;
        let parcelleActive = parseInt(mine.parcelle_active, 10) || 0;
        let factureAttente = parseFloat(mine.facture_en_attente) || 0;
        const parcelles = Array.isArray(mine.parcelles) ? mine.parcelles : genererParcellesInitiales();
        const actions = [];

        // MODE 1+ : Factures, Moral & Révisions préventives
        if (factureAttente > 0 && argent >= factureAttente) {
            actions.push(`Facture réglée (-${Math.round(factureAttente).toLocaleString()} €)`);
            argent -= factureAttente;
            factureAttente = 0;
        }
        if (moral < 85) {
            moral = Math.min(95, moral + 5);
        }

        const fleetRes = await clientDb.query('SELECT * FROM player_fleet WHERE owner_id = $1', [mine.id]);
        const flotte = fleetRes.rows;

        for (let fIdx = 0; fIdx < flotte.length; fIdx++) {
            const engin = flotte.at(fIdx);
            const usureAct = parseFloat(engin.usure_actuelle) || 0;
            const catItem = catalogue.find(c => Number(c.id) === Number(engin.catalog_id));
            const prixRef = catItem ? parseFloat(catItem.prix_neuf) : 5000;

            if (mode >= 2 && engin.statut === 'EN_PANNE') {
                const coutRep = Math.round(prixRef * 0.15);
                if (argent > coutRep * 1.5) {
                    argent -= coutRep;
                    await clientDb.query(
                        `UPDATE player_fleet SET statut = 'ACTIF', usure_actuelle = 10, reparation_fin_at = NULL WHERE id = $1`,
                        [engin.id]
                    );
                    actions.push(`Réparation ${engin.nom} (-${coutRep.toLocaleString()} €)`);
                }
            } else if (engin.statut === 'ACTIF' && usureAct >= 65) {
                const coutRev = Math.round(prixRef * tauxRev * (usureAct / 100));
                if (argent > coutRev * 2) {
                    argent -= coutRev;
                    await clientDb.query('UPDATE player_fleet SET usure_actuelle = 0 WHERE id = $1', [engin.id]);
                    actions.push(`Révision ${engin.nom} (-${coutRev.toLocaleString()} €)`);
                }
            }
        }

        // MODE 2+ : Embauche RH manquante & bascule sur secteur déjà ouvert à épuisement
        if (mode >= 2) {
            const condRequis = flotte.length * (parseInt(cfg.conducteursRequisParEngin, 10) || 2);
            if (conducteurs < condRequis && argent > coutConducteur * 2) {
                const ajout = Math.min(4, condRequis - conducteurs);
                conducteurs += ajout;
                argent -= ajout * coutConducteur;
                actions.push(`+${ajout} conducteur(s)`);
            }
            const mecRequis = Math.ceil(flotte.length / (parseInt(cfg.enginsParMecano, 10) || 3)) + 1;
            if (mecaniciens < mecRequis && argent > coutMecano * 2) {
                mecaniciens += 1;
                argent -= coutMecano;
                actions.push('+1 mécanicien');
            }
            const totalOuv = (parseInt(mine.mineurs, 10) || 0) + conducteurs + mecaniciens;
            const chefsRequis = Math.ceil(totalOuv / (parseInt(cfg.ouvriersParChef, 10) || 8));
            if (chefsEquipe < chefsRequis && argent > coutChef * 2) {
                chefsEquipe += 1;
                argent -= coutChef;
                actions.push('+1 chef d’équipe');
            }

            const fosseAct = parcelles.at(parcelleActive);
            if (fosseAct && (parseFloat(fosseAct.reserveReelle) || 0) < 200) {
                const idxDejaOuvert = parcelles.findIndex((p, i) => i !== parcelleActive && p.estOuverte && (parseFloat(p.reserveReelle) || 0) >= 200);
                if (idxDejaOuvert >= 0) {
                    parcelleActive = idxDejaOuvert;
                    await clientDb.query('UPDATE player_fleet SET parcelle_index = $1 WHERE owner_id = $2', [parcelleActive, mine.id]);
                    actions.push(`Bascule flotte sur Secteur ${String.fromCharCode(65 + parcelleActive)}`);
                }
            }
        }

        // MODE 3 : Prospection avec filtre teneur (< minPurete g/t refusée), achat engins 7/7 & vente d'or
        if (mode >= 3) {
            const fosseAct = parcelles.at(parcelleActive);
            if (fosseAct && (!fosseAct.estOuverte || (parseFloat(fosseAct.reserveReelle) || 0) < 200)) {
                const maintenant = Date.now();
                for (let pIdx = 0; pIdx < parcelles.length; pIdx++) {
                    const sec = parcelles.at(pIdx);
                    if (!sec || sec.estOuverte) continue;
                    const regenFin = sec.regenerationFinAt ? new Date(sec.regenerationFinAt).getTime() : 0;
                    if (regenFin > maintenant) continue;

                    const pureteFosse = parseFloat(sec.pureteReelle || sec.pureteEstimee) || 0;
                    if (pureteFosse < minPurete) {
                        sec.estSondee = false;
                        sec.estOuverte = false;
                        sec.regenerationFinAt = new Date(maintenant + delaiRefusH * 3600 * 1000).toISOString();
                        actions.push(`Secteur ${String.fromCharCode(65 + pIdx)} refusé (${pureteFosse.toFixed(1)} g/t < ${minPurete} g/t)`);
                        continue;
                    }

                    const resEst = parseFloat(sec.reserveReelle) || 1000;
                    const coutOuv = Math.max(2500, Math.round(resEst * pureteFosse * coursOr * tauxOuv * 0.25));
                    if (argent > coutOuv * 1.4) {
                        sec.estSondee = true;
                        sec.estOuverte = true;
                        sec.estDecapee = true;
                        sec.sterilesRestants = 0;
                        argent -= coutOuv;
                        parcelleActive = pIdx;
                        await clientDb.query('UPDATE player_fleet SET parcelle_index = $1 WHERE owner_id = $2', [parcelleActive, mine.id]);
                        actions.push(`Ouverture Secteur ${String.fromCharCode(65 + pIdx)} (${pureteFosse.toFixed(1)} g/t, -${coutOuv.toLocaleString()} €)`);
                        break;
                    }
                }
            }

            const maillonsPresents = new Set(flotte.map(e => normCat(e.categorie)));
            const maillonsManquants = MAILLONS_CHAINE.filter(m => !maillonsPresents.has(m));
            if (catalogue.length > 0 && maillonsManquants.length > 0 && flotte.length < 21) {
                for (const mManquant of maillonsManquants) {
                    const candidat = catalogue.find(c => normCat(c.categorie) === mManquant && argent >= parseFloat(c.prix_neuf) * 1.25);
                    if (candidat) {
                        const prixAchat = parseFloat(candidat.prix_neuf);
                        argent -= prixAchat;
                        const vitesseInit = Math.round(((parseFloat(candidat.vitesse_min_th) || 30) + (parseFloat(candidat.vitesse_max_th) || 60)) / 2);
                        await clientDb.query(
                            `INSERT INTO player_fleet (owner_id, catalog_id, nom, categorie, gabarit, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, pieces_panne, parcelle_index, statut)
                             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ACTIF')`,
                            [mine.id, candidat.id, candidat.nom, candidat.categorie, candidat.gabarit || 'Moyen', candidat.prod_tonnes, candidat.vitesse_min_th, candidat.vitesse_max_th, vitesseInit, candidat.carburant_jour, candidat.usure_jour, candidat.pieces_panne || 1, parcelleActive]
                        );
                        actions.push(`Achat ${candidat.nom} [${mManquant}] (-${Math.round(prixAchat).toLocaleString()} €)`);
                        break;
                    }
                }
            }

            if (stockOr >= 30) {
                const qteAVendre = Math.floor(stockOr * 0.75);
                const clientCible = clientsDispos.find(c => parseFloat(c.demande_grammes) >= qteAVendre);
                if (clientCible) {
                    const prixBase = parseFloat(clientCible.prix_base_gramme) || coursOr;
                    const prixU = +(prixBase * 1.02).toFixed(2);
                    stockOr -= qteAVendre;
                    await clientDb.query(
                        `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, prix_unitaire, marge_demandee, statut)
                         VALUES ($1, $2, $3, $4, $5, 0.02, 'EN_ATTENTE')`,
                        [mine.id, clientCible.id, clientCible.nom, qteAVendre, prixU]
                    );
                    actions.push(`Offre ${qteAVendre}g à ${clientCible.nom} (${prixU} €/g)`);
                } else {
                    const prixPromo = +(coursOr * tauxPromo).toFixed(2);
                    const net = +(qteAVendre * prixPromo * (1 - taxeBase)).toFixed(2);
                    stockOr -= qteAVendre;
                    argent += net;
                    actions.push(`Vente Promoteur ${qteAVendre}g (+${Math.round(net).toLocaleString()} €)`);
                }
            }
        }

        await clientDb.query(
            `UPDATE mines SET argent = $1, stock_or = $2, conducteurs = $3, mecaniciens = $4, chefs_equipe = $5, moral = $6, parcelles = $7::jsonb, parcelle_active = $8, facture_en_attente = $9, updated_at = NOW()
             WHERE user_id = $10`,
            [+argent.toFixed(2), +stockOr.toFixed(2), conducteurs, mecaniciens, chefsEquipe, moral, JSON.stringify(parcelles), parcelleActive, +factureAttente.toFixed(2), mine.id]
        );

        if (mode >= 2) {
            const gainsMissions = await verifierEtEncaisserMissionsBot(clientDb, mine.id, mine.username, cfg);
            actions.push(...gainsMissions);
        }

        if (actions.length > 0) {
            await clientDb.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'VIP', $3)`,
                [mine.id, mine.username, `🤖 Contremaître IA (Mode ${mode}) : ${actions.join(' • ')}`]
            );
        }
    }

    return vipRes.rows.length;
}

async function executerTourBots(clientDbExterne = null) {
    const cfg = getGameConfig();
    const ownsClient = !clientDbExterne;
    const clientDb = clientDbExterne || await pool.connect();

    try {
        if (ownsClient) await clientDb.query('BEGIN');

        const vipBotsProcessed = await executerContremaitresVip(clientDb);

        if (Number(cfg.botsActifs) !== 1) {
            if (ownsClient) await clientDb.query('COMMIT');
            return { active: false, botsProcessed: 0, vipBotsProcessed };
        }

        const nbBots = Math.max(0, Math.min(20, parseInt(cfg.nbBotsServeur, 10) || 0));
        if (nbBots <= 0) {
            if (ownsClient) await clientDb.query('COMMIT');
            return { active: false, botsProcessed: 0, vipBotsProcessed };
        }

        const participerMarche = Number(cfg.botsParticipationMarche) === 1;
        const bots = await assurerRobotsServeur(clientDb, nbBots);
        if (bots.length === 0) {
            if (ownsClient) await clientDb.query('COMMIT');
            return { active: true, botsProcessed: 0, vipBotsProcessed };
        }

        const mktRes = await clientDb.query('SELECT cours_or, taux_promoteur_actuel FROM market_state WHERE id = 1');
        const coursOr = parseFloat(mktRes.rows.at(0)?.cours_or) || parseFloat(cfg.coursOrInitial) || 60;
        const tauxPromo = parseFloat(mktRes.rows.at(0)?.taux_promoteur_actuel) || 0.82;

        const catRes = await clientDb.query('SELECT * FROM equipment_catalog WHERE actif = TRUE ORDER BY prix_neuf ASC');
        const catalogue = catRes.rows;

        const clientsRes = participerMarche
            ? await clientDb.query('SELECT * FROM market_clients WHERE demande_grammes > 5 AND expires_at > NOW() ORDER BY prix_base_gramme DESC')
            : { rows: [] };
        const clientsDispos = clientsRes.rows;

        const coutMineur = parseFloat(cfg.coutMineur) || 350;
        const coutConducteur = parseFloat(cfg.coutConducteur) || 600;
        const coutMecano = parseFloat(cfg.coutMecano) || 850;
        const coutChef = parseFloat(cfg.coutChef) || 1000;
        const tauxRev = parseFloat(cfg.tauxRevisionUsurePct) || 0.35;
        const margeMax = parseFloat(cfg.margeNegociationMax) || 0.15;
        const taxeBase = parseFloat(cfg.taxeMiniere) || 0.05;

        for (let bIdx = 0; bIdx < bots.length; bIdx++) {
            const bot = bots.at(bIdx);
            const mineRes = await clientDb.query('SELECT * FROM mines WHERE user_id = $1 FOR UPDATE', [bot.id]);
            if (mineRes.rows.length === 0) continue;

            const mine = mineRes.rows.at(0);
            let argent = parseFloat(mine.argent) || 0;
            let stockOr = parseFloat(mine.stock_or) || 0;
            let mineurs = parseInt(mine.mineurs, 10) || 0;
            let conducteurs = parseInt(mine.conducteurs, 10) || 0;
            let mecaniciens = parseInt(mine.mecaniciens, 10) || 0;
            let chefsEquipe = parseInt(mine.chefs_equipe, 10) || 0;
            let detecteur = parseInt(mine.detecteur_niveau, 10) || 0;
            let niveau = parseInt(mine.niveau, 10) || 1;
            let prestige = parseInt(mine.prestige_points, 10) || 0;
            let moral = Math.min(100, Math.max(65, (parseFloat(mine.moral) || 80) + 2));
            let parcelleActive = parseInt(mine.parcelle_active, 10) || 0;
            let factureAttente = parseFloat(mine.facture_en_attente) || 0;
            const parcelles = Array.isArray(mine.parcelles) ? mine.parcelles : genererParcellesInitiales();
            const actionsBot = [];

            // 1. Présence en ligne réaliste & règlement facture hebdomadaire
            await clientDb.query('UPDATE users SET last_active_at = NOW() WHERE id = $1', [bot.id]);
            if (factureAttente > 0 && argent >= factureAttente) {
                actionsBot.push(`Facture réglée (-${Math.round(factureAttente).toLocaleString()} €)`);
                argent -= factureAttente;
                factureAttente = 0;
            }

            // 2. Effectifs orpaillage & détecteur
            if (mineurs < 10 && argent > coutMineur * 4) {
                const ajout = Math.min(10 - mineurs, 2);
                mineurs += ajout;
                argent -= ajout * coutMineur;
                actionsBot.push(`+${ajout} mineur(s)`);
            }
            if (detecteur < 3) {
                const coutDet = parseFloat(cfg[`coutDetecteur${detecteur + 1}`]) || (1500 * (detecteur + 1));
                if (argent > coutDet * 2.5) {
                    detecteur += 1;
                    argent -= coutDet;
                    actionsBot.push(`Détecteur Niv.${detecteur} (-${Math.round(coutDet).toLocaleString()} €)`);
                }
            }

            // 3. Maintenance de la flotte existante (révision préventive & réparation pannes)
            const fleetRes = await clientDb.query('SELECT * FROM player_fleet WHERE owner_id = $1', [bot.id]);
            const flotte = fleetRes.rows;

            for (let fIdx = 0; fIdx < flotte.length; fIdx++) {
                const engin = flotte.at(fIdx);
                const usureAct = parseFloat(engin.usure_actuelle) || 0;
                const catItem = catalogue.find(c => Number(c.id) === Number(engin.catalog_id));
                const prixRef = catItem ? parseFloat(catItem.prix_neuf) : 5000;

                if (engin.statut === 'EN_PANNE') {
                    const coutRep = Math.round(prixRef * 0.15);
                    if (argent > coutRep * 1.5) {
                        argent -= coutRep;
                        await clientDb.query(
                            `UPDATE player_fleet SET statut = 'ACTIF', usure_actuelle = 10, reparation_fin_at = NULL WHERE id = $1`,
                            [engin.id]
                        );
                    }
                } else if (engin.statut === 'ACTIF' && usureAct >= 65) {
                    const coutRev = Math.round(prixRef * tauxRev * (usureAct / 100));
                    if (argent > coutRev * 2) {
                        argent -= coutRev;
                        await clientDb.query('UPDATE player_fleet SET usure_actuelle = 0 WHERE id = $1', [engin.id]);
                    }
                }
            }

            // 4. Ajustement RH pour couvrir la flotte
            const condRequis = flotte.length * (parseInt(cfg.conducteursRequisParEngin, 10) || 2);
            if (conducteurs < condRequis && argent > coutConducteur * 3) {
                const diffCond = Math.min(4, condRequis - conducteurs);
                conducteurs += diffCond;
                argent -= diffCond * coutConducteur;
            }
            const mecRequis = Math.ceil(flotte.length / (parseInt(cfg.enginsParMecano, 10) || 3)) + 1;
            if (mecaniciens < mecRequis && argent > coutMecano * 3) {
                mecaniciens += 1;
                argent -= coutMecano;
            }
            const totalOuvriers = mineurs + conducteurs + mecaniciens;
            const chefsRequis = Math.ceil(totalOuvriers / (parseInt(cfg.ouvriersParChef, 10) || 8));
            if (chefsEquipe < chefsRequis && argent > coutChef * 3) {
                chefsEquipe += 1;
                argent -= coutChef;
            }

            // 5. Développement de la flotte : compléter en priorité les 7 maillons de la chaîne d'extraction
            const MAILLONS_CHAINE = ['Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage'];
            const normCat = (cat) => {
                const c = (cat || '').toLowerCase();
                if (c.includes('transport')) return 'Transport';
                if (c.includes('charg')) return 'Chargement';
                if (c.includes('trém') || c.includes('trem')) return 'Trémie';
                if (c.includes('convoy')) return 'Convoyeur';
                if (c.includes('traitement')) return 'Traitement';
                if (c.includes('lavage')) return 'Lavage';
                if (c.includes('excav') || c.includes('pelle')) return 'Excavation';
                return cat || 'Autre';
            };
            const maillonsPresents = new Set(flotte.map(e => normCat(e.categorie)));
            const maillonsManquants = MAILLONS_CHAINE.filter(m => !maillonsPresents.has(m));

            if (catalogue.length > 0 && flotte.length < 18) {
                let candidat = null;
                for (const mManquant of maillonsManquants) {
                    candidat = catalogue.find(c => normCat(c.categorie) === mManquant && argent >= parseFloat(c.prix_neuf) * 1.15);
                    if (candidat) break;
                }
                if (!candidat && maillonsManquants.length === 0) {
                    candidat = catalogue.find(c => MAILLONS_CHAINE.includes(normCat(c.categorie)) && argent > parseFloat(c.prix_neuf) * 2.2);
                }

                if (candidat) {
                    const prixAchat = parseFloat(candidat.prix_neuf);
                    argent -= prixAchat;
                    maillonsPresents.add(normCat(candidat.categorie));
                    const vitesseInit = Math.round(((parseFloat(candidat.vitesse_min_th) || 30) + (parseFloat(candidat.vitesse_max_th) || 60)) / 2);
                    await clientDb.query(
                        `INSERT INTO player_fleet (owner_id, catalog_id, nom, categorie, gabarit, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, pieces_panne, parcelle_index, statut)
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ACTIF')`,
                        [bot.id, candidat.id, candidat.nom, candidat.categorie, candidat.gabarit || 'Moyen', candidat.prod_tonnes, candidat.vitesse_min_th, candidat.vitesse_max_th, vitesseInit, candidat.carburant_jour, candidat.usure_jour, candidat.pieces_panne || 1, parcelleActive]
                    );
                    flotte.push({ categorie: candidat.categorie, nom: candidat.nom });
                    actionsBot.push(`Achat ${candidat.nom} [${normCat(candidat.categorie)}] (-${Math.round(prixAchat).toLocaleString()} €)`);
                }
            }

            // 6. Prospection, ouverture et bascule de toute la flotte vers le secteur suivant dès épuisement
            const fosseCourante = parcelles.at(parcelleActive);
            if (fosseCourante && (parseFloat(fosseCourante.reserveReelle) || 0) < 250) {
                const idxSuivant = parcelles.findIndex((p, i) => i !== parcelleActive && (parseFloat(p.reserveReelle) || 0) >= 250);
                if (idxSuivant >= 0) {
                    const fosseSuiv = parcelles.at(idxSuivant);
                    if (!fosseSuiv.estOuverte && argent > 10000) {
                        fosseSuiv.estSondee = true;
                        fosseSuiv.estOuverte = true;
                        fosseSuiv.estDecapee = true;
                        fosseSuiv.sterilesRestants = 0;
                        argent -= 5000;
                        actionsBot.push(`Ouverture Secteur ${String.fromCharCode(65 + idxSuivant)} (-5 000 €)`);
                    }
                    if (fosseSuiv.estOuverte) {
                        parcelleActive = idxSuivant;
                        await clientDb.query(
                            `UPDATE player_fleet SET parcelle_index = $1 WHERE owner_id = $2`,
                            [parcelleActive, bot.id]
                        );
                    }
                }
            }

            // 7. Vente d'or sur le marché réel (Clients Internationaux ou Promoteur Express)
            if (participerMarche && stockOr >= 25) {
                const qteAVendre = Math.floor(stockOr * 0.75);
                if (qteAVendre >= 10) {
                    const clientCible = clientsDispos.at(bIdx % Math.max(1, clientsDispos.length));
                    if (clientCible && parseFloat(clientCible.demande_grammes) >= qteAVendre) {
                        const margeBot = +((Math.random() * 0.08) - 0.02).toFixed(3);
                        const margeBornee = Math.max(-margeMax, Math.min(margeMax, margeBot));
                        const prixBase = parseFloat(clientCible.prix_base_gramme) || coursOr;
                        const prixU = +(prixBase * (1 + margeBornee)).toFixed(2);
                        stockOr -= qteAVendre;
                        await clientDb.query(
                            `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, prix_unitaire, marge_demandee, statut)
                             VALUES ($1, $2, $3, $4, $5, $6, 'EN_ATTENTE')`,
                            [bot.id, clientCible.id, clientCible.nom, qteAVendre, prixU, margeBornee]
                        );
                        actionsBot.push(`Offre ${qteAVendre}g à ${clientCible.nom} (${prixU} €/g)`);
                    } else {
                        const prixPromo = +(coursOr * tauxPromo).toFixed(2);
                        const brut = qteAVendre * prixPromo;
                        const net = +(brut * (1 - taxeBase)).toFixed(2);
                        stockOr -= qteAVendre;
                        argent += net;
                        actionsBot.push(`Vente Promoteur ${qteAVendre}g (+${Math.round(net).toLocaleString()} €)`);
                    }
                }
            }

            // 8. Progression de niveau géologique si le patrimoine atteint le seuil
            const seuilBase = parseFloat(cfg.seuilPrestigePatrimoine) || 10000000;
            const multNiv = parseFloat(cfg.multiplicateurSeuilNiveau) || 2.5;
            const patrimoine = argent + (stockOr * coursOr);
            const seuilRequis = Math.round(seuilBase * Math.pow(multNiv, Math.max(0, niveau - 1)));
            let niveauUpLog = '';
            if (patrimoine >= seuilRequis && niveau < 15) {
                niveau += 1;
                prestige += 100;
                niveauUpLog = `🏆 Passage au Niveau ${niveau}`;
            }

            const manquantsApres = MAILLONS_CHAINE.filter(m => !maillonsPresents.has(m));
            const etatChaineBot = manquantsApres.length === 0
                ? 'Chaîne 7/7 ✅'
                : `Chaîne ${7 - manquantsApres.length}/7 (Manque : ${manquantsApres.join(', ')})`;
            const detailActions = actionsBot.length > 0 ? `Actions : ${actionsBot.join(', ')} • ` : '';
            const resumeBot = [
                niveauUpLog,
                `${detailActions}Trésorerie : ${Math.round(argent).toLocaleString()} €`,
                `Coffre : ${Math.round(stockOr).toLocaleString()} g`,
                `Flotte : ${flotte.length} engin(s) (${etatChaineBot}) sur Secteur ${String.fromCharCode(65 + parcelleActive)}`
            ].filter(Boolean).join(' • ');

            await clientDb.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'BOT', $3)`,
                [bot.id, bot.username, `🤖 Tour IA exécuté — ${resumeBot}`]
            );

            await clientDb.query(
                `UPDATE mines SET argent = $1, stock_or = $2, mineurs = $3, conducteurs = $4, mecaniciens = $5, chefs_equipe = $6, detecteur_niveau = $7, niveau = $8, prestige_points = $9, moral = $10, parcelles = $11::jsonb, parcelle_active = $12, facture_en_attente = $13, updated_at = NOW()
                 WHERE user_id = $14`,
                [
                    +argent.toFixed(2),
                    +stockOr.toFixed(2),
                    mineurs,
                    conducteurs,
                    mecaniciens,
                    chefsEquipe,
                    detecteur,
                    niveau,
                    prestige,
                    moral,
                    JSON.stringify(parcelles),
                    parcelleActive,
                    +factureAttente.toFixed(2),
                    bot.id
                ]
            );

            await verifierEtEncaisserMissionsBot(clientDb, bot.id, bot.username, cfg);
        }

        if (ownsClient) await clientDb.query('COMMIT');
        return { active: true, botsProcessed: bots.length, vipBotsProcessed };
    } catch (err) {
        if (ownsClient) await clientDb.query('ROLLBACK');
        console.error('Erreur executerTourBots :', err);
        throw err;
    } finally {
        if (ownsClient) clientDb.release();
    }
}

module.exports = { assurerRobotsServeur, executerTourBots, executerContremaitresVip };


