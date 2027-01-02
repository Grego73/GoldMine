const express = require('express');
const router = express.Router();
const { pool } = require('../config/db');
const { loadGameConfig, getGameConfig, calculerProfondeurSecteur } = require('../config/gameConfig');
const { forcerClotureMarche4h } = require('../utils/gameEngine');
const LINKS = require('../config/links');
async function requireAdmin(req, res, next) {
    const uid = req.session && (req.session.userId || (req.session.user && req.session.user.id));
    if (!uid) return res.status(401).json({ error: 'Non connecté' });

    const resUser = await pool.query('SELECT username, role FROM users WHERE id = $1', [uid]);
    const role = resUser.rows.at(0)?.role;
    if (resUser.rows.length === 0 || !['super_admin', 'admin', 'moderator'].includes(role)) {
        return res.status(403).json({ error: 'Accès réservé au staff (Super Admin / Admin / Modérateur)' });
    }
    req.adminUsername = resUser.rows.at(0).username;
    req.adminRole = role;
    next();
}

function requireStrictAdmin(req, res, next) {
    if (!['super_admin', 'admin'].includes(req.adminRole)) {
        return res.status(403).json({ error: 'Action réservée aux Administrateurs et Super Administrateurs.' });
    }
    next();
}

function requireSuperAdmin(req, res, next) {
    if (req.adminRole !== 'super_admin') {
        return res.status(403).json({ error: 'Action réservée exclusivement au Super Administrateur.' });
    }
    next();
}

async function logAdmin(adminUsername, action) {
    await pool.query('INSERT INTO admin_logs (admin_username, action) VALUES ($1, $2)', [adminUsername, action]);
}

// 0. PROFIL & RÔLE DU MEMBRE STAFF CONNECTÉ
router.get('/me', requireAdmin, (req, res) => {
    res.json({
        username: req.adminUsername,
        role: req.adminRole
    });
});

// 1. LISTE DES JOUEURS
router.get('/users', requireAdmin, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT u.id, u.username, u.email, u.role, u.is_verified, u.is_banned,
                   COALESCE(u.register_ip, '') AS register_ip,
                   COALESCE(u.last_ip, '') AS last_ip,
                   u.last_active_at, u.created_at,
                   m.jour, m.argent, m.stock_or, m.foreuses, m.marketing_points,
                   COALESCE(m.niveau, 1) AS niveau,
                   COALESCE(m.vip_tokens, 0) AS vip_tokens,
                   m.vip_until, m.vip_turbo_until
            FROM users u
            LEFT JOIN mines m ON u.id = m.user_id
            ORDER BY u.id ASC
        `);
        res.json(result.rows);
    } catch (err) {
        console.error('Erreur admin /users :', err);
        res.status(500).json({ error: 'Erreur lecture joueurs' });
    }
});

router.post('/give-money', requireAdmin, requireStrictAdmin, async (req, res) => {
    const { userId, amount, mode, goldAmount } = req.body;
    const uid = parseInt(userId, 10);
    if (isNaN(uid) || uid <= 0) return res.status(400).json({ error: 'ID joueur invalide' });
    const val = parseFloat(amount);
    if (!isNaN(val)) {
        if (mode === 'SET') {
            await pool.query('UPDATE mines SET argent = $1 WHERE user_id = $2', [val, userId]);
            await logAdmin(req.adminUsername, `Définition trésorerie (${val} €) sur joueur #${userId}`);
        } else {
            await pool.query(
                `UPDATE mines SET argent = (CASE WHEN argent::text = 'NaN' THEN 0 ELSE argent END) + $1 WHERE user_id = $2`,
                [val, userId]
            );
            await logAdmin(req.adminUsername, `Ajustement trésorerie (${val} €) sur joueur #${userId}`);
        }
    }
    const gVal = parseFloat(goldAmount);
    if (!isNaN(gVal)) {
        if (mode === 'SET') {
            await pool.query('UPDATE mines SET stock_or = $1 WHERE user_id = $2', [gVal, userId]);
            await logAdmin(req.adminUsername, `Définition stock or (${gVal} g) sur joueur #${userId}`);
        } else {
            await pool.query(
                `UPDATE mines SET stock_or = (CASE WHEN stock_or::text = 'NaN' THEN 0 ELSE stock_or END) + $1 WHERE user_id = $2`,
                [gVal, userId]
            );
            await logAdmin(req.adminUsername, `Ajustement stock or (${gVal} g) sur joueur #${userId}`);
        }
    }
    res.json({ success: true });
});

router.post('/vip-grant', requireAdmin, requireStrictAdmin, async (req, res) => {
    const uid = parseInt(req.body.userId, 10);
    const { action, valeur } = req.body;
    if (isNaN(uid) || uid <= 0 || !action) {
        return res.status(400).json({ error: 'Paramètres VIP invalides.' });
    }

    const cfg = getGameConfig();
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [uid]);
        const mineRes = await client.query(
            'SELECT vip_tokens, vip_until, vip_turbo_until, pieces_stock, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1 FOR UPDATE',
            [uid]
        );
        if (userRes.rows.length === 0 || mineRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Joueur introuvable.' });
        }

        const username = userRes.rows.at(0).username;
        const mine = mineRes.rows.at(0);
        const valNum = parseFloat(valeur) || 0;
        let detailAdmin = '';
        let jetonsDelta = 0;

        if (action === 'ADD_TOKENS') {
            const qte = Math.trunc(valNum);
            await client.query('UPDATE mines SET vip_tokens = GREATEST(0, COALESCE(vip_tokens, 0) + $1) WHERE user_id = $2', [qte, uid]);
            jetonsDelta = qte;
            detailAdmin = `${qte >= 0 ? '+' : ''}${qte} Jetons VIP attribués par l'administration`;
        } else if (action === 'SET_TOKENS') {
            const qte = Math.max(0, Math.trunc(valNum));
            jetonsDelta = qte - (parseInt(mine.vip_tokens, 10) || 0);
            await client.query('UPDATE mines SET vip_tokens = $1 WHERE user_id = $2', [qte, uid]);
            detailAdmin = `Solde Jetons VIP défini à ${qte} par l'administration`;
        } else if (action === 'ADD_PASS_DAYS') {
            const jours = Math.max(1, Math.trunc(valNum));
            const baseMs = (mine.vip_until && new Date(mine.vip_until).getTime() > Date.now())
                ? new Date(mine.vip_until).getTime()
                : Date.now();
            const fin = new Date(baseMs + jours * 24 * 3600 * 1000);
            await client.query('UPDATE mines SET vip_until = $1 WHERE user_id = $2', [fin, uid]);
            detailAdmin = `Pass VIP prolongé de +${jours} jour(s) par l'administration`;
        } else if (action === 'REVOKE_PASS') {
            await client.query('UPDATE mines SET vip_until = NULL WHERE user_id = $1', [uid]);
            detailAdmin = `Pass VIP révoqué par l'administration`;
        } else if (action === 'ADD_TURBO_HOURS') {
            const heures = Math.max(1, Math.trunc(valNum));
            const baseMs = (mine.vip_turbo_until && new Date(mine.vip_turbo_until).getTime() > Date.now())
                ? new Date(mine.vip_turbo_until).getTime()
                : Date.now();
            const fin = new Date(baseMs + heures * 3600 * 1000);
            await client.query('UPDATE mines SET vip_turbo_until = $1 WHERE user_id = $2', [fin, uid]);
            detailAdmin = `Booster Turbo prolongé de +${heures} heure(s) par l'administration`;
        } else if (action === 'REVOKE_TURBO') {
            await client.query('UPDATE mines SET vip_turbo_until = NULL WHERE user_id = $1', [uid]);
            detailAdmin = `Booster Turbo révoqué par l'administration`;
        } else if (action === 'PACK_PIECES') {
            const stock = (mine.pieces_stock && typeof mine.pieces_stock === 'object') ? { ...mine.pieces_stock } : {};
            const familles = ['Forage', 'Décapage', 'Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage', 'Levage'];
            const gabarits = ['Petit', 'Moyen', 'Géant'];
            for (const fam of familles) {
                for (const gab of gabarits) {
                    const cle = `${fam}:${gab}`;
                    stock[cle] = (parseInt(stock[cle], 10) || 0) + 5;
                }
            }
            await client.query('UPDATE mines SET pieces_stock = $1 WHERE user_id = $2', [JSON.stringify(stock), uid]);
            detailAdmin = `Pack Logistique VIP (+5 pièces de chaque gabarit) offert par l'administration`;
        } else if (action === 'REVISION_EXPRESS') {
            const gainUsure = Math.max(1, parseInt(cfg.vipReductionUsureExpressPct, 10) || 25);
            await client.query('UPDATE mines SET usure = GREATEST(0, usure - $1) WHERE user_id = $2', [gainUsure, uid]);
            await client.query(`UPDATE player_fleet SET usure_actuelle = GREATEST(0, usure_actuelle - $1) WHERE owner_id = $2 AND statut IN ('ACTIF', 'INACTIF')`, [gainUsure, uid]);
            detailAdmin = `Révision Express VIP (-${gainUsure}% usure flotte) appliquée par l'administration`;
        } else if (action === 'CAISSE_URGENCE') {
            const niv = Math.max(1, parseInt(mine.niveau, 10) || 1);
            const montant = Math.round((parseFloat(cfg.vipMontantCaisseUrgenceBase) || 25000) * niv);
            await client.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [montant, uid]);
            detailAdmin = `Caisse d'Urgence VIP (+${montant.toLocaleString()} €) versée par l'administration`;
        } else {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Action VIP Admin inconnue.' });
        }

        await client.query(
            `INSERT INTO vip_transactions (user_id, type_tx, jetons_delta, details) VALUES ($1, 'ADMIN', $2, $3)`,
            [uid, jetonsDelta, `🛡️ ${detailAdmin}`]
        );
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'VIP', $3)`,
            [uid, username, `👑 ${detailAdmin}`]
        );

        await client.query('COMMIT');
        await logAdmin(req.adminUsername, `VIP [${action}] sur #${uid} (${username}) : ${detailAdmin}`);
        res.json({ success: true, message: detailAdmin });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur admin /vip-grant :', err);
        res.status(500).json({ error: 'Erreur attribution VIP : ' + err.message });
    } finally {
        client.release();
    }
});

