const express = require('express');
const router = express.Router();
const { pool } = require('../config/db');
const { getGameConfig } = require('../config/gameConfig');

function requireAuth(req, res, next) {
    const uid = req.session && (req.session.userId || (req.session.user && req.session.user.id));
    if (!uid) return res.status(401).json({ error: 'Non connecté' });
    req.session.userId = uid;
    next();
}

async function resoudrePropositionsExpirees(client, cfg) {
    const expRes = await client.query(`
        SELECT * FROM holding_proposals
        WHERE statut = 'EN_COURS' AND expires_at <= NOW()
        FOR UPDATE
    `);

    for (const prop of expRes.rows) {
        const adoptee = (parseInt(prop.voix_pour, 10) || 0) > (parseInt(prop.voix_contre, 10) || 0);
        const statutFinal = adoptee ? 'ADOPTEE' : 'REJETEE';
        await client.query(`UPDATE holding_proposals SET statut = $1 WHERE id = $2`, [statutFinal, prop.id]);

        if (!adoptee || prop.target_type !== 'HOLDING') continue;

        const payload = prop.payload || {};
        if (prop.type_decision === 'DIVIDENDE_RATE') {
            const taux = Math.max(0, Math.min(0.80, parseFloat(payload.tauxDividendePct) || 0.20));
            await client.query(`UPDATE holdings SET taux_dividende_pct = $1 WHERE id = $2`, [taux, prop.target_id]);
        } else if (prop.type_decision === 'DIVIDENDE_EXCEPTIONNEL') {
            const montantTot = Math.max(0, parseFloat(payload.montantTotal) || 0);
            const hRes = await client.query(`SELECT * FROM holdings WHERE id = $1 FOR UPDATE`, [prop.target_id]);
            const h = hRes.rows.at(0);
            if (h && parseFloat(h.tresorerie) >= montantTot && montantTot > 0) {
                const sharesRes = await client.query(`SELECT user_id, actions_detenues FROM holding_shares WHERE target_type = 'HOLDING' AND target_id = $1 AND actions_detenues > 0`, [prop.target_id]);
                const totAct = Math.max(1, parseInt(h.total_actions, 10) || 10000);
                const taxePct = Math.max(0, Math.min(0.5, parseFloat(cfg.taxeDividendesBoursePct) || 0.10));
                await client.query(`UPDATE holdings SET tresorerie = tresorerie - $1 WHERE id = $2`, [montantTot, prop.target_id]);
                for (const sh of sharesRes.rows) {
                    const brut = montantTot * ((parseInt(sh.actions_detenues, 10) || 0) / totAct);
                    const net = +(brut * (1 - taxePct)).toFixed(2);
                    if (net > 0) {
                        await client.query(`UPDATE mines SET argent = argent + $1 WHERE user_id = $2`, [net, sh.user_id]);
                    }
                }
            }
        } else if (prop.type_decision === 'LEVEE_FONDS') {
            const nbNouvelles = Math.max(100, parseInt(payload.nouvellesActions, 10) || 1000);
            await client.query(`UPDATE holdings SET est_cotee = TRUE, total_actions = total_actions + $1 WHERE id = $2`, [nbNouvelles, prop.target_id]);
        } else if (prop.type_decision === 'NOMMER_DIRIGEANT') {
            const targetUid = parseInt(payload.userId, 10);
            const poste = String(payload.poste || 'DG').toUpperCase();
            const salaire = Math.max(0, parseFloat(payload.salaireJour) || 1500);
            const primePct = Math.max(0, Math.min(0.25, parseFloat(payload.primeBeneficePct) || 0.02));
            if (targetUid > 0) {
                await client.query(`DELETE FROM holding_executives WHERE holding_id = $1 AND user_id = $2`, [prop.target_id, targetUid]);
                await client.query(
                    `INSERT INTO holding_executives (holding_id, user_id, poste, salaire_jour, prime_benefice_pct, statut) VALUES ($1, $2, $3, $4, $5, 'ACTIF')`,
                    [prop.target_id, targetUid, poste, salaire, primePct]
                );
            }
        } else if (prop.type_decision === 'REVOQUER_DIRIGEANT') {
            const execId = parseInt(payload.execId, 10);
            if (execId > 0) {
                await client.query(`DELETE FROM holding_executives WHERE id = $1 AND holding_id = $2`, [execId, prop.target_id]);
            }
        }

        await client.query(
            `INSERT INTO holding_logs (holding_id, actor_name, details) VALUES ($1, 'Assemblée Générale', $2)`,
            [prop.target_id, `🗳️ Résolution ADOPTÉE (${prop.voix_pour} Pour / ${prop.voix_contre} Contre) : ${prop.titre}`]
        );
    }
}

