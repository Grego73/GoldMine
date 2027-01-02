const express = require('express');
const router = express.Router();
const { pool } = require('../config/db');
const { getGameConfig, calculerProfondeurSecteur } = require('../config/gameConfig');
const { synchroniserHorlogeServeur } = require('../utils/gameEngine');
const { getEtatSaisonMondiale } = require('../utils/worldSeasonEngine');
const { calculerBonusRecherche } = require('../utils/researchEngine');
const { verifierEtCrediterParrainage } = require('./authRoutes');
const LINKS = require('../config/links');

const TYPES_MINERAI_PAR_NIVEAU = [
    { code: 'ALLUVIONNAIRE', nivMin: 1, multPurete: 1.00 },
    { code: 'ARGILEUX', nivMin: 2, multPurete: 1.15 },
    { code: 'QUARTZ', nivMin: 4, multPurete: 1.30 },
    { code: 'SULFURE', nivMin: 6, multPurete: 1.45 },
    { code: 'CONGLOMERAT', nivMin: 8, multPurete: 1.65 }
];

function tirerTypeMineraiParcelle(niveauJoueur = 1) {
    const niv = Math.max(1, parseInt(niveauJoueur, 10) || 1);
    const dispos = TYPES_MINERAI_PAR_NIVEAU.filter(t => niv >= t.nivMin);
    return dispos[Math.floor(Math.random() * dispos.length)] || TYPES_MINERAI_PAR_NIVEAU[0];
}

function getSessionUserId(req) {
    if (!req.session) return null;
    if (req.session.userId) return req.session.userId;
    if (req.session.user && req.session.user.id) return req.session.user.id;
    return null;
}

function requireAuth(req, res, next) {
    const uid = getSessionUserId(req);
    if (!uid) {
        return res.status(401).json({ error: 'Non connecté' });
    }
    req.session.userId = uid;
    next();
}

async function logJoueur(userId, username, category, details) {
    await pool.query(
        'INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, $3, $4)',
        [userId, username, category, details]
    );
}

// 1. ÉTAT COMPLET DU JEU, DU MARCHÉ, DES CLIENTS ET DU MARKETING COMPARATIF
router.get('/state', requireAuth, async (req, res) => {
    try {
        await synchroniserHorlogeServeur();
        await verifierEtCrediterParrainage(req.session.userId);
        const cfg = getGameConfig();

        const userRes = await pool.query('SELECT id, username, role FROM users WHERE id = $1', [req.session.userId]);
        const mineRes = await pool.query('SELECT * FROM mines WHERE user_id = $1', [req.session.userId]);
        const mktRes = await pool.query('SELECT * FROM market_state WHERE id = 1');
        const clientsRes = await pool.query('SELECT * FROM market_clients ORDER BY id ASC');
        const logsRes = await pool.query(
            'SELECT details, category, created_at FROM player_logs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 25',
            [req.session.userId]
        );

        const rankMktRes = await pool.query(`
            SELECT COALESCE(AVG(marketing_points), 10) AS moy_mkt, COALESCE(MAX(marketing_points), 10) AS max_mkt
            FROM mines
        `);
        const mine = mineRes.rows.at(0);
        const mkt = mktRes.rows.at(0);
        const moyMkt = parseFloat(rankMktRes.rows.at(0).moy_mkt) || 10;
        const maxMkt = parseFloat(rankMktRes.rows.at(0).max_mkt) || 10;
        const myMkt = parseFloat(mine.marketing_points) || 10;

        const ratioMarketing = +(myMkt / moyMkt).toFixed(2);
        const etudeDebloquee = myMkt >= (cfg.seuilEtudeMarche || 25);
        const nivJoueurState = Math.min(10, Math.max(1, parseInt(mine.niveau, 10) || 1));
        const multDemandeNivState = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 2.0), nivJoueurState - 1);

        const clients = clientsRes.rows.map(c => ({
            id: c.id,
            nom: c.nom,
            type_client: c.type_client,
            secteur: c.secteur,
            demande_grammes: Math.round(parseFloat(c.demande_grammes) * multDemandeNivState),
            prix_base_gramme: parseFloat(c.prix_base_gramme),
            expires_at: c.expires_at,
            marge_acceptee_max: etudeDebloquee ? parseFloat(c.marge_acceptee_max) : null
        }));

        const totalFleetCountRes = await pool.query('SELECT COUNT(*) FROM player_fleet WHERE owner_id = $1', [req.session.userId]);
        const nbTotalEngins = parseInt(totalFleetCountRes.rows.at(0).count) || 0;

        await pool.query(
            `UPDATE active_rentals SET statut = 'TERMINE', parcelle_index = -1 WHERE renter_id = $1 AND ((statut = 'EN_COURS' AND jours_restants <= 0) OR (statut = 'TERMINE' AND parcelle_index >= 0))`,
            [req.session.userId]
        );
        const fleetSectorRes = await pool.query(
            `SELECT id, owner_id, catalog_id, nom, categorie, gabarit, vitesse_min_th, vitesse_max_th,
                    vitesse_reglee_th, carburant_jour, usure_jour, usure_actuelle, pieces_panne,
                    lot_id, lot_nom, lot_type,
                    COALESCE(panne_gravite, 0) AS panne_gravite,
                    COALESCE(panne_motif, '') AS panne_motif,
                    COALESCE(type_minerai, 'ALLUVIONNAIRE') AS type_minerai,
                    COALESCE(parcelle_index, -1) AS parcelle_index,
                    COALESCE(statut, 'ACTIF') AS statut
             FROM player_fleet
             WHERE owner_id = $1 AND COALESCE(statut, 'ACTIF') IN ('ACTIF', 'INACTIF', 'EN_PANNE', 'EN_REPARATION')
             ORDER BY id ASC`,
            [req.session.userId]
        );
        const rentalsSectorRes = await pool.query(`SELECT * FROM active_rentals WHERE renter_id = $1 AND statut = 'EN_COURS' AND jours_restants > 0 ORDER BY id ASC`, [req.session.userId]);
        const lastRapportRes = await pool.query(`
            SELECT details FROM player_logs
            WHERE user_id = $1
              AND category = 'MINE'
              AND details LIKE '📊 Rapport du Jour %'
            ORDER BY created_at DESC LIMIT 1
        `, [req.session.userId]);
        const ordresAujRes = await pool.query(`
            SELECT COALESCE(SUM(quantite_grammes), 0) AS total_offert
            FROM market_sell_orders
            WHERE user_id = $1 AND created_at >= CURRENT_DATE
        `, [req.session.userId]);

        let stockDebutJour = 0;
        if (lastRapportRes.rows.length > 0) {
            const mStock = lastRapportRes.rows.at(0).details.match(/Stock coffre\s+([\d\s\u00a0\u202f]+)\s*g/i);
            if (mStock) stockDebutJour = parseFloat(mStock.at(1).replace(/[\s\u00a0\u202f]/g, '')) || 0;
        }
        const totalOffertAuj = parseFloat(ordresAujRes.rows.at(0).total_offert) || 0;
        const orAujourdhui = +Math.max(0, (parseFloat(mine.stock_or) || 0) + totalOffertAuj - stockDebutJour).toFixed(2);

         let forageTermineMaj = false;
        const parcellesNormalisees = (mine.parcelles || []).map((p, idx) => {
            const prof = parseInt(p.profondeurMetres) || calculerProfondeurSecteur(idx);
            if (p.enAttenteNouveauFilon && p.nouveauFilonAt && Date.now() >= Number(p.nouveauFilonAt)) {
                forageTermineMaj = true;
                const nivRegen = Math.max(1, parseInt(mine.niveau, 10) || 1);
                const multResCfg = Math.max(1, parseFloat(cfg.multReserveParNiveau) || 2.5);
                const coeffResRegen = Math.pow(multResCfg, nivRegen - 1);
                const mineraiTirage = tirerTypeMineraiParcelle(nivRegen);
                return {
                    id: idx,
                    nom: p.nom,
                    profondeurMetres: prof,
                    typeMinerai: mineraiTirage.code,
                    reserveReelle: Math.round((Math.floor(Math.random() * 2500) + 900) * coeffResRegen),
                    pureteReelle: +((Math.random() * 7.5 + 2.5) * mineraiTirage.multPurete).toFixed(1),
                    estSondee: false,
                    enCoursForage: false,
                    forageFinAt: null,
                    forageTotalMs: null,
                    enAttenteNouveauFilon: false,
                    nouveauFilonAt: null,
                    estOuverte: false,
                    estDecapee: false,
                    sterilesTotal: 0,
                    sterilesRestants: 0,
                    estimationPurete: null,
                    estimationReserve: null
                };
            }
            if (!p.estSondee && p.enCoursForage && p.forageFinAt && Date.now() >= Number(p.forageFinAt)) {
                forageTermineMaj = true;
                const erreur = (Math.random() * 0.4) - 0.2;
                const erreurRes = (Math.random() * 0.4) - 0.2;
                const estPurete = Math.max(1, +(p.pureteReelle * (1 + erreur)).toFixed(1));
                const estReserve = Math.max(200, Math.round((parseFloat(p.reserveReelle) || 1000) * (1 + erreurRes)));
                return {
                    ...p,
                    profondeurMetres: prof,
                    estSondee: true,
                    enCoursForage: false,
                    forageFinAt: null,
                    forageTotalMs: null,
                    estOuverte: false,
                    estDecapee: false,
                    estimationPurete: estPurete,
                    estimationReserve: estReserve
                };
            }
            return {
                ...p,
                profondeurMetres: prof,
                estOuverte: p.estOuverte !== undefined ? p.estOuverte : (idx === 0 || idx === mine.parcelle_active)
            };
        });

        if (forageTermineMaj) {
            await pool.query('UPDATE mines SET parcelles = $1 WHERE user_id = $2', [JSON.stringify(parcellesNormalisees), req.session.userId]);
            const uName = userRes.rows.at(0)?.username || 'PDG';
            for (let i = 0; i < parcellesNormalisees.length; i++) {
                const av = (mine.parcelles || []).at(i);
                const ap = parcellesNormalisees.at(i);
                if (av && av.enCoursForage && ap.estSondee) {
                    await logJoueur(req.session.userId, uName, 'MINE', `🛢️ Carottage terminé sur ${ap.nom} (${ap.profondeurMetres} m) : teneur estimée ~${ap.estimationPurete} g/t !`);
                }
            }
        }

        const ordersRes = await pool.query(
            `SELECT * FROM market_sell_orders WHERE user_id = $1 AND statut = 'EN_ATTENTE' ORDER BY id ASC`,
            [req.session.userId]
        );

        const conMemRes = await pool.query(
            'SELECT consortium_id, contribution_euros FROM consortium_members WHERE user_id = $1',
            [req.session.userId]
        );
        const dansConsortium = conMemRes.rows.length > 0;
        const contribConsortium = dansConsortium ? (parseFloat(conMemRes.rows.at(0).contribution_euros) || 0) : 0;

        const ventesTotalRes = await pool.query(
            `SELECT COUNT(*) AS cnt FROM market_sell_orders WHERE user_id = $1 AND statut IN ('VENDU', 'PARTIEL')`,
            [req.session.userId]
        );
        const nbVentesValidees = parseInt(ventesTotalRes.rows.at(0).cnt, 10) || 0;

        const vipShopRes = await pool.query(
            `SELECT COUNT(*) AS cnt FROM vip_transactions WHERE user_id = $1 AND jetons_delta < 0`,
            [req.session.userId]
        );
        const vipShopPurchases = parseInt(vipShopRes.rows.at(0).cnt, 10) || 0;

        const nivActuel = Math.max(1, parseInt(mine.niveau) || 1);
        const multNiv = 1; // Économie réaliste stable : la difficulté évolue par la profondeur (10m -> 1000m) et le mort-terrain
        const prestigePts = parseInt(mine.prestige_points) || 0;
        const coeffPalierSeuil = Math.pow(parseFloat(cfg.multiplicateurSeuilNiveau) || 2.5, nivActuel - 1);
        const vipActif = Boolean(mine.vip_until && new Date(mine.vip_until).getTime() > Date.now());
        const turboActif = Boolean(mine.vip_turbo_until && new Date(mine.vip_turbo_until).getTime() > Date.now());
        const bonusConcVip = vipActif ? (parseInt(cfg.vipBonusConcessions, 10) || 2) : 0;

        const cfgNiveau = {
            ...cfg,
            maxConcessionsActives: (parseInt(cfg.maxConcessionsActives, 10) || 5) + bonusConcVip,
            seuilPrestigeActuel: Math.round((parseFloat(cfg.seuilPrestigePatrimoine) || 10000000) * coeffPalierSeuil)
        };

        const jourActuel = parseInt(mine.jour, 10) || 1;
        const rawClaimed = String(mine.daily_missions_claimed || '');
        const prefixeJour = `J${jourActuel}:`;
        const claimedIds = rawClaimed.startsWith(prefixeJour)
            ? rawClaimed.slice(prefixeJour.length).split(',').filter(Boolean).map(n => parseInt(n, 10))
            : [];

        const voteAujRes = await pool.query(
            `SELECT COUNT(*) AS cnt FROM player_votes WHERE user_id = $1 AND site_source = 'JEUX_ALTERNATIFS' AND vote_date = (NOW() AT TIME ZONE 'Europe/Paris')::date`,
            [req.session.userId]
        );
        const aVoteAuj = (parseInt(voteAujRes.rows.at(0)?.cnt, 10) || 0) >= 1;

        const cibleOrJour = Math.max(15, Math.round(25 * nivActuel));
        const primeQuotidienneBase = Math.round((parseFloat(cfg.recompenseContratQuotidienBase) || 4500) * nivActuel);
        const prestigeQuotidien = parseInt(cfg.bonusPrestigeContratQuotidien, 10) || 5;

        const dailyMissions = [
            {
                id: 1,
                titre: `Quota d'Extraction (${cibleOrJour} g)`,
                desc: `Extraire au moins ${cibleOrJour} g d'or brut aujourd'hui (Jour ${jourActuel}).`,
                actuel: Math.round(orAujourdhui),
                cible: cibleOrJour,
                unite: 'g',
                pret: orAujourdhui >= cibleOrJour,
                reclame: claimedIds.includes(1),
                gainEuros: primeQuotidienneBase,
                gainPrestige: prestigeQuotidien
            },
            {
                id: 2,
                titre: 'Trésorerie & Négociation',
                desc: 'Avoir au moins 1 offre de vente active ou finalisée sur le marché.',
                actuel: ordersRes.rows.length + nbVentesValidees,
                cible: 1,
                unite: 'offre',
                pret: (ordersRes.rows.length + nbVentesValidees) >= 1,
                reclame: claimedIds.includes(2),
                gainEuros: Math.round(primeQuotidienneBase * 0.9),
                gainPrestige: prestigeQuotidien
            },
            {
                id: 3,
                titre: 'Maintenance & Moral d’Équipe',
                desc: 'Maintenir l’usure moyenne sous 35 % et le moral d’équipe à 80 % ou plus.',
                actuel: Math.round(parseFloat(mine.moral) || 0),
                cible: 80,
                unite: '% moral',
                pret: (parseFloat(mine.usure) || 0) <= 35 && (parseFloat(mine.moral) || 0) >= 80,
                reclame: claimedIds.includes(3),
                gainEuros: Math.round(primeQuotidienneBase * 1.1),
                gainPrestige: prestigeQuotidien
            },
            {
                id: 4,
                titre: 'Soutien & Vote Jeux-Alternatifs',
                desc: 'Effectuer et valider votre vote quotidien pour Gold Mine sur Jeux-Alternatifs.',
                actuel: aVoteAuj ? 1 : 0,
                cible: 1,
                unite: 'vote',
                pret: aVoteAuj,
                reclame: claimedIds.includes(4),
                gainEuros: Math.round(primeQuotidienneBase * 0.8),
                gainPrestige: prestigeQuotidien,
                actionOnglet: 'votes'
            }
        ];

        res.json({
            user: userRes.rows.at(0),
            config: cfgNiveau,
            fleet: fleetSectorRes.rows,
            rentals: rentalsSectorRes.rows,
            mine: {
                jour: mine.jour,
                argent: parseFloat(mine.argent),
                stockOr: parseFloat(mine.stock_or),
                mineurs: mine.mineurs,
                conducteurs: parseInt(mine.conducteurs) || 0,
                mecaniciens: parseInt(mine.mecaniciens) || 0,
                chefsEquipe: parseInt(mine.chefs_equipe) || 0,
                cadres: Array.isArray(mine.cadres) ? mine.cadres : [],
                foreuses: nbTotalEngins,
                moral: parseFloat(mine.moral),
                usure: parseFloat(mine.usure),
                cadence: parseFloat(mine.cadence),
                marketingPoints: parseFloat(mine.marketing_points),
                parcelleActive: mine.parcelle_active,
                parcelles: parcellesNormalisees,
                pendingEvent: mine.pending_event,
                pendingOrders: ordersRes.rows,
                tutorialStep: mine.tutorial_step || 1,
                dansConsortium,
                contribConsortium,
                dailyMissions,
                fraisSemaine: parseFloat(mine.frais_semaine_accumules) || 0,
                factureEnAttente: parseFloat(mine.facture_en_attente) || 0,
                factureEcheanceAt: mine.facture_echeance_at || null,
                detecteurNiveau: parseInt(mine.detecteur_niveau) || 0,
                researchLevels: (mine.research_levels && typeof mine.research_levels === 'object') ? mine.research_levels : {},
                niveau: nivActuel,
                prestigePoints: prestigePts,
                multNiveau: multNiv,
                vipActif,
                vipUntil: vipActif ? mine.vip_until : null,
                turboActif,
                turboUntil: turboActif ? mine.vip_turbo_until : null,
                vipTokens: parseInt(mine.vip_tokens, 10) || 0,
                vipShopPurchases,
                orAujourdhui
            },
            market: {
                coursOr: parseFloat(mkt.cours_or),
                historique: mkt.historique_cours,
                coursCarburant: parseFloat(mkt.cours_carburant) || parseFloat(cfg.coursCarburantInitial) || 1.85,
                historiqueCarburant: Array.isArray(mkt.historique_carburant) ? mkt.historique_carburant : [],
                coursEau: parseFloat(mkt.cours_eau) || parseFloat(cfg.coursEauInitial) || 2.40,
                historiqueEau: Array.isArray(mkt.historique_eau) ? mkt.historique_eau : [],
                tauxPromoteur: parseFloat(mkt.taux_promoteur_actuel) || 0.82,
                historiquePromoteur: Array.isArray(mkt.historique_promoteur) ? mkt.historique_promoteur : [],
                lastMarketTick: mkt.last_market_tick,
                moyenneMarketingSecteur: +moyMkt.toFixed(1),
                leaderMarketingSecteur: +maxMkt.toFixed(1),
                ratioMarketing,
                etudeDebloquee,
                clients
            },
            season: await getEtatSaisonMondiale(pool, cfg),
            logs: logsRes.rows
        });
    } catch (err) {
        console.error('Erreur GET /state :', err);
        res.status(500).json({ error: 'Erreur chargement partie' });
    }
});