router.post('/toggle-ban', requireAdmin, async (req, res) => {
    const uid = parseInt(req.body.userId, 10);
    if (isNaN(uid) || uid <= 0) return res.status(400).json({ error: 'ID joueur invalide.' });
    const targetRes = await pool.query('SELECT role FROM users WHERE id = $1', [uid]);
    const targetRole = targetRes.rows.at(0)?.role;
    if (!targetRole) return res.status(404).json({ error: 'Compte introuvable.' });
    if (targetRole === 'super_admin' || (targetRole !== 'player' && req.adminRole !== 'super_admin')) {
        return res.status(403).json({ error: 'Impossible de bannir un membre du staff.' });
    }
    const upd = await pool.query('UPDATE users SET is_banned = NOT is_banned, last_active_at = NULL WHERE id = $1 RETURNING is_banned', [uid]);
    if (upd.rows.at(0)?.is_banned) {
        await pool.query(`DELETE FROM user_sessions WHERE (sess->>'userId')::int = $1`, [uid]).catch(() => {});
    }
    await logAdmin(req.adminUsername, `Bascule bannissement joueur #${uid}`);
    res.json({ success: true });
});

router.post('/users/:id/verify-email', requireAdmin, requireStrictAdmin, async (req, res) => {
    const uid = parseInt(req.params.id, 10);
    if (isNaN(uid) || uid <= 0) return res.status(400).json({ error: 'ID joueur invalide.' });
    const upd = await pool.query(
        'UPDATE users SET is_verified = TRUE, verification_code = NULL WHERE id = $1 RETURNING username',
        [uid]
    );
    if (upd.rows.length === 0) return res.status(404).json({ error: 'Compte introuvable.' });
    await logAdmin(req.adminUsername, `Validation manuelle de l'e-mail du joueur #${uid} (${upd.rows.at(0).username})`);
    res.json({ success: true });
});



router.post('/users/:id/role', requireAdmin, requireSuperAdmin, async (req, res) => {
    const uid = parseInt(req.params.id, 10);
    const { role } = req.body;
    const rolesValides = ['player', 'moderator', 'admin', 'super_admin'];
    if (isNaN(uid) || uid <= 0 || !rolesValides.includes(role)) {
        return res.status(400).json({ error: 'ID joueur ou rôle invalide.' });
    }
    if (uid === req.session.userId && role !== 'super_admin') {
        return res.status(400).json({ error: 'Vous ne pouvez pas retirer votre propre rôle Super Administrateur.' });
    }

    const userRes = await pool.query('SELECT username FROM users WHERE id = $1', [uid]);
    if (userRes.rows.length === 0) return res.status(404).json({ error: 'Compte introuvable.' });

    await pool.query('UPDATE users SET role = $1 WHERE id = $2', [role, uid]);
    await logAdmin(req.adminUsername, `Changement de rôle pour #${uid} (${userRes.rows.at(0).username}) -> ${role.toUpperCase()}`);
    res.json({ success: true });
});

router.post('/users/:id/reset', requireAdmin, requireStrictAdmin, async (req, res) => {
    const uid = parseInt(req.params.id, 10);
    if (isNaN(uid) || uid <= 0) return res.status(400).json({ error: 'ID joueur invalide.' });

    const cfg = getGameConfig();
    const argentDepart = parseFloat(cfg.argentDepart) || 15000;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const checkUser = await client.query('SELECT username FROM users WHERE id = $1 FOR UPDATE', [uid]);
        if (checkUser.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Compte introuvable.' });
        }
        const targetUsername = checkUser.rows.at(0).username;

        const nouvellesParcelles = new Array(12).fill(null).map((_, idx) => {
            const prof = calculerProfondeurSecteur(idx);
            return {
                id: idx,
                nom: `Secteur ${String.fromCharCode(65 + idx)}`,
                profondeurMetres: prof,
                reserveReelle: idx === 0 ? 1500 : (Math.floor(Math.random() * 2500) + 900),
                pureteReelle: idx === 0 ? 5.0 : +(Math.random() * 7.5 + 2.5).toFixed(1),
                estSondee: idx === 0,
                enCoursForage: false,
                forageFinAt: null,
                forageTotalMs: null,
                estOuverte: idx === 0,
                estDecapee: idx === 0,
                sterilesTotal: 0,
                sterilesRestants: 0,
                estimationPurete: idx === 0 ? 5.0 : null,
                estimationReserve: idx === 0 ? 1500 : null
            };
        });

        await client.query('DELETE FROM market_sell_orders WHERE user_id = $1', [uid]);
        await client.query('DELETE FROM player_loans WHERE user_id = $1', [uid]);
        await client.query('DELETE FROM player_savings WHERE user_id = $1', [uid]);
        await client.query('DELETE FROM active_rentals WHERE renter_id = $1 OR owner_id = $1', [uid]);
        await client.query('DELETE FROM market_auctions WHERE seller_id = $1', [uid]);
        await client.query('DELETE FROM player_fleet WHERE owner_id = $1', [uid]);
        await client.query('DELETE FROM consortium_members WHERE user_id = $1', [uid]);
        await client.query('DELETE FROM player_logs WHERE user_id = $1', [uid]);

        await client.query(
            `UPDATE mines SET jour = 1, niveau = 1, prestige_points = 0, argent = $1, stock_or = 0,
             mineurs = 5, foreuses = 0, conducteurs = 0, mecaniciens = 0, chefs_equipe = 0,
             cadres = '[]'::jsonb, moral = 80, usure = 0, cadence = 1, marketing_points = 10,
             parcelle_active = 0, parcelles = $2, pending_event = NULL, tutorial_step = 1,
             pieces_detachees = 0, pieces_stock = '{}'::jsonb, frais_semaine_accumules = 0,
             facture_en_attente = 0, detecteur_niveau = 0, research_levels = '{}'::jsonb, updated_at = NOW()
             WHERE user_id = $3`,
            [argentDepart, JSON.stringify(nouvellesParcelles), uid]
        );

        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
            [uid, targetUsername, `🔄 Remise à zéro de l'exploitation effectuée par l'administration.`]
        );

        await client.query('COMMIT');
        await logAdmin(req.adminUsername, `Remise à zéro complète de la partie du joueur #${uid} (${targetUsername})`);
        res.json({ success: true });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur reset joueur :', err);
        res.status(500).json({ error: 'Erreur lors de la remise à zéro : ' + err.message });
    } finally {
        client.release();
    }
});