// =========================================================================
// 1. ÉTAT COMPLET : MA MAISON-MÈRE, MES FILIALES, DIRECTION, BOURSE & VOTES
// =========================================================================
router.get('/state', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const cfg = getGameConfig();
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await resoudrePropositionsExpirees(client, cfg);
        await client.query('COMMIT');

        const mineRes = await pool.query(`SELECT COALESCE(niveau, 1) AS niveau, argent, stock_or FROM mines WHERE user_id = $1`, [userId]);
        const mktRes = await pool.query(`SELECT cours_or FROM market_state WHERE id = 1`);
        const coursOr = parseFloat(mktRes.rows.at(0)?.cours_or) || 60;

        // Maison-Mère fondée par le joueur ou dans laquelle il est dirigeant/actionnaire principal
        const myHoldingRes = await pool.query(`
            SELECT h.*, u.username AS founder_name
            FROM holdings h
            LEFT JOIN users u ON u.id = h.founder_id
            WHERE h.founder_id = $1
               OR h.id IN (SELECT holding_id FROM holding_executives WHERE user_id = $1 AND holding_id IS NOT NULL)
            ORDER BY (h.founder_id = $1) DESC, h.id ASC
            LIMIT 1
        `, [userId]);
        const myHolding = myHoldingRes.rows.at(0) || null;

        // Filiales détenues par le joueur ou sa Holding, ou dirigées par le joueur
        const subsRes = await pool.query(`
            SELECT s.*, uo.username AS owner_name, up.username AS pdg_name, h.nom AS holding_name, h.ticker AS holding_ticker
            FROM holding_subsidiaries s
            LEFT JOIN users uo ON uo.id = s.owner_user_id
            LEFT JOIN users up ON up.id = s.pdg_user_id
            LEFT JOIN holdings h ON h.id = s.holding_id
            WHERE s.owner_user_id = $1
               OR s.pdg_user_id = $1
               OR ($2::int IS NOT NULL AND s.holding_id = $2)
            ORDER BY s.id ASC
        `, [userId, myHolding ? myHolding.id : null]);

        let executives = [];
        let shareholders = [];
        let proposals = [];
        let logs = [];

        if (myHolding) {
            const [execRes, shRes, propRes, logRes] = await Promise.all([
                pool.query(`
                    SELECT e.*, u.username, s.nom AS subsidiary_name
                    FROM holding_executives e
                    JOIN users u ON u.id = e.user_id
                    LEFT JOIN holding_subsidiaries s ON s.id = e.subsidiary_id
                    WHERE e.holding_id = $1
                    ORDER BY e.id ASC
                `, [myHolding.id]),
                pool.query(`
                    SELECT sh.*, u.username
                    FROM holding_shares sh
                    JOIN users u ON u.id = sh.user_id
                    WHERE sh.target_type = 'HOLDING' AND sh.target_id = $1 AND sh.actions_detenues > 0
                    ORDER BY sh.actions_detenues DESC
                `, [myHolding.id]),
                pool.query(`
                    SELECT p.*, u.username AS proposer_name,
                           (SELECT choix FROM holding_votes v WHERE v.proposal_id = p.id AND v.user_id = $1) AS my_vote
                    FROM holding_proposals p
                    LEFT JOIN users u ON u.id = p.proposer_id
                    WHERE p.target_type = 'HOLDING' AND p.target_id = $2
                    ORDER BY (p.statut = 'EN_COURS') DESC, p.id DESC
                    LIMIT 25
                `, [userId, myHolding.id]),
                pool.query(`
                    SELECT * FROM holding_logs WHERE holding_id = $1 ORDER BY id DESC LIMIT 30
                `, [myHolding.id])
            ]);
            executives = execRes.rows;
            shareholders = shRes.rows;
            proposals = propRes.rows;
            logs = logRes.rows;
        }

        // Toutes les Holdings (pour la Bourse des Entreprises & le classement Groupes)
        const bourseRes = await pool.query(`
            SELECT h.*, u.username AS founder_name,
                   (SELECT COUNT(*) FROM holding_subsidiaries s WHERE s.holding_id = h.id AND s.actif = TRUE) AS nb_filiales,
                   (SELECT COALESCE(SUM(capacite_tonnes_h), 0) FROM holding_subsidiaries s WHERE s.holding_id = h.id AND s.actif = TRUE) AS capacite_totale_th,
                   (SELECT COALESCE(SUM(actions_detenues), 0) FROM holding_shares sh WHERE sh.target_type = 'HOLDING' AND sh.target_id = h.id) AS actions_attribuees,
                   (SELECT COALESCE(actions_detenues, 0) FROM holding_shares sh WHERE sh.target_type = 'HOLDING' AND sh.target_id = h.id AND sh.user_id = $1) AS mes_actions
            FROM holdings h
            LEFT JOIN users u ON u.id = h.founder_id
            ORDER BY (h.tresorerie + h.stock_or * $2) DESC, h.id ASC
        `, [userId, coursOr]);

        // Mes participations actionnariales dans tous les groupes
        const myPortfolioRes = await pool.query(`
            SELECT sh.*, h.nom, h.ticker, h.prix_action, h.total_actions, h.taux_dividende_pct, h.est_cotee
            FROM holding_shares sh
            JOIN holdings h ON h.id = sh.target_id
            WHERE sh.target_type = 'HOLDING' AND sh.user_id = $1 AND sh.actions_detenues > 0
            ORDER BY (sh.actions_detenues * h.prix_action) DESC
        `, [userId]);

        res.json({
            niveauJoueur: parseInt(mineRes.rows.at(0)?.niveau, 10) || 1,
            coursOr,
            myHolding,
            subsidiaries: subsRes.rows,
            executives,
            shareholders,
            proposals,
            logs,
            bourseHoldings: bourseRes.rows,
            myPortfolio: myPortfolioRes.rows,
            reglages: {
                niveauMinCreationEntreprise: parseInt(cfg.niveauMinCreationEntreprise, 10) || 3,
                coutCreationFiliale: parseFloat(cfg.coutCreationFiliale) || 250000,
                coutCreationHolding: parseFloat(cfg.coutCreationHolding) || 1000000,
                maxFilialesParJoueur: parseInt(cfg.maxFilialesParJoueur, 10) || 8,
                fraisGestionJourFiliale: parseFloat(cfg.fraisGestionJourFiliale) || 1200,
                fraisGestionJourHolding: parseFloat(cfg.fraisGestionJourHolding) || 2500,
                partMaxFlottantBoursePct: parseFloat(cfg.partMaxFlottantBoursePct) || 0.49,
                taxeDividendesBoursePct: parseFloat(cfg.taxeDividendesBoursePct) || 0.10
            }
        });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Erreur GET /api/holding/state :', err);
        res.status(500).json({ error: 'Erreur chargement module Maison-Mère & Bourse' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 2. CRÉER UNE FILIALE MINIÈRE (ENTREPRISE SECONDAIRE)
// =========================================================================
router.post('/create-subsidiary', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const nom = String(req.body.nom || '').trim().slice(0, 80);
    const specialisation = ['EXTRACTION', 'RAFFINAGE', 'PROSPECTION'].includes(req.body.specialisation) ? req.body.specialisation : 'EXTRACTION';
    const capitalInitial = Math.max(0, Math.round(parseFloat(req.body.capitalInitial) || 0));
    const cfg = getGameConfig();

    if (nom.length < 3) return res.status(400).json({ error: 'Nom de filiale trop court (minimum 3 caractères).' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query('SELECT argent, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mine = mineRes.rows.at(0);
        const username = userRes.rows.at(0).username;

        const nivMin = parseInt(cfg.niveauMinCreationEntreprise, 10) || 3;
        if ((parseInt(mine.niveau, 10) || 1) < nivMin) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Niveau ${nivMin} requis pour fonder une Filiale minière.` });
        }

        const maxFiliales = parseInt(cfg.maxFilialesParJoueur, 10) || 8;
        const cntRes = await client.query(`SELECT COUNT(*) AS cnt FROM holding_subsidiaries WHERE owner_user_id = $1 AND actif = TRUE`, [userId]);
        if ((parseInt(cntRes.rows.at(0)?.cnt, 10) || 0) >= maxFiliales) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Plafond atteint : maximum ${maxFiliales} filiales actives.` });
        }

        const coutBase = parseFloat(cfg.coutCreationFiliale) || 250000;
        const totalDebite = coutBase + capitalInitial;
        if ((parseFloat(mine.argent) || 0) < totalDebite) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante (${totalDebite.toLocaleString()} € requis : ${coutBase.toLocaleString()} € frais + ${capitalInitial.toLocaleString()} € capital).` });
        }

        const holdRes = await client.query(`SELECT id FROM holdings WHERE founder_id = $1 LIMIT 1`, [userId]);
        const holdingId = holdRes.rows.at(0)?.id || null;

        const nivActuel = Math.max(1, parseInt(mine.niveau, 10) || 1);
        const multCap = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 1.25), nivActuel - 1);
        const capBase = specialisation === 'EXTRACTION' ? 60 : (specialisation === 'RAFFINAGE' ? 45 : 35);
        const capaciteTh = Math.round(capBase * multCap);
        const pureteMoy = specialisation === 'RAFFINAGE' ? 6.2 : (specialisation === 'PROSPECTION' ? 5.4 : 4.5);
        const fraisJour = parseFloat(cfg.fraisGestionJourFiliale) || 1200;

        await client.query(`UPDATE mines SET argent = argent - $1 WHERE user_id = $2`, [totalDebite, userId]);
        const insSub = await client.query(
            `INSERT INTO holding_subsidiaries (holding_id, owner_user_id, pdg_user_id, nom, specialisation, capital_social, tresorerie, capacite_tonnes_h, purete_moyenne, frais_gestion_jour)
             VALUES ($1, $2, $2, $3, $4, $5, $5, $6, $7, $8) RETURNING id`,
            [holdingId, userId, nom, specialisation, Math.max(50000, capitalInitial), capaciteTh, pureteMoy, fraisJour]
        );

        if (holdingId) {
            await client.query(
                `INSERT INTO holding_logs (holding_id, subsidiary_id, actor_name, details) VALUES ($1, $2, $3, $4)`,
                [holdingId, insSub.rows.at(0).id, username, `🏭 Nouvelle filiale fondée et rattachée à la Maison-Mère : ${nom} (${specialisation} • ${capaciteTh} t/h).`]
            );
        }

        await client.query('COMMIT');
        res.json({ success: true, message: `🏭 Filiale "${nom}" fondée (${capaciteTh} t/h • capital ${capitalInitial.toLocaleString()} €) !` });
    } catch (err) {
        await client.query('ROLLBACK');
        if (err.code === '23505') return res.status(400).json({ error: 'Ce nom de filiale est déjà utilisé.' });
        console.error('Erreur create-subsidiary :', err);
        res.status(500).json({ error: 'Erreur création de la filiale' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 3. CRÉER LA MAISON-MÈRE (HOLDING) & RATTACHER TOUTES SES FILIALES
// =========================================================================
router.post('/create-holding', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const nom = String(req.body.nom || '').trim().slice(0, 80);
    const ticker = String(req.body.ticker || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    const description = String(req.body.description || '').trim().slice(0, 300);
    const cfg = getGameConfig();

    if (nom.length < 3) return res.status(400).json({ error: 'Nom de Maison-Mère trop court (3 caractères min).' });
    if (ticker.length < 2) return res.status(400).json({ error: 'Symbole boursier (Ticker) invalide (2 à 6 lettres).' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const existHold = await client.query(`SELECT id FROM holdings WHERE founder_id = $1`, [userId]);
        if (existHold.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous dirigez déjà une Maison-Mère.' });
        }

        const subsCheck = await client.query(`SELECT COUNT(*) AS cnt FROM holding_subsidiaries WHERE owner_user_id = $1 AND actif = TRUE`, [userId]);
        if ((parseInt(subsCheck.rows.at(0)?.cnt, 10) || 0) < 1) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Fondez au moins 1 Filiale avant de créer la Maison-Mère qui les regroupe.' });
        }

        const mineRes = await client.query(`SELECT argent FROM mines WHERE user_id = $1 FOR UPDATE`, [userId]);
        const userRes = await client.query(`SELECT username FROM users WHERE id = $1`, [userId]);
        const username = userRes.rows.at(0).username;
        const coutHolding = parseFloat(cfg.coutCreationHolding) || 1000000;

        if ((parseFloat(mineRes.rows.at(0)?.argent) || 0) < coutHolding) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante pour constituer la Maison-Mère (${coutHolding.toLocaleString()} € requis).` });
        }

        const fraisJourHolding = parseFloat(cfg.fraisGestionJourHolding) || 2500;
        const totalActions = 10000;
        const prixActionInit = 100;

        await client.query(`UPDATE mines SET argent = argent - $1 WHERE user_id = $2`, [coutHolding, userId]);
        const insHold = await client.query(
            `INSERT INTO holdings (nom, ticker, description, founder_id, tresorerie, total_actions, prix_action, frais_gestion_jour)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
            [nom, ticker, description, userId, Math.round(coutHolding * 0.5), totalActions, prixActionInit, fraisJourHolding]
        );
        const holdingId = insHold.rows.at(0).id;

        await client.query(`UPDATE holding_subsidiaries SET holding_id = $1 WHERE owner_user_id = $2`, [holdingId, userId]);
        await client.query(
            `INSERT INTO holding_shares (target_type, target_id, user_id, actions_detenues, prix_moyen_achat) VALUES ('HOLDING', $1, $2, $3, $4)`,
            [holdingId, userId, totalActions, prixActionInit]
        );
        await client.query(
            `INSERT INTO holding_logs (holding_id, actor_name, details) VALUES ($1, $2, $3)`,
            [holdingId, username, `🏛️ Constitution de la Maison-Mère "${nom}" [${ticker}] — toutes les filiales ont été intégrées au Groupe !`]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: `🏛️ Maison-Mère "${nom}" [${ticker}] créée avec succès !` });
    } catch (err) {
        await client.query('ROLLBACK');
        if (err.code === '23505') return res.status(400).json({ error: 'Ce nom ou ce symbole boursier [Ticker] existe déjà.' });
        console.error('Erreur create-holding :', err);
        res.status(500).json({ error: 'Erreur création de la Maison-Mère' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 4. OPÉRATIONS DE MASSE MAISON-MÈRE (CONSOLIDER OR/€ & VENDRE EN GROS)
// =========================================================================
router.post('/mass-action', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const { action, subsidiaryId, montant } = req.body;
    const cfg = getGameConfig();

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const holdRes = await client.query(`SELECT * FROM holdings WHERE founder_id = $1 FOR UPDATE`, [userId]);
        const userRes = await client.query(`SELECT username FROM users WHERE id = $1`, [userId]);
        const holding = holdRes.rows.at(0);
        const username = userRes.rows.at(0).username;

        if (!holding) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Vous devez d’abord créer votre Maison-Mère.' });
        }

        if (action === 'CONSOLIDATE_ALL') {
            const subsRes = await client.query(
                `SELECT id, nom, tresorerie, stock_or FROM holding_subsidiaries WHERE holding_id = $1 AND actif = TRUE FOR UPDATE`,
                [holding.id]
            );
            let totalEuros = 0;
            let totalOr = 0;
            for (const s of subsRes.rows) {
                const tr = Math.max(0, parseFloat(s.tresorerie) || 0);
                const orS = Math.max(0, parseFloat(s.stock_or) || 0);
                if (tr > 0 || orS > 0) {
                    totalEuros += tr;
                    totalOr += orS;
                    await client.query(`UPDATE holding_subsidiaries SET tresorerie = 0, stock_or = 0 WHERE id = $1`, [s.id]);
                }
            }
            if (totalEuros <= 0 && totalOr <= 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Aucun excédent de trésorerie ni d’or à rapatrier depuis vos filiales.' });
            }
            await client.query(
                `UPDATE holdings SET tresorerie = tresorerie + $1, stock_or = stock_or + $2 WHERE id = $3`,
                [totalEuros, totalOr, holding.id]
            );
            const msg = `📦 Consolidation de masse effectuée : +${Math.round(totalEuros).toLocaleString()} € et +${totalOr.toFixed(1)} g d'or rapatriés dans la Maison-Mère !`;
            await client.query(`INSERT INTO holding_logs (holding_id, actor_name, details) VALUES ($1, $2, $3)`, [holding.id, username, msg]);
            await client.query('COMMIT');
            return res.json({ success: true, message: msg });
        }

        if (action === 'SELL_GROUP_GOLD') {
            const stockGroup = parseFloat(holding.stock_or) || 0;
            if (stockGroup < 1) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Aucun gramme d’or dans le coffre central de la Maison-Mère.' });
            }
            const mktRes = await client.query(`SELECT cours_or FROM market_state WHERE id = 1`);
            const coursOr = parseFloat(mktRes.rows.at(0)?.cours_or) || 60;
            const taxePct = parseFloat(cfg.taxeMiniere) || 0.05;
            const netEuros = +(stockGroup * coursOr * (1 - taxePct)).toFixed(2);

            await client.query(
                `UPDATE holdings SET stock_or = 0, tresorerie = tresorerie + $1, benefice_jour_courant = benefice_jour_courant + $1 WHERE id = $2`,
                [netEuros, holding.id]
            );
            const msg = `💰 Vente de masse du Groupe : ${stockGroup.toFixed(1)} g vendus au cours mondial (${coursOr} €/g) -> +${Math.round(netEuros).toLocaleString()} € net au coffre Holding !`;
            await client.query(`INSERT INTO holding_logs (holding_id, actor_name, details) VALUES ($1, $2, $3)`, [holding.id, username, msg]);
            await client.query('COMMIT');
            return res.json({ success: true, message: msg });
        }

        if (action === 'INJECT_SUBSIDIARY') {
            const mnt = Math.max(1000, Math.round(parseFloat(montant) || 0));
            const subId = parseInt(subsidiaryId, 10);
            if ((parseFloat(holding.tresorerie) || 0) < mnt) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Trésorerie de la Maison-Mère insuffisante.' });
            }
            const subRes = await client.query(`SELECT id, nom FROM holding_subsidiaries WHERE id = $1 AND holding_id = $2 FOR UPDATE`, [subId, holding.id]);
            if (subRes.rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(404).json({ error: 'Filiale introuvable dans ce Groupe.' });
            }
            await client.query(`UPDATE holdings SET tresorerie = tresorerie - $1 WHERE id = $2`, [mnt, holding.id]);
            await client.query(`UPDATE holding_subsidiaries SET tresorerie = tresorerie + $1, capacite_tonnes_h = capacite_tonnes_h + $2 WHERE id = $3`, [mnt, Math.max(1, Math.round(mnt / 25000)), subId]);
            const msg = `💉 Injection de ${mnt.toLocaleString()} € dans ${subRes.rows.at(0).nom} (+${Math.max(1, Math.round(mnt / 25000))} t/h de capacité).`;
            await client.query(`INSERT INTO holding_logs (holding_id, subsidiary_id, actor_name, details) VALUES ($1, $2, $3, $4)`, [holding.id, subId, username, msg]);
            await client.query('COMMIT');
            return res.json({ success: true, message: msg });
        }

        if (action === 'WITHDRAW_FOUNDER') {
            const mnt = Math.max(1000, Math.round(parseFloat(montant) || 0));
            if (holding.est_cotee) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Groupe coté en Bourse : utilisez la distribution de dividendes pour rémunérer les actionnaires.' });
            }
            if ((parseFloat(holding.tresorerie) || 0) < mnt) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Trésorerie de la Maison-Mère insuffisante.' });
            }
            await client.query(`UPDATE holdings SET tresorerie = tresorerie - $1 WHERE id = $2`, [mnt, holding.id]);
            await client.query(`UPDATE mines SET argent = argent + $1 WHERE user_id = $2`, [mnt, userId]);
            await client.query('COMMIT');
            return res.json({ success: true, message: `🏦 Prélèvement fondateur de ${mnt.toLocaleString()} € viré sur votre compte personnel.` });
        }

        await client.query('ROLLBACK');
        res.status(400).json({ error: 'Action de masse inconnue.' });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur mass-action :', err);
        res.status(500).json({ error: 'Erreur opération de masse' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5. GOUVERNANCE : NOMMER UN JOUEUR (PDG FILIALE, DG, DAF, DT) + SALAIRE & PRIME
// =========================================================================
router.post('/appoint-executive', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const { targetUsername, poste, subsidiaryId, salaireJour, primeBeneficePct } = req.body;
    const posteNorm = ['PDG_FILIALE', 'DG', 'DAF', 'DT'].includes(poste) ? poste : 'DG';
    const salaire = Math.max(0, Math.min(10000000, Math.round(parseFloat(salaireJour) || 1500)));
    const primePct = Math.max(0, Math.min(0.25, (parseFloat(primeBeneficePct) || 0) / 100));

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const holdRes = await client.query(`SELECT * FROM holdings WHERE founder_id = $1 FOR UPDATE`, [userId]);
        const actorRes = await client.query(`SELECT username FROM users WHERE id = $1`, [userId]);
        const holding = holdRes.rows.at(0);
        if (!holding) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Vous devez d’abord fonder votre Maison-Mère.' });
        }

        const targetRes = await client.query(`SELECT id, username FROM users WHERE LOWER(username) = LOWER($1) AND is_banned = FALSE`, [String(targetUsername || '').trim()]);
        if (targetRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Joueur introuvable.' });
        }
        const target = targetRes.rows.at(0);
        const subId = posteNorm === 'PDG_FILIALE' ? (parseInt(subsidiaryId, 10) || null) : null;

        if (posteNorm === 'PDG_FILIALE') {
            if (!subId) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Sélectionnez la filiale à confier à ce PDG.' });
            }
            const subCheck = await client.query(`SELECT id, nom FROM holding_subsidiaries WHERE id = $1 AND holding_id = $2`, [subId, holding.id]);
            if (subCheck.rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(404).json({ error: 'Filiale introuvable dans votre Groupe.' });
            }
            await client.query(`UPDATE holding_subsidiaries SET pdg_user_id = $1 WHERE id = $2`, [target.id, subId]);
        }

        await client.query(`DELETE FROM holding_executives WHERE holding_id = $1 AND user_id = $2 AND poste = $3`, [holding.id, target.id, posteNorm]);
        await client.query(
            `INSERT INTO holding_executives (holding_id, subsidiary_id, user_id, poste, salaire_jour, prime_benefice_pct, statut)
             VALUES ($1, $2, $3, $4, $5, $6, 'ACTIF')`,
            [holding.id, subId, target.id, posteNorm, salaire, primePct]
        );
        const msg = `👔 Nomination officielle : ${target.username} nommé(e) ${posteNorm} (Salaire : ${salaire.toLocaleString()} €/j • Prime : ${(primePct * 100).toFixed(1)}% des bénéfices).`;
        await client.query(`INSERT INTO holding_logs (holding_id, subsidiary_id, actor_name, details) VALUES ($1, $2, $3, $4)`, [holding.id, subId, actorRes.rows.at(0).username, msg]);
        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur appoint-executive :', err);
        res.status(500).json({ error: 'Erreur nomination dirigeant' });
    } finally {
        client.release();
    }
});