// 2. ACTIONS DE GESTION DE LA MINE (AVEC VERROU SQL FOR UPDATE)
router.post('/action', requireAuth, async (req, res) => {
    const { type, payload } = req.body;
    const cfg = getGameConfig();
    const userId = req.session.userId;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query('SELECT * FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mine = mineRes.rows.at(0);
        const username = userRes.rows.at(0).username;

        let argent = parseFloat(mine.argent);
        let mineurs = mine.mineurs;
        let usure = parseFloat(mine.usure);
        let moral = parseFloat(mine.moral);
        let cadence = parseFloat(mine.cadence);
        let marketingPoints = parseFloat(mine.marketing_points);
        const nivJoueur = Math.max(1, parseInt(mine.niveau) || 1);
        const multNiv = 1;
        const prestigePtsActuels = parseInt(mine.prestige_points) || 0;
        let parcelleActive = mine.parcelle_active;
        let parcelles = mine.parcelles;
        let factureAttente = parseFloat(mine.facture_en_attente) || 0;
        let factureEcheanceAt = mine.facture_echeance_at || null;
        let message = '';

        if (type === 'embaucher') {
            if (mineurs >= 10) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Plafond atteint : maximum 10 orpailleurs manuels (passez aux engins industriels !).' });
            }
            const coutEmb = Math.round(cfg.coutMineur * multNiv);
            if (argent < coutEmb) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Trésorerie insuffisante' });
            }
            argent -= coutEmb;
            mineurs += 1;
            message = `Recrutement d'un orpailleur artisanal (${mineurs}/10) (-${coutEmb.toLocaleString()} €).`;
        } else if (type === 'licencier') {
            if (mineurs <= 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Aucun orpailleur à licencier.' });
            }
            mineurs -= 1;
            moral = Math.max(0, moral - 5);
            message = `Licenciement d'un orpailleur artisanal (${mineurs}/10) (-5% moral).`;
        } else if (type === 'secteur_orpailleurs') {
            const id = parseInt(payload);
            const p = parcelles.at(id);
            const estOuverte = p && p.estSondee && (p.estOuverte !== undefined ? p.estOuverte : (id === 0 || id === parcelleActive));
            if (!estOuverte) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Cette concession n’est pas encore sondée ou ouverte.' });
            }
            if (id === parcelleActive) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Les orpailleurs travaillent déjà sur cette concession.' });
            }
            parcelleActive = id;
            message = `Équipe d'orpaillage déplacée sur ${p.nom} (pureté : ${p.pureteReelle} g/t).`;
        } else if (type === 'ameliorer_detecteur') {
            const nivActuel = parseInt(mine.detecteur_niveau) || 0;
            if (nivActuel >= 3) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Vos orpailleurs sont déjà équipés du meilleur détecteur (Niveau 3).' });
            }
            const prochainNiv = nivActuel + 1;
            const nomsDet = ['', 'Détecteur VLF Standard (Niv. 1)', 'Détecteur Multi-Fréquences Pro (Niv. 2)', 'Détecteur Induction Pulsée (Niv. 3)'];
            const coutDet = Math.round((parseFloat(cfg[`coutDetecteur${prochainNiv}`]) || 0) * multNiv);
            const bonusDet = Math.round((parseFloat(cfg[`bonusDetecteur${prochainNiv}Pct`]) || 0) * 100);

            if (argent < coutDet) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Trésorerie insuffisante (${coutDet.toLocaleString()} € requis).` });
            }
            argent -= coutDet;
            await client.query('UPDATE mines SET detecteur_niveau = $1 WHERE user_id = $2', [prochainNiv, userId]);
            message = `📡 Équipe équipée : ${nomsDet.at(prochainNiv)} (+${bonusDet}% rendement) (-${coutDet.toLocaleString()} €).`;
        } else if (type === 'reparer') {
            const coutRev = Math.round(cfg.coutRevision * multNiv);
            if (argent < coutRev) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Trésorerie insuffisante' });
            }
            argent -= coutRev;
            usure = Math.max(0, usure - 25);
            message = `Révision atelier effectuée (-25% usure / -${coutRev.toLocaleString()} €).`;
        } else if (type === 'prime') {
            const coutPr = Math.round(cfg.coutPrime * multNiv);
            if (argent < coutPr) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Trésorerie insuffisante' });
            }
            argent -= coutPr;
            moral = Math.min(100, moral + 15);
            message = `Prime versée aux équipes (+15% moral / -${coutPr.toLocaleString()} €).`;
        } else if (type === 'cadence') {
            const val = parseFloat(payload);
            if (isNaN(val) || val < 0.5 || val > 1.5) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Cadence invalide' });
            }
            cadence = val;
            message = `Cadence du chantier réglée sur ${Math.round(val * 100)}%.`;
        } else if (type === 'marketing') {
            const pack = [1, 5, 10].includes(parseInt(payload, 10)) ? parseInt(payload, 10) : 1;
            const remisePack = pack === 10 ? 0.90 : (pack === 5 ? 0.95 : 1.0);
            const coutMkt = Math.round((parseFloat(cfg.coutUniteMarketing) || 1500) * pack * remisePack * multNiv);
            const gainPts = 10 * pack;
            if (argent < coutMkt) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Trésorerie insuffisante (${coutMkt.toLocaleString()} € requis).` });
            }
            argent -= coutMkt;
            marketingPoints += gainPts;
            const labelPack = pack === 10 ? 'Internationale (x10, -10%)' : (pack === 5 ? 'Nationale (x5, -5%)' : 'Régionale (x1)');
            message = `📢 Campagne Marketing ${labelPack} lancée (+${gainPts} pts notoriété / -${coutMkt.toLocaleString()} €).`;
        } else if (type === 'parcelle') {
            const id = parseInt(payload);
            const p = parcelles.at(id);
            if (!p) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Parcelle invalide' });
            }

            if (!p.estSondee) {
                if (p.enAttenteNouveauFilon && p.nouveauFilonAt && Date.now() < Number(p.nouveauFilonAt)) {
                    const minsAtt = Math.max(1, Math.ceil((Number(p.nouveauFilonAt) - Date.now()) / 60000));
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `⏳ ${p.nom} est en attente d'un nouveau filon (disponible dans ~${Math.floor(minsAtt / 60)}h${String(minsAtt % 60).padStart(2, '0')}).` });
                }
                if (p.enCoursForage && p.forageFinAt && Date.now() < Number(p.forageFinAt)) {
                    const minsRest = Math.max(1, Math.ceil((Number(p.forageFinAt) - Date.now()) / 60000));
                    const hR = Math.floor(minsRest / 60);
                    const mR = minsRest % 60;
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `Forage déjà en cours sur ${p.nom} (fin dans ${hR}h${String(mR).padStart(2, '0')}).` });
                }

                const profondeur = parseInt(p.profondeurMetres) || calculerProfondeurSecteur(id);
                const palierProf = (Math.min(10, nivJoueur) - 1) * (parseFloat(cfg.profondeurParNiveauMetres) || 100);
                const maxPetit = (parseFloat(cfg.profondeurMaxForagePetit) || 20) + palierProf;
                const maxMoyen = (parseFloat(cfg.profondeurMaxForageMoyen) || 40) + palierProf;
                const maxGeant = Math.min(1000, (parseFloat(cfg.profondeurMaxForageGeant) || 60) + palierProf);

                const foreusesSecRes = await client.query(
                    `SELECT nom, gabarit, COALESCE(vitesse_reglee_th, vitesse_max_th, 1) AS vit, COALESCE(vitesse_max_th, 1) AS vmax
                     FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND parcelle_index = $2 AND LOWER(categorie) LIKE '%forage%'
                     UNION ALL
                     SELECT r.nom, c.gabarit, COALESCE(r.vitesse_reglee_th, r.vitesse_max_th, 1) AS vit, COALESCE(r.vitesse_max_th, 1) AS vmax
                     FROM active_rentals r LEFT JOIN equipment_catalog c ON c.id = r.catalog_id
                     WHERE r.renter_id = $1 AND r.statut = 'EN_COURS' AND r.parcelle_index = $2 AND LOWER(r.categorie) LIKE '%forage%'`,
                    [userId, id]
                );

                const foreusesCompatibles = foreusesSecRes.rows.filter(f => {
                    let g = (f.gabarit || '').toLowerCase();
                    if (!g) {
                        const nomL = (f.nom || '').toLowerCase();
                        if (nomL.includes('60m') || nomL.includes('géant') || nomL.includes('geant')) g = 'géant';
                        else if (nomL.includes('40m') || nomL.includes('moyen') || nomL.includes('hydraulique')) g = 'moyen';
                        else g = 'petit';
                    }
                    const cap = g.includes('g') ? maxGeant : (g === 'moyen' ? maxMoyen : maxPetit);
                    return cap >= profondeur;
                });

                const nbForeuses = foreusesCompatibles.length;
                if (nbForeuses === 0) {
                    const gabRequis = profondeur <= maxPetit
                        ? `Petit (jusqu'à ${maxPetit}m)`
                        : profondeur <= maxMoyen
                        ? `Moyen (jusqu'à ${maxMoyen}m)`
                        : `Géant (jusqu'à ${maxGeant}m)`;
                    await client.query('ROLLBACK');
                    return res.status(400).json({
                        error: `Aucune foreuse compatible affectée sur ${p.nom} (${profondeur} m) ! Affectez d'abord au moins 1 foreuse de gabarit ${gabRequis} sur ce secteur.`
                    });
                }

                const totalCond = parseInt(mine.conducteurs) || 0;
                const condParEngin = parseInt(cfg.conducteursRequisParEngin) || 2;
                const foreusesActivesTotalesRes = await client.query(
                    `SELECT COUNT(*) AS cnt FROM (
                        SELECT id FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND parcelle_index >= 0 AND LOWER(categorie) LIKE '%forage%'
                        UNION ALL
                        SELECT id FROM active_rentals WHERE renter_id = $1 AND statut = 'EN_COURS' AND parcelle_index >= 0 AND LOWER(categorie) LIKE '%forage%'
                    ) t`,
                    [userId]
                );
                const nbForeusesChantier = parseInt(foreusesActivesTotalesRes.rows.at(0)?.cnt, 10) || nbForeuses;
                if (totalCond < nbForeusesChantier * condParEngin) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({
                        error: `Conducteurs insuffisants pour piloter ${nbForeusesChantier} foreuse(s) sur chantier (${nbForeusesChantier * condParEngin} requis, vous en avez ${totalCond}).`
                    });
                }

                const bonusRdForage = calculerBonusRecherche(mine.research_levels, cfg);
                const hasGeologue = Array.isArray(mine.cadres) && mine.cadres.includes('GEOLOGUE');
                const coutCarottageDynamique = (parseFloat(cfg.coutCarottage) || 400) * nivJoueur + (profondeur * 15);
                const coutCarottageBase = hasGeologue ? Math.round(coutCarottageDynamique * 0.7) : coutCarottageDynamique;
                const coutCarottageReel = Math.round(coutCarottageBase * bonusRdForage.multForage);
                if (argent < coutCarottageReel) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: 'Trésorerie insuffisante' });
                }

                const estVipAction = Boolean(mine.vip_until && new Date(mine.vip_until).getTime() > Date.now());
                const multVipForage = estVipAction ? Math.max(0.2, 1 - (parseFloat(cfg.vipBonusVitesseForagePct) || 0.20)) : 1;
                const vitesseForageBase = Math.max(0.5, parseFloat(cfg.vitesseForageMetresHeure) || 5);
                const nivRequisSec = profondeur <= maxPetit ? 1 : (profondeur <= maxMoyen ? 2 : 3);
                const puissanceCumulee = foreusesCompatibles.reduce((acc, f) => {
                    let g = (f.gabarit || '').toLowerCase();
                    if (!g) {
                        const nomL = (f.nom || '').toLowerCase();
                        if (nomL.includes('60m') || nomL.includes('géant') || nomL.includes('geant')) g = 'géant';
                        else if (nomL.includes('40m') || nomL.includes('moyen') || nomL.includes('hydraulique')) g = 'moyen';
                        else g = 'petit';
                    }
                    const nivGab = g.includes('g') ? 3 : (g === 'moyen' ? 2 : 1);
                    const multGab = 1 + Math.max(0, nivGab - nivRequisSec) * 0.5;
                    const ratioVit = Math.max(0.2, (parseFloat(f.vit) || 1) / Math.max(1, parseFloat(f.vmax) || 1));
                    return acc + ratioVit * multGab;
                }, 0) || nbForeuses;

                const dureeSoloMs = Math.max(3600000, Math.round((profondeur / vitesseForageBase) * bonusRdForage.multForage * multVipForage * (hasGeologue ? 0.7 : 1) * 3600 * 1000));
                const dureeMs = Math.max(600000, Math.round(dureeSoloMs / puissanceCumulee));
                const dureeHeures = +(dureeMs / 3600000).toFixed(1);

                argent -= coutCarottageReel;
                if (!p.typeMinerai) {
                    const tirageCar = tirerTypeMineraiParcelle(nivJoueur);
                    p.typeMinerai = tirageCar.code;
                    if (tirageCar.multPurete > 1) {
                        p.pureteReelle = +((parseFloat(p.pureteReelle) || 4.0) * tirageCar.multPurete).toFixed(1);
                    }
                }
                p.profondeurMetres = profondeur;
                p.estSondee = false;
                p.enCoursForage = true;
                p.forageNbForeuses = nbForeuses;
                p.foragePuissance = +puissanceCumulee.toFixed(2);
                p.forageBaseSoloMs = dureeSoloMs;
                p.forageTotalMs = dureeMs;
                p.forageFinAt = Date.now() + dureeMs;
                p.estOuverte = false;
                p.estDecapee = false;

                message = `🛢️ Forage lancé sur ${p.nom} (${profondeur} m) avec ${nbForeuses} foreuse(s) : durée estimée ${dureeHeures}h (-${coutCarottageReel} €).`;
            } else if (p.estOuverte === false || (!p.estOuverte && id !== 0 && id !== parcelleActive)) {
                const estVipOuv = Boolean(mine.vip_until && new Date(mine.vip_until).getTime() > Date.now());
                const maxActives = (parseInt(cfg.maxConcessionsActives) || 5) + (estVipOuv ? (parseInt(cfg.vipBonusConcessions, 10) || 2) : 0);
                const nbActives = parcelles.filter((sec, sIdx) => {
                    const ouv = sec.estOuverte !== undefined ? sec.estOuverte : (sIdx === 0 || sIdx === parcelleActive);
                    return ouv && !sec.enCoursRehab && (parseFloat(sec.reserveReelle) || 0) > 0;
                }).length;
                if (nbActives >= maxActives) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({
                        error: `Maximum de ${maxActives} concessions actives simultanées atteint ! Épuisez et réhabilitez une fosse avant d'en ouvrir une nouvelle.`
                    });
                }

                const mktRes = await client.query('SELECT cours_or FROM market_state WHERE id = 1');
                const coursOr = mktRes.rows.length > 0 ? parseFloat(mktRes.rows.at(0).cours_or) : parseFloat(cfg.coursOrInitial);
                const tauxOuverture = parseFloat(cfg.tauxOuvertureFossePct) || 0.12;
                const valeurOrEstimee = (parseFloat(p.reserveReelle) || 0) * (parseFloat(p.pureteReelle) || 0) * coursOr;
                const coutOuverture = Math.round(valeurOrEstimee * tauxOuverture);

                if (argent < coutOuverture) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `Trésorerie insuffisante pour ouvrir la fosse (${coutOuverture.toLocaleString()} € requis = ${Math.round(tauxOuverture * 100)}% de la valeur en or).` });
                }

                argent -= coutOuverture;
                p.estOuverte = true;
                p.estDecapee = false;
                const profFosse = parseInt(p.profondeurMetres) || calculerProfondeurSecteur(id);
                const baseRouteM = Math.max(50, parseFloat(cfg.longueurRouteBaseMetres) || 150);
                const multRouteProf = Math.max(0, parseFloat(cfg.multLongueurRouteParMetreProf) || 5);
                const longueurRoute = (id === 0 && nivJoueur === 1) ? 0 : Math.round(baseRouteM + profFosse * multRouteProf);
                p.estRouteConstruite = longueurRoute <= 0;
                p.routeTotalMetres = longueurRoute;
                p.routeRestanteMetres = longueurRoute;

                const ratioBase = parseFloat(cfg.ratioSterilesDecapage) || 0.15;
                const coeffProf = parseFloat(cfg.coeffSterilesPar100m) || 0.25;
                const ratioSterilesReel = ratioBase + (profFosse / 100) * coeffProf;
                p.sterilesTotal = Math.max(50, Math.round((parseFloat(p.reserveReelle) || 1000) * ratioSterilesReel));
                p.sterilesRestants = p.sterilesTotal;

                message = longueurRoute > 0
                    ? `⛏️ Fosse ouverte sur ${p.nom} (-${coutOuverture.toLocaleString()} €) ! Étape 1 : construire ${longueurRoute.toLocaleString()} m de piste d'accès (Bulldozer + Niveleuse + Compacteur), puis décaper ${p.sterilesTotal.toLocaleString()} t de stériles.`
                    : `⛏️ Fosse ouverte sur ${p.nom} (-${coutOuverture.toLocaleString()} €) ! Décapage requis : ${p.sterilesTotal} t de terres stériles (Bulldozer + Excavatrice + Camion benne).`;
            } else {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `La fosse ${p.nom} est déjà ouverte (affectez vos orpailleurs depuis la page Ma Mine → Fosse & Équipe).` });
            }

        } else if (type === 'refuser_fosse') {
            const id = parseInt(payload);
            const p = parcelles.at(id);
            const estOuverte = p && (p.estOuverte !== undefined ? p.estOuverte : (id === 0 || id === parcelleActive));
            if (!p || !p.estSondee || estOuverte) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Seule une concession sondée et non encore ouverte peut être refusée.' });
            }

            const delaiH = Math.max(1, parseInt(cfg.delaiNouveauFilonHeures) || 24);
            const finAt = Date.now() + delaiH * 3600 * 1000;

            parcelles[id] = {
                ...p,
                estSondee: false,
                enCoursForage: false,
                forageFinAt: null,
                forageTotalMs: null,
                estOuverte: false,
                estDecapee: false,
                enAttenteNouveauFilon: true,
                nouveauFilonAt: finAt,
                estimationPurete: null,
                estimationReserve: null
            };

            message = `❌ Filon de ${p.nom} refusé : une nouvelle zone prospectable apparaîtra dans ${delaiH}h.`;

        } else if (type === 'rehabiliter') {
            const id = parseInt(payload);
            const p = parcelles.at(id);
            if (!p || !p.estSondee || (parseFloat(p.reserveReelle) || 0) > 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Seule une fosse ouverte et totalement épuisée (0 t) peut être réhabilitée.' });
            }

            await client.query(
                `UPDATE active_rentals SET statut = 'TERMINE', parcelle_index = -1 WHERE renter_id = $1 AND statut = 'EN_COURS' AND jours_restants <= 0`,
                [userId]
            );
            // Rapatrier automatiquement au dépôt les engins en panne restés sur cette fosse épuisée
            await client.query(
                `UPDATE player_fleet SET parcelle_index = -1 WHERE owner_id = $1 AND parcelle_index = $2 AND statut IN ('EN_PANNE', 'EN_REPARATION')`,
                [userId, id]
            );

            const fleetSecRes = await client.query(
                `SELECT nom, categorie, statut FROM player_fleet WHERE owner_id = $1 AND parcelle_index = $2
                 UNION ALL
                 SELECT nom, categorie, statut FROM active_rentals WHERE renter_id = $1 AND statut = 'EN_COURS' AND jours_restants > 0 AND parcelle_index = $2`,
                [userId, id]
            );

            let nbDecap = 0, nbExcav = 0, nbTransp = 0;
            const nomsBloquants = [];
            for (const item of fleetSecRes.rows) {
                const cat = (item.categorie || '').toLowerCase();
                const stTag = (item.statut && item.statut !== 'ACTIF') ? ` [${item.statut}]` : '';
                if (cat.includes('forag') || cat.includes('levag') || cat.includes('grue') || cat.includes('niveleus') || cat.includes('compact')) {
                    continue;
                } else if (cat.includes('décap') || cat.includes('decap')) {
                    nbDecap += 1;
                } else if (cat.includes('transport')) {
                    nbTransp += 1;
                } else if (!cat.includes('charg') && !cat.includes('trém') && !cat.includes('trem') &&
                           !cat.includes('convoy') && !cat.includes('traitement') && !cat.includes('lavage')) {
                    nbExcav += 1;
                } else {
                    nomsBloquants.push(`${item.nom || item.categorie}${stTag} (${p.nom})`);
                }
            }

            if (nomsBloquants.length > 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Rapatriez d'abord ces engins bloquants sur ${p.nom} : ${nomsBloquants.join(', ')}.` });
            }
            if (nbDecap < 1 || nbExcav < 1 || nbTransp < 1) {
                await client.query('ROLLBACK');
                return res.status(400).json({
                    error: `Équipe de réhabilitation incomplète sur ${p.nom} : il faut au moins 1 Bulldozer (Décapage), 1 Excavatrice et 1 Camion benne affectés sur ce secteur !`
                });
            }
            if (p.enCoursRehab) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `La réhabilitation de ${p.nom} est déjà en cours !` });
            }

            const prof = parseInt(p.profondeurMetres) || calculerProfondeurSecteur(id);
            const hasRse = Array.isArray(mine.cadres) && mine.cadres.includes('RSE');
            const coutBrut = Math.round(((parseFloat(cfg.coutRehabilitationBase) || 3500) + prof * (parseFloat(cfg.coutRehabilitationParMetre) || 150)) * multNiv);
            const coutRehab = hasRse ? Math.round(coutBrut * 0.75) : coutBrut;

            if (argent < coutRehab) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Trésorerie insuffisante pour réhabiliter ${p.nom} (${coutRehab.toLocaleString()} € requis).` });
            }

            const tonnesParMetre = parseFloat(cfg.tonnesRemblaiParMetre) || 15;
            const remblaiTotal = Math.max(100, Math.round(prof * tonnesParMetre));

            const debitsRehabRes = await client.query(
                `SELECT categorie, COALESCE(vitesse_reglee_th, 0) AS vit FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND parcelle_index = $2
                 UNION ALL
                 SELECT categorie, COALESCE(vitesse_reglee_th, 0) AS vit FROM active_rentals WHERE renter_id = $1 AND statut = 'EN_COURS' AND jours_restants > 0 AND parcelle_index = $2`,
                [userId, id]
            );
            let dDecR = 0, dExcR = 0, dTraR = 0;
            for (const er of debitsRehabRes.rows) {
                const c = (er.categorie || '').toLowerCase();
                const v = parseFloat(er.vit) || 0;
                if (c.includes('décap') || c.includes('decap')) dDecR += v;
                else if (c.includes('transport')) dTraR += v;
                else if (!c.includes('forag') && !c.includes('levag') && !c.includes('grue')) dExcR += v;
            }
            const totOuvR = (parseInt(mine.conducteurs, 10) || 0) + (parseInt(mine.mecaniciens, 10) || 0);
            const chefsReqR = totOuvR > 0 ? Math.ceil(totOuvR / (parseInt(cfg.ouvriersParChef, 10) || 8)) : 0;
            const multChefR = (parseInt(mine.chefs_equipe, 10) || 0) < chefsReqR ? (1 - (parseFloat(cfg.malusManqueChefPct) || 0.20)) : 1.0;
            const debitTrioR = Math.max(1, Math.min(dDecR, dExcR, dTraR) * multChefR);
            const dureeRehabMs = Math.max(60000, Math.round((remblaiTotal / debitTrioR) * 3600 * 1000));

            argent -= coutRehab;
            parcelles[id] = {
                ...p,
                estOuverte: false,
                enCoursRehab: true,
                remblaiTotal,
                remblaiRestant: remblaiTotal,
                rehabTotalMs: dureeRehabMs,
                rehabFinAt: new Date(Date.now() + dureeRehabMs).toISOString()
            };

            message = `🌱 Chantier de réhabilitation lancé sur ${p.nom} (${remblaiTotal.toLocaleString()} t de remblai à niveler, -${coutRehab.toLocaleString()} €).`;

        } else if (type === 'payer_facture') {

            if (factureAttente <= 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Aucune facture en attente de paiement.' });
            }
            if (argent < factureAttente) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Trésorerie insuffisante pour régler la facture.' });
            }
            argent -= factureAttente;
            message = `🧾 Facture hebdomadaire réglée à temps (-${Math.round(factureAttente).toLocaleString()} €).`;
            factureAttente = 0;
            factureEcheanceAt = null;
        } else if (type === 'changer_niveau') {
            const coeffPalier = Math.pow(parseFloat(cfg.multiplicateurSeuilNiveau) || 2.5, nivJoueur - 1);
            const seuilRequis = Math.round((parseFloat(cfg.seuilPrestigePatrimoine) || 10000000) * coeffPalier);
            if (argent < seuilRequis) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Trésorerie insuffisante pour passer au Niveau ${nivJoueur + 1} (${seuilRequis.toLocaleString()} € requis).` });
            }

            const ratioSurplus = Math.max(0, (argent - seuilRequis) / seuilRequis);
            const gainPrestige = 100 + Math.floor(ratioSurplus * 50);
            const nouveauxPrestigePts = prestigePtsActuels + gainPrestige;
            const nouveauNiv = nivJoueur + 1;
            const nivGeo = Math.min(10, nouveauNiv);
            const rangEntreprise = nouveauNiv > 10 ? (nouveauNiv - 10) : 0;

            const chantiersEnCours = (parcelles || []).filter(p => p.enCoursForage || p.enCoursRehab);
            if (chantiersEnCours.length > 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({
                    error: `Terminez vos ${chantiersEnCours.length} chantier(s) de forage ou de réhabilitation en cours avant de changer de niveau.`
                });
            }

            const parcellesLouees = (parcelles || []).filter(p => p.isLeased);
            if (parcellesLouees.length > 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({
                    error: `Attendez la fin de vos baux de parcelles en cours (${parcellesLouees.length}) avant de changer de niveau.`
                });
            }

            const malusParParcelle = Math.max(0, parseInt(cfg.malusNotorieteParcelleNonRehab, 10) || 15);
            const nbNonRehab = (parcelles || []).filter(p => p.estOuverte || p.estSondee).length;
            const malusNotoriete = nbNonRehab * malusParParcelle;

            const multResCfg = Math.max(1, parseFloat(cfg.multReserveParNiveau) || 2.5);
            const multRes = Math.pow(multResCfg, nouveauNiv - 1);

            const multEngCfg = Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 2.0);
            const ratioUpgradeFlotte = multEngCfg;

            // Remise à neuf géologique des 12 parcelles vierges approfondies (+100 m jusqu'à 1 000 m) avec réserves élargies
            const parcellesApprofondies = (parcelles || []).map((p, idx) => {
                const profActuelle = parseInt(p.profondeurMetres) || calculerProfondeurSecteur(idx);
                const profCible = Math.min(1000, profActuelle + (nivGeo <= 10 ? 100 : 0));
                const tirageNiv = tirerTypeMineraiParcelle(nouveauNiv);
                return {
                    id: idx,
                    nom: p.nom || `Secteur ${String.fromCharCode(65 + idx)}`,
                    profondeurMetres: profCible,
                    typeMinerai: tirageNiv.code,
                    reserveReelle: Math.round((Math.floor(Math.random() * 2500) + 900) * multRes),
                    pureteReelle: +((Math.random() * 7.5 + 2.5) * tirageNiv.multPurete).toFixed(1),
                    estSondee: false,
                    enCoursForage: false,
                    forageFinAt: null,
                    forageTotalMs: null,
                    estOuverte: false,
                    estRouteConstruite: false,
                    routeTotalMetres: 0,
                    routeRestanteMetres: 0,
                    estDecapee: false,
                    sterilesTotal: 0,
                    sterilesRestants: 0,
                    estimationPurete: null,
                    estimationReserve: null
                };
            });

            if (ratioUpgradeFlotte > 1.0001) {
                await client.query(
                    `UPDATE player_fleet
                     SET prod_tonnes = ROUND((prod_tonnes * $1)::numeric, 1),
                         vitesse_min_th = GREATEST(1, ROUND((vitesse_min_th * $1)::numeric)),
                         vitesse_max_th = GREATEST(2, ROUND((vitesse_max_th * $1)::numeric)),
                         vitesse_reglee_th = GREATEST(1, ROUND((vitesse_reglee_th * $1)::numeric))
                     WHERE owner_id = $2 AND statut IN ('ACTIF', 'INACTIF', 'EN_PANNE', 'EN_REPARATION')`,
                    [ratioUpgradeFlotte, userId]
                );
            }

            await client.query(
                `UPDATE player_fleet SET parcelle_index = -1 WHERE owner_id = $1 AND parcelle_index >= 0`,
                [userId]
            );
            await client.query(
                `UPDATE active_rentals SET parcelle_index = -1 WHERE renter_id = $1 AND parcelle_index >= 0`,
                [userId]
            );

            await client.query(
                `UPDATE mines SET niveau = $1, prestige_points = $2, parcelles = $3, parcelle_active = 0,
                 marketing_points = GREATEST(1, marketing_points - $4), updated_at = NOW()
                 WHERE user_id = $5`,
                [nouveauNiv, nouveauxPrestigePts, JSON.stringify(parcellesApprofondies), malusNotoriete, userId]
            );

            const libellePalier = rangEntreprise > 0
                ? `Niveau 10 (1 000 m) — Rang Entreprise ${rangEntreprise}`
                : `Niveau Géologique ${nouveauNiv}/10 (fosses jusqu'à ${Math.min(1000, nouveauNiv * 100)} m)`;

            await client.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                [userId, username, `🏆 EXPANSION : ${libellePalier} ! +${gainPrestige} pts Prestige (Total : ${nouveauxPrestigePts} pts) — Flotte et personnel conservés.`]
            );

            await client.query('COMMIT');
            return res.json({ success: true, message: `🏆 Félicitations ! Passage au ${libellePalier} (+${gainPrestige} pts Prestige) !` });
        } else {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Action inconnue' });
        }

        await client.query(
            `UPDATE mines SET argent = $1, mineurs = $2, usure = $3, moral = $4,
             cadence = $5, marketing_points = $6, parcelle_active = $7, parcelles = $8,
             facture_en_attente = $9, facture_echeance_at = $10, updated_at = NOW()
             WHERE user_id = $11`,
            [argent, mineurs, usure, moral, cadence, marketingPoints, parcelleActive, JSON.stringify(parcelles), factureAttente, factureEcheanceAt, userId]
        );

        await client.query(
            'INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, $3, $4)',
            [userId, username, type === 'payer_facture' ? 'FINANCE' : (type === 'marketing' ? 'MARKETING' : 'MINE'), message]
        );

        await client.query('COMMIT');
        res.json({ success: true, message });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /action :', err);
        res.status(500).json({ error: 'Erreur serveur action' });
    } finally {
        client.release();
    }
});