router.delete('/users/:id', requireAdmin, requireSuperAdmin, async (req, res) => {
    const uid = parseInt(req.params.id, 10);
    if (isNaN(uid) || uid <= 0) return res.status(400).json({ error: 'ID joueur invalide.' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const checkUser = await client.query('SELECT username, role FROM users WHERE id = $1 FOR UPDATE', [uid]);
        if (checkUser.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Compte introuvable.' });
        }
        const target = checkUser.rows.at(0);
        if (['admin', 'super_admin'].includes(target.role)) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Impossible de supprimer un compte administrateur ou super administrateur.' });
        }

        await client.query('DELETE FROM market_sell_orders WHERE user_id = $1', [uid]);
        await client.query('DELETE FROM player_loans WHERE user_id = $1', [uid]);
        await client.query('DELETE FROM player_savings WHERE user_id = $1', [uid]);
        await client.query('DELETE FROM active_rentals WHERE renter_id = $1 OR owner_id = $1', [uid]);
        await client.query('DELETE FROM market_auctions WHERE seller_id = $1', [uid]);
        await client.query('DELETE FROM player_fleet WHERE owner_id = $1', [uid]);
        await client.query('DELETE FROM consortium_members WHERE user_id = $1', [uid]);
        await client.query('DELETE FROM consortiums WHERE leader_id = $1 AND NOT EXISTS (SELECT 1 FROM consortium_members cm WHERE cm.consortium_id = consortiums.id)', [uid]);
        await client.query('DELETE FROM player_logs WHERE user_id = $1', [uid]);
        await client.query('DELETE FROM mines WHERE user_id = $1', [uid]);
        await client.query('DELETE FROM users WHERE id = $1', [uid]);

        await client.query('COMMIT');
        await logAdmin(req.adminUsername, `Suppression définitive du compte joueur #${uid} (${target.username})`);
        res.json({ success: true });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur suppression compte :', err);
        res.status(500).json({ error: 'Erreur lors de la suppression du compte : ' + err.message });
    } finally {
        client.release();
    }
});

// 2. VARIABLES D'ÉQUILIBRAGE (LECTURE, MODIFICATION & CRÉATION DIRECTE)
router.get('/settings', requireAdmin, async (req, res) => {
    const result = await pool.query('SELECT * FROM game_settings ORDER BY key ASC');
    res.json(result.rows);
});

router.post('/settings', requireAdmin, requireStrictAdmin, async (req, res) => {
    const { key, value, label } = req.body;
    if (!key || value === undefined) return res.status(400).json({ error: 'Clé et valeur requises' });

    if (label && label.trim() !== '') {
        await pool.query(
            `INSERT INTO game_settings (key, value, label) VALUES ($1, $2, $3)
             ON CONFLICT (key) DO UPDATE SET value = $2, label = $3`,
            [key.trim(), parseFloat(value), label.trim()]
        );
        await logAdmin(req.adminUsername, `Création/MAJ variable [${key}] = ${value} (${label})`);
    } else {
        await pool.query('UPDATE game_settings SET value = $1 WHERE key = $2', [parseFloat(value), key.trim()]);
        await logAdmin(req.adminUsername, `Modification variable [${key}] = ${value}`);
    }

    await loadGameConfig();
    res.json({ success: true });
});

router.post('/settings-bulk', requireAdmin, requireStrictAdmin, async (req, res) => {
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Aucune donnée valide à importer.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        let count = 0;
        for (const item of items) {
            if (!item.key || !item.label || isNaN(parseFloat(item.value))) continue;
            await client.query(
                `INSERT INTO game_settings (key, value, label) VALUES ($1, $2, $3)
                 ON CONFLICT (key) DO UPDATE SET value = $2, label = $3`,
                [item.key.trim(), parseFloat(item.value), item.label.trim()]
            );
            count += 1;
        }
        await client.query('COMMIT');
        await logAdmin(req.adminUsername, `Import massif de ${count} variables d'équilibrage`);
        await loadGameConfig();
        res.json({ success: true, count });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur settings-bulk :', err);
        res.status(500).json({ error: 'Erreur lors de l’import en masse' });
    } finally {
        client.release();
    }
});

// 3. GESTION DU CATALOGUE DES ENGINS NEUFS (BOUTIQUE & LOCATION)
router.get('/equipment-catalog', requireAdmin, async (req, res) => {
    const result = await pool.query('SELECT * FROM equipment_catalog ORDER BY prix_neuf ASC');
    res.json(result.rows);
});

router.post('/equipment-catalog', requireAdmin, requireStrictAdmin, async (req, res) => {
    const { nom, categorie, gabarit, prix_neuf, vitesse_min_th, vitesse_max_th, carburant_jour, usure_jour, pieces_panne } = req.body;
    if (!nom || !categorie) return res.status(400).json({ error: 'Nom et catégorie requis' });

    const vMin = parseFloat(vitesse_min_th) || 30;
    const vMax = parseFloat(vitesse_max_th) || 60;
    const prod24h = Math.round(((vMin + vMax) / 2) * 24);

    await pool.query(
        `INSERT INTO equipment_catalog (nom, categorie, gabarit, prix_neuf, prod_tonnes, vitesse_min_th, vitesse_max_th, carburant_jour, usure_jour, pieces_panne, actif)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE)
         ON CONFLICT (nom) DO UPDATE SET
         categorie = $2, gabarit = $3, prix_neuf = $4, prod_tonnes = $5, vitesse_min_th = $6, vitesse_max_th = $7, carburant_jour = $8, usure_jour = $9, pieces_panne = $10, actif = TRUE`,
        [nom.trim(), categorie.trim(), (gabarit || 'Moyen').trim(), parseFloat(prix_neuf), prod24h, vMin, vMax, parseFloat(carburant_jour), parseFloat(usure_jour), parseInt(pieces_panne) || 1]
    );
    await logAdmin(req.adminUsername, `Ajout/MAJ engin catalogue : ${nom} (${vMin}-${vMax} t/h)`);
    res.json({ success: true });
});

router.post('/equipment-catalog-bulk', requireAdmin, requireStrictAdmin, async (req, res) => {
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Aucune donnée à importer.' });
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        let count = 0;
        for (const it of items) {
            if (!it.nom || !it.categorie || isNaN(parseFloat(it.prix_neuf))) continue;
            const vMin = parseFloat(it.vitesse_min_th) || 30;
            const vMax = parseFloat(it.vitesse_max_th) || 60;
            const prod24h = Math.round(((vMin + vMax) / 2) * 24);

            await client.query(
                `INSERT INTO equipment_catalog (nom, categorie, gabarit, prix_neuf, prod_tonnes, vitesse_min_th, vitesse_max_th, carburant_jour, usure_jour, pieces_panne, actif)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE)
                 ON CONFLICT (nom) DO UPDATE SET
                 categorie = $2, gabarit = $3, prix_neuf = $4, prod_tonnes = $5, vitesse_min_th = $6, vitesse_max_th = $7, carburant_jour = $8, usure_jour = $9, pieces_panne = $10, actif = TRUE`,
                [it.nom.trim(), it.categorie.trim(), (it.gabarit || 'Moyen').trim(), parseFloat(it.prix_neuf), prod24h, vMin, vMax, parseFloat(it.carburant_jour), parseFloat(it.usure_jour), parseInt(it.pieces_panne) || 1]
            );
            count += 1;
        }
        await client.query('COMMIT');
        await logAdmin(req.adminUsername, `Import massif de ${count} engins à vitesse variable`);
        res.json({ success: true, count });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur import engins' });
    } finally {
        client.release();
    }
});

router.delete('/equipment-catalog/:id', requireAdmin, requireStrictAdmin, async (req, res) => {
    await pool.query('DELETE FROM equipment_catalog WHERE id = $1', [req.params.id]);
    await logAdmin(req.adminUsername, `Suppression engin catalogue #${req.params.id}`);
    res.json({ success: true });
});


