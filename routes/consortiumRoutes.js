const express = require('express');
const router = express.Router();
const { pool } = require('../config/db');
const { getGameConfig } = require('../config/gameConfig');
const { synchroniserCompteTchatGC } = require('./authRoutes');

function requireAuth(req, res, next) {
    const uid = req.session && (req.session.userId || (req.session.user && req.session.user.id));
    if (!uid) return res.status(401).json({ error: 'Non connecté' });
    req.session.userId = uid;
    next();
}

const CATALOGUE_MEGAPROJETS = [
    { titre: 'Galerie Pilote — Filon Régional (600 m)', profondeur: 600, objectif: 750000, prestige: 100, dureeHeures: 2, multOr: 1 },
    { titre: 'Fosse Géante — Extension Nord (800 m)', profondeur: 800, objectif: 2500000, prestige: 220, dureeHeures: 4, multOr: 2.5 },
    { titre: 'Super Pit Abyssal — Veine Profonde (1 000 m)', profondeur: 1000, objectif: 10000000, prestige: 500, dureeHeures: 6, multOr: 6 },
    { titre: 'Complexe Métallurgique Continental (1 200 m)', profondeur: 1200, objectif: 35000000, prestige: 1200, dureeHeures: 9, multOr: 15 },
    { titre: 'Cratère Tectonique — Noyau Aurifère (1 500 m)', profondeur: 1500, objectif: 100000000, prestige: 3000, dureeHeures: 12, multOr: 35 }
];

const ETAPES_CHANTIER_MEGAPROJET = [
    { num: 1, nom: 'Forage & Reconnaissance', slots: 2, categories: ['Forage'], labelCategories: 'Foreuse (Forage)' },
    { num: 2, nom: 'Décapage & Terrassement', slots: 2, categories: ['Décapage', 'Excavation'], labelCategories: 'Bulldozer (Décapage) ou Excavatrice' },
    { num: 3, nom: 'Extraction & Logistique', slots: 3, categories: ['Transport', 'Chargement', 'Convoyeur'], labelCategories: 'Camion (Transport), Chargeuse ou Convoyeur' },
    { num: 4, nom: 'Traitement & Raffinage', slots: 3, categories: ['Trémie', 'Traitement', 'Lavage'], labelCategories: 'Trémie, Traitement ou Lavage' }
];

function correspondCategorieEtapeMegaprojet(catEngin, etapeObj) {
    if (!etapeObj || !Array.isArray(etapeObj.categories)) return true;
    const c = (catEngin || '').toLowerCase();
    return etapeObj.categories.some(reqCat => c.includes(reqCat.toLowerCase()));
}

async function finaliserMegaprojetsTermines(cfg) {
    const partCoffrePct = parseFloat(cfg.partTresorerieMegaprojetPct) || 0.15;
    const pretsRes = await pool.query(`
        SELECT cp.*, c.tag, c.nom AS consortium_nom
        FROM consortium_projects cp
        JOIN consortiums c ON c.id = cp.consortium_id
        WHERE cp.statut = 'EN_CONSTRUCTION'
          AND (
              (cp.etape_fin_at IS NOT NULL AND cp.etape_fin_at <= NOW())
              OR (cp.etape_fin_at IS NULL AND cp.construction_fin_at IS NOT NULL AND cp.construction_fin_at <= NOW())
          )
    `);

    for (const proj of pretsRes.rows) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const lockRes = await client.query(
                `SELECT * FROM consortium_projects WHERE id = $1 AND statut = 'EN_CONSTRUCTION' FOR UPDATE`,
                [proj.id]
            );
            if (lockRes.rows.length === 0) {
                await client.query('ROLLBACK');
                continue;
            }
            const p = lockRes.rows.at(0);
            const etapeCourante = Math.max(1, parseInt(p.etape_actuelle, 10) || 1);

            // Libérer les engins déployés sur l'étape qui se termine
            await client.query(
                `UPDATE player_fleet SET statut = 'ACTIF', parcelle_index = -1
                 WHERE id IN (SELECT fleet_id FROM consortium_project_boosts WHERE project_id = $1)`,
                [p.id]
            );
            await client.query('DELETE FROM consortium_project_boosts WHERE project_id = $1', [p.id]);

            // Si ce n'est pas encore la 4e et dernière étape, passer à l'étape suivante !
            if (p.etape_fin_at && etapeCourante < ETAPES_CHANTIER_MEGAPROJET.length) {
                const prochaineEtape = etapeCourante + 1;
                const totalMs = Math.max(3600000, parseInt(p.construction_total_ms, 10) || 4 * 3600 * 1000);
                const dureeEtapeMs = Math.round(totalMs / ETAPES_CHANTIER_MEGAPROJET.length);
                const nouvelleEtapeFin = new Date(Date.now() + dureeEtapeMs);
                const nouvelleFinTotale = new Date(Date.now() + dureeEtapeMs * (ETAPES_CHANTIER_MEGAPROJET.length - prochaineEtape + 1));
                const etapeInfo = ETAPES_CHANTIER_MEGAPROJET.at(prochaineEtape - 1);

                await client.query(
                    `UPDATE consortium_projects
                     SET etape_actuelle = $1,
                         etape_fin_at = $2,
                         construction_fin_at = $3,
                         boost_engins_count = 0
                     WHERE id = $4`,
                    [prochaineEtape, nouvelleEtapeFin, nouvelleFinTotale, p.id]
                );
                await logConsortium(
                    client,
                    p.consortium_id,
                    'Chantier',
                    `✅ Étape ${etapeCourante}/4 achevée sur "${p.titre}" (engins restitués). Lancement de l'Étape ${prochaineEtape}/4 : ${etapeInfo?.nom || ''} !`
                );
                await client.query('COMMIT');
                continue;
            }

            // Sinon, Étape 4/4 terminée : livraison finale du mégaprojet !
            const bonusCoffre = Math.round(parseFloat(p.objectif_euros) * partCoffrePct);

            await client.query(
                `UPDATE consortium_projects SET statut = 'TERMINE', completed_at = NOW() WHERE id = $1`,
                [p.id]
            );
            await client.query(
                `UPDATE consortiums SET prestige_alliance = prestige_alliance + $1, tresorerie = tresorerie + $2 WHERE id = $3`,
                [p.gain_prestige_alliance, bonusCoffre, p.consortium_id]
            );

            const contribsRes = await client.query(
                `SELECT cpc.user_id, cpc.montant_euros, u.username
                 FROM consortium_project_contributions cpc
                 JOIN users u ON u.id = cpc.user_id
                 WHERE cpc.project_id = $1`,
                [p.id]
            );
            const totalContrib = contribsRes.rows.reduce((s, m) => s + (parseFloat(m.montant_euros) || 0), 0) || 1;
            const recompenseTotale = parseFloat(p.recompense_totale) || 0;
            const recompenseOr = parseFloat(p.recompense_or_grammes) || 0;

            for (const m of contribsRes.rows) {
                const cEuros = parseFloat(m.montant_euros) || 0;
                if (cEuros <= 0) continue;
                const ratio = cEuros / totalContrib;
                const partGain = Math.round(ratio * recompenseTotale);
                const partOr = Math.round(ratio * recompenseOr);
                await client.query(
                    'UPDATE mines SET argent = argent + $1, stock_or = stock_or + $2 WHERE user_id = $3',
                    [partGain, partOr, m.user_id]
                );
                await client.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                    [m.user_id, m.username, `🏆 Mégaprojet "${p.titre}" livré ! Dividende : +${partGain.toLocaleString()} €${partOr > 0 ? ` + ${partOr.toLocaleString()} g d’or` : ''} !`]
                );
            }

            await logConsortium(client, p.consortium_id, 'Chantier', `🏆 Livraison de "${p.titre}" : ${recompenseTotale.toLocaleString()} € + ${Math.round(recompenseOr).toLocaleString()} g d’or redistribués, +${bonusCoffre.toLocaleString()} € au coffre !`);
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK');
            console.error('Erreur finalisation mégaprojet :', err);
        } finally {
            client.release();
        }
    }
}

function calculerStatsNiveauAlliance(niveau, cfg) {
    const niv = Math.max(1, Math.min(5, parseInt(niveau, 10) || 1));
    const maxBase = parseInt(cfg.maxMembresConsortium, 10) || 10;
    const bonusMembres = parseInt(cfg.bonusMembresParNiveauAlliance, 10) || 2;
    const bonusOrPct = (parseFloat(cfg.bonusAllianceOrParNiveauPct) || 0.02) * niv;
    const bonusCarbPct = (parseFloat(cfg.bonusAllianceCarburantParNiveauPct) || 0.02) * niv;
    const coutBase = parseFloat(cfg.coutBaseNiveauAlliance) || 250000;
    const multCout = parseFloat(cfg.multCoutNiveauAlliance) || 2.5;
    const coutProchainNiveau = niv < 5 ? Math.round(coutBase * Math.pow(multCout, niv - 1)) : 0;

    return {
        niveau: niv,
        maxMembres: maxBase + (niv - 1) * bonusMembres,
        bonusOrPct,
        bonusCarbPct,
        coutProchainNiveau
    };
}