// 3. NÉGOCIATION & VENTE À UN CLIENT DU MARCHÉ
router.post('/sell-client', requireAuth, async (req, res) => {
    const { clientId, quantiteGrammes, margeDemandee } = req.body;
    const cfg = getGameConfig();
    const userId = req.session.userId;

    const margeMax = parseFloat(cfg.margeNegociationMax) || 0.15;
    const remiseMaxPlancher = Math.max(0, Math.min(0.95, parseFloat(cfg.remiseMaxVenteOrPct) || 0.30));
    const margeMinAutorisee = -Math.min(margeMax, remiseMaxPlancher);
    const marge = Math.max(margeMinAutorisee, Math.min(margeMax, parseFloat(margeDemandee) || 0));
    const qte = Math.floor(parseFloat(quantiteGrammes) || 0);

    if (qte <= 0) return res.status(400).json({ error: 'Quantité invalide (minimum 1 g).' });

    await synchroniserHorlogeServeur();

    const clientDb = await pool.connect();
    try {
        await clientDb.query('BEGIN');

        const mineRes = await clientDb.query('SELECT * FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await clientDb.query('SELECT username FROM users WHERE id = $1', [userId]);
        const achRes = await clientDb.query('SELECT * FROM market_clients WHERE id = $1 FOR UPDATE', [clientId]);

        if (achRes.rows.length === 0) {
            await clientDb.query('ROLLBACK');
            return res.status(404).json({ error: 'Ce client n’est plus disponible sur le marché.' });
        }

        const mine = mineRes.rows.at(0);
        const acheteur = achRes.rows.at(0);
        const username = userRes.rows.at(0).username;
        const stockOr = parseFloat(mine.stock_or) || 0;
        const nivVendeurSell = Math.min(10, Math.max(1, parseInt(mine.niveau, 10) || 1));
        const multDemandeVendeur = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 2.0), nivVendeurSell - 1);
        const demande = Math.round((parseFloat(acheteur.demande_grammes) || 0) * multDemandeVendeur);

        if (qte > stockOr) {
            await clientDb.query('ROLLBACK');
            return res.status(400).json({ error: 'Stock d’or insuffisant dans votre coffre.' });
        }
        if (qte > demande) {
            await clientDb.query('ROLLBACK');
            return res.status(400).json({ error: `Ce client ne demande que ${demande} g maximum.` });
        }

        const dejaOffertRes = await clientDb.query(
            `SELECT COALESCE(SUM(quantite_grammes), 0) AS total FROM market_sell_orders WHERE user_id = $1 AND client_id = $2 AND statut = 'EN_ATTENTE'`,
            [userId, clientId]
        );
        const dejaOffert = parseFloat(dejaOffertRes.rows.at(0).total) || 0;
        if ((dejaOffert + qte) > demande) {
            await clientDb.query('ROLLBACK');
            return res.status(400).json({ error: `Vous avez déjà ${dejaOffert} g en attente pour ce client (limite max : ${demande} g).` });
        }

        const prixUnitaire = +(parseFloat(acheteur.prix_base_gramme) * (1 + marge)).toFixed(2);
        const newStock = +(stockOr - qte).toFixed(1);

        await clientDb.query('UPDATE mines SET stock_or = $1 WHERE user_id = $2', [newStock, userId]);
        await clientDb.query(
            `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, prix_unitaire, marge_demandee, statut)
             VALUES ($1, $2, $3, $4, $5, $6, 'EN_ATTENTE')`,
            [userId, clientId, acheteur.nom, qte, prixUnitaire, marge]
        );

        const expDate = acheteur.expires_at ? new Date(acheteur.expires_at) : null;
        let infoClotureStr = 'lors de la prochaine clôture';
        if (expDate && !isNaN(expDate.getTime())) {
            const heureParis = expDate.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
            const diffMin = Math.max(1, Math.ceil((expDate.getTime() - Date.now()) / 60000));
            const hRest = Math.floor(diffMin / 60);
            const mRest = diffMin % 60;
            const dansStr = hRest > 0 ? `${hRest}h${String(mRest).padStart(2, '0')}` : `${mRest} min`;
            infoClotureStr = `à ${heureParis} (dans ${dansStr})`;
        }

        const detailLog = `📋 Offre de vente déposée pour ${acheteur.nom} : ${qte}g à ${prixUnitaire} €/g (${marge >= 0 ? '+' : ''}${Math.round(marge * 100)}%) — vente prévue ${infoClotureStr}.`;
        await clientDb.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
            [userId, username, detailLog]
        );

        await clientDb.query('COMMIT');
        res.json({ success: true, message: detailLog });

    } catch (err) {
        await clientDb.query('ROLLBACK');
        console.error('Erreur POST /sell-client :', err);
        res.status(500).json({ error: 'Erreur lors du dépôt de l’offre : ' + err.message });
    } finally {
        clientDb.release();
    }
});