// 4. GESTION DU CATALOGUE CLIENTS
router.get('/clients-catalog', requireAdmin, async (req, res) => {
    const result = await pool.query('SELECT * FROM clients_catalog ORDER BY type_client ASC, nom ASC');
    res.json(result.rows);
});

function normaliserBonusClient(val, defaut = 0) {
    const n = parseFloat(val);
    if (isNaN(n)) return defaut;
    const ratio = Math.abs(n) > 1 ? +(n / 100).toFixed(4) : n;
    return Math.max(-0.5, Math.min(0.5, ratio));
}

router.post('/clients-catalog', requireAdmin, requireStrictAdmin, async (req, res) => {
    const { id, nom, type_client, secteur, min_gr, max_gr, bonus_min, bonus_max, poids_apparition, actif } = req.body;
    const minG = Math.max(1, parseFloat(min_gr) || 10);
    const maxG = Math.max(minG, parseFloat(max_gr) || minG);
    const bMin = normaliserBonusClient(bonus_min, 0);
    const bMax = Math.max(bMin, normaliserBonusClient(bonus_max, 0.05));

    if (id) {
        await pool.query(
            `UPDATE clients_catalog SET nom=$1, type_client=$2, secteur=$3, min_gr=$4, max_gr=$5,
             bonus_min=$6, bonus_max=$7, poids_apparition=$8, actif=$9 WHERE id=$10`,
            [nom.trim(), type_client, secteur.trim(), minG, maxG, bMin, bMax, parseInt(poids_apparition) || 10, actif, id]
        );
        await logAdmin(req.adminUsername, `Modification client catalogue : ${nom} (${type_client})`);
    } else {
        await pool.query(
            `INSERT INTO clients_catalog (nom, type_client, secteur, min_gr, max_gr, bonus_min, bonus_max, poids_apparition, actif)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
             ON CONFLICT (nom) DO UPDATE SET
             type_client = $2, secteur = $3, min_gr = $4, max_gr = $5, bonus_min = $6, bonus_max = $7, poids_apparition = $8, actif = TRUE`,
            [nom.trim(), type_client || 'Entreprise', secteur.trim(), minG, maxG, bMin, bMax, parseInt(poids_apparition) || 10]
        );
        await logAdmin(req.adminUsername, `Ajout/MAJ client catalogue : ${nom} (${type_client})`);
    }
    res.json({ success: true });
});

router.post('/clients-catalog-bulk', requireAdmin, requireStrictAdmin, async (req, res) => {
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Aucune donnée client valide à importer.' });
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        let count = 0;
        for (const it of items) {
            if (!it.nom || !it.secteur || isNaN(parseFloat(it.min_gr)) || isNaN(parseFloat(it.max_gr))) continue;
            const minG = Math.max(1, parseFloat(it.min_gr));
            const maxG = Math.max(minG, parseFloat(it.max_gr));
            const bMin = normaliserBonusClient(it.bonus_min, 0);
            const bMax = Math.max(bMin, normaliserBonusClient(it.bonus_max, 0.05));

            await client.query(
                `INSERT INTO clients_catalog (nom, type_client, secteur, min_gr, max_gr, bonus_min, bonus_max, poids_apparition, actif)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
                 ON CONFLICT (nom) DO UPDATE SET
                 type_client = $2, secteur = $3, min_gr = $4, max_gr = $5, bonus_min = $6, bonus_max = $7, poids_apparition = $8, actif = TRUE`,
                [
                    it.nom.trim(),
                    (it.type_client || 'Entreprise').trim(),
                    it.secteur.trim(),
                    minG,
                    maxG,
                    bMin,
                    bMax,
                    parseInt(it.poids_apparition) || 10
                ]
            );
            count += 1;
        }
        await client.query('COMMIT');
        await logAdmin(req.adminUsername, `Import massif de ${count} clients acheteurs`);
        res.json({ success: true, count });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur clients-catalog-bulk :', err);
        res.status(500).json({ error: 'Erreur lors de l’import des clients' });
    } finally {
        client.release();
    }
});

router.delete('/clients-catalog/:id', requireAdmin, requireStrictAdmin, async (req, res) => {
    await pool.query('DELETE FROM clients_catalog WHERE id = $1', [req.params.id]);
    await logAdmin(req.adminUsername, `Suppression client catalogue #${req.params.id}`);
    res.json({ success: true });
});

// 5. TEXTES DU SITE
router.get('/texts', requireAdmin, async (req, res) => {
    const result = await pool.query('SELECT * FROM site_texts ORDER BY key ASC');
    res.json(result.rows);
});

router.post('/texts', requireAdmin, async (req, res) => {
    const { key, title, content } = req.body;
    if (!key) return res.status(400).json({ error: 'Clé du texte requise' });
    try {
        await pool.query('UPDATE site_texts SET title = $1, content = $2 WHERE key = $3', [title, content, key]);
        await logAdmin(req.adminUsername, `Modification texte [${key}]`);
        res.json({ success: true });
    } catch (err) {
        console.error('Erreur admin /texts :', err);
        res.status(500).json({ error: 'Erreur mise à jour texte' });
    }
});


// 6. LOGS JOUEURS & LOGS ADMIN
router.get('/player-logs', requireAdmin, async (req, res) => {
    const username = (req.query.username || '').trim();
    const category = (req.query.category || 'ALL').trim().toUpperCase();
    const excludeBots = req.query.excludeBots === '1';

    const conditions = [];
    const params = [];

    if (username) {
        params.push(`%${username}%`);
        conditions.push(`username ILIKE $${params.length}`);
    }
    if (category && category !== 'ALL') {
        params.push(category);
        conditions.push(`UPPER(category) = $${params.length}`);
    }
    if (excludeBots) {
        conditions.push(`UPPER(category) <> 'BOT'`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(
        `SELECT * FROM player_logs ${whereSql} ORDER BY created_at DESC LIMIT 100`,
        params
    );
    res.json(result.rows);
});

router.get('/logs', requireAdmin, async (req, res) => {
    const result = await pool.query('SELECT * FROM admin_logs ORDER BY created_at DESC LIMIT 200');
    res.json(result.rows);
});

// 6A. COMPARATEUR QUOTA RENDER (750 H/MOIS UTC) VS TEMPS RESTANT DU MOIS
router.get('/render-quota', requireAdmin, async (req, res) => {
    try {
        const now = new Date();
        const debutMoisUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
        const finMoisUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0));

        const totalHeuresMois = (finMoisUtc.getTime() - debutMoisUtc.getTime()) / 3600000;
        const heuresEcouleesMois = Math.max(0.1, (now.getTime() - debutMoisUtc.getTime()) / 3600000);
        const heuresRestantesMois = Math.max(0, (finMoisUtc.getTime() - now.getTime()) / 3600000);

        // Fusion des timestamps d'activité serveur ce mois-ci (crons + logs joueurs non-bots)
        const eventsRes = await pool.query(
            `SELECT created_at FROM admin_logs WHERE admin_username = 'CRON-JOB' AND created_at >= $1
             UNION ALL
             SELECT created_at FROM player_logs WHERE UPPER(category) <> 'BOT' AND created_at >= $1
             ORDER BY created_at ASC`,
            [debutMoisUtc]
        );

        const SPIN_DOWN_MS = 18 * 60 * 1000; // Render endort le conteneur ~15-18 min après la dernière requête
        let uptimeMs = 0;
        let fenetreDebut = null;
        let fenetreFin = null;

        for (const row of eventsRes.rows) {
            const t = new Date(row.created_at).getTime();
            if (fenetreDebut === null) {
                fenetreDebut = t;
                fenetreFin = t + SPIN_DOWN_MS;
            } else if (t <= fenetreFin) {
                fenetreFin = Math.max(fenetreFin, t + SPIN_DOWN_MS);
            } else {
                uptimeMs += (fenetreFin - fenetreDebut);
                fenetreDebut = t;
                fenetreFin = t + SPIN_DOWN_MS;
            }
        }
        if (fenetreDebut !== null) {
            uptimeMs += (Math.min(now.getTime(), fenetreFin) - fenetreDebut);
        }

        const calRes = await pool.query(
            `SELECT key, value FROM game_settings WHERE key IN ('renderQuotaBaseHeures', 'renderQuotaBaseTs')`
        );
        const calMap = {};
        for (const r of calRes.rows) calMap[r.key] = parseFloat(r.value) || 0;

        let heuresConsommees = +(uptimeMs / 3600000).toFixed(2);
        if (calMap.renderQuotaBaseTs > 0 && calMap.renderQuotaBaseTs >= debutMoisUtc.getTime()) {
            const eventsDepuisCal = await pool.query(
                `SELECT created_at FROM admin_logs WHERE admin_username = 'CRON-JOB' AND created_at >= $1
                 UNION ALL
                 SELECT created_at FROM player_logs WHERE UPPER(category) <> 'BOT' AND created_at >= $1
                 ORDER BY created_at ASC`,
                [new Date(calMap.renderQuotaBaseTs)]
            );
            let upCalMs = 0, dCal = null, fCal = null;
            for (const row of eventsDepuisCal.rows) {
                const t = new Date(row.created_at).getTime();
                if (dCal === null) { dCal = t; fCal = t + SPIN_DOWN_MS; }
                else if (t <= fCal) { fCal = Math.max(fCal, t + SPIN_DOWN_MS); }
                else { upCalMs += (fCal - dCal); dCal = t; fCal = t + SPIN_DOWN_MS; }
            }
            if (dCal !== null) upCalMs += (Math.min(now.getTime(), fCal) - dCal);
            heuresConsommees = +(calMap.renderQuotaBaseHeures + (upCalMs / 3600000)).toFixed(2);
        }

        const quotaMaxRender = 750;
        const heuresRestantesRender = +Math.max(0, quotaMaxRender - heuresConsommees).toFixed(2);
        const rythmeHorairePct = heuresEcouleesMois > 0 ? (heuresConsommees / heuresEcouleesMois) : 0;
        const projectionFinMois = +(rythmeHorairePct * totalHeuresMois).toFixed(1);
        const margeSecurite = +(heuresRestantesRender - heuresRestantesMois).toFixed(1);

        res.json({
            quotaMaxRender,
            totalHeuresMois: +totalHeuresMois.toFixed(1),
            heuresEcouleesMois: +heuresEcouleesMois.toFixed(1),
            heuresRestantesMois: +heuresRestantesMois.toFixed(1),
            joursRestantsMois: +(heuresRestantesMois / 24).toFixed(1),
            heuresConsommees,
            heuresRestantesRender,
            projectionFinMois,
            margeSecurite,
            tauxEveilPct: Math.min(100, Math.round(rythmeHorairePct * 100))
        });
    } catch (err) {
        console.error('Erreur admin /render-quota :', err);
        res.status(500).json({ error: 'Erreur calcul quota Render' });
    }
});

