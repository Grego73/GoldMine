const bcrypt = require('bcrypt');
const { pool } = require('../config/db');
const { getGameConfig, genererParcellesInitiales } = require('../config/gameConfig');

function estFenetreVenteAvantCloture(cfg) {
    const heuresCycle = Math.max(1, parseInt(cfg.cycleMarcheHeures, 10) || 4);
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).formatToParts(new Date());
    const hParis = (parseInt(parts.find(p => p.type === 'hour')?.value, 10) || 0) % 24;
    const mParis = parseInt(parts.find(p => p.type === 'minute')?.value, 10) || 0;
    const heureAvantCloture = ((hParis + 1) % heuresCycle) === 0;
    return heureAvantCloture && mParis >= 50;
}

const NOMS_ROBOTS_BASE = new Array(
    'Marc_Auvergne',
    'Julien_Klondike',
    'Sophie_Digger',
    'lucas_74',
    'Maxime_Gold',
    'Claire_Minerai',
    'thomas_38',
    'Antoine_Yukon',
    'Camille_Pepite',
    'nicolas_63',
    'Romain_Filon',
    'Laura_Carotteuse',
    'Kevin_Alaska',
    'Manon_Orpaillage',
    'sebastien_05',
    'Hugo_Eldorado',
    'Lea_Prospection',
    'Damien_Sierra',
    'Chloe_Bering',
    'florian_42',
    'Mathieu_Dawson',
    'Sarah_Creek',
    'Alexandre_73',
    'Emilie_Quartz',
    'cedric_26',
    'Quentin_Alluvion',
    'Pauline_Gisement',
    'guillaume_88',
    'Baptiste_Lingot',
    'Oceane_Mine'
);

const PROFILS_STRATEGIE_BOT = new Array(
    { code: 'INDUSTRIEL', label: '🏭 Industriel', minPurete: 2.8, margeOffset: 0.00, cibleMineurs: 8, cibleFlotteMax: 21, prioriteRD: true },
    { code: 'SPECULATEUR', label: '📈 Spéculateur', minPurete: 3.0, margeOffset: 0.04, cibleMineurs: 10, cibleFlotteMax: 14, prioriteRD: false },
    { code: 'PROSPECTEUR', label: '🧭 Prospecteur', minPurete: 4.5, margeOffset: 0.01, cibleMineurs: 8, cibleFlotteMax: 16, prioriteRD: true },
    { code: 'ARTISANAL_PRO', label: '⛏️ Artisanal Élite', minPurete: 3.5, margeOffset: 0.02, cibleMineurs: 10, cibleFlotteMax: 10, prioriteRD: false },
    { code: 'EQUILIBRE', label: '⚖️ Équilibré', minPurete: 3.2, margeOffset: 0.01, cibleMineurs: 10, cibleFlotteMax: 18, prioriteRD: true }
);

const PALIER_BOOST_BOT = new Array(
    'STANDARD',
    'STANDARD',
    'PASS_VIP',
    'STANDARD',
    'TURBO_20',
    'STANDARD',
    'VIP_COMPLET',
    'STANDARD',
    'PASS_VIP',
    'TURBO_20'
);

function getProfilRobot(index) {
    const strat = PROFILS_STRATEGIE_BOT.at(index % PROFILS_STRATEGIE_BOT.length);
    const boost = PALIER_BOOST_BOT.at(index % PALIER_BOOST_BOT.length);
    return { ...strat, boost };
}