router.post('/cancel-order', requireAuth, async (req, res) => {
    const { orderId } = req.body;
    const userId = req.session.userId;

    const clientDb = await pool.connect();
    try {
        await clientDb.query('BEGIN');
        await clientDb.query('SELECT user_id FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await clientDb.query('SELECT username FROM users WHERE id = $1', [userId]);
        const ordRes = await clientDb.query(
            `SELECT * FROM market_sell_orders WHERE id = $1 AND user_id = $2 AND statut = 'EN_ATTENTE' FOR UPDATE`,
            [orderId, userId]
        );

        if (ordRes.rows.length === 0) {
            await clientDb.query('ROLLBACK');
            return res.status(404).json({ error: 'Offre introuvable ou déjà traitée.' });
        }

        const ord = ordRes.rows.at(0);
        const qte = parseFloat(ord.quantite_grammes) || 0;

        await clientDb.query('UPDATE mines SET stock_or = stock_or + $1 WHERE user_id = $2', [qte, userId]);
        await clientDb.query(`DELETE FROM market_sell_orders WHERE id = $1`, [orderId]);

        const msg = `↩️ Offre de vente annulée (${qte}g pour ${ord.client_nom}) : or restitué dans votre coffre.`;
        await clientDb.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
            [userId, userRes.rows.at(0).username, msg]
        );

        await clientDb.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await clientDb.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur lors de l’annulation de l’offre' });
    } finally {
        clientDb.release();
    }
});


// 4. RÉSOUDRE UN ÉVÉNEMENT QUOTIDIEN EN ATTENTE
router.post('/event-choice', requireAuth, async (req, res) => {
    const { choiceId } = req.body;
    const userId = req.session.userId;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query('SELECT * FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mine = mineRes.rows.at(0);
        const ev = mine.pending_event;

        if (!ev) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Aucun événement en attente' });
        }
        const choix = ev.choix.find(c => c.id === choiceId) || ev.choix.at(0);
        const coutEvent = parseFloat(choix.effet.argent) || 0;
        if (coutEvent < 0 && parseFloat(mine.argent) < Math.abs(coutEvent)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante (${Math.abs(coutEvent).toLocaleString()} € requis pour cette option).` });
        }

        const argent = parseFloat(mine.argent) + coutEvent;
        const moral = Math.max(0, Math.min(100, parseFloat(mine.moral) + (choix.effet.moral || 0)));
        const deltaUsure = parseFloat(choix.effet.usure) || 0;
        const usure = Math.max(0, Math.min(100, parseFloat(mine.usure) + deltaUsure));
        const stockOr = parseFloat(mine.stock_or) + (choix.effet.bonusOr || 0);

        if (deltaUsure !== 0) {
            await client.query(
                `UPDATE player_fleet SET usure_actuelle = GREATEST(0, LEAST(99, usure_actuelle + $1)) WHERE owner_id = $2 AND statut = 'ACTIF'`,
                [deltaUsure, userId]
            );
        }

        await client.query(
            `UPDATE mines SET argent = $1, moral = $2, usure = $3, stock_or = $4, pending_event = NULL WHERE user_id = $5`,
            [argent, moral, usure, stockOr, userId]
        );

        await client.query(
            'INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, $3, $4)',
            [userId, userRes.rows.at(0).username, 'MINE', `Événement [${ev.titre}] -> ${choix.texte}`]
        );

        await client.query('COMMIT');
        res.json({ success: true });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur résolution événement' });
    } finally {
        client.release();
    }
});


router.get('/ranking', requireAuth, async (req, res) => {
    try {
        const mktRes = await pool.query('SELECT cours_or FROM market_state WHERE id = 1');
        const coursActuel = mktRes.rows.length > 0 ? parseFloat(mktRes.rows.at(0).cours_or) : 60;

        const resRank = await pool.query(`
            SELECT u.id, u.username, m.jour, m.argent, m.stock_or,
                   ROUND((
                       m.argent
                       + (m.stock_or * $1)
                       + COALESCE((
                           SELECT SUM(COALESCE(c.prix_neuf, 5000) * GREATEST(0, 1 - (COALESCE(f.usure_actuelle, 0) / 100.0)))
                           FROM player_fleet f
                           LEFT JOIN equipment_catalog c ON c.id = f.catalog_id
                           WHERE f.owner_id = u.id
                       ), 0)
                   )::numeric, 2) AS patrimoine,
                   (SELECT COUNT(*) FROM player_fleet f WHERE f.owner_id = u.id) AS foreuses,
                   m.marketing_points,
                   COALESCE(m.niveau, 1) AS niveau,
                   COALESCE(m.prestige_points, 0) AS prestige_points,
                   (m.vip_until IS NOT NULL AND m.vip_until > NOW()) AS vip_actif,
                   (u.last_active_at IS NOT NULL AND u.last_active_at > NOW() - INTERVAL '3 minutes') AS is_online,
                   c.tag AS consortium_tag,
                   COALESCE(m.mineurs, 0) + COALESCE(m.conducteurs, 0) + COALESCE(m.mecaniciens, 0) + COALESCE(m.chefs_equipe, 0) + COALESCE(jsonb_array_length(m.cadres), 0) AS total_effectifs,
                   m.parcelles,
                   m.parcelle_active,
                   m.research_levels
            FROM mines m
            JOIN users u ON u.id = m.user_id
            LEFT JOIN consortium_members cm ON cm.user_id = u.id
            LEFT JOIN consortiums c ON c.id = cm.consortium_id
            WHERE u.is_banned = FALSE
            ORDER BY COALESCE(m.niveau, 1) DESC, COALESCE(m.prestige_points, 0) DESC, (m.argent + m.stock_or * $1) DESC
            LIMIT 200
        `, [coursActuel]);

        const rows = resRank.rows.map(r => {
            const parcs = Array.isArray(r.parcelles) ? r.parcelles : [];
            const fossesOuvertes = parcs.filter((p, idx) =>
                !p.enCoursRehab && (p.estOuverte !== undefined ? p.estOuverte : (idx === 0 || idx === r.parcelle_active)) && (parseFloat(p.reserveReelle) || 0) > 0
            ).length;
            const profMax = parcs.reduce((mx, p) => p.estSondee ? Math.max(mx, parseInt(p.profondeurMetres, 10) || 0) : mx, 0);
            const rdObj = (r.research_levels && typeof r.research_levels === 'object') ? r.research_levels : {};
            const totalRd = Object.values(rdObj).reduce((acc, v) => acc + (parseInt(v, 10) || 0), 0);

            return {
                username: r.username,
                jour: parseInt(r.jour, 10) || 1,
                argent: parseFloat(r.argent) || 0,
                stock_or: parseFloat(r.stock_or) || 0,
                patrimoine: parseFloat(r.patrimoine) || 0,
                foreuses: parseInt(r.foreuses, 10) || 0,
                marketing_points: parseFloat(r.marketing_points) || 10,
                niveau: parseInt(r.niveau, 10) || 1,
                prestige_points: parseInt(r.prestige_points, 10) || 0,
                vip_actif: Boolean(r.vip_actif),
                is_online: Boolean(r.is_online),
                consortium_tag: r.consortium_tag || null,
                total_effectifs: parseInt(r.total_effectifs, 10) || 0,
                fosses_ouvertes: fossesOuvertes,
                profondeur_max: profMax,
                total_rd: totalRd
            };
        });

        res.json(rows);
    } catch (err) {
        console.error('Erreur GET /ranking :', err);
        res.status(500).json({ error: 'Erreur classement' });
    }
});

// 6. VALIDATION D'UNE ÉTAPE DES MISSIONS DE CARRIÈRE (1 À 12) & VERSEMENT DE LA RÉCOMPENSE
router.post('/claim-tutorial', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const cfg = getGameConfig();
    const primeBase = parseFloat(cfg.recompenseTutorielEtape) || 2500;
    const bonusPrestigeBase = parseInt(cfg.bonusPrestigeMissionCarriere, 10) || 25;
    const bonusJetonsBase = parseInt(cfg.bonusJetonsMissionBase, 10) || 5;
    const bonusJetonsFin = parseInt(cfg.bonusJetonsMissionFinale, 10) || 50;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query('SELECT * FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mine = mineRes.rows.at(0);
        const step = parseInt(mine.tutorial_step) || 1;

        if (step > 13) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous avez déjà terminé les 13 Missions de Carrière !' });
        }

        let conditionRemplie = false;
        let nomMission = '';

        if (step === 1) {
            const nbSondees = (mine.parcelles || []).filter(p => p.estSondee).length;
            conditionRemplie = nbSondees >= 2;
            nomMission = 'Prospection géologique (2 secteurs sondés)';
        } else if (step === 2) {
            conditionRemplie = parseInt(mine.mineurs) >= 6;
            nomMission = 'Recrutement d’équipe (6 mineurs actifs)';
        } else if (step === 3) {
            const fleetRes = await client.query('SELECT COUNT(*) FROM player_fleet WHERE owner_id = $1', [userId]);
            conditionRemplie = parseInt(fleetRes.rows.at(0).count) >= 2;
            nomMission = 'Équipement lourd (2 engins dans la flotte)';
        } else if (step === 4) {
            const nbRoutes = (mine.parcelles || []).filter((p, idx) =>
                (idx > 0 || nivJoueur > 1) && p.estSondee && p.estOuverte && p.estRouteConstruite === true
            ).length;
            conditionRemplie = nbRoutes >= 1 || nivJoueur > 1;
            nomMission = 'Construction de Piste d’Accès (1 piste construite sur une nouvelle concession)';
        } else if (step === 5) {
            const nbPermis = (mine.parcelles || []).filter((p, idx) =>
                idx > 0 && ['EN_INSTRUCTION', 'ACCORDE'].includes(p.permisEauStatut)
            ).length;
            conditionRemplie = nbPermis >= 1;
            nomMission = 'Conformité Hydraulique (1 demande ou permis d’utilisation des eaux)';
        } else if (step === 6) {
            conditionRemplie = parseFloat(mine.marketing_points) >= 20;
            nomMission = 'Notoriété commerciale (20 pts de notoriété)';
        } else if (step === 7) {
            const venteRes = await client.query(`SELECT COUNT(*) FROM player_logs WHERE user_id = $1 AND category = 'FINANCE' AND (details LIKE '💰 Vente%' OR details LIKE '📋 Offre de vente déposée%')`, [userId]);
            conditionRemplie = parseInt(venteRes.rows.at(0).count) >= 1;
            nomMission = 'Première offre de vente d’or sur le marché';
        } else if (step === 8) {
            const fleetActRes = await client.query(`SELECT COUNT(*) FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND parcelle_index >= 0`, [userId]);
            conditionRemplie = parseInt(fleetActRes.rows.at(0).count) >= 7;
            nomMission = 'Chaîne industrielle complète (7 engins actifs sur chantier)';
        } else if (step === 9) {
            const cadres = Array.isArray(mine.cadres) ? mine.cadres : [];
            const rdObj = (mine.research_levels && typeof mine.research_levels === 'object') ? mine.research_levels : {};
            const totalRd = Object.values(rdObj).reduce((acc, v) => acc + (parseInt(v, 10) || 0), 0);
            conditionRemplie = cadres.length >= 2 && totalRd >= 1;
            nomMission = 'État-Major & Innovation (2 Cadres + 1 niveau R&D)';
        } else if (step === 10) {
            const bauxRes = await client.query(`SELECT COUNT(*) AS cnt FROM parcel_leases WHERE owner_id = $1 OR renter_id = $1`, [userId]);
            const nbOuvertes = (mine.parcelles || []).filter((p, idx) =>
                !p.enCoursRehab && (p.estOuverte !== undefined ? p.estOuverte : (idx === 0 || idx === mine.parcelle_active)) && (parseFloat(p.reserveReelle) || 0) > 0
            ).length;
            conditionRemplie = (parseInt(bauxRes.rows.at(0).cnt, 10) || 0) >= 1 || nbOuvertes >= 3;
            nomMission = 'Concessions & Baux (1 bail de parcelle ou 3 concessions ouvertes)';
        } else if (step === 11) {
            const conRes = await client.query('SELECT contribution_euros FROM consortium_members WHERE user_id = $1', [userId]);
            conditionRemplie = conRes.rows.length > 0 && (parseFloat(conRes.rows.at(0).contribution_euros) || 0) >= 50000;
            nomMission = 'Alliance & Coopération (Membre d’un Consortium avec 50 000 € de contribution)';
        } else if (step === 12) {
            const subRes = await client.query(`SELECT COUNT(*) AS cnt FROM holding_subsidiaries WHERE owner_id = $1 AND actif = TRUE`, [userId]);
            const shRes = await client.query(`SELECT COALESCE(SUM(actions_detenues), 0) AS act FROM holding_shares WHERE user_id = $1`, [userId]);
            conditionRemplie = (parseInt(subRes.rows.at(0).cnt, 10) || 0) >= 1 || (parseInt(shRes.rows.at(0).act, 10) || 0) >= 10;
            nomMission = 'Empire & Bourse (1 Filiale minière fondée ou 10 actions détenues en Bourse)';
        } else if (step === 13) {
            const holdRes = await client.query(`SELECT COUNT(*) AS cnt FROM holdings WHERE founder_id = $1`, [userId]);
            const vipRes = await client.query(`SELECT COUNT(*) AS cnt FROM vip_transactions WHERE user_id = $1 AND jetons_delta < 0`, [userId]);
            conditionRemplie = (parseInt(holdRes.rows.at(0).cnt, 10) || 0) >= 1 || ((parseFloat(mine.argent) || 0) >= 500000 && (parseInt(mine.prestige_points, 10) || 0) >= 200 && (parseInt(vipRes.rows.at(0).cnt, 10) || 0) >= 1);
            nomMission = 'Magnat de l’Or (Maison-Mère fondée ou 500 000 € + 200 pts Prestige + 1 achat VIP)';
        }

        if (!conditionRemplie) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Objectif de la mission non encore atteint !' });
        }

        const multiplicateurs = new Array(1, 1, 1.5, 1.5, 1.5, 2, 2.5, 5, 8, 12, 20, 30, 50);
        const multJetons = new Array(1, 1, 2, 2, 2, 2, 3, 4, 5, 6, 7, 9);
        const gain = Math.round(primeBase * (multiplicateurs.at(step - 1) || 1));
        const gainPrestige = step >= 8 ? bonusPrestigeBase * (step - 7) : 0;
        const gainJetons = step === 13 ? bonusJetonsFin : Math.round(bonusJetonsBase * (multJetons.at(step - 1) || 1));

        await client.query(
            `UPDATE mines
             SET argent = argent + $1,
                 prestige_points = COALESCE(prestige_points, 0) + $2,
                 vip_tokens = COALESCE(vip_tokens, 0) + $3,
                 tutorial_step = $4
             WHERE user_id = $5`,
            [gain, gainPrestige, gainJetons, step + 1, userId]
        );

        const extras = [
            gainPrestige > 0 ? `+${gainPrestige} pts Prestige` : '',
            gainJetons > 0 ? `+${gainJetons} 🪙 Jetons VIP` : ''
        ].filter(Boolean).join(' • ');

        const msg = `🎓 Mission Carrière ${step}/13 validée (${nomMission}) : +${gain.toLocaleString()} €${extras ? ` (${extras})` : ''} !`;
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'TUTORIEL', $3)`,
            [userId, userRes.rows.at(0).username, msg]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur claim-tutorial :', err);
        res.status(500).json({ error: 'Erreur lors de la validation de la mission' });
    } finally {
        client.release();
    }
});