router.post('/render-quota/calibrate', requireAdmin, requireStrictAdmin, async (req, res) => {
    const heures = parseFloat(req.body.heures);
    if (isNaN(heures) || heures < 0 || heures > 750) {
        return res.status(400).json({ error: 'Saisissez un nombre d’heures valide entre 0 et 750.' });
    }
    await pool.query(
        `INSERT INTO game_settings (key, value, label) VALUES
            ('renderQuotaBaseHeures', $1, 'Relevé manuel heures Render consommées (étalonnage)'),
            ('renderQuotaBaseTs', $2, 'Horodatage du dernier relevé manuel Render (ms)')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [heures, Date.now()]
    );
    await logAdmin(req.adminUsername, `Étalonnage quota Render : ${heures} h / 750 h`);
    res.json({ success: true });
});

// 6B. RÉCAPITULATIF COMPLET DES VENTES D'OR (EN ATTENTE, VENDUES, PARTIELLES, REFUSÉES)
router.get('/sales-recap', requireAdmin, async (req, res) => {
    try {
        const ordersRes = await pool.query(`
            SELECT o.*, u.username
            FROM market_sell_orders o
            JOIN users u ON u.id = o.user_id
            ORDER BY COALESCE(o.resolved_at, o.created_at) DESC
            LIMIT 200
        `);
        res.json(ordersRes.rows);
    } catch (err) {
        console.error('Erreur admin /sales-recap :', err);
        res.status(500).json({ error: 'Erreur lecture récapitulatif des ventes' });
    }
});

// 6C. HISTORIQUE COMPLET DES TRANSACTIONS VIP & BOUTIQUE
router.get('/vip-transactions', requireAdmin, async (req, res) => {
    const username = (req.query.username || '').trim();
    const typeTx = (req.query.type || '').trim().toUpperCase();
    try {
        const conditions = [];
        const params = [];
        if (username) {
            params.push(`%${username}%`);
            conditions.push(`u.username ILIKE $${params.length}`);
        }
        if (typeTx && typeTx !== 'ALL') {
            params.push(typeTx);
            conditions.push(`vt.type_tx = $${params.length}`);
        }
        const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

        const listRes = await pool.query(
            `SELECT vt.id, vt.user_id, u.username, vt.type_tx, vt.stripe_session_id,
                    vt.montant_euros, vt.jetons_delta, vt.details, vt.created_at
             FROM vip_transactions vt
             LEFT JOIN users u ON u.id = vt.user_id
             ${whereSql}
             ORDER BY vt.created_at DESC
             LIMIT 250`,
            params
        );

        const statsRes = await pool.query(
            `SELECT COALESCE(SUM(montant_euros), 0) AS total_euros,
                    COALESCE(SUM(CASE WHEN jetons_delta > 0 THEN jetons_delta ELSE 0 END), 0) AS total_jetons_credites,
                    COALESCE(SUM(CASE WHEN jetons_delta < 0 THEN ABS(jetons_delta) ELSE 0 END), 0) AS total_jetons_depenses,
                    COUNT(*) AS nb_total
             FROM vip_transactions`
        );

        res.json({
            transactions: listRes.rows,
            stats: statsRes.rows.at(0) || { total_euros: 0, total_jetons_credites: 0, total_jetons_depenses: 0, nb_total: 0 }
        });
    } catch (err) {
        console.error('Erreur admin /vip-transactions :', err);
        res.status(500).json({ error: 'Erreur lecture historique VIP' });
    }
});

// 6D. DÉTECTION DES MULTI-COMPTES (IP PARTAGÉES INSCRIPTION / CONNEXION)
router.get('/multi-accounts', requireAdmin, async (req, res) => {
    try {
        const usersRes = await pool.query(`
            SELECT u.id, u.username, u.email, u.role, u.is_banned,
                   COALESCE(u.register_ip, '') AS register_ip,
                   COALESCE(u.last_ip, '') AS last_ip,
                   u.created_at, u.last_active_at,
                   COALESCE(m.niveau, 1) AS niveau,
                   COALESCE(m.argent, 0) AS argent,
                   COALESCE(m.stock_or, 0) AS stock_or
            FROM users u
            LEFT JOIN mines m ON m.user_id = u.id
            ORDER BY u.id ASC
        `);

        const mapParIp = new Map();
        for (const u of usersRes.rows) {
            const ips = new Set();
            if (u.register_ip) ips.add(u.register_ip.trim());
            if (u.last_ip) ips.add(u.last_ip.trim());
            for (const ip of ips) {
                if (!ip || ip === '127.0.0.1' || ip === '::1') continue;
                if (!mapParIp.has(ip)) mapParIp.set(ip, []);
                mapParIp.get(ip).push(u);
            }
        }

        const suspects = [];
        for (const [ip, comptes] of mapParIp.entries()) {
            if (comptes.length >= 2) {
                suspects.push({ ip, count: comptes.length, comptes });
            }
        }
        suspects.sort((a, b) => b.count - a.count);

        res.json({ suspects, totalSuspectGroups: suspects.length });
    } catch (err) {
        console.error('Erreur admin /multi-accounts :', err);
        res.status(500).json({ error: 'Erreur analyse multi-comptes' });
    }
});

// 6D. GESTION & SUPPRESSION DES CONSORTIUMS / ALLIANCES
router.get('/consortiums', requireAdmin, async (req, res) => {
    try {
        const resCon = await pool.query(`
            SELECT c.id, c.nom, c.tag, c.description, c.tresorerie, c.prestige_alliance,
                   COALESCE(c.niveau_alliance, 1) AS niveau_alliance, c.created_at,
                   u.username AS leader_name,
                   (SELECT COUNT(*) FROM consortium_members cm WHERE cm.consortium_id = c.id) AS nb_membres
            FROM consortiums c
            LEFT JOIN users u ON u.id = c.leader_id
            ORDER BY COALESCE(c.niveau_alliance, 1) DESC, c.prestige_alliance DESC, c.id DESC
        `);
        res.json(resCon.rows);
    } catch (err) {
        console.error('Erreur admin GET /consortiums :', err);
        res.status(500).json({ error: 'Erreur lecture des Consortiums' });
    }
});

router.delete('/consortiums/:id', requireAdmin, requireStrictAdmin, async (req, res) => {
    const cid = parseInt(req.params.id, 10);
    if (!cid || cid <= 0) return res.status(400).json({ error: 'ID Consortium invalide.' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const conRes = await client.query('SELECT id, nom, tag FROM consortiums WHERE id = $1 FOR UPDATE', [cid]);
        const con = conRes.rows.at(0);
        if (!con) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Consortium introuvable.' });
        }

        await client.query(
            `UPDATE player_fleet SET statut = 'ACTIF', parcelle_index = -1
             WHERE id IN (
                 SELECT cpb.fleet_id FROM consortium_project_boosts cpb
                 JOIN consortium_projects cp ON cp.id = cpb.project_id
                 WHERE cp.consortium_id = $1
             )`,
            [cid]
        );
        await client.query('DELETE FROM consortiums WHERE id = $1', [cid]);
        await client.query(
            `INSERT INTO admin_logs (admin_username, action) VALUES ($1, $2)`,
            [req.adminUsername, `🗑️ Suppression du Consortium [${con.tag}] ${con.nom} (#${cid})`]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: `🗑️ Consortium [${con.tag}] ${con.nom} supprimé.` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur admin DELETE /consortiums/:id :', err);
        res.status(500).json({ error: 'Erreur lors de la suppression du Consortium.' });
    } finally {
        client.release();
    }
});

// 6E. GESTION & SUPERVISION DES MAISONS-MÈRES (HOLDINGS) & FILIALES
router.get('/holdings', requireAdmin, async (req, res) => {
    try {
        const resHold = await pool.query(`
            SELECT h.*, u.username AS founder_name,
                   (SELECT COUNT(*) FROM holding_subsidiaries s WHERE s.holding_id = h.id AND s.actif = TRUE) AS nb_filiales,
                   (SELECT COALESCE(SUM(capacite_tonnes_h), 0) FROM holding_subsidiaries s WHERE s.holding_id = h.id AND s.actif = TRUE) AS capacite_totale_th,
                   (SELECT COUNT(*) FROM holding_shares sh WHERE sh.target_type = 'HOLDING' AND sh.target_id = h.id AND sh.actions_detenues > 0) AS nb_actionnaires
            FROM holdings h
            LEFT JOIN users u ON u.id = h.founder_id
            ORDER BY h.id DESC
        `);
        const resSubs = await pool.query(`
            SELECT s.*, uo.username AS owner_name, up.username AS pdg_name, h.ticker AS holding_ticker
            FROM holding_subsidiaries s
            LEFT JOIN users uo ON uo.id = s.owner_id
            LEFT JOIN users up ON up.id = s.pdg_user_id
            LEFT JOIN holdings h ON h.id = s.holding_id
            ORDER BY s.id DESC
        `);
        res.json({ holdings: resHold.rows, subsidiaries: resSubs.rows });
    } catch (err) {
        console.error('Erreur admin GET /holdings :', err);
        res.status(500).json({ error: 'Erreur lecture des Holdings & Filiales' });
    }
});

router.post('/holdings/:id/money', requireAdmin, requireStrictAdmin, async (req, res) => {
    const hid = parseInt(req.params.id, 10);
    const amount = parseFloat(req.body.amount);
    if (!hid || isNaN(amount)) return res.status(400).json({ error: 'Paramètres invalides.' });
    await pool.query(`UPDATE holdings SET tresorerie = GREATEST(0, tresorerie + $1) WHERE id = $2`, [amount, hid]);
    await logAdmin(req.adminUsername, `Ajustement trésorerie Holding #${hid} (${amount >= 0 ? '+' : ''}${amount} €)`);
    res.json({ success: true });
});

router.delete('/holdings/:id', requireAdmin, requireStrictAdmin, async (req, res) => {
    const hid = parseInt(req.params.id, 10);
    if (!hid) return res.status(400).json({ error: 'ID Holding invalide.' });
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const hRes = await client.query(`SELECT nom, ticker FROM holdings WHERE id = $1 FOR UPDATE`, [hid]);
        const h = hRes.rows.at(0);
        if (!h) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Maison-Mère introuvable.' });
        }
        await client.query(`UPDATE holding_subsidiaries SET holding_id = NULL WHERE holding_id = $1`, [hid]);
        await client.query(`DELETE FROM holding_shares WHERE target_type = 'HOLDING' AND target_id = $1`, [hid]);
        await client.query(`DELETE FROM holding_proposals WHERE target_type = 'HOLDING' AND target_id = $1`, [hid]);
        await client.query(`DELETE FROM holdings WHERE id = $1`, [hid]);
        await client.query('COMMIT');
        await logAdmin(req.adminUsername, `🗑️ Dissolution administrative de la Holding [${h.ticker}] ${h.nom} (#${hid})`);
        res.json({ success: true, message: `🗑️ Maison-Mère [${h.ticker}] ${h.nom} dissoute.` });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur dissolution Holding' });
    } finally {
        client.release();
    }
});