async function assurerRobotsServeur(clientDb, nbCible) {
    const cfg = getGameConfig();
    const maxServeur = Math.max(1, parseInt(cfg.botsMaxServeur, 10) || 50);
    const cible = Math.max(0, Math.min(maxServeur, parseInt(nbCible, 10) || 0));

    const existRes = await clientDb.query(
        `SELECT id, username FROM users WHERE is_bot = TRUE AND username <> 'Magnat_Omega_IA' ORDER BY id ASC`
    );
    const actuels = existRes.rows;
    const nomsPris = new Set(actuels.map(r => r.username));

    // Migration douce des anciens pseudos *_Bot / *_AI vers des pseudos joueurs crédibles
    for (let i = 0; i < actuels.length; i++) {
        const r = actuels.at(i);
        if (/(_Bot|_AI|_Corp|_Auto|MineBot_)/i.test(r.username) && i < NOMS_ROBOTS_BASE.length) {
            let nouveauNom = NOMS_ROBOTS_BASE.at(i);
            let suf = 2;
            while (nomsPris.has(nouveauNom)) {
                nouveauNom = `${NOMS_ROBOTS_BASE.at(i)}_${suf}`;
                suf += 1;
            }
            nomsPris.delete(r.username);
            nomsPris.add(nouveauNom);
            await clientDb.query(
                `UPDATE users SET username = $1, email = $2, profile_region = 'France', profile_motto = 'Compagnie minière indépendante' WHERE id = $3`,
                [nouveauNom, `${nouveauNom.toLowerCase()}@bot.goldmine.local`, r.id]
            );
            r.username = nouveauNom;
        }
    }

    if (actuels.length > cible) {
        const idsSupprimer = actuels.slice(cible).map(r => r.id);
        await clientDb.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [idsSupprimer]);
        return actuels.slice(0, cible);
    }
    if (actuels.length === cible) return actuels;

    const argentDepart = parseFloat(cfg.argentDepart) || 15000;
    const parcellesInit = JSON.stringify(genererParcellesInitiales());
    const hashDummy = await bcrypt.hash('BotSystemLocked#2026!', 8);
    const nouveaux = [...actuels];

    for (let i = nouveaux.length; nouveaux.length < cible; i++) {
        const base = i < NOMS_ROBOTS_BASE.length ? NOMS_ROBOTS_BASE.at(i) : `PDG_Mine_${i + 1}`;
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
             VALUES ($1, $2, $3, 'player', TRUE, TRUE, 'France', 'Compagnie minière indépendante', NOW())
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
    const bonusJetonsBase = parseInt(cfg.bonusJetonsMissionBase, 10) || 5;
    const bonusJetonsFin = parseInt(cfg.bonusJetonsMissionFinale, 10) || 50;
    const multiplicateurs = new Array(1, 1, 1.5, 1.5, 2.5, 5, 8, 12, 20, 40);
    const multJetons = new Array(1, 1, 2, 2, 3, 4, 5, 6, 8);

    while (step <= 10) {
        let ok = false;
        let nomMission = '';
        const parcs = Array.isArray(mine.parcelles) ? mine.parcelles : new Array();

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
            const vOrdRes = await clientDb.query(`SELECT COUNT(*) FROM market_sell_orders WHERE user_id = $1`, [userId]);
            const vLogRes = await clientDb.query(`SELECT COUNT(*) FROM player_logs WHERE user_id = $1 AND ((category = 'FINANCE' AND (details LIKE '💰 Vente%' OR details LIKE '📋 Offre de vente déposée%')) OR (category IN ('BOT', 'VIP') AND (details LIKE '%Offre %g à %' OR details LIKE '%Vente Promoteur%')))`, [userId]);
            ok = (parseInt(vOrdRes.rows.at(0).count, 10) || 0) >= 1 || (parseInt(vLogRes.rows.at(0).count, 10) || 0) >= 1;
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
            const vipRes = await clientDb.query(`SELECT COUNT(*) AS cnt FROM vip_transactions WHERE user_id = $1 AND jetons_delta < 0`, [userId]);
            let nbAchatsVip = parseInt(vipRes.rows.at(0).cnt, 10) || 0;
            const coutRevExpress = parseInt(cfg.vipPrixRevisionExpressJetons, 10) || 35;
            const soldeJetons = parseInt(mine.vip_tokens, 10) || 0;
            if (nbAchatsVip === 0 && soldeJetons >= coutRevExpress) {
                await clientDb.query(`UPDATE mines SET vip_tokens = vip_tokens - $1, usure = GREATEST(0, usure - 25) WHERE user_id = $2`, [coutRevExpress, userId]);
                await clientDb.query(`INSERT INTO vip_transactions (user_id, type_tx, jetons_delta, details) VALUES ($1, 'SPEND', $2, '👑 Révision Express VIP (Mission 10)')`, [userId, -coutRevExpress]);
                mine.vip_tokens = soldeJetons - coutRevExpress;
                nbAchatsVip = 1;
            }
            ok = (parseFloat(mine.argent) || 0) >= 500000 && (parseInt(mine.prestige_points, 10) || 0) >= 200 && nbAchatsVip >= 1;
            nomMission = 'Magnat & Privilège VIP (500 000 €, 200 pts Prestige & 1 achat Boutique VIP)';
        }

        if (!ok) break;

        const gain = Math.round(primeBaseTut * (multiplicateurs.at(step - 1) || 1));
        const gainPrestige = step >= 6 ? bonusPrestigeBase * (step - 5) : 0;
        const gainJetons = step === 10 ? bonusJetonsFin : Math.round(bonusJetonsBase * (multJetons.at(step - 1) || 1));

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

async function assurerSuperRobotTest(clientDb, cfg) {
    const existRes = await clientDb.query(
        `SELECT id, username FROM users WHERE username = 'Magnat_Omega_IA' LIMIT 1`
    );
    if (existRes.rows.length > 0) {
        const u = existRes.rows.at(0);
        await clientDb.query(`UPDATE users SET is_bot = TRUE, is_verified = TRUE, last_active_at = NOW() WHERE id = $1`, [u.id]);
        return u;
    }

    const argentDepart = Math.max(50000, parseFloat(cfg.argentDepart) || 15000);
    const parcellesInit = JSON.stringify(genererParcellesInitiales());
    const hashDummy = await bcrypt.hash('SuperBotLocked#2026!', 8);

    const uRes = await clientDb.query(
        `INSERT INTO users (username, email, password_hash, role, is_verified, is_bot, profile_region, profile_motto, last_active_at)
         VALUES ('Magnat_Omega_IA', 'magnat.omega@bot.goldmine.local', $1, 'player', TRUE, TRUE, 'Complexe Industriel Oméga', 'Super-IA Omnipotente — Tous boosts actifs 24h/24', NOW())
         RETURNING id, username`,
        [hashDummy]
    );
    const uRow = uRes.rows.at(0);
    await clientDb.query(
        `INSERT INTO mines (user_id, argent, parcelles, vip_tokens)
         VALUES ($1, $2, $3::jsonb, 500)
         ON CONFLICT (user_id) DO NOTHING`,
        [uRow.id, argentDepart, parcellesInit]
    );
    return uRow;
}

async function executerSuperRobotOmnipotent(clientDb, userId, username, cfg, options = {}) {
    const mineRes = await clientDb.query('SELECT * FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
    if (mineRes.rows.length === 0) return [];
    const mine = mineRes.rows.at(0);

    const isTestServerBot = Boolean(options.isTestServerBot);
    const minPurete = parseFloat(options.minPurete) || parseFloat(mine.vip_bot_min_purete) || 3.5;

    const mktRes = await clientDb.query('SELECT cours_or, taux_promoteur_actuel FROM market_state WHERE id = 1');
    const coursOr = parseFloat(mktRes.rows.at(0)?.cours_or) || parseFloat(cfg.coursOrInitial) || 60;
    const tauxPromo = parseFloat(mktRes.rows.at(0)?.taux_promoteur_actuel) || 0.82;
    const catRes = await clientDb.query('SELECT * FROM equipment_catalog WHERE actif = TRUE ORDER BY prix_neuf ASC');
    const catalogue = catRes.rows;
    const clientsRes = await clientDb.query('SELECT * FROM market_clients WHERE demande_grammes > 5 AND expires_at > NOW() ORDER BY prix_base_gramme DESC');
    const clientsDispos = clientsRes.rows;

    let argent = parseFloat(mine.argent) || 0;
    let stockOr = parseFloat(mine.stock_or) || 0;
    let mineurs = parseInt(mine.mineurs, 10) || 0;
    let conducteurs = parseInt(mine.conducteurs, 10) || 0;
    let mecaniciens = parseInt(mine.mecaniciens, 10) || 0;
    let chefsEquipe = parseInt(mine.chefs_equipe, 10) || 0;
    let detecteur = parseInt(mine.detecteur_niveau, 10) || 0;
    let niveau = Math.max(1, parseInt(mine.niveau, 10) || 1);
    let prestige = parseInt(mine.prestige_points, 10) || 0;
    let moral = 100;
    let cadence = 1.4;
    let marketingPoints = parseFloat(mine.marketing_points) || 10;
    let parcelleActive = parseInt(mine.parcelle_active, 10) || 0;
    let factureAttente = parseFloat(mine.facture_en_attente) || 0;
    const cadres = Array.isArray(mine.cadres) ? [...mine.cadres] : [];
    const rdLevels = (mine.research_levels && typeof mine.research_levels === 'object') ? { ...mine.research_levels } : {};
    const parcelles = Array.isArray(mine.parcelles) ? [...mine.parcelles] : genererParcellesInitiales();
    const actions = [];

    // 1. TOUS LES BOOSTS VIP ACTIFS EN PERMANENCE (Pass VIP + Turbo +20% + Moral 100%)
    await clientDb.query(
        `UPDATE mines
         SET vip_until = GREATEST(COALESCE(vip_until, NOW()), NOW()) + INTERVAL '7 days',
             vip_turbo_until = GREATEST(COALESCE(vip_turbo_until, NOW()), NOW()) + INTERVAL '24 hours'
         WHERE user_id = $1`,
        [userId]
    );
    if (isTestServerBot) {
        await clientDb.query('UPDATE users SET last_active_at = NOW() WHERE id = $1', [userId]);
    }

    // 2. Facture hebdomadaire réglée instantanément
    if (factureAttente > 0 && argent >= factureAttente) {
        actions.push(`Facture réglée (-${Math.round(factureAttente).toLocaleString()} €)`);
        argent -= factureAttente;
        factureAttente = 0;
    }

    // 3. Équipe d'orpaillage max (10/10) + Détecteur Niv. 3 + Recrutement des 6 Cadres de Direction (Synergie +15%)
    const coutMineur = parseFloat(cfg.coutMineur) || 350;
    if (mineurs < 10 && argent > coutMineur * 12) {
        const ajout = 10 - mineurs;
        mineurs = 10;
        argent -= ajout * coutMineur;
        actions.push(`+${ajout} mineurs (10/10)`);
    }
    while (detecteur < 3) {
        const coutDet = parseFloat(cfg[`coutDetecteur${detecteur + 1}`]) || (1500 * (detecteur + 1));
        if (argent < coutDet * 1.5) break;
        detecteur += 1;
        argent -= coutDet;
        actions.push(`Détecteur Niv.${detecteur}`);
    }

    const TOUS_CADRES = new Array('DAF', 'GEOLOGUE', 'METALLURGISTE', 'MAINTENANCE', 'HSE', 'RSE');
    const coutCadre = parseFloat(cfg.coutRecrutementCadre) || 15000;
    for (const codeCadre of TOUS_CADRES) {
        if (!cadres.includes(codeCadre) && argent > coutCadre * 1.6) {
            cadres.push(codeCadre);
            argent -= coutCadre;
            actions.push(`Recrutement Directeur ${codeCadre}`);
            if (cadres.length === 6) actions.push('🌟 Synergie Direction 6/6 (+15% Or)');
            break;
        }
    }

    // 4. Laboratoire R&D : montée progressive des 5 technologies jusqu'au Niv. 5
    const TECHS_RD = new Array('rendement_lavage', 'economie_carburant', 'economie_eau', 'longevite_engins', 'forage_profond');
    const coutRdBase = parseFloat(cfg.coutBaseRecherche) || 25000;
    const multRd = parseFloat(cfg.multCoutRecherche) || 2.2;
    for (const tech of TECHS_RD) {
        const nivTech = parseInt(rdLevels[tech], 10) || 0;
        if (nivTech < 5) {
            const coutTech = Math.round(coutRdBase * Math.pow(multRd, nivTech));
            if (argent > coutTech * 2.0) {
                rdLevels[tech] = nivTech + 1;
                argent -= coutTech;
                actions.push(`🔬 R&D ${tech} Niv.${nivTech + 1}/5 (-${coutTech.toLocaleString()} €)`);
                break;
            }
        }
    }

    // 5. Maintenance préventive dès 50% d'usure & réparation immédiate des pannes
    const fleetRes = await clientDb.query('SELECT * FROM player_fleet WHERE owner_id = $1 ORDER BY id ASC', [userId]);
    const flotte = fleetRes.rows;
    const tauxRev = parseFloat(cfg.tauxRevisionUsurePct) || 0.35;

    for (const engin of flotte) {
        const usureAct = parseFloat(engin.usure_actuelle) || 0;
        const catItem = catalogue.find(c => Number(c.id) === Number(engin.catalog_id));
        const prixRef = catItem ? parseFloat(catItem.prix_neuf) : 5000;

        if (engin.statut === 'EN_PANNE') {
            const coutRep = Math.round(prixRef * 0.15);
            if (argent > coutRep * 1.2) {
                argent -= coutRep;
                await clientDb.query(
                    `UPDATE player_fleet SET statut = 'ACTIF', usure_actuelle = 0, reparation_fin_at = NULL WHERE id = $1`,
                    [engin.id]
                );
                actions.push(`Réparation ${engin.nom}`);
            }
        } else if (engin.statut === 'ACTIF' && usureAct >= 50) {
            const coutRev = Math.round(prixRef * tauxRev * (usureAct / 100));
            if (argent > coutRev * 1.5) {
                argent -= coutRev;
                await clientDb.query('UPDATE player_fleet SET usure_actuelle = 0 WHERE id = $1', [engin.id]);
                actions.push(`Révision ${engin.nom}`);
            }
        }
    }

    // 6. Personnel technique complet (conducteurs + mécaniciens fixes/atelier + chefs d'équipe)
    const estFixe = (cat) => {
        const c = (cat || '').toLowerCase();
        return c.includes('trém') || c.includes('trem') || c.includes('convoy') || c.includes('traitement') || c.includes('lavage');
    };
    const nbFixes = flotte.filter(e => estFixe(e.categorie)).length;
    const nbRoulants = flotte.length - nbFixes;
    const condRequis = nbRoulants * (parseInt(cfg.conducteursRequisParEngin, 10) || 2);
    const mecRequis = nbFixes + Math.ceil(nbRoulants / (parseInt(cfg.enginsParMecano, 10) || 3)) + 1;

    const coutConducteur = parseFloat(cfg.coutConducteur) || 600;
    const coutMecano = parseFloat(cfg.coutMecano) || 850;
    const coutChef = parseFloat(cfg.coutChef) || 1000;

    if (conducteurs < condRequis && argent > coutConducteur * 2) {
        const ajout = condRequis - conducteurs;
        conducteurs = condRequis;
        argent -= ajout * coutConducteur;
        actions.push(`+${ajout} conducteur(s)`);
    }
    if (mecaniciens < mecRequis && argent > coutMecano * 2) {
        const ajout = mecRequis - mecaniciens;
        mecaniciens = mecRequis;
        argent -= ajout * coutMecano;
        actions.push(`+${ajout} mécanicien(s)`);
    }
    const chefsRequis = Math.ceil((conducteurs + mecaniciens) / (parseInt(cfg.ouvriersParChef, 10) || 8)) + 1;
    if (chefsEquipe < chefsRequis && argent > coutChef * 2) {
        const ajout = chefsRequis - chefsEquipe;
        chefsEquipe = chefsRequis;
        argent -= ajout * coutChef;
        actions.push(`+${ajout} chef(s)`);
    }

    // 7. Parcours réaliste joueur : (1) Acheter la chaîne 7/7 complète sur le secteur actif, (2) Louer une carotteuse/foreuse, (3) Acheter un Bulldozer pour décaper la 2e concession
    const MAILLONS_CHAINE = new Array('Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage');
    const normCat = (cat) => {
        const c = (cat || '').toLowerCase();
        if (c.includes('forag')) return 'Forage';
        if (c.includes('décap') || c.includes('decap')) return 'Décapage';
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

    // Étape 7A : Acheter en priorité tous les maillons manquants de la chaîne 7/7 (du moins cher au plus gros selon budget)
    if (catalogue.length > 0 && maillonsManquants.length > 0) {
        for (const mManquant of maillonsManquants) {
            const offres = catalogue.filter(c => normCat(c.categorie) === mManquant && argent >= parseFloat(c.prix_neuf));
            if (offres.length > 0) {
                const candidat = offres.at(0);
                const prixAchat = parseFloat(candidat.prix_neuf);
                argent -= prixAchat;
                const vitMax = parseFloat(candidat.vitesse_max_th) || 5;
                await clientDb.query(
                    `INSERT INTO player_fleet (owner_id, catalog_id, nom, categorie, gabarit, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, pieces_panne, parcelle_index, statut)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ACTIF')`,
                    [userId, candidat.id, candidat.nom, candidat.categorie, candidat.gabarit || 'Petit', candidat.prod_tonnes, candidat.vitesse_min_th, vitMax, vitMax, candidat.carburant_jour, candidat.usure_jour, candidat.pieces_panne || 1, parcelleActive]
                );
                flotte.push({ categorie: candidat.categorie, nom: candidat.nom, parcelle_index: parcelleActive });
                maillonsPresents.add(mManquant);
                actions.push(`Achat ${candidat.nom} [${mManquant}] (-${Math.round(prixAchat).toLocaleString()} €)`);
            }
        }
    }

    // Étape 7B : Une fois la chaîne 7/7 complète, louer une carotteuse/foreuse au parc officiel pour prospecter d'autres secteurs
    const locationsRes = await clientDb.query(
        `SELECT * FROM active_rentals WHERE renter_id = $1 AND statut = 'EN_COURS' AND jours_restants > 0`,
        [userId]
    );
    const aUneForeuse = [...flotte, ...locationsRes.rows].some(e => normCat(e.categorie) === 'Forage');
    if (maillonsPresents.size >= 7 && !aUneForeuse && catalogue.length > 0) {
        const catForage = catalogue.find(c => normCat(c.categorie) === 'Forage');
        if (catForage) {
            const tauxLoyer = parseFloat(cfg.tauxLoyerOfficielJourPct) || 0.08;
            const loyerFor = Math.max(250, Math.round((parseFloat(catForage.prix_neuf) || 5000) * tauxLoyer));
            if (argent >= loyerFor * 1.2) {
                argent -= loyerFor;
                const secViergeIdx = parcelles.findIndex((p, idx) => idx > 0 && !p.estSondee && !p.enCoursForage);
                const targetForIdx = secViergeIdx >= 0 ? secViergeIdx : -1;
                const vitFor = parseFloat(catForage.vitesse_max_th) || 5;
                await clientDb.query(
                    `INSERT INTO active_rentals (renter_id, source_type, catalog_id, nom, categorie, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, loyer_jour, jours_restants, parcelle_index, statut)
                     VALUES ($1, 'OFFICIEL', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12, 'EN_COURS')`,
                    [userId, catForage.id, catForage.nom, catForage.categorie, catForage.prod_tonnes, catForage.vitesse_min_th, vitFor, vitFor, catForage.carburant_jour, catForage.usure_jour, loyerFor, targetForIdx]
                );
                actions.push(`Location carotteuse ${catForage.nom} (-${loyerFor.toLocaleString()} €/j)`);
            }
        }
    }

    // Étape 7C : Acheter son Bulldozer (Décapage) pour décaper sa 2e concession (et les suivantes)
    const aUnBulldozer = maillonsPresents.has('Décapage');
    if (maillonsPresents.size >= 7 && !aUnBulldozer && catalogue.length > 0) {
        const catBulldozer = catalogue.find(c => normCat(c.categorie) === 'Décapage' && argent >= parseFloat(c.prix_neuf) * 1.15);
        if (catBulldozer) {
            const prixBull = parseFloat(catBulldozer.prix_neuf);
            argent -= prixBull;
            const vitBull = parseFloat(catBulldozer.vitesse_max_th) || 5;
            await clientDb.query(
                `INSERT INTO player_fleet (owner_id, catalog_id, nom, categorie, gabarit, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, pieces_panne, parcelle_index, statut)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ACTIF')`,
                [userId, catBulldozer.id, catBulldozer.nom, catBulldozer.categorie, catBulldozer.gabarit || 'Petit', catBulldozer.prod_tonnes, catBulldozer.vitesse_min_th, vitBull, vitBull, catBulldozer.carburant_jour, catBulldozer.usure_jour, catBulldozer.pieces_panne || 1, parcelleActive]
            );
            maillonsPresents.add('Décapage');
            actions.push(`Achat Bulldozer ${catBulldozer.nom} [Décapage] (-${Math.round(prixBull).toLocaleString()} €)`);
        }
    }

    // Étape 7D : Montée en gamme (Moyen / Géant) une fois la chaîne 7/7 + Bulldozer acquis et la trésorerie confortable
    if (maillonsPresents.size >= 7 && aUnBulldozer && catalogue.length > 0 && flotte.length < 21) {
        const upgrades = catalogue.filter(c => MAILLONS_CHAINE.includes(normCat(c.categorie)) && argent > parseFloat(c.prix_neuf) * 2.5);
        if (upgrades.length > 0) {
            const candidat = upgrades.at(-1);
            const prixAchat = parseFloat(candidat.prix_neuf);
            argent -= prixAchat;
            const vitMax = parseFloat(candidat.vitesse_max_th) || 50;
            await clientDb.query(
                `INSERT INTO player_fleet (owner_id, catalog_id, nom, categorie, gabarit, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, pieces_panne, parcelle_index, statut)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ACTIF')`,
                [userId, candidat.id, candidat.nom, candidat.categorie, candidat.gabarit || 'Moyen', candidat.prod_tonnes, candidat.vitesse_min_th, vitMax, vitMax, candidat.carburant_jour, candidat.usure_jour, candidat.pieces_panne || 1, parcelleActive]
            );
            actions.push(`Renfort flotte ${candidat.nom} [${normCat(candidat.categorie)}]`);
        }
    }

    // Auto-synchronisation VIP des débits t/h de la chaîne sur le maillon limitant
    const flotteActSecRes = await clientDb.query(
        `SELECT id, categorie, vitesse_min_th, vitesse_max_th FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND parcelle_index = $2`,
        [userId, parcelleActive]
    );
    const debitsMaxParEtape = {};
    for (const e of flotteActSecRes.rows) {
        const m = normCat(e.categorie);
        if (!MAILLONS_CHAINE.includes(m)) continue;
        debitsMaxParEtape[m] = (debitsMaxParEtape[m] || 0) + (parseFloat(e.vitesse_max_th) || 0);
    }
    const valsEtapes = MAILLONS_CHAINE.map(m => debitsMaxParEtape[m] || 0);
    const cibleSyncTh = valsEtapes.length === 7 && Math.min(...valsEtapes) > 0 ? Math.min(...valsEtapes) : 0;
    if (cibleSyncTh > 0) {
        for (const m of MAILLONS_CHAINE) {
            const enginsEtape = flotteActSecRes.rows.filter(e => normCat(e.categorie) === m);
            const totMax = debitsMaxParEtape[m] || 1;
            const ratio = Math.min(1, cibleSyncTh / totMax);
            for (const eng of enginsEtape) {
                const vMin = parseFloat(eng.vitesse_min_th) || 2;
                const vMax = parseFloat(eng.vitesse_max_th) || 5;
                const vCible = Math.max(vMin, Math.min(vMax, +(vMax * ratio).toFixed(1)));
                await clientDb.query('UPDATE player_fleet SET vitesse_reglee_th = $1 WHERE id = $2', [vCible, eng.id]);
            }
        }
    }

    // 8. Permis d'eau automatique + Ouverture des filons riches (>= minPurete g/t) + Réhabilitation des fosses épuisées
    const delaiRefusH = parseFloat(cfg.delaiNouveauFilonHeures) || 24;
    const tauxOuv = parseFloat(cfg.tauxOuvertureFossePct) || 0.12;
    const dureeEauMs = (parseFloat(cfg.dureeValiditePermisEauHeures) || 72) * 3600 * 1000;

    for (let i = 0; i < parcelles.length; i++) {
        const sec = parcelles.at(i);
        if (!sec) continue;
        if (sec.estOuverte && (parseFloat(sec.reserveReelle) || 0) > 0) {
            const expMs = sec.permisEauExpireAt ? new Date(sec.permisEauExpireAt).getTime() : 0;
            const resEauOmega = Math.max(0, parseFloat(sec.reserveReelle) || 0);
            const coutEauOmegaBrut = (parseFloat(cfg.coutDossierPermisEau) || 1500) * niveau + Math.round(resEauOmega * 0.25);
            const coutEauOmega = cadres.includes('RSE') ? Math.round(coutEauOmegaBrut * 0.75) : coutEauOmegaBrut;
            if (i > 0 && expMs < Date.now() + 6 * 3600000 && argent > coutEauOmega * 1.5) {
                argent -= coutEauOmega;
                sec.permisEauStatut = 'ACCORDE';
                sec.permisEauExpireAt = new Date(Date.now() + dureeEauMs).toISOString();
            }
        }
        if (sec.estSondee && !sec.enCoursRehab && (parseFloat(sec.reserveReelle) || 0) <= 0) {
            const prof = parseInt(sec.profondeurMetres, 10) || 20;
            const coutRehab = Math.round(((parseFloat(cfg.coutRehabilitationBase) || 3500) + prof * (parseFloat(cfg.coutRehabilitationParMetre) || 150)) * 0.75);
            if (argent > coutRehab * 1.5) {
                argent -= coutRehab;
                sec.estSondee = false;
                sec.estOuverte = false;
                sec.estDecapee = false;
                sec.reserveReelle = Math.round((Math.floor(Math.random() * 2500) + 1200) * (1 + (niveau - 1) * 0.6));
                sec.pureteReelle = +(Math.random() * 7.5 + 3.5).toFixed(1);
                marketingPoints += (parseFloat(cfg.bonusMarketingRehabilitation) || 8) * 2;
                actions.push(`🌱 Réhabilitation Secteur ${String.fromCharCode(65 + i)}`);
            }
        }
    }

    const fosseAct = parcelles.at(parcelleActive);
    if (!fosseAct || !fosseAct.estOuverte || (parseFloat(fosseAct.reserveReelle) || 0) < 200) {
        const maintenant = Date.now();
        for (let pIdx = 0; pIdx < parcelles.length; pIdx++) {
            const sec = parcelles.at(pIdx);
            if (!sec || sec.estOuverte) continue;
            const regenFin = sec.nouveauFilonAt ? Number(sec.nouveauFilonAt) : 0;
            if (regenFin > maintenant) continue;

            const pureteFosse = parseFloat(sec.pureteReelle) || 0;
            if (pureteFosse < minPurete) {
                sec.estSondee = false;
                sec.estOuverte = false;
                sec.enAttenteNouveauFilon = true;
                sec.nouveauFilonAt = maintenant + delaiRefusH * 3600 * 1000;
                actions.push(`Secteur ${String.fromCharCode(65 + pIdx)} refusé (${pureteFosse.toFixed(1)} < ${minPurete} g/t)`);
                continue;
            }

            const resEst = parseFloat(sec.reserveReelle) || 1000;
            const coutOuv = Math.max(2000, Math.round(resEst * pureteFosse * coursOr * tauxOuv));
            if (argent > coutOuv * 1.3) {
                const profM = parseInt(sec.profondeurMetres, 10) || 20;
                const ratioSt = (parseFloat(cfg.ratioSterilesDecapage) || 0.15) + (profM / 100) * (parseFloat(cfg.coeffSterilesPar100m) || 0.05);
                const sterilesCalc = aUnBulldozer ? Math.round(resEst * ratioSt) : 0;
                sec.estSondee = true;
                sec.estOuverte = true;
                sec.estDecapee = sterilesCalc <= 0;
                sec.sterilesTotal = sterilesCalc;
                sec.sterilesRestants = sterilesCalc;
                sec.permisEauStatut = 'ACCORDE';
                sec.permisEauExpireAt = new Date(maintenant + dureeEauMs).toISOString();
                argent -= coutOuv;
                parcelleActive = pIdx;
                await clientDb.query('UPDATE player_fleet SET parcelle_index = $1 WHERE owner_id = $2', [parcelleActive, userId]);
                actions.push(`Ouverture Secteur ${String.fromCharCode(65 + pIdx)} (${pureteFosse.toFixed(1)} g/t${sterilesCalc > 0 ? `, décapage ${sterilesCalc.toLocaleString()} t` : ''})`);
                break;
            }
        }
    }

    // 9. Notoriété commerciale (Marketing) + Vente d'or optimisée + Épargne bancaire 14j
    const coutMkt = parseFloat(cfg.coutUniteMarketing) || 1500;
    if (marketingPoints < 150 && argent > coutMkt * 8) {
        argent -= coutMkt * 2;
        marketingPoints += 20;
        actions.push('+20 pts Marketing');
    }

    const peutVendreMaintenant = Boolean(options.forcerVente) || estFenetreVenteAvantCloture(cfg);
    if (peutVendreMaintenant && stockOr >= 25) {
        const qteAVendre = Math.floor(stockOr * 0.80);
        const clientCible = clientsDispos.find(c => parseFloat(c.demande_grammes) >= qteAVendre);
        if (clientCible) {
            const prixBase = parseFloat(clientCible.prix_base_gramme) || coursOr;
            const prixU = +(prixBase * 1.03).toFixed(2);
            stockOr -= qteAVendre;
            await clientDb.query(
                `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, prix_unitaire, marge_demandee, statut)
                 VALUES ($1, $2, $3, $4, $5, 0.03, 'EN_ATTENTE')`,
                [userId, clientCible.id, clientCible.nom, qteAVendre, prixU]
            );
            actions.push(`Offre ${qteAVendre}g à ${clientCible.nom} (${prixU} €/g)`);
        } else {
            const prixPromo = +(coursOr * tauxPromo).toFixed(2);
            const taxeBase = parseFloat(cfg.taxeMiniere) || 0.05;
            const net = +(qteAVendre * prixPromo * (1 - Math.max(0, taxeBase - 0.02))).toFixed(2);
            stockOr -= qteAVendre;
            argent += net;
            actions.push(`Vente Promoteur ${qteAVendre}g (+${Math.round(net).toLocaleString()} €)`);
        }
    }

    const savActifsRes = await clientDb.query(`SELECT COUNT(*) AS cnt FROM player_savings WHERE user_id = $1 AND statut = 'BLOQUE'`, [userId]);
    if ((parseInt(savActifsRes.rows.at(0)?.cnt, 10) || 0) < 2 && argent > 350000) {
        const miseEpargne = 100000;
        const gainFinal = Math.round(miseEpargne * (1 + (parseFloat(cfg.tauxEpargne14jPct) || 0.07)));
        argent -= miseEpargne;
        await clientDb.query(
            `INSERT INTO player_savings (user_id, montant_place, gain_final, jours_restants, statut)
             VALUES ($1, $2, $3, 14, 'BLOQUE')`,
            [userId, miseEpargne, gainFinal]
        );
        actions.push(`Épargne 14j placée (${miseEpargne.toLocaleString()} € -> ${gainFinal.toLocaleString()} €)`);
    }

    // 10. Passage automatique des Niveaux Géologiques (1 -> 10) puis Rang d'Entreprise avec mise à niveau réelle
    let rangEntreprise = Math.max(1, parseInt(mine.rang_entreprise, 10) || 1);
    const palierTotal = niveau < 10 ? niveau : (9 + rangEntreprise);
    const seuilBase = parseFloat(cfg.seuilPrestigePatrimoine) || 1000000;
    const multNiv = parseFloat(cfg.multiplicateurSeuilNiveau) || 2.5;
    const patrimoineNet = argent + (stockOr * coursOr);
    const seuilRequis = Math.round(seuilBase * Math.pow(multNiv, Math.max(0, palierTotal - 1)));
    const forageOuRehabEnCours = parcelles.some(p => p && (p.enCoursForage || p.enCoursRehab));

    if (patrimoineNet >= seuilRequis && !forageOuRehabEnCours) {
        const gainPrestigePalier = parseInt(cfg.bonusPrestigePassageNiveau, 10) || 100;
        prestige += gainPrestigePalier;
        if (niveau < 10) {
            niveau += 1;
            const profAjout = parseInt(cfg.profondeurParNiveauMetres, 10) || 100;
            const multRes = parseFloat(cfg.multReserveParNiveau) || 2.5;
            const multTonnage = parseFloat(cfg.multTonnageEnginParNiveau) || 2.0;
            const coeffNivRes = Math.pow(multRes, niveau - 1);
            const coeffNivEngin = Math.pow(multTonnage, niveau - 1);

            const nouvellesParcelles = genererParcellesInitiales();
            for (let idxP = 0; idxP < nouvellesParcelles.length; idxP++) {
                const np = nouvellesParcelles.at(idxP);
                np.profondeurMetres = (parseInt(np.profondeurMetres, 10) || 20) + (niveau - 1) * profAjout;
                np.reserveReelle = Math.round((parseFloat(np.reserveReelle) || 1500) * coeffNivRes);
            }
            parcelles.length = 0;
            parcelles.push(...nouvellesParcelles);
            parcelleActive = 0;

            const fleetUpRes = await clientDb.query(
                `SELECT f.id, c.prod_tonnes, c.vitesse_min_th, c.vitesse_max_th
                 FROM player_fleet f
                 JOIN equipment_catalog c ON c.id = f.catalog_id
                 WHERE f.owner_id = $1 AND f.statut IN ('ACTIF', 'INACTIF', 'EN_PANNE', 'EN_REPARATION')`,
                [userId]
            );
            for (const fEng of fleetUpRes.rows) {
                const nProd = Math.round((parseFloat(fEng.prod_tonnes) || 10) * coeffNivEngin);
                const nMin = +(parseFloat(fEng.vitesse_min_th) * coeffNivEngin).toFixed(1);
                const nMax = +(parseFloat(fEng.vitesse_max_th) * coeffNivEngin).toFixed(1);
                await clientDb.query(
                    `UPDATE player_fleet SET parcelle_index = -1, prod_tonnes = $1, vitesse_min_th = $2, vitesse_max_th = $3, vitesse_reglee_th = $3 WHERE id = $4`,
                    [nProd, nMin, nMax, fEng.id]
                );
            }
            actions.push(`🏆 Niveau Géologique ${niveau}/10 atteint (+${gainPrestigePalier} pts Prestige, flotte & concessions mises à niveau)`);
        } else {
            rangEntreprise += 1;
            actions.push(`👑 Rang d'Entreprise ${rangEntreprise} atteint (+${gainPrestigePalier} pts Prestige)`);
        }
    }

    await clientDb.query(
        `UPDATE mines SET argent = $1, stock_or = $2, mineurs = $3, conducteurs = $4, mecaniciens = $5, chefs_equipe = $6, detecteur_niveau = $7, cadres = $8::jsonb, research_levels = $9::jsonb, niveau = $10, rang_entreprise = $11, prestige_points = $12, moral = $13, cadence = $14, marketing_points = $15, parcelles = $16::jsonb, parcelle_active = $17, facture_en_attente = $18, updated_at = NOW() WHERE user_id = $19`,
        [
            +argent.toFixed(2),
            +stockOr.toFixed(2),
            mineurs,
            conducteurs,
            mecaniciens,
            chefsEquipe,
            detecteur,
            JSON.stringify(cadres),
            JSON.stringify(rdLevels),
            niveau,
            rangEntreprise,
            prestige,
            moral,
            cadence,
            +marketingPoints.toFixed(1),
            JSON.stringify(parcelles),
            parcelleActive,
            +factureAttente.toFixed(2),
            userId
        ]
    );

    const gainsMissions = await verifierEtEncaisserMissionsBot(clientDb, userId, username, cfg);
    actions.push(...gainsMissions);

    const catLog = isTestServerBot ? 'BOT' : 'VIP';
    const resume = actions.length > 0 ? actions.join(' • ') : `Maintenance & boosts actifs (Trésorerie ${Math.round(argent).toLocaleString()} €, Or ${Math.round(stockOr).toLocaleString()} g)`;
    await clientDb.query(
        `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, $3, $4)`,
        [userId, username, catLog, `⚡ Super-Robot Oméga (Tous Boosts Actifs) : ${resume}`]
    );

    return actions;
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
          AND COALESCE(m.vip_bot_paused, FALSE) = FALSE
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

    const MAILLONS_CHAINE = new Array('Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage');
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

        if (mode >= 4) {
            await executerSuperRobotOmnipotent(clientDb, mine.id, mine.username, cfg, { isTestServerBot: false, minPurete });
            continue;
        }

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

        // MODE 2+ : Déploiement des engins hors-lot restés au dépôt, embauche RH & bascule sur secteur déjà ouvert
        if (mode >= 2) {
            const fosseActiveInit = parcelles.at(parcelleActive);
            if (fosseActiveInit && fosseActiveInit.estOuverte && (parseFloat(fosseActiveInit.reserveReelle) || 0) >= 50) {
                const auDepotHorsLot = flotte.filter(e => e.statut === 'ACTIF' && !e.lot_id && parseInt(e.parcelle_index, 10) < 0 && !(e.categorie || '').toLowerCase().includes('forag'));
                if (auDepotHorsLot.length > 0) {
                    await clientDb.query(
                        `UPDATE player_fleet SET parcelle_index = $1 WHERE owner_id = $2 AND statut = 'ACTIF' AND lot_id IS NULL AND parcelle_index < 0 AND LOWER(categorie) NOT LIKE '%forag%'`,
                        [parcelleActive, mine.id]
                    );
                    auDepotHorsLot.forEach(e => { e.parcelle_index = parcelleActive; });
                    actions.push(`Déploiement de ${auDepotHorsLot.length} engin(s) du dépôt sur Secteur ${String.fromCharCode(65 + parcelleActive)}`);
                }
            }

            const estFixeVip = (cat) => {
                const c = (cat || '').toLowerCase();
                return c.includes('trém') || c.includes('trem') || c.includes('convoy') || c.includes('traitement') || c.includes('lavage');
            };
            const actifsSurChantier = flotte.filter(e => e.statut === 'ACTIF' && parseInt(e.parcelle_index, 10) >= 0);
            const nbFixesActifs = actifsSurChantier.filter(e => estFixeVip(e.categorie)).length;
            const nbRoulantsActifs = actifsSurChantier.length - nbFixesActifs;
            const condRequis = nbRoulantsActifs * (parseInt(cfg.conducteursRequisParEngin, 10) || 2);
            if (conducteurs < condRequis && argent > coutConducteur * 2) {
                const ajout = Math.min(4, condRequis - conducteurs);
                conducteurs += ajout;
                argent -= ajout * coutConducteur;
                actions.push(`+${ajout} conducteur(s)`);
            }
            const mecRequis = nbFixesActifs + Math.ceil(nbRoulantsActifs / (parseInt(cfg.enginsParMecano, 10) || 3));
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

        // MODE 3 : Prospection avec filtre teneur (< minPurete g/t refusée), Permis d'eau, chaîne 7/7 selon niveau, synchro t/h & vente d'or
        if (mode >= 3) {
            const nivJoueurVip = Math.max(1, parseInt(mine.niveau, 10) || 1);
            const coeffTonnageVip = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 2.0), nivJoueurVip - 1);
            const dureeEauVipMs = (parseFloat(cfg.dureeValiditePermisEauHeures) || 72) * 3600 * 1000;
            const tauxOuvReal = parseFloat(cfg.tauxOuvertureFossePct) || 0.12;
            const aUnBullVip = flotte.some(e => (e.categorie || '').toLowerCase().includes('décap') || (e.categorie || '').toLowerCase().includes('decap'));

            // 1. Renouveler automatiquement le Permis d'Eau des concessions ouvertes (B à L)
            for (let pIdx = 1; pIdx < parcelles.length; pIdx++) {
                const secEau = parcelles.at(pIdx);
                if (secEau && secEau.estOuverte && !secEau.enCoursRehab && (parseFloat(secEau.reserveReelle) || 0) > 0) {
                    const expMs = secEau.permisEauExpireAt ? new Date(secEau.permisEauExpireAt).getTime() : 0;
                    const resEauVip = Math.max(0, parseFloat(secEau.reserveReelle) || 0);
                    const coutEauVipBrut = (parseFloat(cfg.coutDossierPermisEau) || 1500) * nivJoueurVip + Math.round(resEauVip * 0.25);
                    const coutPermis = (Array.isArray(mine.cadres) && mine.cadres.includes('RSE')) ? Math.round(coutEauVipBrut * 0.75) : coutEauVipBrut;
                    if (expMs < Date.now() + 2 * 3600000 && argent >= coutPermis + 500) {
                        argent -= coutPermis;
                        secEau.permisEauStatut = 'ACCORDE';
                        secEau.permisEauExpireAt = new Date(Date.now() + dureeEauVipMs).toISOString();
                        actions.push(`💧 Permis eau renouvelé Secteur ${String.fromCharCode(65 + pIdx)} (-${coutPermis.toLocaleString()} €)`);
                    }
                }
            }

            // 2. Prospection & ouverture des filons >= minPurete g/t (sans toucher aux lots VIP manuels)
            const fosseAct = parcelles.at(parcelleActive);
            if (fosseAct && (!fosseAct.estOuverte || (parseFloat(fosseAct.reserveReelle) || 0) < 200)) {
                const maintenant = Date.now();
                for (let pIdx = 0; pIdx < parcelles.length; pIdx++) {
                    const sec = parcelles.at(pIdx);
                    if (!sec || sec.estOuverte || sec.enCoursRehab || sec.enLocationPdg) continue;
                    const regenFin = sec.nouveauFilonAt ? Number(sec.nouveauFilonAt) : 0;
                    if (regenFin > maintenant) continue;

                    const pureteFosse = parseFloat(sec.pureteReelle || sec.pureteEstimee) || 0;
                    if (pureteFosse < minPurete) {
                        sec.estSondee = false;
                        sec.estOuverte = false;
                        sec.enAttenteNouveauFilon = true;
                        sec.nouveauFilonAt = maintenant + delaiRefusH * 3600 * 1000;
                        actions.push(`Secteur ${String.fromCharCode(65 + pIdx)} refusé (${pureteFosse.toFixed(1)} g/t < ${minPurete} g/t)`);
                        continue;
                    }

                    const resEst = parseFloat(sec.reserveReelle) || 1000;
                    const coutOuv = Math.max(1500, Math.round(resEst * pureteFosse * coursOr * tauxOuvReal));
                    if (argent > coutOuv * 1.15) {
                        const profM = parseInt(sec.profondeurMetres, 10) || 20;
                        const ratioSt = (parseFloat(cfg.ratioSterilesDecapage) || 0.15) + (profM / 100) * (parseFloat(cfg.coeffSterilesPar100m) || 0.05);
                        const sterilesCalc = aUnBullVip ? Math.round(resEst * ratioSt) : 0;
                        sec.estSondee = true;
                        sec.estOuverte = true;
                        sec.estDecapee = sterilesCalc <= 0;
                        sec.sterilesTotal = sterilesCalc;
                        sec.sterilesRestants = sterilesCalc;
                        if (pIdx > 0) {
                            sec.permisEauStatut = 'ACCORDE';
                            sec.permisEauExpireAt = new Date(maintenant + dureeEauVipMs).toISOString();
                        }
                        argent -= coutOuv;
                        parcelleActive = pIdx;
                        await clientDb.query(`UPDATE player_fleet SET parcelle_index = $1 WHERE owner_id = $2 AND lot_id IS NULL AND statut = 'ACTIF'`, [parcelleActive, mine.id]);
                        actions.push(`Ouverture Secteur ${String.fromCharCode(65 + pIdx)} (${pureteFosse.toFixed(1)} g/t, -${coutOuv.toLocaleString()} €)`);
                        break;
                    }
                }
            }

            // 3. Compléter les maillons manquants de la chaîne 7/7 avec le tonnage exact du niveau actuel
            const maillonsPresents = new Set(flotte.map(e => normCat(e.categorie)));
            const maillonsManquants = MAILLONS_CHAINE.filter(m => !maillonsPresents.has(m));
            if (catalogue.length > 0 && maillonsManquants.length > 0 && flotte.length < 300) {
                for (const mManquant of maillonsManquants) {
                    const candidat = catalogue.find(c => normCat(c.categorie) === mManquant && argent >= parseFloat(c.prix_neuf));
                    if (candidat) {
                        const prixAchat = parseFloat(candidat.prix_neuf);
                        argent -= prixAchat;
                        const prodNiv = +(parseFloat(candidat.prod_tonnes || 0) * coeffTonnageVip).toFixed(1);
                        const vMinNiv = Math.max(1, Math.round((parseFloat(candidat.vitesse_min_th) || 30) * coeffTonnageVip));
                        const vMaxNiv = Math.max(2, Math.round((parseFloat(candidat.vitesse_max_th) || 60) * coeffTonnageVip));
                        const vInitNiv = Math.round((vMinNiv + vMaxNiv) / 2);
                        await clientDb.query(
                            `INSERT INTO player_fleet (owner_id, catalog_id, nom, categorie, gabarit, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, pieces_panne, parcelle_index, statut)
                             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ACTIF')`,
                            [mine.id, candidat.id, candidat.nom, candidat.categorie, candidat.gabarit || 'Moyen', prodNiv, vMinNiv, vMaxNiv, vInitNiv, candidat.carburant_jour, candidat.usure_jour, candidat.pieces_panne || 1, parcelleActive]
                        );
                        maillonsPresents.add(mManquant);
                        actions.push(`Achat ${candidat.nom} [${mManquant}] (-${Math.round(prixAchat).toLocaleString()} €)`);
                    }
                }
            }

            // 4. Auto-synchronisation des débits t/h de la chaîne active
            const flSyncRes = await clientDb.query(
                `SELECT id, categorie, vitesse_min_th, vitesse_max_th FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND parcelle_index = $2`,
                [mine.id, parcelleActive]
            );
            const maxEtapeVip = {};
            for (const e of flSyncRes.rows) {
                const m = normCat(e.categorie);
                if (!MAILLONS_CHAINE.includes(m)) continue;
                maxEtapeVip[m] = (maxEtapeVip[m] || 0) + (parseFloat(e.vitesse_max_th) || 0);
            }
            const valsVip = MAILLONS_CHAINE.map(m => maxEtapeVip[m] || 0);
            const cibleVipTh = valsVip.length === 7 && Math.min(...valsVip) > 0 ? Math.min(...valsVip) : 0;
            if (cibleVipTh > 0) {
                for (const m of MAILLONS_CHAINE) {
                    const grp = flSyncRes.rows.filter(e => normCat(e.categorie) === m);
                    const ratio = Math.min(1, cibleVipTh / (maxEtapeVip[m] || 1));
                    for (const eng of grp) {
                        const vMin = parseFloat(eng.vitesse_min_th) || 2;
                        const vMax = parseFloat(eng.vitesse_max_th) || 5;
                        const vReg = Math.max(vMin, Math.min(vMax, Math.round(vMax * ratio)));
                        await clientDb.query('UPDATE player_fleet SET vitesse_reglee_th = $1 WHERE id = $2', [vReg, eng.id]);
                    }
                }
            }

            // 5. Vente d'or à la clôture 4h OU vente express si chaîne incomplète / trésorerie basse (< 3 000 €)
            const besoinCashUrgent = (maillonsManquants.length > 0 || argent < 3000) && stockOr >= 20;
            if ((estFenetreVenteAvantCloture(cfg) && stockOr >= 30) || besoinCashUrgent) {
                const qteAVendre = besoinCashUrgent ? Math.floor(stockOr) : Math.floor(stockOr * 0.75);
                const clientCible = !besoinCashUrgent ? clientsDispos.find(c => parseFloat(c.demande_grammes) >= qteAVendre) : null;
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
                    const hasDafVip = Array.isArray(mine.cadres) && mine.cadres.includes('DAF');
                    const taxeEff = hasDafVip ? Math.max(0, taxeBase - 0.02) : taxeBase;
                    const net = +(qteAVendre * prixPromo * (1 - taxeEff)).toFixed(2);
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

async function executerTourBots(clientDbExterne = null, options = {}) {
    const cfg = getGameConfig();
    const ownsClient = !clientDbExterne;
    const clientDb = clientDbExterne || await pool.connect();
    const toutExecuter = Boolean(options.toutExecuter) || options.minuteSlot === undefined || options.minuteSlot === null;
    const minuteSlot = toutExecuter ? 0 : (Math.abs(parseInt(options.minuteSlot, 10) || 0) % 60);
    const cycleMinutes = Math.max(10, Math.min(60, parseInt(cfg.cycleRepartitionBotsMinutes, 10) || 60));

    try {
        if (ownsClient) await clientDb.query('BEGIN');

        const vipBotsProcessed = (toutExecuter || (minuteSlot % 5 === 0)) ? await executerContremaitresVip(clientDb) : 0;

        let superBotProcessed = 0;
        if (Number(cfg.botSuperTestActif) === 1 && (toutExecuter || (minuteSlot % 15 === 0))) {
            const superBot = await assurerSuperRobotTest(clientDb, cfg);
            await executerSuperRobotOmnipotent(clientDb, superBot.id, superBot.username, cfg, { isTestServerBot: true });
            superBotProcessed = 1;
        }

        if (Number(cfg.botsActifs) !== 1) {
            if (ownsClient) await clientDb.query('COMMIT');
            return { active: superBotProcessed > 0, botsProcessed: superBotProcessed, vipBotsProcessed, superBotProcessed };
        }

        const maxServeur = Math.min(5, Math.max(1, parseInt(cfg.botsMaxServeur, 10) || 5));
        const nbBots = Math.max(0, Math.min(maxServeur, parseInt(cfg.nbBotsServeur, 10) || 5));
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

        let botsTraitesCeTick = 0;
        for (let bIdx = 0; bIdx < bots.length; bIdx++) {
            if (!toutExecuter && ((bIdx % cycleMinutes) !== (minuteSlot % cycleMinutes))) continue;
            const bot = bots.at(bIdx);
            if (bot.username === 'Magnat_Omega_IA') continue;
            const mineRes = await clientDb.query('SELECT * FROM mines WHERE user_id = $1 FOR UPDATE', [bot.id]);
            if (mineRes.rows.length === 0) continue;

            botsTraitesCeTick += 1;
            const profil = getProfilRobot(bIdx);
            const mine = mineRes.rows.at(0);
            let argent = parseFloat(mine.argent) || 0;
            let stockOr = parseFloat(mine.stock_or) || 0;
            let mineurs = parseInt(mine.mineurs, 10) || 0;
            let conducteurs = parseInt(mine.conducteurs, 10) || 0;
            let mecaniciens = parseInt(mine.mecaniciens, 10) || 0;
            let chefsEquipe = parseInt(mine.chefs_equipe, 10) || 0;
            let detecteur = parseInt(mine.detecteur_niveau, 10) || 0;
            let niveau = Math.max(1, parseInt(mine.niveau, 10) || 1);
            let rangEntreprise = Math.max(1, parseInt(mine.rang_entreprise, 10) || 1);
            let prestige = parseInt(mine.prestige_points, 10) || 0;
            let moral = Math.min(100, Math.max(65, (parseFloat(mine.moral) || 80) + 2));
            let marketingPoints = parseFloat(mine.marketing_points) || 10;
            let parcelleActive = parseInt(mine.parcelle_active, 10) || 0;
            let factureAttente = parseFloat(mine.facture_en_attente) || 0;
            const cadresBot = Array.isArray(mine.cadres) ? [...mine.cadres] : new Array();
            const rdLevelsBot = (mine.research_levels && typeof mine.research_levels === 'object') ? { ...mine.research_levels } : {};
            const parcelles = Array.isArray(mine.parcelles) ? mine.parcelles : genererParcellesInitiales();
            const actionsBot = new Array();

            // 1. Présence en ligne réaliste, application du palier de boost VIP & règlement facture
            await clientDb.query('UPDATE users SET last_active_at = NOW() WHERE id = $1', [bot.id]);
            if (profil.boost === 'PASS_VIP') {
                await clientDb.query(`UPDATE mines SET vip_until = GREATEST(COALESCE(vip_until, NOW()), NOW()) + INTERVAL '48 hours' WHERE user_id = $1`, [bot.id]);
            } else if (profil.boost === 'TURBO_20') {
                await clientDb.query(`UPDATE mines SET vip_turbo_until = GREATEST(COALESCE(vip_turbo_until, NOW()), NOW()) + INTERVAL '12 hours' WHERE user_id = $1`, [bot.id]);
            } else if (profil.boost === 'VIP_COMPLET') {
                await clientDb.query(
                    `UPDATE mines SET vip_until = GREATEST(COALESCE(vip_until, NOW()), NOW()) + INTERVAL '48 hours',
                                       vip_turbo_until = GREATEST(COALESCE(vip_turbo_until, NOW()), NOW()) + INTERVAL '12 hours',
                                       vip_bot_mode = 3,
                                       vip_bot_until = GREATEST(COALESCE(vip_bot_until, NOW()), NOW()) + INTERVAL '48 hours'
                     WHERE user_id = $1`,
                    [bot.id]
                );
            }

            if (factureAttente > 0 && argent >= factureAttente) {
                actionsBot.push(`Facture réglée (-${Math.round(factureAttente).toLocaleString()} €)`);
                argent -= factureAttente;
                factureAttente = 0;
            }

            // 2. Effectifs orpaillage & détecteur selon la stratégie du robot
            const maxMineursBot = profil.cibleMineurs || 10;
            if (mineurs < maxMineursBot && argent > coutMineur * 4) {
                const ajout = Math.min(maxMineursBot - mineurs, 2);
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

            // 3. Purge des doublons accumulés (max 2 engins par maillon) & maintenance de la flotte existante
            const fleetRes = await clientDb.query('SELECT * FROM player_fleet WHERE owner_id = $1 ORDER BY vitesse_max_th DESC, id ASC', [bot.id]);
            const flotteBrute = fleetRes.rows;
            const compteurCatBot = {};
            const idsAPurger = new Array();
            const flotte = new Array();

            const MAILLONS_PURGE = new Array('Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage');
            const getCleCatBot = (cat) => {
                const cLow = (cat || '').toLowerCase();
                if (cLow.includes('décap') || cLow.includes('decap')) return 'Décapage';
                if (cLow.includes('forag')) return 'Forage';
                if (cLow.includes('transport')) return 'Transport';
                if (cLow.includes('charg')) return 'Chargement';
                if (cLow.includes('trém') || cLow.includes('trem')) return 'Trémie';
                if (cLow.includes('convoy')) return 'Convoyeur';
                if (cLow.includes('traitement')) return 'Traitement';
                if (cLow.includes('lavage')) return 'Lavage';
                if (cLow.includes('excav') || cLow.includes('pelle')) return 'Excavation';
                return 'Autre';
            };
            const nbActuelsParMaillon = MAILLONS_PURGE.map(m => flotteBrute.filter(e => getCleCatBot(e.categorie) === m).length);
            const minChaineActuel = Math.max(1, Math.min(...nbActuelsParMaillon));

            for (const eng of flotteBrute) {
                const cleCat = getCleCatBot(eng.categorie);
                const maxAutoriseCat = (cleCat === 'Décapage' || cleCat === 'Forage')
                    ? 1
                    : (MAILLONS_PURGE.includes(cleCat) ? (minChaineActuel + 1) : 2);
                compteurCatBot[cleCat] = (compteurCatBot[cleCat] || 0) + 1;
                if (compteurCatBot[cleCat] > maxAutoriseCat) {
                    idsAPurger.push(eng.id);
                } else {
                    flotte.push(eng);
                }
            }

            if (idsAPurger.length > 0) {
                await clientDb.query(`DELETE FROM player_fleet WHERE owner_id = $1 AND id = ANY($2::int[])`, [bot.id, idsAPurger]);
                actionsBot.push(`Purge ${idsAPurger.length} engin(s) en surplus`);
            }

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

            // 4. Ajustement RH réaliste (2 conducteurs/engin roulant actif, 1 mécano/installation fixe + atelier)
            const estFixeBot = (cat) => {
                const c = (cat || '').toLowerCase();
                return c.includes('trém') || c.includes('trem') || c.includes('convoy') || c.includes('traitement') || c.includes('lavage');
            };
            const actifsBot = flotte.filter(e => e.statut === 'ACTIF' && parseInt(e.parcelle_index, 10) >= 0);
            const nbFixesBot = actifsBot.filter(e => estFixeBot(e.categorie)).length;
            const nbRoulantsBot = actifsBot.length - nbFixesBot;
            const condRequis = nbRoulantsBot * (parseInt(cfg.conducteursRequisParEngin, 10) || 2);
            if (conducteurs < condRequis && argent > coutConducteur * 3) {
                const diffCond = Math.min(4, condRequis - conducteurs);
                conducteurs += diffCond;
                argent -= diffCond * coutConducteur;
            } else if (conducteurs > condRequis + 2) {
                conducteurs = condRequis;
            }
            const mecRequis = nbFixesBot + Math.ceil(nbRoulantsBot / (parseInt(cfg.enginsParMecano, 10) || 3));
            if (mecaniciens < mecRequis && argent > coutMecano * 3) {
                mecaniciens += 1;
                argent -= coutMecano;
            } else if (mecaniciens > mecRequis + 2) {
                mecaniciens = mecRequis;
            }
            const totalOuvriers = conducteurs + mecaniciens;
            const chefsRequis = totalOuvriers > 0 ? Math.ceil(totalOuvriers / (parseInt(cfg.ouvriersParChef, 10) || 8)) : 0;
            if (chefsEquipe < chefsRequis && argent > coutChef * 3) {
                chefsEquipe += 1;
                argent -= coutChef;
            } else if (chefsEquipe > chefsRequis + 1) {
                chefsEquipe = chefsRequis;
            }

            // 4 bis. Cadres de Direction & Laboratoire R&D progressifs
            const TOUS_CADRES_BOT = new Array('DAF', 'GEOLOGUE', 'METALLURGISTE', 'MAINTENANCE', 'HSE', 'RSE');
            const coutCadreBot = parseFloat(cfg.coutRecrutementCadre) || 15000;
            for (const codeCadre of TOUS_CADRES_BOT) {
                if (!cadresBot.includes(codeCadre) && argent > coutCadreBot * 2.2) {
                    cadresBot.push(codeCadre);
                    argent -= coutCadreBot;
                    actionsBot.push(`Recrutement ${codeCadre}`);
                    break;
                }
            }
            const TECHS_RD_BOT = new Array('rendement_lavage', 'economie_carburant', 'economie_eau', 'longevite_engins', 'forage_profond');
            const coutRdBaseBot = parseFloat(cfg.coutBaseRecherche) || 25000;
            const multRdBot = parseFloat(cfg.multCoutRecherche) || 2.2;
            const maxRdAutorise = niveau * (parseInt(cfg.niveauxRdParNiveauJoueur, 10) || 5);
            const coeffReserveRd = profil.prioriteRD ? 2.0 : 3.2;
            for (const tech of TECHS_RD_BOT) {
                const nivTech = parseInt(rdLevelsBot[tech], 10) || 0;
                if (nivTech < maxRdAutorise) {
                    const coutTech = Math.round(coutRdBaseBot * Math.pow(multRdBot, nivTech));
                    if (argent > coutTech * coeffReserveRd) {
                        rdLevelsBot[tech] = nivTech + 1;
                        argent -= coutTech;
                        actionsBot.push(`R&D ${tech} Niv.${nivTech + 1}`);
                        break;
                    }
                }
            }

            // 5. Développement de la flotte : compléter en priorité les 7 maillons de la chaîne d'extraction
            const MAILLONS_CHAINE = new Array('Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage');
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

            const coeffTonnageBot = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 2.0), niveau - 1);
            const fosseActiveBot = parcelles.at(parcelleActive);
            const masseChantierBot = (fosseActiveBot && fosseActiveBot.estDecapee === false && (parseFloat(fosseActiveBot.sterilesRestants) || 0) > 0)
                ? (parseFloat(fosseActiveBot.sterilesRestants) || 1000)
                : (parseFloat(fosseActiveBot?.reserveReelle) || 1500);
            const plafondDebitBotTh = Math.max(Math.round(60 * coeffTonnageBot), Math.round(masseChantierBot / 0.5));

            if (catalogue.length > 0) {
                if (maillonsManquants.length > 0) {
                    for (const mManquant of maillonsManquants) {
                        const candidat = catalogue.find(c => normCat(c.categorie) === mManquant && argent >= parseFloat(c.prix_neuf));
                        if (candidat) {
                            const prixAchat = parseFloat(candidat.prix_neuf);
                            argent -= prixAchat;
                            maillonsPresents.add(mManquant);
                            const prodNiv = +(parseFloat(candidat.prod_tonnes || 0) * coeffTonnageBot).toFixed(1);
                            const vMinNiv = +(Math.max(1, (parseFloat(candidat.vitesse_min_th) || 3) * coeffTonnageBot)).toFixed(1);
                            const vMaxNiv = +(Math.max(2, (parseFloat(candidat.vitesse_max_th) || 5) * coeffTonnageBot)).toFixed(1);
                            const vitesseInit = +((vMinNiv + vMaxNiv) / 2).toFixed(1);
                            await clientDb.query(
                                `INSERT INTO player_fleet (owner_id, catalog_id, nom, categorie, gabarit, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, pieces_panne, parcelle_index, statut)
                                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ACTIF')`,
                                [bot.id, candidat.id, candidat.nom, candidat.categorie, candidat.gabarit || 'Petit', prodNiv, vMinNiv, vMaxNiv, vitesseInit, candidat.carburant_jour, candidat.usure_jour, candidat.pieces_panne || 1, parcelleActive]
                            );
                            flotte.push({ categorie: candidat.categorie, nom: candidat.nom, vitesse_max_th: vMaxNiv });
                            actionsBot.push(`Achat ${candidat.nom} [${mManquant}] (-${Math.round(prixAchat).toLocaleString()} €)`);
                        }
                    }
                } else {
                    const aBullStd = flotte.some(e => (e.categorie || '').toLowerCase().includes('décap') || (e.categorie || '').toLowerCase().includes('decap'));
                    let candidat = null;
                    if (!aBullStd) {
                        candidat = catalogue.find(c => ((c.categorie || '').toLowerCase().includes('décap') || (c.categorie || '').toLowerCase().includes('decap')) && argent >= parseFloat(c.prix_neuf) * 1.15);
                    } else {
                        const debitParMaillon = {};
                        for (const m of MAILLONS_CHAINE) {
                            const grp = flotte.filter(e => normCat(e.categorie) === m);
                            debitParMaillon[m] = grp.reduce((s, e) => s + (parseFloat(e.vitesse_max_th) || 0), 0);
                        }
                        const maillonFaible = [...MAILLONS_CHAINE]
                            .sort((a, b) => (debitParMaillon[a] || 0) - (debitParMaillon[b] || 0))
                            .at(0);
                        if (maillonFaible && (debitParMaillon[maillonFaible] || 0) < plafondDebitBotTh * 0.85) {
                            const offresMaillon = catalogue.filter(c => normCat(c.categorie) === maillonFaible && argent > parseFloat(c.prix_neuf) * 2.5);
                            candidat = offresMaillon.at(-1) || null;
                        }
                    }

                    if (candidat) {
                        const prixAchat = parseFloat(candidat.prix_neuf);
                        argent -= prixAchat;
                        const prodNiv = +(parseFloat(candidat.prod_tonnes || 0) * coeffTonnageBot).toFixed(1);
                        const vMinNiv = +(Math.max(1, (parseFloat(candidat.vitesse_min_th) || 3) * coeffTonnageBot)).toFixed(1);
                        const vMaxNiv = +(Math.max(2, (parseFloat(candidat.vitesse_max_th) || 5) * coeffTonnageBot)).toFixed(1);
                        const vitesseInit = +((vMinNiv + vMaxNiv) / 2).toFixed(1);
                        await clientDb.query(
                            `INSERT INTO player_fleet (owner_id, catalog_id, nom, categorie, gabarit, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, pieces_panne, parcelle_index, statut)
                             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ACTIF')`,
                            [bot.id, candidat.id, candidat.nom, candidat.categorie, candidat.gabarit || 'Petit', prodNiv, vMinNiv, vMaxNiv, vitesseInit, candidat.carburant_jour, candidat.usure_jour, candidat.pieces_panne || 1, parcelleActive]
                        );
                        flotte.push({ categorie: candidat.categorie, nom: candidat.nom, vitesse_max_th: vMaxNiv });
                        actionsBot.push(`Achat ${candidat.nom} [${normCat(candidat.categorie)}] (-${Math.round(prixAchat).toLocaleString()} €)`);
                    }
                }
            }

            // 5 bis. Synchronisation des débits t/h de la chaîne sur le maillon limitant
            const flotteBotSecRes = await clientDb.query(
                `SELECT id, categorie, vitesse_min_th, vitesse_max_th FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND parcelle_index = $2`,
                [bot.id, parcelleActive]
            );
            const debitsBotParEtape = {};
            for (const e of flotteBotSecRes.rows) {
                const m = normCat(e.categorie);
                if (!MAILLONS_CHAINE.includes(m)) continue;
                debitsBotParEtape[m] = (debitsBotParEtape[m] || 0) + (parseFloat(e.vitesse_max_th) || 0);
            }
            const valsBotEtapes = MAILLONS_CHAINE.map(m => debitsBotParEtape[m] || 0);
            const cibleSyncBot = valsBotEtapes.length === 7 && Math.min(...valsBotEtapes) > 0 ? Math.min(...valsBotEtapes) : 0;
            if (cibleSyncBot > 0) {
                for (const m of MAILLONS_CHAINE) {
                    const enginsEtape = flotteBotSecRes.rows.filter(e => normCat(e.categorie) === m);
                    const totMax = debitsBotParEtape[m] || 1;
                    const ratio = Math.min(1, cibleSyncBot / totMax);
                    for (const eng of enginsEtape) {
                        const vMin = parseFloat(eng.vitesse_min_th) || 2;
                        const vMax = parseFloat(eng.vitesse_max_th) || 5;
                        const vCible = Math.max(vMin, Math.min(vMax, +(vMax * ratio).toFixed(1)));
                        await clientDb.query('UPDATE player_fleet SET vitesse_reglee_th = $1 WHERE id = $2', [vCible, eng.id]);
                    }
                }
            }

            // 6. Réhabilitation des fosses épuisées + Prospection & ouverture 100 % BDD
            const tauxOuvBot = parseFloat(cfg.tauxOuvertureFossePct) || 0.30;
            const dureeEauBotMs = (parseFloat(cfg.dureeValiditePermisEauHeures) || 72) * 3600 * 1000;
            const aUnBullBot = flotte.some(e => (e.categorie || '').toLowerCase().includes('décap') || (e.categorie || '').toLowerCase().includes('decap'));

            for (let rIdx = 0; rIdx < parcelles.length; rIdx++) {
                const secR = parcelles.at(rIdx);
                if (secR && secR.estSondee && !secR.enCoursRehab && (parseFloat(secR.reserveReelle) || 0) <= 0) {
                    const prof = parseInt(secR.profondeurMetres, 10) || 20;
                    const coutRehab = Math.round((parseFloat(cfg.coutRehabilitationBase) || 3500) + prof * (parseFloat(cfg.coutRehabilitationParMetre) || 150));
                    if (argent > coutRehab * 1.8) {
                        argent -= coutRehab;
                        const multResNiv = Math.pow(parseFloat(cfg.multReserveParNiveau) || 2.5, niveau - 1);
                        secR.estSondee = false;
                        secR.estOuverte = false;
                        secR.estDecapee = false;
                        secR.reserveReelle = Math.round((Math.floor(Math.random() * 2500) + 1200) * multResNiv);
                        secR.pureteReelle = +(Math.random() * 7.5 + 3.0).toFixed(1);
                        marketingPoints += parseFloat(cfg.bonusMarketingRehabilitation) || 8;
                        actionsBot.push(`Réhabilitation Secteur ${String.fromCharCode(65 + rIdx)}`);
                    }
                }
            }

            const fosseCourante = parcelles.at(parcelleActive);
            if (fosseCourante && (parseFloat(fosseCourante.reserveReelle) || 0) < 250) {
                const idxSuivant = parcelles.findIndex((p, i) => i !== parcelleActive && (parseFloat(p.reserveReelle) || 0) >= 250);
                if (idxSuivant >= 0) {
                    const fosseSuiv = parcelles.at(idxSuivant);
                    if (!fosseSuiv.estOuverte) {
                        const resEst = parseFloat(fosseSuiv.reserveReelle) || 1000;
                        const purEst = parseFloat(fosseSuiv.pureteReelle) || 3.0;
                        const coutOuvBot = Math.max(2000, Math.round(resEst * purEst * coursOr * tauxOuvBot));
                        if (argent > coutOuvBot * 1.3) {
                            const profM = parseInt(fosseSuiv.profondeurMetres, 10) || 20;
                            const ratioSt = (parseFloat(cfg.ratioSterilesDecapage) || 0.15) + (profM / 100) * (parseFloat(cfg.coeffSterilesPar100m) || 0.05);
                            const sterilesCalc = aUnBullBot ? Math.round(resEst * ratioSt) : 0;
                            fosseSuiv.estSondee = true;
                            fosseSuiv.estOuverte = true;
                            fosseSuiv.estDecapee = sterilesCalc <= 0;
                            fosseSuiv.sterilesTotal = sterilesCalc;
                            fosseSuiv.sterilesRestants = sterilesCalc;
                            fosseSuiv.permisEauStatut = 'ACCORDE';
                            fosseSuiv.permisEauExpireAt = new Date(Date.now() + dureeEauBotMs).toISOString();
                            argent -= coutOuvBot;
                            actionsBot.push(`Ouverture Secteur ${String.fromCharCode(65 + idxSuivant)} (-${coutOuvBot.toLocaleString()} €)`);
                        }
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

            // 6 ter. Participation au marché entre PDG (achat direct ou surenchère sur lots d'or attractifs)
            if (participerMarche && argent > 12000 && Math.random() < 0.35) {
                const lotsPdgRes = await clientDb.query(`
                    SELECT g.*, us.username AS seller_name
                    FROM gold_market_listings g
                    JOIN users us ON us.id = g.seller_id
                    WHERE g.seller_id <> $1
                      AND g.expires_at > NOW()
                      AND g.quantite_grammes >= 1
                    ORDER BY (g.prix_actuel / GREATEST(1, g.quantite_grammes)) ASC
                    LIMIT 3
                    FOR UPDATE OF g
                `, [bot.id]);

                const commPctBot = parseFloat(cfg.commissionBrocantePct) || 0.05;
                const pasMinBot = parseFloat(cfg.pasEnchereMinPct) || 0.05;

                for (const lotPdg of lotsPdgRes.rows) {
                    const qteLot = parseFloat(lotPdg.quantite_grammes) || 0;
                    const prixLot = parseFloat(lotPdg.prix_actuel) || 0;
                    const prixGrLot = qteLot > 0 ? (prixLot / qteLot) : 9999;

                    if (lotPdg.mode_vente === 'VENTE_DIRECTE' && prixGrLot <= coursOr * 1.05) {
                        const maxAchetableG = Math.min(Math.floor(qteLot), Math.floor((argent * 0.25) / Math.max(1, prixGrLot)));
                        const qteAchat = Math.min(maxAchetableG, Math.max(5, Math.floor(qteLot * 0.5)));
                        const coutAchat = +(qteAchat * prixGrLot).toFixed(2);

                        if (qteAchat >= 1 && argent >= coutAchat + 5000) {
                            const netVendeur = +(coutAchat * (1 - commPctBot)).toFixed(2);
                            const resteG = +(qteLot - qteAchat).toFixed(2);
                            const restePrix = +(resteG * prixGrLot).toFixed(2);

                            argent -= coutAchat;
                            stockOr += qteAchat;
                            await clientDb.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [netVendeur, lotPdg.seller_id]);

                            if (resteG < 1) {
                                await clientDb.query('DELETE FROM gold_market_listings WHERE id = $1', [lotPdg.id]);
                            } else {
                                await clientDb.query('UPDATE gold_market_listings SET quantite_grammes = $1, prix_actuel = $2 WHERE id = $3', [resteG, restePrix, lotPdg.id]);
                            }

                            await clientDb.query(
                                `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, quantite_vendue, prix_unitaire, montant_net, marge_demandee, statut, resolved_at)
                                 VALUES ($1, NULL, $2, $3, $3, $4, $5, 0, 'VENDU', NOW())`,
                                [lotPdg.seller_id, `🤝 Vente Directe (${bot.username})`, qteAchat, +prixGrLot.toFixed(2), netVendeur]
                            );
                            await clientDb.query(
                                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                                [lotPdg.seller_id, lotPdg.seller_name, `💰 ${bot.username} vous a acheté ${qteAchat} g d'or en vente directe (+${Math.round(netVendeur).toLocaleString()} € net) !`]
                            );
                            actionsBot.push(`Achat ${qteAchat}g à ${lotPdg.seller_name} (${prixGrLot.toFixed(2)} €/g)`);
                            break;
                        }
                    } else if (lotPdg.mode_vente === 'ENCHERE' && Number(lotPdg.highest_bidder_id) !== Number(bot.id)) {
                        const offreEnchere = lotPdg.highest_bidder_id ? Math.ceil(prixLot * (1 + pasMinBot)) : Math.ceil(prixLot);
                        const prixGrOffre = qteLot > 0 ? (offreEnchere / qteLot) : 9999;
                        if (prixGrOffre <= coursOr * 1.08 && argent >= offreEnchere + 5000) {
                            if (lotPdg.highest_bidder_id) {
                                await clientDb.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [prixLot, lotPdg.highest_bidder_id]);
                            }
                            argent -= offreEnchere;
                            await clientDb.query(
                                `UPDATE gold_market_listings SET prix_actuel = $1, highest_bidder_id = $2 WHERE id = $3`,
                                [offreEnchere, bot.id, lotPdg.id]
                            );
                            await clientDb.query(
                                `INSERT INTO gold_market_bids (listing_id, bidder_id, bidder_name, montant) VALUES ($1, $2, $3, $4)`,
                                [lotPdg.id, bot.id, bot.username, offreEnchere]
                            );
                            actionsBot.push(`Enchère ${offreEnchere.toLocaleString()} € sur ${qteLot}g (${lotPdg.seller_name})`);
                            break;
                        }
                    }
                }
            }

            // 7. Vente d'or sur le marché réel à :55 avant la clôture 4h (ou vente partielle si coffre > 800 g)
            if (participerMarche && ((estFenetreVenteAvantCloture(cfg) && stockOr >= 25) || stockOr >= 800)) {
                const qteAVendre = Math.floor(stockOr * 0.75);
                if (qteAVendre >= 10) {
                    const clientCible = clientsDispos.at(bIdx % Math.max(1, clientsDispos.length));
                    if (clientCible && parseFloat(clientCible.demande_grammes) >= qteAVendre) {
                        const margeBot = +((Math.random() * 0.08) - 0.02 + (profil.margeOffset || 0)).toFixed(3);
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

            // 8. Progression de niveau géologique (1 -> 10) puis Rang d'Entreprise avec mise à niveau réelle
            const palierBot = niveau < 10 ? niveau : (9 + rangEntreprise);
            const seuilBase = parseFloat(cfg.seuilPrestigePatrimoine) || 1000000;
            const multNiv = parseFloat(cfg.multiplicateurSeuilNiveau) || 2.5;
            const patrimoine = argent + (stockOr * coursOr);
            const seuilRequis = Math.round(seuilBase * Math.pow(multNiv, Math.max(0, palierBot - 1)));
            const blocageNivBot = parcelles.some(p => p && (p.enCoursForage || p.enCoursRehab));
            let niveauUpLog = '';

            if (patrimoine >= seuilRequis && !blocageNivBot) {
                const gainPrestigeNiv = parseInt(cfg.bonusPrestigePassageNiveau, 10) || 100;
                prestige += gainPrestigeNiv;
                if (niveau < 10) {
                    niveau += 1;
                    const profAjout = parseInt(cfg.profondeurParNiveauMetres, 10) || 100;
                    const coeffRes = Math.pow(parseFloat(cfg.multReserveParNiveau) || 2.5, niveau - 1);
                    const coeffEng = Math.pow(parseFloat(cfg.multTonnageEnginParNiveau) || 2.0, niveau - 1);

                    const nouvParcs = genererParcellesInitiales();
                    for (let idxP = 0; idxP < nouvParcs.length; idxP++) {
                        const np = nouvParcs.at(idxP);
                        np.profondeurMetres = (parseInt(np.profondeurMetres, 10) || 20) + (niveau - 1) * profAjout;
                        np.reserveReelle = Math.round((parseFloat(np.reserveReelle) || 1500) * coeffRes);
                    }
                    parcelles.length = 0;
                    parcelles.push(...nouvParcs);
                    parcelleActive = 0;

                    const fleetUpBotRes = await clientDb.query(
                        `SELECT f.id, c.prod_tonnes, c.vitesse_min_th, c.vitesse_max_th
                         FROM player_fleet f
                         JOIN equipment_catalog c ON c.id = f.catalog_id
                         WHERE f.owner_id = $1 AND f.statut IN ('ACTIF', 'INACTIF', 'EN_PANNE', 'EN_REPARATION')`,
                        [bot.id]
                    );
                    for (const fEng of fleetUpBotRes.rows) {
                        const nProd = Math.round((parseFloat(fEng.prod_tonnes) || 10) * coeffEng);
                        const nMin = +(parseFloat(fEng.vitesse_min_th) * coeffEng).toFixed(1);
                        const nMax = +(parseFloat(fEng.vitesse_max_th) * coeffEng).toFixed(1);
                        await clientDb.query(
                            `UPDATE player_fleet SET parcelle_index = 0, prod_tonnes = $1, vitesse_min_th = $2, vitesse_max_th = $3, vitesse_reglee_th = $3 WHERE id = $4`,
                            [nProd, nMin, nMax, fEng.id]
                        );
                    }
                    niveauUpLog = `🏆 Passage au Niveau Géologique ${niveau}/10`;
                } else {
                    rangEntreprise += 1;
                    niveauUpLog = `👑 Passage au Rang d'Entreprise ${rangEntreprise}`;
                }
            }

            // 6 bis. Sonder rapidement une 2e concession si nécessaire (débloque les primes de missions 1 -> 6)
            const nbSondeesBot = parcelles.filter(p => p && p.estSondee).length;
            if (nbSondeesBot < 2) {
                const idxVierge = parcelles.findIndex((p, i) => i > 0 && p && !p.estSondee && !p.enCoursForage);
                if (idxVierge >= 0) {
                    const secV = parcelles.at(idxVierge);
                    const profCarBot = parseInt(secV.profondeurMetres, 10) || 20;
                    const coutCarBotBrut = (parseFloat(cfg.coutCarottage) || 400) * niveau + (profCarBot * 15);
                    const coutCarotBot = cadresBot.includes('GEOLOGUE') ? Math.round(coutCarBotBrut * 0.7) : coutCarBotBrut;
                    if (argent >= coutCarotBot + 1500) {
                        argent -= coutCarotBot;
                        secV.estSondee = true;
                        secV.enCoursForage = false;
                        actionsBot.push(`Carottage Secteur ${String.fromCharCode(65 + idxVierge)} (-${coutCarotBot.toLocaleString()} €)`);
                    }
                }
            }

            // 7 bis. Vente express au Promoteur si chaîne 7/7 incomplète et besoin de trésorerie pour finir la chaîne
            const manquantsCheck = MAILLONS_CHAINE.filter(m => !maillonsPresents.has(m));
            if (manquantsCheck.length > 0 && stockOr >= 20) {
                const qteUrgence = Math.floor(stockOr);
                const prixPromoUrg = +(coursOr * tauxPromo).toFixed(2);
                const netUrgence = +(qteUrgence * prixPromoUrg * (1 - taxeBase)).toFixed(2);
                stockOr -= qteUrgence;
                argent += netUrgence;
                actionsBot.push(`Vente express Promoteur ${qteUrgence}g (+${Math.round(netUrgence).toLocaleString()} €)`);

                for (const mManquant of manquantsCheck) {
                    const candidat = catalogue.find(c => normCat(c.categorie) === mManquant && argent >= parseFloat(c.prix_neuf));
                    if (candidat) {
                        const prixAchat = parseFloat(candidat.prix_neuf);
                        argent -= prixAchat;
                        maillonsPresents.add(mManquant);
                        const vitesseInit = Math.round(((parseFloat(candidat.vitesse_min_th) || 3) + (parseFloat(candidat.vitesse_max_th) || 5)) / 2);
                        await clientDb.query(
                            `INSERT INTO player_fleet (owner_id, catalog_id, nom, categorie, gabarit, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, pieces_panne, parcelle_index, statut)
                             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ACTIF')`,
                            [bot.id, candidat.id, candidat.nom, candidat.categorie, candidat.gabarit || 'Petit', candidat.prod_tonnes, candidat.vitesse_min_th, candidat.vitesse_max_th, vitesseInit, candidat.carburant_jour, candidat.usure_jour, candidat.pieces_panne || 1, parcelleActive]
                        );
                        flotte.push({ categorie: candidat.categorie, nom: candidat.nom });
                        actionsBot.push(`Achat ${candidat.nom} [${mManquant}] (-${Math.round(prixAchat).toLocaleString()} €)`);
                    }
                }
            }

            const manquantsApres = MAILLONS_CHAINE.filter(m => !maillonsPresents.has(m));
            const etatChaineBot = manquantsApres.length === 0
                ? 'Chaîne 7/7 ✅'
                : `Chaîne ${7 - manquantsApres.length}/7 (Manque : ${manquantsApres.join(', ')})`;
            const detailActions = actionsBot.length > 0 ? `Actions : ${actionsBot.join(', ')} • ` : '';
            const tagBoost = profil.boost !== 'STANDARD' ? ` [${profil.boost}]` : '';
            const resumeBot = new Array(
                `${profil.label}${tagBoost}`,
                niveauUpLog,
                `${detailActions}Trésorerie : ${Math.round(argent).toLocaleString()} €`,
                `Coffre : ${Math.round(stockOr).toLocaleString()} g`,
                `Flotte : ${flotte.length} engin(s) (${etatChaineBot}) sur Secteur ${String.fromCharCode(65 + parcelleActive)}`
            ).filter(Boolean).join(' • ');

            await clientDb.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'BOT', $3)`,
                [bot.id, bot.username, `🤖 Tour IA exécuté — ${resumeBot}`]
            );
            await clientDb.query(
                `DELETE FROM player_logs WHERE user_id = $1 AND id NOT IN (SELECT id FROM player_logs WHERE user_id = $1 ORDER BY id DESC LIMIT 30)`,
                [bot.id]
            );

            await clientDb.query(
                `UPDATE mines SET argent = $1, stock_or = $2, mineurs = $3, conducteurs = $4, mecaniciens = $5, chefs_equipe = $6, detecteur_niveau = $7, cadres = $8::jsonb, research_levels = $9::jsonb, niveau = $10, rang_entreprise = $11, prestige_points = $12, moral = $13, marketing_points = $14, parcelles = $15::jsonb, parcelle_active = $16, facture_en_attente = $17, updated_at = NOW()
                 WHERE user_id = $18`,
                [
                    +argent.toFixed(2),
                    +stockOr.toFixed(2),
                    mineurs,
                    conducteurs,
                    mecaniciens,
                    chefsEquipe,
                    detecteur,
                    JSON.stringify(cadresBot),
                    JSON.stringify(rdLevelsBot),
                    niveau,
                    rangEntreprise,
                    prestige,
                    moral,
                    +marketingPoints.toFixed(1),
                    JSON.stringify(parcelles),
                    parcelleActive,
                    +factureAttente.toFixed(2),
                    bot.id
                ]
            );

            await verifierEtEncaisserMissionsBot(clientDb, bot.id, bot.username, cfg);
        }

        if (ownsClient) await clientDb.query('COMMIT');
        return { active: true, botsProcessed: botsTraitesCeTick, totalBotsActifs: bots.length, vipBotsProcessed };
    } catch (err) {
        if (ownsClient) await clientDb.query('ROLLBACK');
        console.error('Erreur executerTourBots :', err);
        throw err;
    } finally {
        if (ownsClient) clientDb.release();
    }
}

module.exports = { assurerRobotsServeur, executerTourBots, executerContremaitresVip, executerSuperRobotOmnipotent, getProfilRobot };