// 6B. VALIDATION D'UN CONTRAT QUOTIDIEN DU JOUR (1 À 3)
router.post('/claim-daily', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const missionId = parseInt(req.body.missionId, 10);
    if (![1, 2, 3, 4].includes(missionId)) return res.status(400).json({ error: 'Contrat quotidien invalide.' });

    const cfg = getGameConfig();
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query('SELECT * FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mine = mineRes.rows.at(0);
        const nivActuel = Math.max(1, parseInt(mine.niveau, 10) || 1);
        const jourActuel = parseInt(mine.jour, 10) || 1;

        const prefixeJour = `J${jourActuel}:`;
        const rawClaimed = String(mine.daily_missions_claimed || '');
        const claimedIds = rawClaimed.startsWith(prefixeJour)
            ? rawClaimed.slice(prefixeJour.length).split(',').filter(Boolean).map(n => parseInt(n, 10))
            : [];

        if (claimedIds.includes(missionId)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Ce contrat quotidien a déjà été encaissé aujourd’hui !' });
        }

        let pret = false;
        let labelContrat = '';
        const primeBase = Math.round((parseFloat(cfg.recompenseContratQuotidienBase) || 4500) * nivActuel);
        let gainEuros = primeBase;

        if (missionId === 1) {
            const lastRapportRes = await client.query(`
                SELECT details FROM player_logs
                WHERE user_id = $1 AND category = 'MINE' AND details LIKE '📊 Rapport du Jour %'
                ORDER BY created_at DESC LIMIT 1
            `, [userId]);
            const ordresAujRes = await client.query(`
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
            pret = orAuj >= cibleOr;
            labelContrat = `Quota d'Extraction (${cibleOr} g)`;
        } else if (missionId === 2) {
            const ordRes = await client.query(
                `SELECT COUNT(*) AS cnt FROM market_sell_orders WHERE user_id = $1 AND statut IN ('EN_ATTENTE', 'VENDU', 'PARTIEL')`,
                [userId]
            );
            pret = (parseInt(ordRes.rows.at(0).cnt, 10) || 0) >= 1;
            gainEuros = Math.round(primeBase * 0.9);
            labelContrat = 'Trésorerie & Négociation';
        } else if (missionId === 3) {
            pret = (parseFloat(mine.usure) || 0) <= 35 && (parseFloat(mine.moral) || 0) >= 80;
            gainEuros = Math.round(primeBase * 1.1);
            labelContrat = 'Maintenance & Moral d’Équipe';
        } else if (missionId === 4) {
            const vCheckRes = await client.query(
                `SELECT COUNT(*) AS cnt FROM player_votes WHERE user_id = $1 AND site_source = 'JEUX_ALTERNATIFS' AND vote_date = (NOW() AT TIME ZONE 'Europe/Paris')::date`,
                [userId]
            );
            pret = (parseInt(vCheckRes.rows.at(0)?.cnt, 10) || 0) >= 1;
            gainEuros = Math.round(primeBase * 0.8);
            labelContrat = 'Soutien & Vote Jeux-Alternatifs';
        }

        if (!pret) {

            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Objectif du contrat quotidien non encore atteint !' });
        }

        const nouveauxClaimed = [...claimedIds, missionId];
        const nouvelleValeurClaimed = `${prefixeJour}${nouveauxClaimed.join(',')}`;
        const gainPrestige = parseInt(cfg.bonusPrestigeContratQuotidien, 10) || 5;

        await client.query(
            `UPDATE mines SET argent = argent + $1, prestige_points = COALESCE(prestige_points, 0) + $2, daily_missions_claimed = $3 WHERE user_id = $4`,
            [gainEuros, gainPrestige, nouvelleValeurClaimed, userId]
        );

        const msg = `📋 Contrat Quotidien J${jourActuel} validé (${labelContrat}) : +${gainEuros.toLocaleString()} € & +${gainPrestige} pts Prestige !`;
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'TUTORIEL', $3)`,
            [userId, userRes.rows.at(0).username, msg]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /claim-daily :', err);
        res.status(500).json({ error: 'Erreur validation contrat quotidien' });
    } finally {
        client.release();
    }
});

// 7. HISTORIQUE DES VENTES PAR CATÉGORIE (CLIENTS / PDG / PROMOTEUR, PAGINÉ PAR 30)
router.get('/sales-logs', requireAuth, async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const type = (req.query.type || 'CLIENTS').toUpperCase();
        const limit = 30;
        const offset = (page - 1) * limit;

        let filtreSql = `AND client_nom NOT LIKE '%Promoteur Express%' AND client_nom NOT LIKE '%PDG%' AND client_nom NOT LIKE '🏷️%' AND client_nom NOT LIKE '🔨%' AND client_nom NOT LIKE '🤝%'`;
        if (type === 'PROMOTEUR') {
            filtreSql = `AND client_nom LIKE '%Promoteur Express%'`;
        } else if (type === 'PDG') {
            filtreSql = `AND (client_nom LIKE '%PDG%' OR client_nom LIKE '🏷️%' OR client_nom LIKE '🔨%' OR client_nom LIKE '🤝%')`;
        }

        const countRes = await pool.query(
            `SELECT COUNT(*) AS total FROM market_sell_orders WHERE user_id = $1 ${filtreSql}`,
            [req.session.userId]
        );
        const total = parseInt(countRes.rows.at(0).total, 10) || 0;
        const totalPages = Math.max(1, Math.ceil(total / limit));

        const resOrders = await pool.query(`
            SELECT id, client_nom, quantite_grammes, quantite_vendue, prix_unitaire,
                   marge_demandee, montant_net, statut, COALESCE(motif_resolution, '') AS motif_resolution,
                   created_at, resolved_at
            FROM market_sell_orders
            WHERE user_id = $1 ${filtreSql}
            ORDER BY COALESCE(resolved_at, created_at) DESC
            LIMIT $2 OFFSET $3
        `, [req.session.userId, limit, offset]);

        res.json({ rows: resOrders.rows, page, totalPages, total });
    } catch (err) {
        console.error('Erreur GET /sales-logs :', err);
        res.status(500).json({ error: 'Erreur chargement historique des ventes' });
    }
});

// 7B. VENTE IMMÉDIATE AU PROMOTEUR EXPRESS (70% À 95% DU COURS, RENOUVELÉ TOUTES LES 4H)
router.post('/sell-promoter', requireAuth, async (req, res) => {
    const qte = Math.floor(parseFloat(req.body.quantiteGrammes) || 0);
    if (qte <= 0) return res.status(400).json({ error: 'Quantité invalide (minimum 1 g).' });

    await synchroniserHorlogeServeur();
    const cfg = getGameConfig();
    const userId = req.session.userId;

    const clientDb = await pool.connect();
    try {
        await clientDb.query('BEGIN');
        const mineRes = await clientDb.query('SELECT stock_or, cadres FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await clientDb.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mktRes = await clientDb.query('SELECT cours_or, taux_promoteur_actuel FROM market_state WHERE id = 1');

        const mine = mineRes.rows.at(0);
        const mkt = mktRes.rows.at(0);
        const username = userRes.rows.at(0).username;
        const stockOr = parseFloat(mine.stock_or) || 0;

        if (qte > stockOr) {
            await clientDb.query('ROLLBACK');
            return res.status(400).json({ error: 'Stock d’or insuffisant dans votre coffre.' });
        }

        const coursOr = parseFloat(mkt.cours_or) || parseFloat(cfg.coursOrInitial) || 60;
        const tauxProm = parseFloat(mkt.taux_promoteur_actuel) || 0.82;
        const prixUnitaire = +(coursOr * tauxProm).toFixed(2);
        const brut = qte * prixUnitaire;

        const taxeBase = parseFloat(cfg.taxeMiniere) || 0.08;
        const hasDAF = Array.isArray(mine.cadres) && mine.cadres.includes('DAF');
        const taxe = brut * (hasDAF ? Math.max(0, taxeBase - 0.02) : taxeBase);
        const net = +(brut - taxe).toFixed(2);
        const margeRel = +(tauxProm - 1).toFixed(3);

        await clientDb.query('UPDATE mines SET stock_or = stock_or - $1, argent = argent + $2 WHERE user_id = $3', [qte, net, userId]);
        await clientDb.query(
            `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, quantite_vendue, prix_unitaire, montant_net, marge_demandee, statut, resolved_at)
             VALUES ($1, NULL, '🏛️ Promoteur Express', $2, $2, $3, $4, $5, 'VENDU', NOW())`,
            [userId, qte, prixUnitaire, net, margeRel]
        );

        const msg = `🏛️ Vente immédiate au Promoteur Express (${Math.round(tauxProm * 100)}% du cours) : ${qte}g à ${prixUnitaire} €/g -> +${Math.round(net).toLocaleString()} € net !`;
        await clientDb.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
            [userId, username, msg]
        );

        await clientDb.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await clientDb.query('ROLLBACK');
        console.error('Erreur POST /sell-promoter :', err);
        res.status(500).json({ error: 'Erreur lors de la vente au Promoteur' });
    } finally {
        clientDb.release();
    }
});

// 8. PANTHÉON DES SAISONS MONDIALES (HALL OF FAME)
router.get('/hall-of-fame', requireAuth, async (req, res) => {
    try {
        const cfg = getGameConfig();
        const season = await getEtatSaisonMondiale(pool, cfg);
        const hofRes = await pool.query(`
            SELECT season_number, region_name, rank_position, username, niveau_atteint, prestige_points, patrimoine_final, recorded_at
            FROM world_hall_of_fame
            ORDER BY season_number DESC, rank_position ASC
            LIMIT 50
        `);
        res.json({ season, hallOfFame: hofRes.rows });
    } catch (err) {
        console.error('Erreur GET /hall-of-fame :', err);
        res.status(500).json({ error: 'Erreur chargement Panthéon' });
    }
});

// 9. MARCHÉ DE L'OR ENTRE PDG (VENTE DIRECTE & ENCHÈRES)
router.get('/gold-market', requireAuth, async (req, res) => {
    try {
        await synchroniserHorlogeServeur();
        const listRes = await pool.query(`
            SELECT g.*, us.username AS seller_name, ub.username AS bidder_name
            FROM gold_market_listings g
            JOIN users us ON us.id = g.seller_id
            LEFT JOIN users ub ON ub.id = g.highest_bidder_id
            WHERE g.expires_at > NOW()
            ORDER BY g.expires_at ASC
        `);
        res.json(listRes.rows);
    } catch (err) {
        console.error('Erreur GET /gold-market :', err);
        res.status(500).json({ error: 'Erreur chargement marché de l’or entre PDG' });
    }
});

router.post('/gold-market/list', requireAuth, async (req, res) => {
    const { modeVente, quantiteGrammes, prixParGramme, prixTotal, dureeHeures } = req.body;
    const cfg = getGameConfig();
    const userId = req.session.userId;

    const mode = modeVente === 'ENCHERE' ? 'ENCHERE' : 'VENTE_DIRECTE';
    const qte = Math.floor(parseFloat(quantiteGrammes) || 0);
    const prixGr = +(parseFloat(prixParGramme) || 0).toFixed(2);
    const prix = prixGr > 0 ? +(qte * prixGr).toFixed(2) : +(parseFloat(prixTotal) || 0).toFixed(2);
    const dureeMax = parseInt(cfg.dureeMaxEnchereHeures) || 168;
    const dureeDef = parseInt(cfg.dureeEnchereDefautHeures) || 4;
    const dureeH = Math.max(1, Math.min(dureeMax, parseInt(dureeHeures) || dureeDef));

    if (qte < 1) return res.status(400).json({ error: 'Quantité minimale : 1 g d’or.' });
    if (prix < 1) return res.status(400).json({ error: 'Prix au gramme invalide.' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mktRes = await client.query('SELECT cours_or FROM market_state WHERE id = 1');
        const coursOr = mktRes.rows.length > 0 ? parseFloat(mktRes.rows.at(0).cours_or) : (parseFloat(cfg.coursOrInitial) || 60);
        const remiseMax = Math.max(0, Math.min(0.95, parseFloat(cfg.remiseMaxVenteOrPct) || 0.30));
        const prixMinGr = +(coursOr * (1 - remiseMax)).toFixed(2);
        const prixUnitaireReel = +(prix / qte).toFixed(2);

        if (prixUnitaireReel < prixMinGr) {
            await client.query('ROLLBACK');
            return res.status(400).json({
                error: `Prix trop bas : remise maximale autorisée de -${Math.round(remiseMax * 100)}% sous le cours officiel (${coursOr.toFixed(2)} €/g), soit minimum ${prixMinGr.toFixed(2)} €/g.`
            });
        }

        const mineRes = await client.query('SELECT stock_or FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const stockOr = parseFloat(mineRes.rows.at(0).stock_or) || 0;

        if (qte > stockOr) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Stock d’or insuffisant dans votre coffre.' });
        }

        const expiresAt = new Date(Date.now() + dureeH * 3600 * 1000);
        await client.query('UPDATE mines SET stock_or = stock_or - $1 WHERE user_id = $2', [qte, userId]);
        await client.query(
            `INSERT INTO gold_market_listings (seller_id, mode_vente, quantite_grammes, prix_depart, prix_actuel, expires_at)
             VALUES ($1, $2, $3, $4, $4, $5)`,
            [userId, mode, qte, prix, expiresAt]
        );

        const libMode = mode === 'ENCHERE' ? `aux enchères (${dureeH}h)` : `en vente directe (${dureeH}h)`;
        const msg = `🪙 Lot de ${qte} g d'or mis ${libMode} à ${prix.toLocaleString()} € (${(prix / qte).toFixed(2)} €/g).`;
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
            [userId, userRes.rows.at(0).username, msg]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /gold-market/list :', err);
        res.status(500).json({ error: 'Erreur lors de la publication du lot d’or' });
    } finally {
        client.release();
    }
});