router.post('/revoke-executive', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const execId = parseInt(req.body.execId, 10);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const holdRes = await client.query(`SELECT id FROM holdings WHERE founder_id = $1`, [userId]);
        if (holdRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Action réservée au fondateur de la Maison-Mère.' });
        }
        const exRes = await client.query(`DELETE FROM holding_executives WHERE id = $1 AND holding_id = $2 RETURNING subsidiary_id, user_id`, [execId, holdRes.rows.at(0).id]);
        if (exRes.rows.length > 0 && exRes.rows.at(0).subsidiary_id) {
            await client.query(`UPDATE holding_subsidiaries SET pdg_user_id = $1 WHERE id = $2`, [userId, exRes.rows.at(0).subsidiary_id]);
        }
        await client.query('COMMIT');
        res.json({ success: true, message: 'Mandat du dirigeant révoqué.' });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur révocation dirigeant' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 6. LEVÉE DE FONDS (IPO), BOURSE DES GROUPES, DIVIDENDES & VOTES ACTIONNAIRES
// =========================================================================
router.post('/ipo-or-raise', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const nouvellesActions = Math.max(500, Math.min(50000, Math.round(parseFloat(req.body.nouvellesActions) || 2000)));
    const tauxDividendePct = Math.max(0, Math.min(0.80, (parseFloat(req.body.tauxDividendePct) || 20) / 100));
    const cfg = getGameConfig();

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const holdRes = await client.query(`SELECT * FROM holdings WHERE founder_id = $1 FOR UPDATE`, [userId]);
        const userRes = await client.query(`SELECT username FROM users WHERE id = $1`, [userId]);
        const holding = holdRes.rows.at(0);
        if (!holding) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Maison-Mère introuvable.' });
        }

        const totalFutur = (parseInt(holding.total_actions, 10) || 10000) + nouvellesActions;
        const founderShRes = await client.query(`SELECT COALESCE(actions_detenues, 0) AS act FROM holding_shares WHERE target_type = 'HOLDING' AND target_id = $1 AND user_id = $2`, [holding.id, userId]);
        const actionsFondateur = parseInt(founderShRes.rows.at(0)?.act, 10) || 0;
        const maxFlottant = parseFloat(cfg.partMaxFlottantBoursePct) || 0.49;

        if ((actionsFondateur / totalFutur) < (1 - maxFlottant)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Le fondateur doit conserver au moins ${Math.round((1 - maxFlottant) * 100)}% du capital (flottant max ${Math.round(maxFlottant * 100)}%).` });
        }

        await client.query(
            `UPDATE holdings SET est_cotee = TRUE, total_actions = $1, taux_dividende_pct = $2 WHERE id = $3`,
            [totalFutur, tauxDividendePct, holding.id]
        );
        const msg = `📈 Introduction / Levée de fonds ouverte en Bourse : ${nouvellesActions.toLocaleString()} actions mises sur le marché à ${parseFloat(holding.prix_action).toFixed(2)} €/action (Dividende : ${Math.round(tauxDividendePct * 100)}%).`;
        await client.query(`INSERT INTO holding_logs (holding_id, actor_name, details) VALUES ($1, $2, $3)`, [holding.id, userRes.rows.at(0).username, msg]);
        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur ipo-or-raise :', err);
        res.status(500).json({ error: 'Erreur levée de fonds' });
    } finally {
        client.release();
    }
});

router.post('/trade-shares', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const holdingId = parseInt(req.body.holdingId, 10);
    const side = req.body.side === 'SELL' ? 'SELL' : 'BUY';
    const quantite = Math.max(1, Math.floor(parseFloat(req.body.quantite) || 0));
    const cfg = getGameConfig();

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const holdRes = await client.query(`SELECT * FROM holdings WHERE id = $1 FOR UPDATE`, [holdingId]);
        const mineRes = await client.query(`SELECT argent FROM mines WHERE user_id = $1 FOR UPDATE`, [userId]);
        const userRes = await client.query(`SELECT username FROM users WHERE id = $1`, [userId]);
        const holding = holdRes.rows.at(0);
        const username = userRes.rows.at(0).username;

        if (!holding || !holding.est_cotee) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Ce Groupe n’est pas encore coté en Bourse.' });
        }

        const prixAction = Math.max(1, parseFloat(holding.prix_action) || 100);
        const shRes = await client.query(
            `SELECT * FROM holding_shares WHERE target_type = 'HOLDING' AND target_id = $1 AND user_id = $2 FOR UPDATE`,
            [holdingId, userId]
        );
        const maLigne = shRes.rows.at(0) || null;

        if (side === 'BUY') {
            const attrRes = await client.query(`SELECT COALESCE(SUM(actions_detenues), 0) AS attr FROM holding_shares WHERE target_type = 'HOLDING' AND target_id = $1`, [holdingId]);
            const dispoMarche = Math.max(0, (parseInt(holding.total_actions, 10) || 10000) - (parseInt(attrRes.rows.at(0)?.attr, 10) || 0));
            if (quantite > dispoMarche) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Seulement ${dispoMarche.toLocaleString()} action(s) disponible(s) à la souscription.` });
            }
            const coutTotal = +(quantite * prixAction).toFixed(2);
            if ((parseFloat(mineRes.rows.at(0)?.argent) || 0) < coutTotal) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Trésorerie insuffisante (${coutTotal.toLocaleString()} € requis).` });
            }

            await client.query(`UPDATE mines SET argent = argent - $1 WHERE user_id = $2`, [coutTotal, userId]);
            await client.query(`UPDATE holdings SET tresorerie = tresorerie + $1 WHERE id = $2`, [coutTotal, holdingId]);

            if (maLigne) {
                const ancQte = parseInt(maLigne.actions_detenues, 10) || 0;
                const ancPru = parseFloat(maLigne.prix_moyen_achat) || prixAction;
                const nouvPru = +(((ancQte * ancPru) + coutTotal) / (ancQte + quantite)).toFixed(2);
                await client.query(`UPDATE holding_shares SET actions_detenues = actions_detenues + $1, prix_moyen_achat = $2, updated_at = NOW() WHERE id = $3`, [quantite, nouvPru, maLigne.id]);
            } else {
                await client.query(
                    `INSERT INTO holding_shares (target_type, target_id, user_id, actions_detenues, prix_moyen_achat) VALUES ('HOLDING', $1, $2, $3, $4)`,
                    [holdingId, userId, quantite, prixAction]
                );
            }

            const msg = `📈 Souscription Bourse : +${quantite.toLocaleString()} action(s) [${holding.ticker}] à ${prixAction.toFixed(2)} € (-${coutTotal.toLocaleString()} €).`;
            await client.query(`INSERT INTO holding_logs (holding_id, actor_name, details) VALUES ($1, $2, $3)`, [holdingId, username, msg]);
            await client.query('COMMIT');
            return res.json({ success: true, message: msg });
        }

        const detenues = parseInt(maLigne?.actions_detenues, 10) || 0;
        if (quantite > detenues) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Nombre d’actions détenues insuffisant.' });
        }
        if (Number(holding.founder_id) === Number(userId)) {
            const totalAct = parseInt(holding.total_actions, 10) || 10000;
            const maxFlottant = parseFloat(cfg.partMaxFlottantBoursePct) || 0.49;
            if (((detenues - quantite) / totalAct) < (1 - maxFlottant)) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `En tant que fondateur, vous devez conserver au moins ${Math.round((1 - maxFlottant) * 100)}% des parts.` });
            }
        }
        const brutVente = +(quantite * prixAction).toFixed(2);
        if ((parseFloat(holding.tresorerie) || 0) < brutVente) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'La trésorerie de rachat du Groupe est temporairement insuffisante pour absorber cet ordre.' });
        }
        const pru = parseFloat(maLigne.prix_moyen_achat) || prixAction;
        const plusValue = Math.max(0, brutVente - (quantite * pru));
        const taxePv = +(plusValue * (parseFloat(cfg.taxeDividendesBoursePct) || 0.10)).toFixed(2);
        const netVendeur = +(brutVente - taxePv).toFixed(2);
        await client.query(`UPDATE holdings SET tresorerie = tresorerie - $1 WHERE id = $2`, [brutVente, holdingId]);
        await client.query(`UPDATE mines SET argent = argent + $1 WHERE user_id = $2`, [netVendeur, userId]);
        await client.query(`UPDATE holding_shares SET actions_detenues = actions_detenues - $1, updated_at = NOW() WHERE id = $2`, [quantite, maLigne.id]);

        const msg = `📉 Cession Bourse : ${quantite.toLocaleString()} action(s) [${holding.ticker}] vendues -> +${netVendeur.toLocaleString()} € net.`;
        await client.query(`INSERT INTO holding_logs (holding_id, actor_name, details) VALUES ($1, $2, $3)`, [holdingId, username, msg]);
        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur trade-shares :', err);
        res.status(500).json({ error: 'Erreur ordre boursier' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 7. ASSEMBLÉE GÉNÉRALE : SOUMETTRE UNE RÉSOLUTION & VOTER ENTRE ACTIONNAIRES
// =========================================================================
router.post('/propose', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const { holdingId, typeDecision, titre, payload } = req.body;
    const cfg = getGameConfig();
    const hId = parseInt(holdingId, 10);

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const shRes = await client.query(
            `SELECT actions_detenues FROM holding_shares WHERE target_type = 'HOLDING' AND target_id = $1 AND user_id = $2`,
            [hId, userId]
        );
        const poids = parseInt(shRes.rows.at(0)?.actions_detenues, 10) || 0;
        if (poids <= 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Vous devez détenir au moins 1 action de ce Groupe pour proposer un vote.' });
        }

        const dureeH = Math.max(1, parseInt(cfg.dureeVoteActionnairesHeures, 10) || 24);
        const expiresAt = new Date(Date.now() + dureeH * 3600 * 1000);
        const titreClean = String(titre || typeDecision || 'Résolution Assemblée Générale').trim().slice(0, 140);

        const insProp = await client.query(
            `INSERT INTO holding_proposals (target_type, target_id, proposer_id, type_decision, titre, payload, voix_pour, expires_at)
             VALUES ('HOLDING', $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [hId, userId, String(typeDecision || 'DIVIDENDE_RATE'), titreClean, JSON.stringify(payload || {}), poids, expiresAt]
        );
        await client.query(
            `INSERT INTO holding_votes (proposal_id, user_id, choix, poids_actions) VALUES ($1, $2, 'POUR', $3)`,
            [insProp.rows.at(0).id, userId, poids]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: `🗳️ Résolution soumise au vote des actionnaires (${dureeH}h) avec vos ${poids.toLocaleString()} voix Pour !` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur propose :', err);
        res.status(500).json({ error: 'Erreur création du scrutin actionnaires' });
    } finally {
        client.release();
    }
});