router.delete('/subsidiaries/:id', requireAdmin, requireStrictAdmin, async (req, res) => {
    const sid = parseInt(req.params.id, 10);
    if (!sid) return res.status(400).json({ error: 'ID Filiale invalide.' });
    const del = await pool.query(`DELETE FROM holding_subsidiaries WHERE id = $1 RETURNING nom`, [sid]);
    if (del.rows.length > 0) {
        await logAdmin(req.adminUsername, `🗑️ Suppression administrative de la Filiale ${del.rows.at(0).nom} (#${sid})`);
    }
    res.json({ success: true });
});

// 7. VÉRIFICATION DE VERSION (SERVEUR ACTIF VS DERNIER COMMIT GITHUB)
router.get('/version', requireAdmin, async (req, res) => {
    try {
        const pkg = require('../package.json');
        const serverCommit = (process.env.RENDER_GIT_COMMIT || '').slice(0, 7) || 'Local';
        const serverBranch = process.env.RENDER_GIT_BRANCH || 'main';

        let githubCommit = 'Inconnu';
        let githubDate = null;
        let githubMsg = '';

        try {
            const ghRes = await fetch(LINKS.githubCommitApiUrl, {
                headers: { 'User-Agent': 'GoldMine-Admin', 'Accept': 'application/vnd.github.v3+json' }
            });
            if (ghRes.ok) {
                const ghData = await ghRes.json();
                githubCommit = (ghData.sha || '').slice(0, 7);
                githubDate = ghData.commit?.author?.date || null;
                githubMsg = ghData.commit?.message || '';
            }
        } catch (e) {
            // Hors-ligne ou limite API GitHub atteinte
        }

        res.json({
            appVersion: pkg.version || '1.0.0',
            serverCommit,
            serverBranch,
            githubCommit,
            githubDate,
            githubMsg,
            isUpToDate: serverCommit === 'Local' || githubCommit === 'Inconnu' || serverCommit === githubCommit
        });
    } catch (err) {
        res.status(500).json({ error: 'Erreur lecture version' });
    }
});

// 8. FORCER LA CLÔTURE DU MARCHÉ 4H & RÉSOUDRE LES VENTES (AVEC TRACE LOGS)
router.post('/force-market-tick', requireAdmin, requireStrictAdmin, async (req, res) => {
    try {
        const result = await forcerClotureMarche4h();
        await logAdmin(req.adminUsername, `Déclenchement manuel de la clôture marché 4h (${result.success ? 'Succès' : 'Erreur'})`);
        res.json(result);
    } catch (err) {
        console.error('Erreur admin /force-market-tick :', err);
        res.status(500).json({ success: false, error: err.message, trace: [`❌ Erreur serveur : ${err.message}`] });
    }
});