async function logConsortium(db, consortiumId, actorName, details) {
    await db.query(
        'INSERT INTO consortium_logs (consortium_id, actor_name, details) VALUES ($1, $2, $3)',
        [consortiumId, actorName || 'Système', details]
    );
}

// =========================================================================
// 1. ÉTAT DU CONSORTIUM DU JOUEUR + LISTE DES ALLIANCES DU SERVEUR
// =========================================================================
router.get('/', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const cfg = getGameConfig();
    try {
        await finaliserMegaprojetsTermines(cfg);

        const mktRes = await pool.query('SELECT cours_or FROM market_state WHERE id = 1');
        const coursOr = parseFloat(mktRes.rows.at(0)?.cours_or) || parseFloat(cfg.coursOrInitial) || 60;

        const myMemRes = await pool.query(`
            SELECT cm.*, c.nom, c.tag, c.description, c.leader_id, c.tresorerie, c.prestige_alliance,
                   COALESCE(c.niveau_alliance, 1) AS niveau_alliance,
                   COALESCE(c.recrutement_ouvert, TRUE) AS recrutement_ouvert,
                   u.username AS leader_name
            FROM consortium_members cm
            JOIN consortiums c ON c.id = cm.consortium_id
            LEFT JOIN users u ON u.id = c.leader_id
            WHERE cm.user_id = $1
        `, [userId]);

        let myConsortium = null;
        let members = [];
        let projects = [];
        let activeProjectContribs = [];
        let activeProjectBoosts = [];
        let myAvailableFleet = [];
        let allianceStats = null;
        let consortiumLogs = [];
        let applications = [];
        let myPendingAppIds = [];

        if (myMemRes.rows.length > 0) {
            myConsortium = myMemRes.rows.at(0);
            const cid = myConsortium.consortium_id;
            allianceStats = calculerStatsNiveauAlliance(myConsortium.niveau_alliance, cfg);

            const memsRes = await pool.query(`
                SELECT cm.user_id, cm.role, cm.contribution_euros, cm.joined_at,
                       u.username, COALESCE(m.niveau, 1) AS niveau, COALESCE(m.prestige_points, 0) AS prestige_points
                FROM consortium_members cm
                JOIN users u ON u.id = cm.user_id
                LEFT JOIN mines m ON m.user_id = cm.user_id
                WHERE cm.consortium_id = $1
                ORDER BY CASE cm.role WHEN 'FONDATEUR' THEN 0 WHEN 'OFFICIER' THEN 1 ELSE 2 END,
                         cm.contribution_euros DESC, cm.joined_at ASC
            `, [cid]);
            members = memsRes.rows;

            const projRes = await pool.query(`
                SELECT * FROM consortium_projects
                WHERE consortium_id = $1
                ORDER BY CASE WHEN statut IN ('EN_COURS', 'EN_CONSTRUCTION') THEN 0 ELSE 1 END, id DESC
                LIMIT 15
            `, [cid]);
            projects = projRes.rows;

            const actifProj = projects.find(p => p.statut === 'EN_COURS' || p.statut === 'EN_CONSTRUCTION');
            if (actifProj) {
                const cProjRes = await pool.query(`
                    SELECT cpc.user_id, cpc.montant_euros, u.username
                    FROM consortium_project_contributions cpc
                    JOIN users u ON u.id = cpc.user_id
                    WHERE cpc.project_id = $1
                    ORDER BY cpc.montant_euros DESC
                `, [actifProj.id]);
                activeProjectContribs = cProjRes.rows;

                const boostsRes = await pool.query(`
                    SELECT cpb.id, cpb.user_id, cpb.fleet_id, cpb.reduction_pct, u.username, pf.nom AS engin_nom, pf.categorie
                    FROM consortium_project_boosts cpb
                    JOIN users u ON u.id = cpb.user_id
                    JOIN player_fleet pf ON pf.id = cpb.fleet_id
                    WHERE cpb.project_id = $1
                    ORDER BY cpb.id ASC
                `, [actifProj.id]);
                activeProjectBoosts = boostsRes.rows;

                if (actifProj.statut === 'EN_CONSTRUCTION') {
                    const flRes = await pool.query(`
                        SELECT id, nom, categorie, gabarit
                        FROM player_fleet
                        WHERE owner_id = $1 AND statut = 'ACTIF' AND COALESCE(parcelle_index, -1) < 0
                        ORDER BY id ASC
                    `, [userId]);
                    myAvailableFleet = flRes.rows;
                }
            }

            const logsRes = await pool.query(`
                SELECT id, actor_name, details, created_at
                FROM consortium_logs
                WHERE consortium_id = $1
                ORDER BY id DESC
                LIMIT 25
            `, [cid]);
            consortiumLogs = logsRes.rows;

            if (myConsortium.role === 'FONDATEUR' || myConsortium.role === 'OFFICIER') {
                const appRes = await pool.query(`
                    SELECT ca.id, ca.user_id, ca.message, ca.created_at,
                           u.username, COALESCE(m.niveau, 1) AS niveau, COALESCE(m.prestige_points, 0) AS prestige_points
                    FROM consortium_applications ca
                    JOIN users u ON u.id = ca.user_id
                    LEFT JOIN mines m ON m.user_id = ca.user_id
                    WHERE ca.consortium_id = $1
                    ORDER BY ca.created_at ASC
                `, [cid]);
                applications = appRes.rows;
            }
        } else {
            const myAppRes = await pool.query('SELECT consortium_id FROM consortium_applications WHERE user_id = $1', [userId]);
            myPendingAppIds = myAppRes.rows.map(r => Number(r.consortium_id));
        }

        const allRes = await pool.query(`
            SELECT c.id, c.nom, c.tag, c.description, c.tresorerie, c.prestige_alliance,
                   COALESCE(c.niveau_alliance, 1) AS niveau_alliance,
                   COALESCE(c.recrutement_ouvert, TRUE) AS recrutement_ouvert,
                   u.username AS leader_name,
                   (SELECT COUNT(*) FROM consortium_members cm WHERE cm.consortium_id = c.id) AS nb_membres
            FROM consortiums c
            LEFT JOIN users u ON u.id = c.leader_id
            ORDER BY COALESCE(c.niveau_alliance, 1) DESC, c.prestige_alliance DESC, c.tresorerie DESC
            LIMIT 30
        `);

        const allConsortiums = allRes.rows.map(c => ({
            ...c,
            max_membres: calculerStatsNiveauAlliance(c.niveau_alliance, cfg).maxMembres
        }));

        res.json({
            currentUserId: userId,
            coursOr,
            coutCreation: parseFloat(cfg.coutCreationConsortium) || 50000,
            maxMembres: parseInt(cfg.maxMembresConsortium, 10) || 10,
            bonusRoiPct: parseFloat(cfg.bonusRoiMegaprojetPct) || 0.35,
            partTresoreriePct: parseFloat(cfg.partTresorerieMegaprojetPct) || 0.15,
            bonusOrParNiveauPct: parseFloat(cfg.bonusAllianceOrParNiveauPct) || 0.02,
            bonusCarbParNiveauPct: parseFloat(cfg.bonusAllianceCarburantParNiveauPct) || 0.02,
            bonusDonOrMegaprojetPct: parseFloat(cfg.bonusDonOrMegaprojetPct) || 0.10,
            reductionTempsParEnginPct: parseFloat(cfg.reductionTempsMegaprojetParEnginPct) || 0.06,
            bonusOrMegaprojetBase: parseFloat(cfg.bonusOrMegaprojetGrammesBase) || 150,
            catalogueMegaprojets: CATALOGUE_MEGAPROJETS,
            etapesMegaprojet: ETAPES_CHANTIER_MEGAPROJET,
            myConsortium,
            allianceStats,
            members,
            projects,
            activeProjectContribs,
            activeProjectBoosts,
            myAvailableFleet,
            consortiumLogs,
            applications,
            myPendingAppIds,
            allConsortiums
        });
    } catch (err) {
        console.error('Erreur GET /api/consortium :', err);
        res.status(500).json({ error: 'Erreur chargement module Consortium' });
    }
});