router.post('/gold-market/buy-or-bid', requireAuth, async (req, res) => {
    const { listingId, action, montantEnchere } = req.body;
    const cfg = getGameConfig();
    const userId = req.session.userId;
    const commPct = parseFloat(cfg.commissionBrocantePct) || 0.05;
    const pasMinPct = parseFloat(cfg.pasEnchereMinPct) || 0.05;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const lotRes = await client.query(`
            SELECT g.*, us.username AS seller_name
            FROM gold_market_listings g
            JOIN users us ON us.id = g.seller_id
            WHERE g.id = $1 FOR UPDATE OF g
        `, [listingId]);

        if (lotRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Ce lot d’or n’est plus disponible.' });
        }

        const lot = lotRes.rows.at(0);
        const qte = parseFloat(lot.quantite_grammes) || 0;
        const buyerMineRes = await client.query('SELECT argent FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const buyerUserRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const buyerArgent = parseFloat(buyerMineRes.rows.at(0).argent) || 0;
        const buyerName = buyerUserRes.rows.at(0).username;

        if (action === 'CANCEL') {
            if (lot.seller_id !== userId) {
                await client.query('ROLLBACK');
                return res.status(403).json({ error: 'Action non autorisée.' });
            }
            if (lot.mode_vente === 'ENCHERE' && lot.highest_bidder_id) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Impossible d’annuler une enchère ayant déjà reçu une offre.' });
            }
            await client.query('UPDATE mines SET stock_or = stock_or + $1 WHERE user_id = $2', [qte, userId]);
            await client.query('DELETE FROM gold_market_listings WHERE id = $1', [listingId]);
            await client.query('COMMIT');
            return res.json({ success: true, message: `↩️ Lot de ${qte} g retiré et restitué dans votre coffre.` });
        }

        if (lot.seller_id === userId) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous ne pouvez pas acheter ou enchérir sur votre propre lot d’or.' });
        }
        if (new Date(lot.expires_at).getTime() <= Date.now()) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cette annonce vient d’expirer.' });
        }

        if (lot.mode_vente === 'VENTE_DIRECTE') {
            const prix = parseFloat(lot.prix_actuel) || 0;
            if (buyerArgent < prix) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Trésorerie insuffisante pour acheter ce lot.' });
            }
            const netVendeur = +(prix * (1 - commPct)).toFixed(2);
            const prixGr = qte > 0 ? +(prix / qte).toFixed(2) : 0;
            await client.query('UPDATE mines SET argent = argent - $1, stock_or = stock_or + $2 WHERE user_id = $3', [prix, qte, userId]);
            await client.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [netVendeur, lot.seller_id]);
            await client.query(
                `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, quantite_vendue, prix_unitaire, montant_net, marge_demandee, statut, resolved_at)
                 VALUES ($1, NULL, $2, $3, $3, $4, $5, 0, 'VENDU', NOW())`,
                [lot.seller_id, `🏷️ Vente Directe PDG (${buyerName})`, qte, prixGr, netVendeur]
            );
            await client.query(
                `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, quantite_vendue, prix_unitaire, montant_net, marge_demandee, statut, resolved_at)
                 VALUES ($1, NULL, $2, $3, $3, $4, $5, 0, 'ACHAT_PDG', NOW())`,
                [userId, `🏷️ Achat Direct PDG (${lot.seller_name})`, qte, prixGr, -prix]
            );
            await client.query('DELETE FROM gold_market_listings WHERE id = $1', [listingId]);

            const msgBuy = `🪙 Achat direct de ${qte} g d'or à ${lot.seller_name} pour ${prix.toLocaleString()} € !`;
            const msgSell = `💰 Vente directe de ${qte} g d'or à ${buyerName} : +${Math.round(netVendeur).toLocaleString()} € net !`;
            await client.query(`INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`, [userId, buyerName, msgBuy]);
            await client.query(`INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`, [lot.seller_id, lot.seller_name, msgSell]);

            await client.query('COMMIT');
            return res.json({ success: true, message: msgBuy });
        }

        // MODE ENCHERE
        const prixActuel = parseFloat(lot.prix_actuel) || 0;
        const minEnchere = lot.highest_bidder_id ? Math.ceil(prixActuel * (1 + pasMinPct)) : prixActuel;
        const offre = Math.round(parseFloat(montantEnchere) || minEnchere);

        if (offre < minEnchere) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Enchère minimale requise : ${minEnchere.toLocaleString()} €.` });
        }
        if (buyerArgent < offre) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Trésorerie insuffisante pour couvrir cette enchère.' });
        }

        if (lot.highest_bidder_id) {
            await client.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [prixActuel, lot.highest_bidder_id]);
        }
        await client.query('UPDATE mines SET argent = argent - $1 WHERE user_id = $2', [offre, userId]);
        await client.query(
            `UPDATE gold_market_listings SET prix_actuel = $1, highest_bidder_id = $2 WHERE id = $3`,
            [offre, userId, listingId]
        );
        await client.query(
            `INSERT INTO gold_market_bids (listing_id, bidder_id, bidder_name, montant) VALUES ($1, $2, $3, $4)`,
            [listingId, userId, buyerName, offre]
        );

        const msgBid = `🔨 Enchère placée sur ${qte} g d'or (${lot.seller_name}) : ${offre.toLocaleString()} € !`;
        await client.query(`INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`, [userId, buyerName, msgBid]);

        await client.query('COMMIT');
        res.json({ success: true, message: msgBid });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /gold-market/buy-or-bid :', err);
        res.status(500).json({ error: 'Erreur lors de la transaction sur le marché de l’or' });
    } finally {
        client.release();
    }
});

router.get('/gold-market/:id/bids', requireAuth, async (req, res) => {
    try {
        const listingId = parseInt(req.params.id, 10);
        if (!listingId) return res.status(400).json({ error: 'Lot invalide' });

        const bidsRes = await pool.query(
            `SELECT id, bidder_name, montant, created_at
             FROM gold_market_bids
             WHERE listing_id = $1
             ORDER BY montant DESC, id DESC`,
            [listingId]
        );
        res.json(bidsRes.rows);
    } catch (err) {
        console.error('Erreur GET /gold-market/:id/bids :', err);
        res.status(500).json({ error: 'Erreur chargement historique des enchères' });
    }
});