// 10. GESTION & SUPERVISION DÉTAILLÉE DES ROBOTS IA
router.get('/bots', requireAdmin, async (req, res) => {
    try {
        const cfg = getGameConfig();
        const [botsRes, fleetRes, ordersRes, logsRes] = await Promise.all([
            pool.query(`
                SELECT u.id, u.username, u.last_active_at,
                       m.argent, m.stock_or, m.mineurs, m.conducteurs, m.mecaniciens, m.chefs_equipe,
                       m.detecteur_niveau, m.niveau, COALESCE(m.rang_entreprise, 1) AS rang_entreprise,
                       m.prestige_points, m.moral, m.parcelle_active, m.tutorial_step,
                       COALESCE(m.cadres, '[]'::jsonb) AS cadres,
                       COALESCE(m.research_levels, '{}'::jsonb) AS research_levels,
                       (m.vip_until IS NOT NULL AND m.vip_until > NOW()) AS vip_actif,

                       (m.vip_turbo_until IS NOT NULL AND m.vip_turbo_until > NOW()) AS turbo_actif,
                       COALESCE(m.vip_bot_mode, 0) AS vip_bot_mode,
                       (m.parcelles -> COALESCE(m.parcelle_active, 0))->>'nom' AS secteur_nom,
                       (m.parcelles -> COALESCE(m.parcelle_active, 0))->>'reserveReelle' AS reserve_secteur
                FROM users u
                JOIN mines m ON m.user_id = u.id
                WHERE u.is_bot = TRUE
                ORDER BY u.id ASC
            `),
            pool.query(`
                SELECT f.owner_id, f.id, f.nom, f.categorie, f.gabarit, f.vitesse_reglee_th, f.usure_actuelle, f.statut, f.parcelle_index
                FROM player_fleet f
                JOIN users u ON u.id = f.owner_id
                WHERE u.is_bot = TRUE
                ORDER BY f.id ASC
            `),
            pool.query(`
                SELECT o.user_id, o.client_nom, o.quantite_grammes, o.prix_unitaire, o.statut
                FROM market_sell_orders o
                JOIN users u ON u.id = o.user_id
                WHERE u.is_bot = TRUE AND o.statut = 'EN_ATTENTE'
            `),
            pool.query(`
                SELECT id, user_id, username, details, created_at
                FROM player_logs
                WHERE category = 'BOT'
                ORDER BY created_at DESC
                LIMIT 100
            `)
        ]);

        const MAILLONS = new Array('Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage');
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

        const fleetByOwner = new Map();
        for (const f of fleetRes.rows) {
            const oid = Number(f.owner_id);
            if (!fleetByOwner.has(oid)) fleetByOwner.set(oid, []);
            fleetByOwner.get(oid).push(f);
        }

        const ordersByOwner = new Map();
        for (const o of ordersRes.rows) {
            const oid = Number(o.user_id);
            if (!ordersByOwner.has(oid)) ordersByOwner.set(oid, []);
            ordersByOwner.get(oid).push(o);
        }

        const { getProfilRobot } = require('../utils/botPlayersEngine');
        let idxStandard = 0;
        const bots = botsRes.rows.map(b => {
            const bid = Number(b.id);
            const isSuper = b.username === 'Magnat_Omega_IA' || Number(b.vip_bot_mode) >= 4;
            const profil = isSuper ? { label: '⚡ Omnipotent', boost: 'OMEGA' } : getProfilRobot(idxStandard++);
            const flotte = fleetByOwner.get(bid) || [];
            const presents = new Set(flotte.map(f => normCat(f.categorie)));
            const manquants = MAILLONS.filter(m => !presents.has(m));
            const offres = ordersByOwner.get(bid) || [];
            const idxParc = parseInt(b.parcelle_active, 10) || 0;

            return {
                ...b,
                vipActif: Boolean(b.vip_actif),
                turboActif: Boolean(b.turbo_actif),
                isSuperBot: isSuper,
                strategieLabel: profil.label,
                boostPalier: profil.boost,
                flotte,
                chaineComplete: manquants.length === 0,
                nbMaillons: 7 - manquants.length,
                maillonsManquants: manquants,
                offresEnAttente: offres,
                secteurNom: b.secteur_nom || `Secteur ${String.fromCharCode(65 + idxParc)}`,
                reserveSecteur: Math.round(parseFloat(b.reserve_secteur) || 0)
            };
        });

        res.json({
            config: {
                botsActifs: Number(cfg.botsActifs) === 1,
                nbBotsServeur: parseInt(cfg.nbBotsServeur, 10) || 30,
                botsMaxServeur: parseInt(cfg.botsMaxServeur, 10) || 50,
                botsParticipationMarche: Number(cfg.botsParticipationMarche) === 1,
                cycleRepartitionBotsMinutes: parseInt(cfg.cycleRepartitionBotsMinutes, 10) || 60,
                intervalleTourBotsMinutes: parseInt(cfg.intervalleTourBotsMinutes, 10) || 15
            },
            bots,
            logs: logsRes.rows
        });
    } catch (err) {
        console.error('Erreur GET /api/admin/bots :', err);
        res.status(500).json({ error: 'Erreur chargement Robots IA' });
    }
});

router.post('/bots/run-now', requireAdmin, requireStrictAdmin, async (req, res) => {
    try {
        const { executerTourBots } = require('../utils/botPlayersEngine');
        const resultat = await executerTourBots();
        await logAdmin(req.adminUsername, `Exécution manuelle d'un tour IA (${resultat.botsProcessed || 0} bot(s) traité(s)).`);
        res.json({ success: true, message: `🤖 Tour IA exécuté avec succès (${resultat.botsProcessed || 0} robot(s) traité(s)).` });
    } catch (err) {
        console.error('Erreur POST /api/admin/bots/run-now :', err);
        res.status(500).json({ error: 'Erreur exécution tour IA : ' + err.message });
    }
});

router.post('/bots/config', requireAdmin, requireStrictAdmin, async (req, res) => {
    const { botsActifs, nbBotsServeur, botsParticipationMarche, intervalleTourBotsMinutes } = req.body;
    try {
        const cfg = getGameConfig();
        const maxServeur = Math.max(1, parseInt(cfg.botsMaxServeur, 10) || 50);
        await pool.query(`UPDATE game_settings SET value = $1 WHERE key = 'botsActifs'`, [botsActifs ? 1 : 0]);
        await pool.query(`UPDATE game_settings SET value = $1 WHERE key = 'nbBotsServeur'`, [Math.max(0, Math.min(maxServeur, parseInt(nbBotsServeur, 10) || 0))]);
        await pool.query(`UPDATE game_settings SET value = $1 WHERE key = 'botsParticipationMarche'`, [botsParticipationMarche ? 1 : 0]);
        if (intervalleTourBotsMinutes !== undefined) {
            const interv = Math.max(5, Math.min(240, parseInt(intervalleTourBotsMinutes, 10) || 15));
            await pool.query(
                `INSERT INTO game_settings (key, value, label) VALUES ('intervalleTourBotsMinutes', $1, 'Intervalle automatique entre deux tours des Robots IA et Contremaîtres VIP (minutes)')
                 ON CONFLICT (key) DO UPDATE SET value = $1`,
                [interv]
            );
        }
        await loadGameConfig();
        await logAdmin(req.adminUsername, `Configuration Robots IA mise à jour (Actifs=${botsActifs ? 1 : 0}, Nb=${nbBotsServeur}, Marché=${botsParticipationMarche ? 1 : 0}, Intervalle=${intervalleTourBotsMinutes || 15}m).`);
        res.json({ success: true, message: '⚙️ Configuration des Robots IA enregistrée.' });
    } catch (err) {
        console.error('Erreur POST /api/admin/bots/config :', err);
        res.status(500).json({ error: 'Erreur mise à jour configuration bots' });
    }
});