router.post('/vote', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const proposalId = parseInt(req.body.proposalId, 10);
    const choix = req.body.choix === 'CONTRE' ? 'CONTRE' : 'POUR';

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const propRes = await client.query(`SELECT * FROM holding_proposals WHERE id = $1 FOR UPDATE`, [proposalId]);
        const prop = propRes.rows.at(0);
        if (!prop || prop.statut !== 'EN_COURS' || new Date(prop.expires_at) <= new Date()) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Ce scrutin est déjà clos.' });
        }

        const shRes = await client.query(
            `SELECT actions_detenues FROM holding_shares WHERE target_type = 'HOLDING' AND target_id = $1 AND user_id = $2`,
            [prop.target_id, userId]
        );
        const poids = parseInt(shRes.rows.at(0)?.actions_detenues, 10) || 0;
        if (poids <= 0) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Vous ne détenez aucune action dans ce Groupe.' });
        }

        const dejaVote = await client.query(`SELECT 1 FROM holding_votes WHERE proposal_id = $1 AND user_id = $2`, [proposalId, userId]);
        if (dejaVote.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous avez déjà voté sur cette résolution.' });
        }

        await client.query(
            `INSERT INTO holding_votes (proposal_id, user_id, choix, poids_actions) VALUES ($1, $2, $3, $4)`,
            [proposalId, userId, choix, poids]
        );
        const col = choix === 'POUR' ? 'voix_pour' : 'voix_contre';
        await client.query(`UPDATE holding_proposals SET ${col} = ${col} + $1 WHERE id = $2`, [poids, proposalId]);

        await client.query('COMMIT');
        res.json({ success: true, message: `✅ Vote "${choix}" enregistré (${poids.toLocaleString()} actions).` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur vote :', err);
        res.status(500).json({ error: 'Erreur lors du vote' });
    } finally {
        client.release();
    }
});

module.exports = router;