// 10. DEMANDE OU RENOUVELLEMENT DU PERMIS D'UTILISATION DES EAUX SUR UNE PARCELLE
router.post('/request-water-permit', requireAuth, async (req, res) => {
    const parcelleIndex = parseInt(req.body.parcelleIndex, 10);
    const cfg = getGameConfig();
    const userId = req.session.userId;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query('SELECT argent, parcelles, cadres, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mine = mineRes.rows.at(0);
        const username = userRes.rows.at(0).username;
        const parcelles = Array.isArray(mine.parcelles) ? [...mine.parcelles] : [];
        const p = parcelles.at(parcelleIndex);

        if (!p || !p.estSondee) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Secteur invalide ou non encore sondé.' });
        }
        if (p.permisEauStatut === 'EN_INSTRUCTION') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Une demande de permis d’eau est déjà en cours d’instruction sur ce secteur.' });
        }
        if (p.permisEauStatut === 'ACCORDE' && p.permisEauExpireAt && new Date(p.permisEauExpireAt).getTime() > Date.now() + 3600000) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Le permis d’eau de ce secteur est déjà valide.' });
        }
        if (p.permisEauStatut === 'REFUSE' && p.permisEauProchaineDemandeAt && Date.now() < new Date(p.permisEauProchaineDemandeAt).getTime()) {
            const minsAttente = Math.max(1, Math.ceil((new Date(p.permisEauProchaineDemandeAt).getTime() - Date.now()) / 60000));
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Délai de carence après refus actif : nouvelle demande possible dans ${minsAttente} min.` });
        }

        const hasRse = Array.isArray(mine.cadres) && mine.cadres.includes('RSE');
        const nivEau = Math.max(1, parseInt(mine.niveau, 10) || 1);
        const reserveEau = Math.max(0, parseFloat(p.reserveReelle) || 0);
        const coutBase = (parseFloat(cfg.coutDossierPermisEau) || 1500) * nivEau + Math.round(reserveEau * 0.25);
        const coutDossier = hasRse ? Math.round(coutBase * 0.75) : Math.round(coutBase);
        const argent = parseFloat(mine.argent) || 0;

        if (argent < coutDossier) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante pour déposer le dossier (${coutDossier.toLocaleString()} € requis).` });
        }

        const dureeMinBase = parseFloat(cfg.dureeInstructionPermisEauMin) || 15;
        const dureeMinReelle = Math.max(1, hasRse ? Math.round(dureeMinBase * 0.6) : Math.round(dureeMinBase));
        const instructionFinAt = new Date(Date.now() + dureeMinReelle * 60 * 1000).toISOString();

        parcelles[parcelleIndex] = {
            ...p,
            permisEauStatut: 'EN_INSTRUCTION',
            permisEauInstructionFinAt: instructionFinAt,
            permisEauExpireAt: null,
            permisEauProchaineDemandeAt: null
        };

        await client.query(
            'UPDATE mines SET argent = argent - $1, parcelles = $2 WHERE user_id = $3',
            [coutDossier, JSON.stringify(parcelles), userId]
        );

        const msg = `💧 Dossier de permis d'utilisation des eaux déposé pour ${p.nom || 'Secteur ' + (parcelleIndex + 1)} (-${coutDossier.toLocaleString()} €) — décision sous ${dureeMinReelle} min.`;
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'PROSPECTION', $3)`,
            [userId, username, msg]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /request-water-permit :', err);
        res.status(500).json({ error: 'Erreur lors de la demande de permis eau' });
    } finally {
        client.release();
    }
});

// 11. LOCATION DE PARCELLES / CONCESSIONS ENTRE PDG AVEC ROYALTIES SUR LA RÉCOLTE
function determinerStadeParcelle(p, idx = 0, parcelleActive = 0) {
    if (!p || !p.estSondee) {
        return { code: 'VIERGE', label: '⚪ Vierge (non sondée — forage requis)' };
    }
    const estOuv = p.estOuverte !== undefined ? p.estOuverte : (idx === 0 || idx === parcelleActive);
    if (!estOuv) {
        return { code: 'SONDEE', label: '🔍 Sondée (teneur & réserve connues — à ouvrir)' };
    }
    if (p.estDecapee === false && (parseFloat(p.sterilesRestants) || 0) > 0) {
        return { code: 'OUVERTE_DECAPAGE', label: `🚧 Ouverte — Décapage requis (${Math.round(parseFloat(p.sterilesRestants) || 0)} t stériles)` };
    }
    return { code: 'PRETE', label: '⛏️ Ouverte & Décapée — Prête à extraire' };
}

router.get('/parcel-leases', requireAuth, async (req, res) => {
    try {
        const userId = req.session.userId;
        const [dispoRes, mesOffresRes, mesBauxRes] = await Promise.all([
            pool.query(`
                SELECT l.*, u.username AS owner_name
                FROM parcel_leases l
                JOIN users u ON u.id = l.owner_id
                WHERE l.statut = 'DISPONIBLE' AND u.is_banned = FALSE
                ORDER BY l.created_at DESC
            `),
            pool.query(`
                SELECT l.*, ur.username AS renter_name
                FROM parcel_leases l
                LEFT JOIN users ur ON ur.id = l.renter_id
                WHERE l.owner_id = $1 AND l.statut IN ('DISPONIBLE', 'EN_COURS')
                ORDER BY l.created_at DESC
            `, [userId]),
            pool.query(`
                SELECT l.*, uo.username AS owner_name
                FROM parcel_leases l
                JOIN users uo ON uo.id = l.owner_id
                WHERE l.renter_id = $1 AND l.statut = 'EN_COURS'
                ORDER BY l.rented_at DESC
            `, [userId])
        ]);

        res.json({
            disponibles: dispoRes.rows,
            mesOffres: mesOffresRes.rows,
            mesBaux: mesBauxRes.rows
        });
    } catch (err) {
        console.error('Erreur GET /parcel-leases :', err);
        res.status(500).json({ error: 'Erreur chargement des locations de parcelles' });
    }
});

router.post('/parcel-leases/list', requireAuth, async (req, res) => {
    const parcelleIndex = parseInt(req.body.parcelleIndex, 10);
    const royaltyRaw = parseFloat(req.body.royaltyPct);
    const acompteRaw = parseFloat(req.body.acomptePct) || 0;
    const debitMinRaw = Math.max(0, Math.round(parseFloat(req.body.debitMinTh) || 0));
    const cfg = getGameConfig();
    const userId = req.session.userId;

    const minRoy = parseFloat(cfg.royaltyParcelleMinPct) || 0.05;
    const maxRoy = parseFloat(cfg.royaltyParcelleMaxPct) || 0.50;
    const maxAcompte = parseFloat(cfg.acompteParcelleMaxPct) || 0.20;
    const maxDebitTh = Math.max(50, Math.round(parseFloat(cfg.debitMinParcelleMaxTh) || 500));
    const royaltyPct = +(royaltyRaw / 100).toFixed(3);
    const acomptePct = +Math.max(0, acompteRaw / 100).toFixed(3);

    if (isNaN(royaltyPct) || royaltyPct < minRoy || royaltyPct > maxRoy) {
        return res.status(400).json({
            error: `Taux de royalties invalide (doit être compris entre ${Math.round(minRoy * 100)}% et ${Math.round(maxRoy * 100)}%).`
        });
    }
    if (acomptePct > maxAcompte) {
        return res.status(400).json({
            error: `Acompte trop élevé (maximum autorisé : ${Math.round(maxAcompte * 100)}% de la valeur estimée du gisement).`
        });
    }
    if (debitMinRaw > maxDebitTh) {
        return res.status(400).json({
            error: `Débit minimum trop élevé (maximum autorisé : ${maxDebitTh.toLocaleString()} t/h).`
        });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query('SELECT * FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mine = mineRes.rows.at(0);
        const username = userRes.rows.at(0).username;
        const parcelles = Array.isArray(mine.parcelles) ? [...mine.parcelles] : [];
        const p = parcelles.at(parcelleIndex);

        if (!p || p.isLeased) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Parcelle invalide ou non propriétaire.' });
        }
        if (parcelleIndex === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Le Secteur A (concession de départ) ne peut pas être mis en location.' });
        }
        let nouvelleParcelleActive = parseInt(mine.parcelle_active, 10) || 0;
        if (parcelleIndex === nouvelleParcelleActive) {
            const idxRepli = parcelles.findIndex((sec, sIdx) =>
                sIdx !== parcelleIndex && sec && !sec.enLocationPdg && !sec.enCoursRehab && (parseFloat(sec.reserveReelle) || 0) > 0
            );
            nouvelleParcelleActive = idxRepli >= 0 ? idxRepli : 0;
        }
        if (p.enLocationPdg) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cette concession est déjà en location ou proposée sur le marché.' });
        }
        if (p.enCoursForage || p.enCoursRehab || p.enAttenteNouveauFilon) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Impossible de louer une parcelle en cours de forage, réhabilitation ou régénération.' });
        }
        if ((parseFloat(p.reserveReelle) || 0) <= 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cette fosse est épuisée (0 t) : réhabilitez-la avant de la mettre en location.' });
        }

        const enginsRes = await client.query(
            `SELECT COUNT(*) AS cnt FROM (
                SELECT id FROM player_fleet WHERE owner_id = $1 AND parcelle_index = $2
                UNION ALL
                SELECT id FROM active_rentals WHERE renter_id = $1 AND statut = 'EN_COURS' AND parcelle_index = $2
            ) t`,
            [userId, parcelleIndex]
        );
        if ((parseInt(enginsRes.rows.at(0)?.cnt, 10) || 0) > 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Rapatriez d’abord tous vos engins affectés sur cette parcelle avant de la proposer en location.' });
        }

        const stade = determinerStadeParcelle(p, parcelleIndex, mine.parcelle_active);
        const prof = parseInt(p.profondeurMetres, 10) || calculerProfondeurSecteur(parcelleIndex);
        const estOuv = p.estSondee && (p.estOuverte !== undefined ? p.estOuverte : false);
        const estDec = Boolean(p.estDecapee);
        const resGisement = parseFloat(p.reserveReelle) || 1000;
        const purGisement = parseFloat(p.pureteReelle) || 3.0;

        const mktRes = await client.query('SELECT cours_or FROM market_state WHERE id = 1');
        const coursOrActuel = parseFloat(mktRes.rows.at(0)?.cours_or) || parseFloat(cfg.coursOrInitial) || 60;
        const acomptePctReel = p.estSondee ? acomptePct : 0;
        const acompteEuros = acomptePctReel > 0 ? Math.round(resGisement * purGisement * coursOrActuel * acomptePctReel) : 0;

        await client.query(
            `INSERT INTO parcel_leases (owner_id, owner_parcelle_index, parcelle_nom, profondeur_metres, stade_initial, est_sondee, est_ouverte, est_decapee, steriles_total, steriles_restants, permis_eau_statut, permis_eau_expire_at, reserve_initiale, reserve_restante, purete_reelle, royalty_pct, acompte_pct, acompte_euros, debit_min_th, statut)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13, $14, $15, $16, $17, $18, 'DISPONIBLE')`,
            [
                userId,
                parcelleIndex,
                p.nom || `Secteur ${String.fromCharCode(65 + parcelleIndex)}`,
                prof,
                stade.code,
                Boolean(p.estSondee),
                estOuv,
                estDec,
                parseFloat(p.sterilesTotal) || 0,
                parseFloat(p.sterilesRestants) || 0,
                p.permisEauStatut || null,
                p.permisEauExpireAt || null,
                resGisement,
                purGisement,
                royaltyPct,
                acomptePctReel,
                acompteEuros,
                debitMinRaw
            ]
        );

        parcelles[parcelleIndex] = { ...p, enLocationPdg: true, locationStatut: 'DISPONIBLE', locationRoyaltyPct: royaltyPct, locationAcompteEuros: acompteEuros, locationDebitMinTh: debitMinRaw };
        await client.query('UPDATE mines SET parcelles = $1, parcelle_active = $2 WHERE user_id = $3', [JSON.stringify(parcelles), nouvelleParcelleActive, userId]);

        const infoAcompteMsg = acompteEuros > 0 ? ` + acompte de ${acompteEuros.toLocaleString()} € (${Math.round(acomptePctReel * 100)}%)` : '';
        const infoDebitMsg = debitMinRaw > 0 ? ` • Débit min. exigé : ${debitMinRaw.toLocaleString()} t/h` : '';
        const msg = `📜 Concession ${p.nom} (${stade.label}) mise en location contre ${Math.round(royaltyPct * 100)}% de royalties${infoAcompteMsg}${infoDebitMsg}.`;
        await client.query(`INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'PROSPECTION', $3)`, [userId, username, msg]);

        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /parcel-leases/list :', err);
        res.status(500).json({ error: 'Erreur lors de la mise en location de la parcelle' });
    } finally {
        client.release();
    }
});

router.post('/parcel-leases/rent', requireAuth, async (req, res) => {
    const leaseId = parseInt(req.body.leaseId, 10);
    const cfg = getGameConfig();
    const userId = req.session.userId;
    const maxBaux = parseInt(cfg.maxBauxParcellesLocataire, 10) || 3;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const leaseRes = await client.query(`
            SELECT l.*, uo.username AS owner_name
            FROM parcel_leases l
            JOIN users uo ON uo.id = l.owner_id
            WHERE l.id = $1 FOR UPDATE OF l
        `, [leaseId]);

        if (leaseRes.rows.length === 0 || leaseRes.rows.at(0).statut !== 'DISPONIBLE') {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Cette offre de bail n’est plus disponible.' });
        }
        const lease = leaseRes.rows.at(0);
        if (Number(lease.owner_id) === Number(userId)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous ne pouvez pas louer votre propre concession.' });
        }

        const countBauxRes = await client.query(
            `SELECT COUNT(*) AS cnt FROM parcel_leases WHERE renter_id = $1 AND statut = 'EN_COURS'`,
            [userId]
        );
        if ((parseInt(countBauxRes.rows.at(0)?.cnt, 10) || 0) >= maxBaux) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Plafond atteint : maximum ${maxBaux} concessions louées simultanément.` });
        }

        const renterMineRes = await client.query('SELECT argent, parcelles FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const ownerMineRes = await client.query('SELECT parcelles FROM mines WHERE user_id = $1 FOR UPDATE', [lease.owner_id]);
        const renterUserRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const renterName = renterUserRes.rows.at(0).username;

        const acompteAPayer = Math.max(0, parseFloat(lease.acompte_euros) || 0);
        const argentLocataire = parseFloat(renterMineRes.rows.at(0)?.argent) || 0;
        if (acompteAPayer > 0 && argentLocataire < acompteAPayer) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante pour régler l’acompte de signature (${acompteAPayer.toLocaleString()} € requis).` });
        }
        if (acompteAPayer > 0) {
            await client.query('UPDATE mines SET argent = argent - $1 WHERE user_id = $2', [acompteAPayer, userId]);
            await client.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [acompteAPayer, lease.owner_id]);
        }

        const renterParcs = Array.isArray(renterMineRes.rows.at(0).parcelles) ? [...renterMineRes.rows.at(0).parcelles] : [];
        const newIdx = renterParcs.length;

        const estSondee = Boolean(lease.est_sondee);
        const estOuverte = Boolean(lease.est_ouverte);
        const estDecapee = Boolean(lease.est_decapee);

        renterParcs.push({
            id: newIdx,
            nom: `${lease.parcelle_nom} [Bail ${lease.owner_name}]`,
            profondeurMetres: parseInt(lease.profondeur_metres, 10) || 20,
            reserveReelle: parseFloat(lease.reserve_restante) || 1000,
            pureteReelle: parseFloat(lease.purete_reelle) || 3.0,
            estSondee,
            enCoursForage: false,
            forageFinAt: null,
            forageTotalMs: null,
            enCoursRehab: false,
            estOuverte,
            estDecapee,
            sterilesTotal: parseFloat(lease.steriles_total) || 0,
            sterilesRestants: parseFloat(lease.steriles_restants) || 0,
            permisEauStatut: lease.permis_eau_statut || null,
            permisEauExpireAt: lease.permis_eau_expire_at || null,
            estimationPurete: estSondee ? parseFloat(lease.purete_reelle) : null,
            estimationReserve: estSondee ? Math.round(parseFloat(lease.reserve_restante)) : null,
            isLeased: true,
            leaseId: lease.id,
            ownerId: lease.owner_id,
            ownerName: lease.owner_name,
            royaltyPct: parseFloat(lease.royalty_pct) || 0.15,
            debitMinTh: Math.max(0, Math.round(parseFloat(lease.debit_min_th) || 0)),
            stadeInitial: lease.stade_initial || 'VIERGE'
        });

        await client.query('UPDATE mines SET parcelles = $1 WHERE user_id = $2', [JSON.stringify(renterParcs), userId]);
        await client.query(
            `UPDATE parcel_leases SET renter_id = $1, statut = 'EN_COURS', rented_at = NOW() WHERE id = $2`,
            [userId, lease.id]
        );

        const ownerParcs = Array.isArray(ownerMineRes.rows.at(0)?.parcelles) ? [...ownerMineRes.rows.at(0).parcelles] : [];
        const oIdx = parseInt(lease.owner_parcelle_index, 10);
        if (ownerParcs.at(oIdx)) {
            ownerParcs[oIdx] = { ...ownerParcs.at(oIdx), enLocationPdg: true, locationStatut: 'EN_COURS', locationRenterName: renterName };
            await client.query('UPDATE mines SET parcelles = $1 WHERE user_id = $2', [JSON.stringify(ownerParcs), lease.owner_id]);
        }

        const royPct = Math.round((parseFloat(lease.royalty_pct) || 0) * 100);
        const debitMinAff = Math.max(0, Math.round(parseFloat(lease.debit_min_th) || 0));
        const txtDebitClause = debitMinAff > 0 ? ` • Cadence min. : ${debitMinAff.toLocaleString()} t/h` : '';
        const txtAcompteRenter = acompteAPayer > 0 ? ` • Acompte versé : -${acompteAPayer.toLocaleString()} €` : '';
        const txtAcompteOwner = acompteAPayer > 0 ? ` • Acompte reçu : +${acompteAPayer.toLocaleString()} €` : '';
        const msgRenter = `🤝 Bail signé pour ${lease.parcelle_nom} (${lease.owner_name}) — Royalties : ${royPct}% de l’or récolté${txtDebitClause}${txtAcompteRenter}.`;
        const msgOwner = `🤝 Votre concession ${lease.parcelle_nom} a été louée par ${renterName} (${royPct}% de royalties${txtDebitClause}${txtAcompteOwner}) !`;
        await client.query(`INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'PROSPECTION', $3)`, [userId, renterName, msgRenter]);
        await client.query(`INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'PROSPECTION', $3)`, [lease.owner_id, lease.owner_name, msgOwner]);

        await client.query('COMMIT');
        res.json({ success: true, message: msgRenter });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /parcel-leases/rent :', err);
        res.status(500).json({ error: 'Erreur lors de la signature du bail' });
    } finally {
        client.release();
    }
});

router.post('/parcel-leases/cancel', requireAuth, async (req, res) => {
    const leaseId = parseInt(req.body.leaseId, 10);
    const userId = req.session.userId;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const leaseRes = await client.query('SELECT * FROM parcel_leases WHERE id = $1 FOR UPDATE', [leaseId]);
        if (leaseRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Bail introuvable.' });
        }
        const lease = leaseRes.rows.at(0);

        if (lease.statut === 'DISPONIBLE' && Number(lease.owner_id) === Number(userId)) {
            const ownerMineRes = await client.query('SELECT parcelles FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
            const ownerParcs = Array.isArray(ownerMineRes.rows.at(0)?.parcelles) ? [...ownerMineRes.rows.at(0).parcelles] : [];
            const oIdx = parseInt(lease.owner_parcelle_index, 10);
            if (ownerParcs.at(oIdx)) {
                const copy = { ...ownerParcs.at(oIdx) };
                delete copy.enLocationPdg;
                delete copy.locationStatut;
                delete copy.locationRoyaltyPct;
                ownerParcs[oIdx] = copy;
                await client.query('UPDATE mines SET parcelles = $1 WHERE user_id = $2', [JSON.stringify(ownerParcs), userId]);
            }
            await client.query(`UPDATE parcel_leases SET statut = 'ANNULE' WHERE id = $1`, [leaseId]);
            await client.query('COMMIT');
            return res.json({ success: true, message: `↩️ Offre de location retirée pour ${lease.parcelle_nom}.` });
        }

        if (lease.statut === 'EN_COURS' && Number(lease.renter_id) === Number(userId)) {
            const renterMineRes = await client.query('SELECT parcelles, parcelle_active FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
            const rMine = renterMineRes.rows.at(0);
            const rParcs = Array.isArray(rMine?.parcelles) ? [...rMine.parcelles] : [];
            const slotIdx = rParcs.findIndex(p => p && Number(p.leaseId) === leaseId);

            if (slotIdx >= 0) {
                const enginsRes = await client.query(
                    `SELECT COUNT(*) AS cnt FROM (
                        SELECT id FROM player_fleet WHERE owner_id = $1 AND parcelle_index = $2
                        UNION ALL
                        SELECT id FROM active_rentals WHERE renter_id = $1 AND statut = 'EN_COURS' AND parcelle_index = $2
                    ) t`,
                    [userId, slotIdx]
                );
                if ((parseInt(enginsRes.rows.at(0)?.cnt, 10) || 0) > 0) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: 'Rapatriez d’abord tous vos engins affectés sur cette parcelle louée avant de résilier le bail.' });
                }
                const pBail = rParcs.at(slotIdx);
                const aEteEntamee = (parseFloat(pBail.reserveReelle) || 0) < (parseFloat(lease.reserve_initiale) || 0)
                    || (!lease.est_sondee && pBail.estSondee)
                    || (!lease.est_ouverte && pBail.estOuverte)
                    || Boolean(pBail.enCoursRehab);
                if (aEteEntamee) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: 'Obligation environnementale : vous devez épuiser et terminer la réhabilitation écologique de cette parcelle avant qu’elle ne soit restituée au propriétaire.' });
                }
                rParcs.splice(slotIdx, 1);
                rParcs.forEach((sec, k) => { sec.id = k; });
                const newActive = Number(rMine.parcelle_active) === slotIdx ? 0 : (Number(rMine.parcelle_active) > slotIdx ? Number(rMine.parcelle_active) - 1 : Number(rMine.parcelle_active));
                await client.query('UPDATE mines SET parcelles = $1, parcelle_active = $2 WHERE user_id = $3', [JSON.stringify(rParcs), newActive, userId]);

                const ownerMineRes = await client.query('SELECT parcelles FROM mines WHERE user_id = $1 FOR UPDATE', [lease.owner_id]);
                const ownerParcs = Array.isArray(ownerMineRes.rows.at(0)?.parcelles) ? [...ownerMineRes.rows.at(0).parcelles] : [];
                const oIdx = parseInt(lease.owner_parcelle_index, 10);
                if (ownerParcs.at(oIdx)) {
                    const copy = {
                        ...ownerParcs.at(oIdx),
                        reserveReelle: parseFloat(pBail.reserveReelle) || 0,
                        estSondee: Boolean(pBail.estSondee),
                        estOuverte: Boolean(pBail.estOuverte),
                        estDecapee: Boolean(pBail.estDecapee),
                        sterilesTotal: parseFloat(pBail.sterilesTotal) || 0,
                        sterilesRestants: parseFloat(pBail.sterilesRestants) || 0
                    };
                    delete copy.enLocationPdg;
                    delete copy.locationStatut;
                    delete copy.locationRoyaltyPct;
                    delete copy.locationRenterName;
                    ownerParcs[oIdx] = copy;
                    await client.query('UPDATE mines SET parcelles = $1 WHERE user_id = $2', [JSON.stringify(ownerParcs), lease.owner_id]);
                }
            }

            await client.query(`UPDATE parcel_leases SET statut = 'TERMINE' WHERE id = $1`, [leaseId]);
            await client.query('COMMIT');
            return res.json({ success: true, message: `🔚 Bail résilié : ${lease.parcelle_nom} a été restituée à son propriétaire.` });
        }

        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'Action non autorisée sur ce bail.' });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /parcel-leases/cancel :', err);
        res.status(500).json({ error: 'Erreur lors de la résiliation du bail' });
    } finally {
        client.release();
    }
});

// 12. SYSTÈME DE PARRAINAGE : LIEN PERSONNEL, FILLEULS & CLASSEMENT RECRUTEURS
router.get('/referrals', requireAuth, async (req, res) => {
    try {
        const userId = req.session.userId;
        const cfg = getGameConfig();

        let uRes = await pool.query(
            `SELECT u.id, u.username, u.referral_code, p.username AS parrain_name
             FROM users u
             LEFT JOIN users p ON p.id = u.referred_by_id
             WHERE u.id = $1`,
            [userId]
        );
        let me = uRes.rows.at(0);
        if (!me) return res.status(404).json({ error: 'Utilisateur introuvable' });

        if (!me.referral_code) {
            const genCode = `GM-${me.id}${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
            await pool.query(`UPDATE users SET referral_code = $1 WHERE id = $2`, [genCode, userId]);
            me.referral_code = genCode;
        }

        const [filleulsRes, topRes] = await Promise.all([
            pool.query(`
                SELECT u.id, u.username, u.is_verified, u.referral_rewarded, u.referral_rewarded_at, u.created_at,
                       COALESCE(m.jour, 1) AS jour,
                       COALESCE(m.niveau, 1) AS niveau,
                       rl.prime_parrain_euros, rl.jetons_parrain, rl.prestige_parrain
                FROM users u
                LEFT JOIN mines m ON m.user_id = u.id
                LEFT JOIN referral_logs rl ON rl.filleul_id = u.id
                WHERE u.referred_by_id = $1
                ORDER BY u.created_at DESC
            `, [userId]),
            pool.query(`
                SELECT u.id, u.username,
                       (m.vip_until IS NOT NULL AND m.vip_until > NOW()) AS vip_actif,
                       c.tag AS consortium_tag,
                       COUNT(f.id) FILTER (WHERE f.referral_rewarded = TRUE) AS filleuls_valides,
                       COUNT(f.id) AS filleuls_inscrits,
                       COALESCE(SUM(rl.prime_parrain_euros), 0) AS total_euros_gagnes,
                       COALESCE(SUM(rl.jetons_parrain), 0) AS total_jetons_gagnes,
                       COALESCE(SUM(rl.prestige_parrain), 0) AS total_prestige_gagne
                FROM users u
                JOIN users f ON f.referred_by_id = u.id
                LEFT JOIN mines m ON m.user_id = u.id
                LEFT JOIN consortium_members cm ON cm.user_id = u.id
                LEFT JOIN consortiums c ON c.id = cm.consortium_id
                LEFT JOIN referral_logs rl ON rl.filleul_id = f.id
                WHERE u.is_banned = FALSE AND COALESCE(u.is_bot, FALSE) = FALSE
                GROUP BY u.id, u.username, m.vip_until, c.tag
                HAVING COUNT(f.id) > 0
                ORDER BY filleuls_valides DESC, total_prestige_gagne DESC, filleuls_inscrits DESC, u.id ASC
                LIMIT 25
            `)
        ]);

        res.json({
            actif: (parseInt(cfg.parrainageActif, 10) ?? 1) === 1,
            referralCode: me.referral_code,
            parrainName: me.parrain_name || null,
            recompenses: {
                primeParrainEuros: Math.round(parseFloat(cfg.parrainagePrimeParrainEuros) || 25000),
                jetonsParrain: parseInt(cfg.parrainageJetonsParrain, 10) || 10,
                prestigeParrain: parseInt(cfg.parrainagePrestigeParrain, 10) || 15,
                primeFilleulEuros: Math.round(parseFloat(cfg.parrainagePrimeFilleulEuros) || 15000),
                jetonsFilleul: parseInt(cfg.parrainageJetonsFilleul, 10) || 5,
                jourFilleulRequis: Math.max(1, parseInt(cfg.parrainageJourFilleulRequis, 10) || 2)
            },
            mesFilleuls: filleulsRes.rows,
            classementParrains: topRes.rows
        });
    } catch (err) {
        console.error('Erreur GET /referrals :', err);
        res.status(500).json({ error: 'Erreur chargement module parrainage' });
    }
});