// 11. BANQUE DE QUESTIONS DU QUIZ TCHAT (QUESTION ACTIVE EN JEU, FILTRES TIRAGE, IMPORT MASSE & RECHERCHE)
router.get('/quiz-questions', requireAdmin, async (req, res) => {
    try {
        const theme = (req.query.theme || 'ALL').trim();
        const difficulte = (req.query.difficulte || 'ALL').trim();
        const search = (req.query.search || '').trim();
        const hasSearch = search.length > 0 || (theme && theme !== 'ALL') || (difficulte && difficulte !== 'ALL');

        let questions = [];
        if (hasSearch) {
            const conditions = [];
            const params = [];
            if (theme && theme !== 'ALL') {
                params.push(theme);
                conditions.push(`LOWER(theme) = LOWER($${params.length})`);
            }
            if (difficulte && difficulte !== 'ALL') {
                params.push(difficulte);
                conditions.push(`LOWER(difficulte) = LOWER($${params.length})`);
            }
            if (search) {
                params.push(`%${search}%`);
                conditions.push(`(question ILIKE $${params.length} OR reponse ILIKE $${params.length} OR theme ILIKE $${params.length})`);
            }
            const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
            const listRes = await pool.query(
                `SELECT id, difficulte, theme, question, reponse, actif, times_asked, created_at
                 FROM chat_quiz_questions
                 ${whereSql}
                 ORDER BY id DESC
                 LIMIT 100`,
                params
            );
            questions = listRes.rows;
        }

        const [themesRes, diffsRes, countRes, activeRes, filterRes] = await Promise.all([
            pool.query(`SELECT DISTINCT theme FROM chat_quiz_questions ORDER BY theme ASC`),
            pool.query(`SELECT DISTINCT difficulte FROM chat_quiz_questions ORDER BY difficulte ASC`),
            pool.query(`SELECT COUNT(*) AS total FROM chat_quiz_questions`),
            pool.query(`
                SELECT q.id, q.difficulte, q.theme, q.question, q.reponse, m.quiz_started_at
                FROM market_state m
                LEFT JOIN chat_quiz_questions q ON q.id = m.quiz_question_id
                WHERE m.id = 1
            `),
            pool.query(`SELECT key, title FROM site_texts WHERE key IN ('quiz_filter_theme', 'quiz_filter_diff')`)
        ]);

        const fMap = Object.fromEntries(filterRes.rows.map(r => [r.key, r.title || 'ALL']));
        const activeRow = activeRes.rows.at(0);

        res.json({
            questions,
            totalInDb: parseInt(countRes.rows.at(0)?.total, 10) || 0,
            themes: themesRes.rows.map(r => r.theme),
            difficultes: diffsRes.rows.map(r => r.difficulte),
            activeQuestion: activeRow && activeRow.id ? activeRow : null,
            activeFilters: {
                theme: fMap.quiz_filter_theme || 'ALL',
                difficulte: fMap.quiz_filter_diff || 'ALL'
            }
        });
    } catch (err) {
        console.error('Erreur GET /api/admin/quiz-questions :', err);
        res.status(500).json({ error: 'Erreur chargement banque de questions Quiz' });
    }
});

router.post('/quiz-questions/filters', requireAdmin, requireStrictAdmin, async (req, res) => {
    const theme = (req.body.theme || 'ALL').trim().slice(0, 60) || 'ALL';
    const difficulte = (req.body.difficulte || 'ALL').trim().slice(0, 30) || 'ALL';
    await pool.query(
        `INSERT INTO site_texts (key, title, content) VALUES
            ('quiz_filter_theme', $1, 'Thème actif du Quiz Tchat'),
            ('quiz_filter_diff', $2, 'Difficulté active du Quiz Tchat')
         ON CONFLICT (key) DO UPDATE SET title = EXCLUDED.title`,
        [theme, difficulte]
    );
    await logAdmin(req.adminUsername, `🎯 Filtre tirage Quiz Tchat : Thème="${theme}" • Difficulté="${difficulte}"`);
    res.json({ success: true });
});

router.post('/quiz-questions/bulk', requireAdmin, requireStrictAdmin, async (req, res) => {
    const defaultTheme = (req.body.theme || 'Or & Géologie').trim().slice(0, 60) || 'Or & Géologie';
    const defaultDiff = (req.body.difficulte || 'Moyen').trim().slice(0, 30) || 'Moyen';
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (items.length === 0) {
        return res.status(400).json({ error: 'Aucune question valide à importer.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        let count = 0;
        for (const it of items) {
            const diffTxt = String(it.difficulte || defaultDiff).trim().slice(0, 30) || 'Moyen';
            const themeTxt = String(it.theme || defaultTheme).trim().slice(0, 60) || 'Or & Géologie';
            const qTxt = String(it.question || '').trim();
            const rTxt = String(it.reponse || '').trim();
            if (!qTxt || !rTxt) continue;
            await client.query(
                `INSERT INTO chat_quiz_questions (difficulte, theme, question, reponse, actif)
                 VALUES ($1, $2, $3, $4, TRUE)`,
                [diffTxt, themeTxt, qTxt, rTxt]
            );
            count += 1;
        }
        await client.query('COMMIT');
        await logAdmin(req.adminUsername, `🎙️ Import massif de ${count} question(s) Quiz`);
        res.json({ success: true, count });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /api/admin/quiz-questions/bulk :', err);
        res.status(500).json({ error: 'Erreur lors de l’import en masse des questions' });
    } finally {
        client.release();
    }
});

router.put('/quiz-questions/:id', requireAdmin, requireStrictAdmin, async (req, res) => {
    const qid = parseInt(req.params.id, 10);
    if (!qid || qid <= 0) return res.status(400).json({ error: 'ID question invalide.' });

    const difficulte = (req.body.difficulte || 'Moyen').trim().slice(0, 30) || 'Moyen';
    const theme = (req.body.theme || 'Or & Géologie').trim().slice(0, 60) || 'Or & Géologie';
    const question = String(req.body.question || '').trim();
    const reponse = String(req.body.reponse || '').trim();
    const actif = req.body.actif !== undefined ? Boolean(req.body.actif) : true;

    if (!question || !reponse) {
        return res.status(400).json({ error: 'La question et la réponse sont obligatoires.' });
    }

    try {
        await pool.query(
            `UPDATE chat_quiz_questions
             SET difficulte = $1, theme = $2, question = $3, reponse = $4, actif = $5
             WHERE id = $6`,
            [difficulte, theme, question, reponse, actif, qid]
        );
        await logAdmin(req.adminUsername, `🎙️ Modification question Quiz #${qid} (${theme} • ${difficulte})`);
        res.json({ success: true });
    } catch (err) {
        console.error('Erreur PUT /api/admin/quiz-questions/:id :', err);
        res.status(500).json({ error: 'Erreur modification question Quiz' });
    }
});

router.delete('/quiz-questions/:id', requireAdmin, requireStrictAdmin, async (req, res) => {
    const qid = parseInt(req.params.id, 10);
    if (!qid || qid <= 0) return res.status(400).json({ error: 'ID question invalide.' });
    await pool.query('DELETE FROM chat_quiz_questions WHERE id = $1', [qid]);
    await logAdmin(req.adminUsername, `🗑️ Suppression question Quiz #${qid}`);
    res.json({ success: true });
});

router.post('/quiz-questions/trigger-now', requireAdmin, requireStrictAdmin, async (req, res) => {
    try {
        const chatRouter = require('./chatRoutes');
        if (typeof chatRouter.verifierEtAnimerQuizTchat !== 'function') {
            return res.status(500).json({ error: 'Moteur Quiz non disponible.' });
        }
        const q = await chatRouter.verifierEtAnimerQuizTchat(true);
        if (!q) {
            return res.status(400).json({ error: 'Aucune question active dans la banque de données.' });
        }
        await logAdmin(req.adminUsername, `🎙️ Déclenchement manuel d'une question Quiz (#${q.id} - ${q.theme})`);
        res.json({ success: true, message: `🎙️ Question publiée dans le Tchat Général : « ${q.question} »` });
    } catch (err) {
        console.error('Erreur POST /api/admin/quiz-questions/trigger-now :', err);
        res.status(500).json({ error: 'Erreur lancement manuel du Quiz : ' + err.message });
    }
});

module.exports = router;