// =========================================================================
// 2. CRÉER UN CONSORTIUM / ALLIANCE
// =========================================================================
router.post('/create', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const cfg = getGameConfig();
    const nom = (req.body.nom || '').trim();
    const tag = (req.body.tag || '').trim().toUpperCase();
    const description = (req.body.description || '').trim();

    if (nom.length < 3 || nom.length > 60) return res.status(400).json({ error: 'Le nom du Consortium doit faire entre 3 et 60 caractères.' });
    if (tag.length < 2 || tag.length > 6 || !/^[A-Z0-9]+$/.test(tag)) return res.status(400).json({ error: 'Le Tag doit contenir 2 à 6 lettres/chiffres majuscules.' });

    const cout = parseFloat(cfg.coutCreationConsortium) || 50000;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const dejaRes = await client.query('SELECT consortium_id FROM consortium_members WHERE user_id = $1', [userId]);
        if (dejaRes.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous appartenez déjà à un Consortium.' });
        }

        const mineRes = await client.query('SELECT argent FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        if (parseFloat(mineRes.rows.at(0).argent) < cout) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante (${cout.toLocaleString()} € requis pour fonder un Consortium).` });
        }

        await client.query('UPDATE mines SET argent = argent - $1 WHERE user_id = $2', [cout, userId]);
        const insCon = await client.query(
            `INSERT INTO consortiums (nom, tag, description, leader_id, tresorerie, prestige_alliance)
             VALUES ($1, $2, $3, $4, 0, 10) RETURNING id`,
            [nom, tag, description, userId]
        );
        const consortiumId = insCon.rows.at(0).id;

        await client.query(
            `INSERT INTO consortium_members (user_id, consortium_id, role, contribution_euros)
             VALUES ($1, $2, 'FONDATEUR', $3)`,
            [userId, consortiumId, cout]
        );

        const msg = `🤝 Consortium [${tag}] ${nom} fondé (-${cout.toLocaleString()} €) !`;
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
            [userId, userRes.rows.at(0).username, msg]
        );
        await logConsortium(client, consortiumId, userRes.rows.at(0).username, `🏛️ Fondation du Consortium [${tag}] ${nom}.`);

        await client.query('COMMIT');
        const uCreate = await pool.query('SELECT username, email FROM users WHERE id = $1', [userId]);
        if (uCreate.rows.length > 0) {
            await synchroniserCompteTchatGC(userId, uCreate.rows.at(0).username, uCreate.rows.at(0).email);
        }
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        if (err.code === '23505') return res.status(400).json({ error: 'Ce nom ou ce Tag de Consortium est déjà pris.' });
        console.error('Erreur POST /consortium/create :', err);
        res.status(500).json({ error: 'Erreur création Consortium' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 3. REJOINDRE UN CONSORTIUM EXISTANT
// =========================================================================
router.post('/join', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const consortiumId = parseInt(req.body.consortiumId, 10);
    const cfg = getGameConfig();
    const maxMembres = parseInt(cfg.maxMembresConsortium, 10) || 10;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const dejaRes = await client.query('SELECT consortium_id FROM consortium_members WHERE user_id = $1', [userId]);
        if (dejaRes.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Quittez d’abord votre Consortium actuel.' });
        }

        const conRes = await client.query('SELECT id, nom, tag, COALESCE(niveau_alliance, 1) AS niveau_alliance, COALESCE(recrutement_ouvert, TRUE) AS recrutement_ouvert FROM consortiums WHERE id = $1 FOR UPDATE', [consortiumId]);
        if (conRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Consortium introuvable.' });
        }
        if (!conRes.rows.at(0).recrutement_ouvert) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Ce Consortium recrute uniquement sur candidature.' });
        }

        const capaciteMax = calculerStatsNiveauAlliance(conRes.rows.at(0).niveau_alliance, cfg).maxMembres || maxMembres;
        const cntRes = await client.query('SELECT COUNT(*) AS nb FROM consortium_members WHERE consortium_id = $1', [consortiumId]);
        if (parseInt(cntRes.rows.at(0).nb, 10) >= capaciteMax) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Ce Consortium a atteint sa capacité maximale (${capaciteMax} PDG).` });
        }

        await client.query(
            `INSERT INTO consortium_members (user_id, consortium_id, role) VALUES ($1, $2, 'MEMBRE')`,
            [userId, consortiumId]
        );
        await client.query('DELETE FROM consortium_applications WHERE user_id = $1', [userId]);

        const uJoin = await client.query('SELECT username, email FROM users WHERE id = $1', [userId]);
        if (uJoin.rows.length > 0) {
            await logConsortium(client, consortiumId, uJoin.rows.at(0).username, `🤝 ${uJoin.rows.at(0).username} a rejoint le Consortium.`);
        }

        await client.query('COMMIT');
        if (uJoin.rows.length > 0) {
            await synchroniserCompteTchatGC(userId, uJoin.rows.at(0).username, uJoin.rows.at(0).email);
        }
        const c = conRes.rows.at(0);
        res.json({ success: true, message: `🤝 Vous avez rejoint le Consortium [${c.tag}] ${c.nom} !` });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur adhésion Consortium' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 4. LANCER UN MÉGAPROJET COOPÉRATIF (FONDATEUR / OFFICIER UNIQUEMENT)
// =========================================================================
router.post('/start-project', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const idx = parseInt(req.body.projetIndex, 10);
    const modele = CATALOGUE_MEGAPROJETS.at(idx);
    if (!modele) return res.status(400).json({ error: 'Mégaprojet invalide.' });

    const cfg = getGameConfig();
    const roi = parseFloat(cfg.bonusRoiMegaprojetPct) || 0.35;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const memRes = await client.query('SELECT consortium_id, role FROM consortium_members WHERE user_id = $1', [userId]);
        if (memRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Vous n’êtes membre d’aucun Consortium.' });
        }
        const { consortium_id: cid, role } = memRes.rows.at(0);
        if (role !== 'FONDATEUR' && role !== 'OFFICIER') {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Seuls le Fondateur et les Officiers peuvent lancer un mégaprojet.' });
        }

        const enCoursRes = await client.query(
            `SELECT id FROM consortium_projects WHERE consortium_id = $1 AND statut IN ('EN_COURS', 'EN_CONSTRUCTION')`,
            [cid]
        );
        if (enCoursRes.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Un mégaprojet coopératif est déjà en cours dans votre Consortium.' });
        }

        const recompense = Math.round(modele.objectif * (1 + roi));
        const orBase = parseFloat(cfg.bonusOrMegaprojetGrammesBase) || 150;
        const recompenseOr = Math.round(orBase * (modele.multOr || 1));
        const totalMs = Math.max(1, modele.dureeHeures || 4) * 3600 * 1000;

        await client.query(
            `INSERT INTO consortium_projects (consortium_id, titre, profondeur_metres, objectif_euros, actuel_euros, recompense_totale, recompense_or_grammes, gain_prestige_alliance, construction_total_ms, statut)
             VALUES ($1, $2, $3, $4, 0, $5, $6, $7, $8, 'EN_COURS')`,
            [cid, modele.titre, modele.profondeur, modele.objectif, recompense, recompenseOr, modele.prestige, totalMs]
        );

        const uStart = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        await logConsortium(client, cid, uStart.rows.at(0)?.username, `🏗️ Lancement du mégaprojet "${modele.titre}" (${modele.objectif.toLocaleString()} €).`);

        await client.query('COMMIT');
        res.json({ success: true, message: `🏗️ Mégaprojet lancé : ${modele.titre} (Objectif : ${modele.objectif.toLocaleString()} €) !` });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur lancement mégaprojet' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5. INVESTIR EN EUROS DANS LE MÉGAPROJET (DÉCLENCHE LA PHASE CONSTRUCTION À 100%)
// =========================================================================
router.post('/contribute', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const montant = Math.round(parseFloat(req.body.montant) || 0);
    if (montant < 1000) return res.status(400).json({ error: 'Contribution minimale : 1 000 €.' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const memRes = await client.query('SELECT * FROM consortium_members WHERE user_id = $1 FOR UPDATE', [userId]);
        if (memRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Vous n’êtes membre d’aucun Consortium.' });
        }
        const cid = memRes.rows.at(0).consortium_id;

        const projRes = await client.query(
            `SELECT * FROM consortium_projects WHERE consortium_id = $1 AND statut = 'EN_COURS' FOR UPDATE`,
            [cid]
        );
        if (projRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Aucun mégaprojet en phase de financement.' });
        }
        const proj = projRes.rows.at(0);

        const mineRes = await client.query('SELECT argent FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const argent = parseFloat(mineRes.rows.at(0).argent) || 0;
        const uname = userRes.rows.at(0).username;

        const resteObj = Math.max(0, parseFloat(proj.objectif_euros) - parseFloat(proj.actuel_euros));
        const versement = Math.min(montant, resteObj);

        if (versement <= 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Ce mégaprojet est déjà financé à 100%.' });
        }
        if (argent < versement) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Trésorerie insuffisante.' });
        }

        await client.query('UPDATE mines SET argent = argent - $1 WHERE user_id = $2', [versement, userId]);
        await client.query(
            'UPDATE consortium_members SET contribution_euros = contribution_euros + $1 WHERE user_id = $2',
            [versement, userId]
        );
        await client.query(
            `INSERT INTO consortium_project_contributions (project_id, user_id, montant_euros)
             VALUES ($1, $2, $3)
             ON CONFLICT (project_id, user_id)
             DO UPDATE SET montant_euros = consortium_project_contributions.montant_euros + EXCLUDED.montant_euros`,
            [proj.id, userId, versement]
        );

        const nouveauActuel = parseFloat(proj.actuel_euros) + versement;
        const estFinance = nouveauActuel >= parseFloat(proj.objectif_euros);

        if (!estFinance) {
            await client.query('UPDATE consortium_projects SET actuel_euros = $1 WHERE id = $2', [nouveauActuel, proj.id]);
            await client.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                [userId, uname, `🏗️ Contribution de ${versement.toLocaleString()} € au mégaprojet "${proj.titre}".`]
            );
            await logConsortium(client, cid, uname, `💶 ${uname} a investi +${versement.toLocaleString()} € dans "${proj.titre}".`);
            await client.query('COMMIT');
            return res.json({ success: true, message: `✅ +${versement.toLocaleString()} € investis dans le mégaprojet !` });
        }

        const totalMs = Math.max(3600000, parseInt(proj.construction_total_ms, 10) || 4 * 3600 * 1000);
        const dureeEtapeMs = Math.round(totalMs / ETAPES_CHANTIER_MEGAPROJET.length);
        const finAt = new Date(Date.now() + totalMs);
        const etapeFinAt = new Date(Date.now() + dureeEtapeMs);
        await client.query(
            `UPDATE consortium_projects
             SET actuel_euros = $1, statut = 'EN_CONSTRUCTION', construction_fin_at = $2, etape_actuelle = 1, etape_fin_at = $3
             WHERE id = $4`,
            [proj.objectif_euros, finAt, etapeFinAt, proj.id]
        );
        await logConsortium(client, cid, uname, `🚧 Budget de "${proj.titre}" bouclé à 100 % ! Début de l'Étape 1/4 : Forage & Reconnaissance (${Math.round(dureeEtapeMs / 60000)} min).`);
        await client.query('COMMIT');
        res.json({ success: true, message: `🚧 Financement 100 % atteint ! L'Étape 1/4 (Forage & Reconnaissance) démarre (${Math.round(dureeEtapeMs / 60000)} min).` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /consortium/contribute :', err);
        res.status(500).json({ error: 'Erreur contribution mégaprojet' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5-BIS. INVESTIR DE L'OR DANS LE MÉGAPROJET (VALORISÉ À +10% DU COURS BOURSIER)
// =========================================================================
router.post('/contribute-gold', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const grammes = Math.round(parseFloat(req.body.grammes) || 0);
    if (grammes < 10) return res.status(400).json({ error: 'Contribution minimale en or : 10 g.' });

    const cfg = getGameConfig();
    const bonusDonOrPct = parseFloat(cfg.bonusDonOrMegaprojetPct) || 0.10;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const memRes = await client.query('SELECT * FROM consortium_members WHERE user_id = $1 FOR UPDATE', [userId]);
        if (memRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Vous n’êtes membre d’aucun Consortium.' });
        }
        const cid = memRes.rows.at(0).consortium_id;

        const projRes = await client.query(
            `SELECT * FROM consortium_projects WHERE consortium_id = $1 AND statut = 'EN_COURS' FOR UPDATE`,
            [cid]
        );
        if (projRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Aucun mégaprojet en phase de financement.' });
        }
        const proj = projRes.rows.at(0);

        const mineRes = await client.query('SELECT stock_or FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mktRes = await client.query('SELECT cours_or FROM market_state WHERE id = 1');

        const stockOr = parseFloat(mineRes.rows.at(0).stock_or) || 0;
        if (stockOr < grammes) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Stock d’or insuffisant dans votre coffre.' });
        }

        const coursOr = parseFloat(mktRes.rows.at(0)?.cours_or) || parseFloat(cfg.coursOrInitial) || 60;
        const tauxValo = coursOr * (1 + bonusDonOrPct);
        const resteObj = Math.max(0, parseFloat(proj.objectif_euros) - parseFloat(proj.actuel_euros));
        if (resteObj <= 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Ce mégaprojet est déjà financé à 100%.' });
        }

        const grammesUtiles = Math.min(grammes, Math.ceil(resteObj / tauxValo));
        const versement = Math.min(resteObj, Math.round(grammesUtiles * tauxValo));
        const uname = userRes.rows.at(0).username;

        await client.query('UPDATE mines SET stock_or = stock_or - $1 WHERE user_id = $2', [grammesUtiles, userId]);
        await client.query('UPDATE consortium_members SET contribution_euros = contribution_euros + $1 WHERE user_id = $2', [versement, userId]);
         const enCoursRes = await client.query(
            `SELECT id FROM consortium_projects WHERE consortium_id = $1 AND statut IN ('EN_COURS', 'EN_CONSTRUCTION')`,
            [cid]
        );
        if (enCoursRes.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Un mégaprojet coopératif est déjà en cours dans votre Consortium.' });
        }

        const recompense = Math.round(modele.objectif * (1 + roi));
        const orBase = parseFloat(cfg.bonusOrMegaprojetGrammesBase) || 150;
        const recompenseOr = Math.round(orBase * (modele.multOr || 1));
        const totalMs = Math.max(1, modele.dureeHeures || 4) * 3600 * 1000;

        await client.query(
            `INSERT INTO consortium_projects (consortium_id, titre, profondeur_metres, objectif_euros, actuel_euros, recompense_totale, recompense_or_grammes, gain_prestige_alliance, construction_total_ms, statut)
             VALUES ($1, $2, $3, $4, 0, $5, $6, $7, $8, 'EN_COURS')`,
            [cid, modele.titre, modele.profondeur, modele.objectif, recompense, recompenseOr, modele.prestige, totalMs]
        );

        const uStart = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        await logConsortium(client, cid, uStart.rows.at(0)?.username, `🏗️ Lancement du mégaprojet "${modele.titre}" (${modele.objectif.toLocaleString()} €).`);

        await client.query('COMMIT');
        res.json({ success: true, message: `🏗️ Mégaprojet lancé : ${modele.titre} (Objectif : ${modele.objectif.toLocaleString()} €) !` });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur lancement mégaprojet' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5. INVESTIR EN EUROS DANS LE MÉGAPROJET (DÉCLENCHE LA PHASE CONSTRUCTION À 100%)
// =========================================================================
router.post('/contribute', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const montant = Math.round(parseFloat(req.body.montant) || 0);
    if (montant < 1000) return res.status(400).json({ error: 'Contribution minimale : 1 000 €.' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const memRes = await client.query('SELECT * FROM consortium_members WHERE user_id = $1 FOR UPDATE', [userId]);
        if (memRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Vous n’êtes membre d’aucun Consortium.' });
        }
        const cid = memRes.rows.at(0).consortium_id;

        const projRes = await client.query(
            `SELECT * FROM consortium_projects WHERE consortium_id = $1 AND statut = 'EN_COURS' FOR UPDATE`,
            [cid]
        );
        if (projRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Aucun mégaprojet en phase de financement.' });
        }
        const proj = projRes.rows.at(0);

        const mineRes = await client.query('SELECT argent FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const argent = parseFloat(mineRes.rows.at(0).argent) || 0;
        const uname = userRes.rows.at(0).username;

        const resteObj = Math.max(0, parseFloat(proj.objectif_euros) - parseFloat(proj.actuel_euros));
        const versement = Math.min(montant, resteObj);

        if (versement <= 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Ce mégaprojet est déjà financé à 100%.' });
        }
        if (argent < versement) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Trésorerie insuffisante.' });
        }

        await client.query('UPDATE mines SET argent = argent - $1 WHERE user_id = $2', [versement, userId]);
        await client.query(
            'UPDATE consortium_members SET contribution_euros = contribution_euros + $1 WHERE user_id = $2',
            [versement, userId]
        );
        await client.query(
            `INSERT INTO consortium_project_contributions (project_id, user_id, montant_euros)
             VALUES ($1, $2, $3)
             ON CONFLICT (project_id, user_id)
             DO UPDATE SET montant_euros = consortium_project_contributions.montant_euros + EXCLUDED.montant_euros`,
            [proj.id, userId, versement]
        );

        const nouveauActuel = parseFloat(proj.actuel_euros) + versement;
        const estFinance = nouveauActuel >= parseFloat(proj.objectif_euros);

        if (!estFinance) {
            await client.query('UPDATE consortium_projects SET actuel_euros = $1 WHERE id = $2', [nouveauActuel, proj.id]);
            await client.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                [userId, uname, `🏗️ Contribution de ${versement.toLocaleString()} € au mégaprojet "${proj.titre}".`]
            );
            await logConsortium(client, cid, uname, `💶 ${uname} a investi +${versement.toLocaleString()} € dans "${proj.titre}".`);
            await client.query('COMMIT');
            return res.json({ success: true, message: `✅ +${versement.toLocaleString()} € investis dans le mégaprojet !` });
        }

        const totalMs = Math.max(3600000, parseInt(proj.construction_total_ms, 10) || 4 * 3600 * 1000);
        const finAt = new Date(Date.now() + totalMs);
        await client.query(
            `UPDATE consortium_projects SET actuel_euros = $1, statut = 'EN_CONSTRUCTION', construction_fin_at = $2 WHERE id = $3`,
            [proj.objectif_euros, finAt, proj.id]
        );
        await logConsortium(client, cid, uname, `🚧 Budget de "${proj.titre}" bouclé à 100 % ! Début des travaux (${Math.round(totalMs / 3600000)}h).`);
        await client.query('COMMIT');
        res.json({ success: true, message: `🚧 Financement 100 % atteint ! Le chantier "${proj.titre}" entre en phase de construction (${Math.round(totalMs / 3600000)}h). Déployez des engins pour accélérer les travaux !` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /consortium/contribute :', err);
        res.status(500).json({ error: 'Erreur contribution mégaprojet' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5-BIS. INVESTIR DE L'OR DANS LE MÉGAPROJET (VALORISÉ À +10% DU COURS BOURSIER)
// =========================================================================
router.post('/contribute-gold', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const grammes = Math.round(parseFloat(req.body.grammes) || 0);
    if (grammes < 10) return res.status(400).json({ error: 'Contribution minimale en or : 10 g.' });

    const cfg = getGameConfig();
    const bonusDonOrPct = parseFloat(cfg.bonusDonOrMegaprojetPct) || 0.10;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const memRes = await client.query('SELECT * FROM consortium_members WHERE user_id = $1 FOR UPDATE', [userId]);
        if (memRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Vous n’êtes membre d’aucun Consortium.' });
        }
        const cid = memRes.rows.at(0).consortium_id;

        const projRes = await client.query(
            `SELECT * FROM consortium_projects WHERE consortium_id = $1 AND statut = 'EN_COURS' FOR UPDATE`,
            [cid]
        );
        if (projRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Aucun mégaprojet en phase de financement.' });
        }
        const proj = projRes.rows.at(0);

        const mineRes = await client.query('SELECT stock_or FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mktRes = await client.query('SELECT cours_or FROM market_state WHERE id = 1');

        const stockOr = parseFloat(mineRes.rows.at(0).stock_or) || 0;
        if (stockOr < grammes) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Stock d’or insuffisant dans votre coffre.' });
        }

        const coursOr = parseFloat(mktRes.rows.at(0)?.cours_or) || parseFloat(cfg.coursOrInitial) || 60;
        const tauxValo = coursOr * (1 + bonusDonOrPct);
        const resteObj = Math.max(0, parseFloat(proj.objectif_euros) - parseFloat(proj.actuel_euros));
        if (resteObj <= 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Ce mégaprojet est déjà financé à 100%.' });
        }

        const grammesUtiles = Math.min(grammes, Math.ceil(resteObj / tauxValo));
        const versement = Math.min(resteObj, Math.round(grammesUtiles * tauxValo));
        const uname = userRes.rows.at(0).username;

        await client.query('UPDATE mines SET stock_or = stock_or - $1 WHERE user_id = $2', [grammesUtiles, userId]);
        await client.query('UPDATE consortium_members SET contribution_euros = contribution_euros + $1 WHERE user_id = $2', [versement, userId]);
        await client.query(
            `INSERT INTO consortium_project_contributions (project_id, user_id, montant_euros)
             VALUES ($1, $2, $3)
             ON CONFLICT (project_id, user_id)
             DO UPDATE SET montant_euros = consortium_project_contributions.montant_euros + EXCLUDED.montant_euros`,
            [proj.id, userId, versement]
        );

        const nouveauActuel = parseFloat(proj.actuel_euros) + versement;
        const estFinance = nouveauActuel >= parseFloat(proj.objectif_euros);

        if (!estFinance) {
            await client.query('UPDATE consortium_projects SET actuel_euros = $1 WHERE id = $2', [nouveauActuel, proj.id]);
            await logConsortium(client, cid, uname, `🪙 ${uname} a fondu ${grammesUtiles.toLocaleString()} g d’or (+${versement.toLocaleString()} € valorisés +${Math.round(bonusDonOrPct * 100)}%) dans "${proj.titre}".`);
            await client.query('COMMIT');
            return res.json({ success: true, message: `🪙 ${grammesUtiles.toLocaleString()} g d’or investis → +${versement.toLocaleString()} € crédités (+${Math.round(bonusDonOrPct * 100)}% bonus or) !` });
        }

        const totalMs = Math.max(3600000, parseInt(proj.construction_total_ms, 10) || 4 * 3600 * 1000);
        const dureeEtapeMs = Math.round(totalMs / ETAPES_CHANTIER_MEGAPROJET.length);
        const finAt = new Date(Date.now() + totalMs);
        const etapeFinAt = new Date(Date.now() + dureeEtapeMs);
        await client.query(
            `UPDATE consortium_projects
             SET actuel_euros = $1, statut = 'EN_CONSTRUCTION', construction_fin_at = $2, etape_actuelle = 1, etape_fin_at = $3
             WHERE id = $4`,
            [proj.objectif_euros, finAt, etapeFinAt, proj.id]
        );
        await logConsortium(client, cid, uname, `🚧 Budget de "${proj.titre}" bouclé à 100 % grâce à un apport d’or de ${uname} ! Début de l'Étape 1/4 (${Math.round(dureeEtapeMs / 60000)} min).`);
        await client.query('COMMIT');
        res.json({ success: true, message: `🚧 Financement 100 % atteint ! L'Étape 1/4 (Forage & Reconnaissance) démarre (${Math.round(dureeEtapeMs / 60000)} min).` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /consortium/contribute-gold :', err);
        res.status(500).json({ error: 'Erreur contribution en or sur mégaprojet' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5-TER. DÉPLOYER UN ENGIN SUR LE CHANTIER EN CONSTRUCTION (ACCÉLÈRE LES TRAVAUX)
// =========================================================================
router.post('/deploy-machine', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const fleetId = parseInt(req.body.fleetId, 10);
    if (!fleetId) return res.status(400).json({ error: 'Engin invalide.' });

    const cfg = getGameConfig();
    const redPct = Math.max(0.01, Math.min(0.25, parseFloat(cfg.reductionTempsMegaprojetParEnginPct) || 0.06));

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const memRes = await client.query('SELECT consortium_id FROM consortium_members WHERE user_id = $1 FOR UPDATE', [userId]);
        if (memRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Vous n’êtes membre d’aucun Consortium.' });
        }
        const cid = memRes.rows.at(0).consortium_id;

        const projRes = await client.query(
            `SELECT * FROM consortium_projects WHERE consortium_id = $1 AND statut = 'EN_CONSTRUCTION' FOR UPDATE`,
            [cid]
        );
        if (projRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Aucun mégaprojet en phase de construction.' });
        }
        const proj = projRes.rows.at(0);

        if ((parseInt(proj.boost_engins_count, 10) || 0) >= 10) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Maximum de 10 engins de soutien déjà déployés sur ce chantier.' });
        }

        const enginRes = await client.query(
            `SELECT id, nom, categorie, statut, COALESCE(parcelle_index, -1) AS parcelle_index FROM player_fleet WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
            [fleetId, userId]
        );
        if (enginRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Engin introuvable dans votre flotte.' });
        }
        const engin = enginRes.rows.at(0);
        if (engin.statut !== 'ACTIF' || parseInt(engin.parcelle_index, 10) >= 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Seul un engin actif disponible au dépôt (non affecté à un secteur) peut être déployé.' });
        }

        const numEtape = Math.max(1, Math.min(4, parseInt(proj.etape_actuelle, 10) || 1));
        const etapeActuelle = ETAPES_CHANTIER_MEGAPROJET.at(numEtape - 1) || ETAPES_CHANTIER_MEGAPROJET.at(0);
        const nbActuelEtape = parseInt(proj.boost_engins_count, 10) || 0;

        if (nbActuelEtape >= etapeActuelle.slots) {
            await client.query('ROLLBACK');
            return res.status(400).json({
                error: `L'Étape ${etapeActuelle.num}/4 (${etapeActuelle.nom}) dispose déjà de ses ${etapeActuelle.slots} engins. Patientez jusqu'à la fin du chrono pour passer à l'étape suivante !`
            });
        }

        if (!correspondCategorieEtapeMegaprojet(engin.categorie, etapeActuelle)) {
            await client.query('ROLLBACK');
            return res.status(400).json({
                error: `Étape ${etapeActuelle.num}/4 (${etapeActuelle.nom}) en cours : déployez uniquement un engin de type ${etapeActuelle.labelCategories} !`
            });
        }

        const refFinMs = proj.etape_fin_at ? new Date(proj.etape_fin_at).getTime() : new Date(proj.construction_fin_at).getTime();
        const restantMs = Math.max(0, refFinMs - Date.now());
        const gainMs = Math.round(restantMs * redPct);
        const nouvelleEtapeFinAt = new Date(Math.max(Date.now() + 30000, refFinMs - gainMs));
        const nouvelleFinTotale = new Date(Math.max(nouvelleEtapeFinAt.getTime(), new Date(proj.construction_fin_at).getTime() - gainMs));
        const bonusContrib = Math.round(parseFloat(proj.objectif_euros) * 0.01);

        await client.query(`UPDATE player_fleet SET statut = 'EN_MEGAPROJET' WHERE id = $1`, [fleetId]);
        await client.query(
            `INSERT INTO consortium_project_boosts (project_id, user_id, fleet_id, reduction_pct) VALUES ($1, $2, $3, $4)`,
            [proj.id, userId, fleetId, redPct]
        );
        await client.query(
            `UPDATE consortium_projects
             SET etape_fin_at = $1, construction_fin_at = $2, boost_engins_count = COALESCE(boost_engins_count, 0) + 1
             WHERE id = $3`,
            [nouvelleEtapeFinAt, nouvelleFinTotale, proj.id]
        );
        await client.query(
            `INSERT INTO consortium_project_contributions (project_id, user_id, montant_euros) VALUES ($1, $2, $3) ON CONFLICT (project_id, user_id) DO UPDATE SET montant_euros = consortium_project_contributions.montant_euros + EXCLUDED.montant_euros`,
            [proj.id, userId, bonusContrib]
        );

        const uRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const uname = uRes.rows.at(0)?.username || 'PDG';
        const minGagnes = Math.max(1, Math.round(gainMs / 60000));
        await logConsortium(client, cid, uname, `🚜 [Étape ${etapeActuelle.num}/4 : ${etapeActuelle.nom}] ${uname} a déployé "${engin.nom}" (-${minGagnes} min, +${bonusContrib.toLocaleString()} € de part).`);

        await client.query('COMMIT');
        res.json({ success: true, message: `🚜 ${engin.nom} déployé sur l'Étape ${etapeActuelle.num} (${etapeActuelle.nom}) ! Durée réduite de ${minGagnes} min.` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /consortium/deploy-machine :', err);
        res.status(500).json({ error: 'Erreur déploiement engin sur mégaprojet' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5-QUATER. RETIRER SON PROPRE ENGIN DU CHANTIER À TOUT MOMENT
// =========================================================================
router.post('/recall-machine', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const fleetId = parseInt(req.body.fleetId, 10);
    if (!fleetId) return res.status(400).json({ error: 'Engin invalide.' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const memRes = await client.query('SELECT consortium_id FROM consortium_members WHERE user_id = $1 FOR UPDATE', [userId]);
        if (memRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Vous n’êtes membre d’aucun Consortium.' });
        }
        const cid = memRes.rows.at(0).consortium_id;

        const projRes = await client.query(
            `SELECT * FROM consortium_projects WHERE consortium_id = $1 AND statut = 'EN_CONSTRUCTION' FOR UPDATE`,
            [cid]
        );
        if (projRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Aucun chantier en cours.' });
        }
        const proj = projRes.rows.at(0);

        const boostRes = await client.query(
            `SELECT cpb.id, cpb.reduction_pct, pf.nom AS engin_nom
             FROM consortium_project_boosts cpb
             JOIN player_fleet pf ON pf.id = cpb.fleet_id
             WHERE cpb.project_id = $1 AND cpb.fleet_id = $2 AND cpb.user_id = $3 FOR UPDATE OF cpb`,
            [proj.id, fleetId, userId]
        );
        if (boostRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Cet engin n’est pas déployé par vous sur ce chantier.' });
        }
        const boost = boostRes.rows.at(0);

        const redPct = Math.max(0.01, Math.min(0.25, parseFloat(boost.reduction_pct) || 0.06));
        const refFinMs = proj.etape_fin_at ? new Date(proj.etape_fin_at).getTime() : new Date(proj.construction_fin_at).getTime();
        const restantMs = Math.max(30000, refFinMs - Date.now());
        const ajoutMs = Math.round(restantMs * (redPct / Math.max(0.1, 1 - redPct)));
        const nouvelleEtapeFinAt = new Date(refFinMs + ajoutMs);
        const nouvelleFinTotale = new Date(new Date(proj.construction_fin_at).getTime() + ajoutMs);
        const retraitContrib = Math.round(parseFloat(proj.objectif_euros) * 0.01);

        await client.query('DELETE FROM consortium_project_boosts WHERE id = $1', [boost.id]);
        await client.query(`UPDATE player_fleet SET statut = 'ACTIF', parcelle_index = -1 WHERE id = $1`, [fleetId]);
        await client.query(
            `UPDATE consortium_projects
             SET etape_fin_at = $1, construction_fin_at = $2, boost_engins_count = GREATEST(0, COALESCE(boost_engins_count, 0) - 1)
             WHERE id = $3`,
            [nouvelleEtapeFinAt, nouvelleFinTotale, proj.id]
        );
        await client.query(
            `UPDATE consortium_project_contributions
             SET montant_euros = GREATEST(0, montant_euros - $1)
             WHERE project_id = $2 AND user_id = $3`,
            [retraitContrib, proj.id, userId]
        );

        const uRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const uname = uRes.rows.at(0)?.username || 'PDG';
        await logConsortium(client, cid, uname, `↩️ ${uname} a retiré "${boost.engin_nom}" du chantier.`);

        await client.query('COMMIT');
        res.json({ success: true, message: `↩️ ${boost.engin_nom} rapatrié dans votre dépôt !` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /consortium/recall-machine :', err);
        res.status(500).json({ error: 'Erreur retrait engin du chantier' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5B. DONNER AU COFFRE COMMUN DU CONSORTIUM
// =========================================================================
router.post('/donate', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const montant = Math.round(parseFloat(req.body.montant) || 0);
    if (montant < 1000) return res.status(400).json({ error: 'Don minimum : 1 000 €.' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const memRes = await client.query('SELECT consortium_id FROM consortium_members WHERE user_id = $1 FOR UPDATE', [userId]);
        if (memRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Vous n’êtes membre d’aucun Consortium.' });
        }
        const cid = memRes.rows.at(0).consortium_id;

        const mineRes = await client.query('SELECT argent FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        if (parseFloat(mineRes.rows.at(0).argent) < montant) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Trésorerie personnelle insuffisante.' });
        }

        await client.query('UPDATE mines SET argent = argent - $1 WHERE user_id = $2', [montant, userId]);
        await client.query('UPDATE consortiums SET tresorerie = tresorerie + $1 WHERE id = $2', [montant, cid]);
        await client.query('UPDATE consortium_members SET contribution_euros = contribution_euros + $1 WHERE user_id = $2', [montant, userId]);

        const msg = `💰 Don de ${montant.toLocaleString()} € versé au coffre du Consortium !`;
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
            [userId, userRes.rows.at(0).username, msg]
        );
        await logConsortium(client, cid, userRes.rows.at(0).username, `💰 ${userRes.rows.at(0).username} a versé +${montant.toLocaleString()} € au coffre commun.`);

        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur lors du don au Consortium' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5B-BIS. DONNER DE L'OR AU COFFRE COMMUN (CONVERTI AU COURS BOURSIER)
// =========================================================================
router.post('/donate-gold', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const grammes = Math.round(parseFloat(req.body.grammes) || 0);
    if (grammes < 10) return res.status(400).json({ error: 'Don d’or minimum : 10 g.' });

    const cfg = getGameConfig();
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const memRes = await client.query('SELECT consortium_id FROM consortium_members WHERE user_id = $1 FOR UPDATE', [userId]);
        if (memRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Vous n’êtes membre d’aucun Consortium.' });
        }
        const cid = memRes.rows.at(0).consortium_id;

        const mineRes = await client.query('SELECT stock_or FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mktRes = await client.query('SELECT cours_or FROM market_state WHERE id = 1');

        const stockOr = parseFloat(mineRes.rows.at(0).stock_or) || 0;
        if (stockOr < grammes) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Stock d’or insuffisant dans votre coffre.' });
        }

        const coursOr = parseFloat(mktRes.rows.at(0)?.cours_or) || parseFloat(cfg.coursOrInitial) || 60;
        const valeurEuros = Math.round(grammes * coursOr);

        await client.query('UPDATE mines SET stock_or = stock_or - $1 WHERE user_id = $2', [grammes, userId]);
        await client.query('UPDATE consortiums SET tresorerie = tresorerie + $1 WHERE id = $2', [valeurEuros, cid]);
        await client.query('UPDATE consortium_members SET contribution_euros = contribution_euros + $1 WHERE user_id = $2', [valeurEuros, userId]);

        const uname = userRes.rows.at(0).username;
        const msg = `🪙 Don de ${grammes.toLocaleString()} g d’or (${valeurEuros.toLocaleString()} € au cours de ${coursOr.toFixed(2)} €/g) versé au coffre !`;
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
            [userId, uname, msg]
        );
        await logConsortium(client, cid, uname, `🪙 ${uname} a fondu ${grammes.toLocaleString()} g d’or (+${valeurEuros.toLocaleString()} € au coffre).`);

        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur lors du don d’or au Consortium' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5C. AMÉLIORER LE NIVEAU DU CONSORTIUM (NIV. 1 -> 5 VIA COFFRE COMMUN)
// =========================================================================
router.post('/upgrade', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const cfg = getGameConfig();
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const memRes = await client.query('SELECT consortium_id, role FROM consortium_members WHERE user_id = $1', [userId]);
        if (memRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Vous n’êtes membre d’aucun Consortium.' });
        }
        const { consortium_id: cid, role } = memRes.rows.at(0);
        if (role !== 'FONDATEUR' && role !== 'OFFICIER') {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Seuls le Fondateur et les Officiers peuvent améliorer le Consortium.' });
        }

        const conRes = await client.query('SELECT id, nom, tag, tresorerie, COALESCE(niveau_alliance, 1) AS niveau_alliance FROM consortiums WHERE id = $1 FOR UPDATE', [cid]);
        const con = conRes.rows.at(0);
        const nivActuel = parseInt(con.niveau_alliance, 10) || 1;
        if (nivActuel >= 5) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Votre Consortium a déjà atteint le Niveau maximal (Niv. 5).' });
        }

        const stats = calculerStatsNiveauAlliance(nivActuel, cfg);
        const cout = stats.coutProchainNiveau;
        if (parseFloat(con.tresorerie) < cout) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie du Consortium insuffisante (${cout.toLocaleString()} € requis dans le coffre commun).` });
        }

        const nouveauNiv = nivActuel + 1;
        const uRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        await client.query(
            'UPDATE consortiums SET tresorerie = tresorerie - $1, niveau_alliance = $2, prestige_alliance = prestige_alliance + 100 WHERE id = $3',
            [cout, nouveauNiv, cid]
        );
        await logConsortium(client, cid, uRes.rows.at(0)?.username, `⭐ Passage au Niveau ${nouveauNiv} débloqué (-${cout.toLocaleString()} € coffre) !`);

        await client.query('COMMIT');
        res.json({ success: true, message: `⭐ [${con.tag}] ${con.nom} passe au Niveau ${nouveauNiv} ! Tous les membres profitent des bonus passifs améliorés.` });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur amélioration niveau Consortium' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5C-BIS. RECRUTEMENT OUVERT / SUR CANDIDATURE + GESTION CANDIDATURES
// =========================================================================
router.post('/toggle-recruitment', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    try {
        const meRes = await pool.query('SELECT consortium_id, role FROM consortium_members WHERE user_id = $1', [userId]);
        if (meRes.rows.length === 0 || (meRes.rows.at(0).role !== 'FONDATEUR' && meRes.rows.at(0).role !== 'OFFICIER')) {
            return res.status(403).json({ error: 'Réservé au Fondateur et aux Officiers.' });
        }
        const cid = meRes.rows.at(0).consortium_id;
        const upd = await pool.query(
            'UPDATE consortiums SET recrutement_ouvert = NOT COALESCE(recrutement_ouvert, TRUE) WHERE id = $1 RETURNING recrutement_ouvert',
            [cid]
        );
        const ouvert = Boolean(upd.rows.at(0).recrutement_ouvert);
        res.json({ success: true, message: ouvert ? '🔓 Recrutement ouvert à tous les PDG.' : '🔒 Recrutement passé sur candidature uniquement.' });
    } catch (err) {
        res.status(500).json({ error: 'Erreur changement mode recrutement' });
    }
});

router.post('/apply', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const consortiumId = parseInt(req.body.consortiumId, 10);
    const message = (req.body.message || '').trim().slice(0, 200);
    try {
        const dejaRes = await pool.query('SELECT consortium_id FROM consortium_members WHERE user_id = $1', [userId]);
        if (dejaRes.rows.length > 0) return res.status(400).json({ error: 'Vous êtes déjà membre d’un Consortium.' });

        const conRes = await pool.query('SELECT id, nom, tag FROM consortiums WHERE id = $1', [consortiumId]);
        if (conRes.rows.length === 0) return res.status(404).json({ error: 'Consortium introuvable.' });

        await pool.query(
            `INSERT INTO consortium_applications (consortium_id, user_id, message)
             VALUES ($1, $2, $3)
             ON CONFLICT (consortium_id, user_id) DO UPDATE SET message = EXCLUDED.message, created_at = NOW()`,
            [consortiumId, userId, message]
        );
        const c = conRes.rows.at(0);
        res.json({ success: true, message: `📨 Candidature envoyée au Consortium [${c.tag}] ${c.nom} !` });
    } catch (err) {
        res.status(500).json({ error: 'Erreur envoi candidature' });
    }
});

router.post('/handle-application', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const appId = parseInt(req.body.appId, 10);
    const decision = (req.body.decision || '').trim().toUpperCase();
    if (!['ACCEPT', 'REJECT'].includes(decision)) return res.status(400).json({ error: 'Décision invalide.' });

    const cfg = getGameConfig();
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const meRes = await client.query('SELECT consortium_id, role FROM consortium_members WHERE user_id = $1', [userId]);
        if (meRes.rows.length === 0 || (meRes.rows.at(0).role !== 'FONDATEUR' && meRes.rows.at(0).role !== 'OFFICIER')) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Réservé au Fondateur et aux Officiers.' });
        }
        const cid = meRes.rows.at(0).consortium_id;

        const appRes = await client.query(
            'SELECT ca.id, ca.user_id, u.username, u.email FROM consortium_applications ca JOIN users u ON u.id = ca.user_id WHERE ca.id = $1 AND ca.consortium_id = $2 FOR UPDATE',
            [appId, cid]
        );
        if (appRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Candidature introuvable.' });
        }
        const app = appRes.rows.at(0);

        if (decision === 'REJECT') {
            await client.query('DELETE FROM consortium_applications WHERE id = $1', [appId]);
            await client.query('COMMIT');
            return res.json({ success: true, message: `❌ Candidature de ${app.username} refusée.` });
        }

        const dejaMem = await client.query('SELECT consortium_id FROM consortium_members WHERE user_id = $1', [app.user_id]);
        if (dejaMem.rows.length > 0) {
            await client.query('DELETE FROM consortium_applications WHERE id = $1', [appId]);
            await client.query('COMMIT');
            return res.status(400).json({ error: `${app.username} a déjà rejoint un autre Consortium.` });
        }

        const conRes = await client.query('SELECT COALESCE(niveau_alliance, 1) AS niveau_alliance FROM consortiums WHERE id = $1 FOR UPDATE', [cid]);
        const capMax = calculerStatsNiveauAlliance(conRes.rows.at(0).niveau_alliance, cfg).maxMembres;
        const cntRes = await client.query('SELECT COUNT(*) AS nb FROM consortium_members WHERE consortium_id = $1', [cid]);
        if (parseInt(cntRes.rows.at(0).nb, 10) >= capMax) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Capacité maximale atteinte (${capMax} membres).` });
        }

        await client.query(`INSERT INTO consortium_members (user_id, consortium_id, role) VALUES ($1, $2, 'MEMBRE')`, [app.user_id, cid]);
        await client.query('DELETE FROM consortium_applications WHERE user_id = $1', [app.user_id]);
        await logConsortium(client, cid, app.username, `✅ Candidature de ${app.username} acceptée.`);

        await client.query('COMMIT');
        await synchroniserCompteTchatGC(app.user_id, app.username, app.email).catch(() => {});
        res.json({ success: true, message: `✅ ${app.username} a rejoint le Consortium !` });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur traitement candidature' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5C-TER. TRANSFÉRER LE LEADERSHIP À UN AUTRE MEMBRE (FONDATEUR)
// =========================================================================
router.post('/transfer-leadership', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const targetUserId = parseInt(req.body.targetUserId, 10);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const meRes = await client.query('SELECT consortium_id, role FROM consortium_members WHERE user_id = $1', [userId]);
        if (meRes.rows.length === 0 || meRes.rows.at(0).role !== 'FONDATEUR') {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Seul le PDG Fondateur peut céder la direction.' });
        }
        const cid = meRes.rows.at(0).consortium_id;
        if (targetUserId === userId) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous êtes déjà Fondateur.' });
        }

        const targetRes = await client.query(
            'SELECT cm.user_id, u.username FROM consortium_members cm JOIN users u ON u.id = cm.user_id WHERE cm.consortium_id = $1 AND cm.user_id = $2',
            [cid, targetUserId]
        );
        if (targetRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Membre introuvable dans ce Consortium.' });
        }

        await client.query(`UPDATE consortium_members SET role = 'OFFICIER' WHERE consortium_id = $1 AND user_id = $2`, [cid, userId]);
        await client.query(`UPDATE consortium_members SET role = 'FONDATEUR' WHERE consortium_id = $1 AND user_id = $2`, [cid, targetUserId]);
        await client.query('UPDATE consortiums SET leader_id = $1 WHERE id = $2', [targetUserId, cid]);
        await logConsortium(client, cid, targetRes.rows.at(0).username, `👑 Direction du Consortium transférée à ${targetRes.rows.at(0).username}.`);

        await client.query('COMMIT');
        res.json({ success: true, message: `👑 ${targetRes.rows.at(0).username} est désormais le PDG Fondateur du Consortium !` });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur transfert leadership' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5D. GESTION DES GRADES, EXCLUSION & DEVISE (FONDATEUR)
// =========================================================================

router.post('/promote', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const targetUserId = parseInt(req.body.targetUserId, 10);
    const nouveauRole = (req.body.role || '').trim().toUpperCase();
    if (!['OFFICIER', 'MEMBRE'].includes(nouveauRole)) return res.status(400).json({ error: 'Grade invalide.' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const meRes = await client.query('SELECT consortium_id, role FROM consortium_members WHERE user_id = $1', [userId]);
        if (meRes.rows.length === 0 || meRes.rows.at(0).role !== 'FONDATEUR') {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Seul le PDG Fondateur peut modifier les grades.' });
        }
        const cid = meRes.rows.at(0).consortium_id;
        if (targetUserId === userId) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous êtes déjà PDG Fondateur.' });
        }

        const upd = await client.query(
            'UPDATE consortium_members SET role = $1 WHERE consortium_id = $2 AND user_id = $3 RETURNING user_id',
            [nouveauRole, cid, targetUserId]
        );
        if (upd.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Membre introuvable dans votre Consortium.' });
        }

        await client.query('COMMIT');
        res.json({ success: true, message: `🎖️ Grade mis à jour : ${nouveauRole === 'OFFICIER' ? 'Directeur Adjoint (Officier)' : 'Membre'}.` });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur modification de grade' });
    } finally {
        client.release();
    }
});

router.post('/kick', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const targetUserId = parseInt(req.body.targetUserId, 10);

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const meRes = await client.query('SELECT consortium_id, role FROM consortium_members WHERE user_id = $1', [userId]);
        if (meRes.rows.length === 0 || meRes.rows.at(0).role !== 'FONDATEUR') {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Seul le PDG Fondateur peut exclure un membre.' });
        }
        const cid = meRes.rows.at(0).consortium_id;
        if (targetUserId === userId) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Utilisez le bouton Quitter le Consortium.' });
        }

        const del = await client.query(
            'DELETE FROM consortium_members WHERE consortium_id = $1 AND user_id = $2 RETURNING user_id',
            [cid, targetUserId]
        );
        if (del.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Membre introuvable.' });
        }

        await client.query('COMMIT');
        res.json({ success: true, message: '🚪 Membre exclu du Consortium.' });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur exclusion membre' });
    } finally {
        client.release();
    }
});

router.post('/update-description', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const description = (req.body.description || '').trim().slice(0, 300);
    try {
        const meRes = await pool.query('SELECT consortium_id, role FROM consortium_members WHERE user_id = $1', [userId]);
        if (meRes.rows.length === 0 || (meRes.rows.at(0).role !== 'FONDATEUR' && meRes.rows.at(0).role !== 'OFFICIER')) {
            return res.status(403).json({ error: 'Réservé au Fondateur et aux Officiers.' });
        }
        await pool.query('UPDATE consortiums SET description = $1 WHERE id = $2', [description, meRes.rows.at(0).consortium_id]);
        res.json({ success: true, message: '📝 Description du Consortium mise à jour.' });
    } catch (err) {
        res.status(500).json({ error: 'Erreur mise à jour description' });
    }
});

// =========================================================================
// 6. QUITTER UN CONSORTIUM
// =========================================================================
router.post('/leave', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const memRes = await client.query('SELECT consortium_id, role FROM consortium_members WHERE user_id = $1 FOR UPDATE', [userId]);
        if (memRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous n’êtes dans aucun Consortium.' });
        }
        const cid = memRes.rows.at(0).consortium_id;
        await client.query('DELETE FROM consortium_members WHERE user_id = $1', [userId]);

        const restRes = await client.query('SELECT user_id FROM consortium_members WHERE consortium_id = $1 ORDER BY joined_at ASC LIMIT 1', [cid]);
        if (restRes.rows.length === 0) {
            await client.query('DELETE FROM consortiums WHERE id = $1', [cid]);
        } else if (memRes.rows.at(0).role === 'FONDATEUR') {
            const nouveauLeader = restRes.rows.at(0).user_id;
            await client.query('UPDATE consortiums SET leader_id = $1 WHERE id = $2', [nouveauLeader, cid]);
            await client.query(`UPDATE consortium_members SET role = 'FONDATEUR' WHERE user_id = $1`, [nouveauLeader]);
        }

        await client.query('COMMIT');
        const uLeave = await pool.query('SELECT username, email FROM users WHERE id = $1', [userId]);
        if (uLeave.rows.length > 0) {
            await synchroniserCompteTchatGC(userId, uLeave.rows.at(0).username, uLeave.rows.at(0).email);
        }
        res.json({ success: true, message: 'Vous avez quitté le Consortium.' });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur départ Consortium' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 7. DISSOUDRE / SUPPRIMER DÉFINITIVEMENT LE CONSORTIUM (FONDATEUR)
// =========================================================================
router.post('/disband', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const meRes = await client.query(
            `SELECT cm.consortium_id, cm.role, c.nom, c.tag
             FROM consortium_members cm
             JOIN consortiums c ON c.id = cm.consortium_id
             WHERE cm.user_id = $1 FOR UPDATE OF c`,
            [userId]
        );
        if (meRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Vous n’appartenez à aucun Consortium.' });
        }
        const { consortium_id: cid, role, nom, tag } = meRes.rows.at(0);
        if (role !== 'FONDATEUR') {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Seul le PDG Fondateur peut dissoudre définitivement le Consortium.' });
        }

        const memsRes = await client.query(
            `SELECT u.id, u.username, u.email FROM consortium_members cm JOIN users u ON u.id = cm.user_id WHERE cm.consortium_id = $1`,
            [cid]
        );

        await client.query('DELETE FROM consortiums WHERE id = $1', [cid]);

        const uFounder = memsRes.rows.find(m => Number(m.id) === Number(userId));
        if (uFounder) {
            await client.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
                [userId, uFounder.username, `🗑️ Consortium [${tag}] ${nom} dissous définitivement par son Fondateur.`]
            );
        }

        await client.query('COMMIT');

        for (const m of memsRes.rows) {
            await synchroniserCompteTchatGC(m.id, m.username, m.email).catch(() => {});
        }

        res.json({ success: true, message: `🗑️ Le Consortium [${tag}] ${nom} a été dissous définitivement.` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /consortium/disband :', err);
        res.status(500).json({ error: 'Erreur lors de la dissolution du Consortium.' });
    } finally {
        client.release();
    }
});

module.exports = router;