// 13. VOTE QUOTIDIEN JEUX-ALTERNATIFS (VÉRIFICATION API & CLASSEMENT VOTEURS)
function extraireIpRequeteVote(req) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
        return fwd.split(',').at(0).trim();
    }
    return (req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '').trim();
}

router.get('/votes', requireAuth, async (req, res) => {
    try {
        const userId = req.session.userId;
        const cfg = getGameConfig();

        const [dejaRes, mesStatsRes, topVoteursRes] = await Promise.all([
            pool.query(
                `SELECT id, created_at FROM player_votes WHERE user_id = $1 AND site_source = 'JEUX_ALTERNATIFS' AND vote_date = (NOW() AT TIME ZONE 'Europe/Paris')::date`,
                [userId]
            ),
            pool.query(
                `SELECT COUNT(*) AS total_votes,
                        COUNT(*) FILTER (WHERE DATE_TRUNC('month', vote_date) = DATE_TRUNC('month', CURRENT_DATE)) AS votes_mois,
                        COALESCE(SUM(recompense_euros), 0) AS total_euros,
                        COALESCE(SUM(recompense_jetons), 0) AS total_jetons,
                        COALESCE(SUM(recompense_prestige), 0) AS total_prestige
                 FROM player_votes
                 WHERE user_id = $1 AND site_source = 'JEUX_ALTERNATIFS'`,
                [userId]
            ),
            pool.query(`
                SELECT u.id, u.username,
                       (m.vip_until IS NOT NULL AND m.vip_until > NOW()) AS vip_actif,
                       c.tag AS consortium_tag,
                       COUNT(v.id) FILTER (WHERE DATE_TRUNC('month', v.vote_date) = DATE_TRUNC('month', CURRENT_DATE)) AS votes_mois,
                       COUNT(v.id) AS total_votes,
                       COALESCE(SUM(v.recompense_euros), 0) AS total_euros,
                       COALESCE(SUM(v.recompense_jetons), 0) AS total_jetons,
                       MAX(v.created_at) AS dernier_vote_at
                FROM users u
                JOIN player_votes v ON v.user_id = u.id AND v.site_source = 'JEUX_ALTERNATIFS'
                LEFT JOIN mines m ON m.user_id = u.id
                LEFT JOIN consortium_members cm ON cm.user_id = u.id
                LEFT JOIN consortiums c ON c.id = cm.consortium_id
                WHERE u.is_banned = FALSE AND COALESCE(u.is_bot, FALSE) = FALSE
                GROUP BY u.id, u.username, m.vip_until, c.tag
                ORDER BY votes_mois DESC, total_votes DESC, dernier_vote_at ASC, u.id ASC
                LIMIT 25
            `)
        ]);

        const ms = mesStatsRes.rows.at(0) || {};
        res.json({
            voteUrl: LINKS.jeuxAlternatifsVoteUrl,
            ipifyUrl: LINKS.ipifyApiUrl,
            aVoteAujourdhui: dejaRes.rows.length > 0,
            recompenses: {
                euros: Math.round(parseFloat(cfg.voteRecompenseEuros) || 10000),
                jetons: parseInt(cfg.voteRecompenseJetons, 10) || 3,
                prestige: parseInt(cfg.voteRecompensePrestige, 10) || 5
            },
            mesStats: {
                totalVotes: parseInt(ms.total_votes, 10) || 0,
                votesMois: parseInt(ms.votes_mois, 10) || 0,
                totalEuros: Math.round(parseFloat(ms.total_euros) || 0),
                totalJetons: parseInt(ms.total_jetons, 10) || 0,
                totalPrestige: parseInt(ms.total_prestige, 10) || 0
            },
            classementVoteurs: topVoteursRes.rows
        });
    } catch (err) {
        console.error('Erreur GET /votes :', err);
        res.status(500).json({ error: 'Erreur chargement module de vote' });
    }
});

router.post('/votes/claim', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const cfg = getGameConfig();
    const idJeu = parseInt(cfg.jacJeuId, 10) || 990;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const userRes = await client.query('SELECT username, last_ip, register_ip FROM users WHERE id = $1 FOR UPDATE', [userId]);
        if (userRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Compte introuvable.' });
        }
        const user = userRes.rows.at(0);

        const dejaRes = await client.query(
            `SELECT id FROM player_votes WHERE user_id = $1 AND site_source = 'JEUX_ALTERNATIFS' AND vote_date = (NOW() AT TIME ZONE 'Europe/Paris')::date`,
            [userId]
        );
        if (dejaRes.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous avez déjà validé votre vote quotidien aujourd’hui ! Revenez demain.' });
        }

        const rawFwdList = typeof req.headers['x-forwarded-for'] === 'string'
            ? req.headers['x-forwarded-for'].split(',')
            : [];
        const clientIpv4 = typeof req.body?.clientIpv4 === 'string' ? req.body.clientIpv4 : '';
        const clientIpv6 = typeof req.body?.clientIpv6 === 'string' ? req.body.clientIpv6 : '';
        const ipCandidates = Array.from(new Set(
            [clientIpv4, clientIpv6, ...rawFwdList, extraireIpRequeteVote(req), user.last_ip, user.register_ip]
                .map(ip => String(ip || '').replace(/^::ffff:/i, '').trim())
                .filter(ip => ip && ip !== '127.0.0.1' && ip !== '::1')
        ));

        let voteConfirme = idJeu <= 0;
        let ipRetenue = ipCandidates.at(0) || '';
        const dateVoteStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });

        let debugApiJac = '';
        if (!voteConfirme && ipCandidates.length > 0) {
            const bodyStr = [
                `nomFonction=IPVote`,
                `idJeu=${encodeURIComponent(String(idJeu))}`,
                `dateVote=${encodeURIComponent(dateVoteStr)}`,
                ...ipCandidates.map(ipItem => `IP[]=${encodeURIComponent(ipItem)}`)
            ].join('&');

            const endpointsJac = Array.from(new Set([
                LINKS.jeuxAlternatifsApiUrl,
                LINKS.jeuxAlternatifsApiUrl.replace(/^https:/i, 'http:')
            ]));

            for (const urlJac of endpointsJac) {
                if (voteConfirme) break;
                try {
                    const apiRes = await fetch(urlJac, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/x-www-form-urlencoded',
                            'User-Agent': 'Mozilla/5.0 (compatible; GoldMine/1.0)'
                        },
                        body: bodyStr
                    });
                    const rawTxt = (await apiRes.text()).replace(/^\uFEFF/, '').trim();
                    debugApiJac = rawTxt.slice(0, 180);
                    let parsed = null;
                    try { parsed = JSON.parse(rawTxt); } catch (eJson) {}
                    const ipsResp = parsed?.contenu?.IP;
                    if (ipsResp && typeof ipsResp === 'object') {
                        for (const ipTest of ipCandidates) {
                            const infoIp = ipsResp[ipTest] || ipsResp[ipTest.toLowerCase()] || ipsResp[ipTest.toUpperCase()];
                            if (infoIp && Number(infoIp.etatVote) === 1) {
                                voteConfirme = true;
                                ipRetenue = ipTest;
                                break;
                            }
                        }
                    }
                } catch (errApi) {
                    debugApiJac = errApi.message;
                }
            }
            if (!voteConfirme) {
                console.log('[JAC API DEBUG] IPs testées:', ipCandidates, 'Date:', dateVoteStr, 'Réponse:', debugApiJac);
            }
        }

        if (!voteConfirme) {
            await client.query('ROLLBACK');
            return res.status(400).json({
                error: `Vote non détecté sur Jeux-Alternatifs (IP : ${ipCandidates.join(', ') || 'inconnue'} • Date : ${dateVoteStr}${debugApiJac ? ` • Retour API : ${debugApiJac}` : ''}). Vérifiez que vous avez bien validé le vote sur leur page puis réessayez !`
            });
        }

        if (!voteConfirme) {
            await client.query('ROLLBACK');
            return res.status(400).json({
                error: `Vote non encore détecté sur Jeux-Alternatifs pour votre IP (${ipCandidates.join(', ') || 'inconnue'}) aujourd’hui (${dateVoteStr}). Vérifiez que vous avez bien cliqué sur le bouton de vote sur leur page puis réessayez !`
            });
        }

        const gainEuros = Math.max(0, Math.round(parseFloat(cfg.voteRecompenseEuros) || 10000));
        const gainJetons = Math.max(0, parseInt(cfg.voteRecompenseJetons, 10) || 3);
        const gainPrestige = Math.max(0, parseInt(cfg.voteRecompensePrestige, 10) || 5);

        await client.query(
            `INSERT INTO player_votes (user_id, site_source, vote_date, ip_voter, recompense_euros, recompense_jetons, recompense_prestige)
             VALUES ($1, 'JEUX_ALTERNATIFS', (NOW() AT TIME ZONE 'Europe/Paris')::date, $2, $3, $4, $5)`,
            [userId, ipRetenue, gainEuros, gainJetons, gainPrestige]
        );

        await client.query(
            `UPDATE mines
             SET argent = argent + $1,
                 vip_tokens = COALESCE(vip_tokens, 0) + $2,
                 prestige_points = COALESCE(prestige_points, 0) + $3
             WHERE user_id = $4`,
            [gainEuros, gainJetons, gainPrestige, userId]
        );

        const msg = `🗳️ Vote quotidien Jeux-Alternatifs validé : +${gainEuros.toLocaleString()} €, +${gainJetons} 🪙 Jetons VIP et +${gainPrestige} pts Prestige ! Merci pour votre soutien !`;
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'VIP', $3)`,
            [userId, user.username, msg]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        if (err && err.code === '23505') {
            return res.status(400).json({ error: 'Vous avez déjà validé votre vote quotidien aujourd’hui !' });
        }
        console.error('Erreur POST /votes/claim :', err);
        res.status(500).json({ error: 'Erreur lors de la validation du vote' });
    } finally {
        client.release();
    }
});

module.exports = router;
