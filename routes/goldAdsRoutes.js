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

const MAX_PUBS_ACTIVES_BANDEAU = 8;

async function assurerTableGoldAds(db = pool) {
    await db.query(`
        CREATE TABLE IF NOT EXISTS gold_market_ads (
            id SERIAL PRIMARY KEY,
            listing_id INTEGER UNIQUE DEFAULT NULL REFERENCES gold_market_listings(id) ON DELETE CASCADE,
            lease_id INTEGER UNIQUE DEFAULT NULL REFERENCES parcel_leases(id) ON DELETE CASCADE,
            type_pub VARCHAR(20) NOT NULL DEFAULT 'OR',
            seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            slogan VARCHAR(110) NOT NULL,
            expires_at TIMESTAMP NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        ALTER TABLE gold_market_ads ALTER COLUMN listing_id DROP NOT NULL;
        ALTER TABLE gold_market_ads ADD COLUMN IF NOT EXISTS lease_id INTEGER UNIQUE DEFAULT NULL REFERENCES parcel_leases(id) ON DELETE CASCADE;
        ALTER TABLE gold_market_ads ADD COLUMN IF NOT EXISTS type_pub VARCHAR(20) NOT NULL DEFAULT 'OR';
    `);
}

// =========================================================================
// 1. LISTER LES PUBLICITÉS ACTIVES POUR LE BANDEAU ROTATIF SOUS LE MENU
// =========================================================================
router.get('/', requireAuth, async (req, res) => {
    try {
        const cfg = getGameConfig();
        const coutPubHeure = parseFloat(cfg.coutPubBandeauHeure) || 500;
        await assurerTableGoldAds();
        await pool.query(`DELETE FROM gold_market_ads WHERE expires_at <= NOW()`);

        const adsOrRes = await pool.query(`
            SELECT a.id AS ad_id, 'OR' AS type_pub, a.listing_id, NULL::integer AS lease_id,
                   a.seller_id, a.slogan, a.expires_at AS ad_expires_at, a.created_at,
                   g.mode_vente, g.quantite_grammes, g.prix_actuel, g.expires_at AS listing_expires_at,
                   NULL::varchar AS parcelle_nom, NULL::integer AS profondeur_metres,
                   NULL::numeric AS royalty_pct, 0::numeric AS acompte_euros, NULL::numeric AS purete_reelle, NULL::boolean AS est_sondee,
                   u.username AS seller_name
            FROM gold_market_ads a
            JOIN gold_market_listings g ON g.id = a.listing_id
            JOIN users u ON u.id = a.seller_id
            WHERE a.expires_at > NOW()
              AND g.expires_at > NOW()
              AND g.quantite_grammes >= 1
        `);

        const adsParcRes = await pool.query(`
            SELECT a.id AS ad_id, 'PARCELLE' AS type_pub, NULL::integer AS listing_id, a.lease_id,
                   a.seller_id, a.slogan, a.expires_at AS ad_expires_at, a.created_at,
                   'BAIL_PARCELLE' AS mode_vente, l.reserve_restante AS quantite_grammes, 0::numeric AS prix_actuel, a.expires_at AS listing_expires_at,
                   l.parcelle_nom, l.profondeur_metres, l.royalty_pct, COALESCE(l.acompte_euros, 0) AS acompte_euros, l.purete_reelle, l.est_sondee,
                   u.username AS seller_name
            FROM gold_market_ads a
            JOIN parcel_leases l ON l.id = a.lease_id
            JOIN users u ON u.id = a.seller_id
            WHERE a.expires_at > NOW()
              AND l.statut = 'DISPONIBLE'
        `);

        const toutesAds = [...adsOrRes.rows, ...adsParcRes.rows]
            .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
            .slice(0, MAX_PUBS_ACTIVES_BANDEAU);

        const ads = toutesAds.map(r => {
            const qte = parseFloat(r.quantite_grammes) || 0;
            const prixTot = parseFloat(r.prix_actuel) || 0;
            const prixGr = qte > 0 ? +(prixTot / qte).toFixed(2) : 0;
            return {
                ...r,
                quantite_grammes: qte,
                prix_actuel: prixTot,
                prix_gramme: prixGr,
                royalty_pct: parseFloat(r.royalty_pct) || 0,
                purete_reelle: parseFloat(r.purete_reelle) || 0
            };
        });

        res.json({
            ads,
            maxAds: MAX_PUBS_ACTIVES_BANDEAU,
            coutPub: coutPubHeure
        });
    } catch (err) {
        console.error('Erreur GET /api/gold-ads :', err);
        res.status(500).json({ error: 'Erreur chargement bandeau publicitaire' });
    }
});

// =========================================================================
// 2. DIFFUSER UNE PUBLICITÉ SUR LE BANDEAU HAUT POUR UNE ANNONCE D'OR
// =========================================================================
router.post('/publish', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const listingId = parseInt(req.body.listingId, 10);
    const dureeHeures = Math.max(1, Math.min(24, parseInt(req.body.dureeHeures, 10) || 4));
    const sloganBrut = String(req.body.slogan || '').trim().slice(0, 110);

    if (!listingId) return res.status(400).json({ error: 'Annonce d’or invalide.' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await assurerTableGoldAds(client);
        await client.query(`DELETE FROM gold_market_ads WHERE expires_at <= NOW()`);

        const countRes = await client.query(`SELECT COUNT(*) AS cnt FROM gold_market_ads WHERE expires_at > NOW()`);
        const nbActives = parseInt(countRes.rows.at(0)?.cnt, 10) || 0;
        if (nbActives >= MAX_PUBS_ACTIVES_BANDEAU) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Le bandeau publicitaire est complet (${MAX_PUBS_ACTIVES_BANDEAU}/${MAX_PUBS_ACTIVES_BANDEAU} annonces en cours). Réessayez bientôt !` });
        }

        const listRes = await client.query(
            `SELECT g.*, u.username FROM gold_market_listings g JOIN users u ON u.id = g.seller_id WHERE g.id = $1 AND g.seller_id = $2 FOR UPDATE OF g`,
            [listingId, userId]
        );
        if (listRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Annonce d’or introuvable ou ne vous appartient pas.' });
        }

        const lot = listRes.rows.at(0);
        if (new Date(lot.expires_at).getTime() <= Date.now() || parseFloat(lot.quantite_grammes) < 1) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cette annonce d’or est déjà expirée ou épuisée.' });
        }

        const coutPub = 500 * dureeHeures;
        const mineRes = await client.query('SELECT argent FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const argent = parseFloat(mineRes.rows.at(0)?.argent) || 0;
        if (argent < coutPub) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante pour diffuser cette publicité (${coutPub.toLocaleString()} € requis pour ${dureeHeures}h).` });
        }

        const qte = parseFloat(lot.quantite_grammes) || 0;
        const prixTot = parseFloat(lot.prix_actuel) || 0;
        const prixGr = qte > 0 ? +(prixTot / qte).toFixed(2) : 0;
        const sloganFinal = sloganBrut || `Lingots & pépites disponibles (${Math.round(qte)} g à ${prixGr} €/g) — Achat au gramme !`;
        const adExpiresAt = new Date(Math.min(new Date(lot.expires_at).getTime(), Date.now() + dureeHeures * 3600 * 1000));

        await client.query(`UPDATE mines SET argent = argent - $1, marketing_points = COALESCE(marketing_points, 10) + 2 WHERE user_id = $2`, [coutPub, userId]);
        await client.query(
            `INSERT INTO gold_market_ads (listing_id, seller_id, slogan, expires_at)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (listing_id) DO UPDATE SET slogan = EXCLUDED.slogan, expires_at = EXCLUDED.expires_at, created_at = NOW()`,
            [listingId, userId, sloganFinal, adExpiresAt]
        );

        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
            [userId, lot.username, `📣 Publicité diffusée sur le bandeau (${dureeHeures}h, -${coutPub.toLocaleString()} €) : "${sloganFinal}"`]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: `📣 Publicité diffusée sur le bandeau pendant ${dureeHeures}h (+2 pts Notoriété) !` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /api/gold-ads/publish :', err);
        res.status(500).json({ error: 'Erreur lors de la diffusion de la publicité' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 2B. DIFFUSER UNE PUBLICITÉ SUR LE BANDEAU HAUT POUR UNE LOCATION DE PARCELLE
// =========================================================================
router.post('/publish-lease', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const leaseId = parseInt(req.body.leaseId, 10);
    const dureeHeures = Math.max(1, Math.min(24, parseInt(req.body.dureeHeures, 10) || 4));
    const sloganBrut = String(req.body.slogan || '').trim().slice(0, 110);
    const cfg = getGameConfig();
    const coutPubHeure = parseFloat(cfg.coutPubBandeauHeure) || 500;

    if (!leaseId) return res.status(400).json({ error: 'Offre de bail invalide.' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await assurerTableGoldAds(client);
        await client.query(`DELETE FROM gold_market_ads WHERE expires_at <= NOW()`);

        const countRes = await client.query(`SELECT COUNT(*) AS cnt FROM gold_market_ads WHERE expires_at > NOW()`);
        const nbActives = parseInt(countRes.rows.at(0)?.cnt, 10) || 0;
        if (nbActives >= MAX_PUBS_ACTIVES_BANDEAU) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Le bandeau publicitaire est complet (${MAX_PUBS_ACTIVES_BANDEAU}/${MAX_PUBS_ACTIVES_BANDEAU} annonces en cours). Réessayez bientôt !` });
        }

        const leaseRes = await client.query(
            `SELECT l.*, u.username FROM parcel_leases l JOIN users u ON u.id = l.owner_id WHERE l.id = $1 AND l.owner_id = $2 FOR UPDATE OF l`,
            [leaseId, userId]
        );
        if (leaseRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Offre de location introuvable ou ne vous appartient pas.' });
        }

        const lease = leaseRes.rows.at(0);
        if (lease.statut !== 'DISPONIBLE') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cette concession est déjà louée ou retirée.' });
        }

        const coutPub = Math.round(coutPubHeure * dureeHeures);
        const mineRes = await client.query('SELECT argent FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const argent = parseFloat(mineRes.rows.at(0)?.argent) || 0;
        if (argent < coutPub) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante pour diffuser cette publicité (${coutPub.toLocaleString()} € requis pour ${dureeHeures}h).` });
        }

        const royPct = Math.round((parseFloat(lease.royalty_pct) || 0.15) * 100);
        const infoTeneur = lease.est_sondee ? ` (${lease.purete_reelle} g/t)` : ' (à sonder)';
        const sloganFinal = sloganBrut || `Concession ${lease.parcelle_nom} (${lease.profondeur_metres} m)${infoTeneur} à louer — ${royPct}% royalties !`;
        const adExpiresAt = new Date(Date.now() + dureeHeures * 3600 * 1000);

        await client.query(`UPDATE mines SET argent = argent - $1, marketing_points = COALESCE(marketing_points, 10) + 2 WHERE user_id = $2`, [coutPub, userId]);
        await client.query(
            `INSERT INTO gold_market_ads (lease_id, type_pub, seller_id, slogan, expires_at)
             VALUES ($1, 'PARCELLE', $2, $3, $4)
             ON CONFLICT (lease_id) DO UPDATE SET slogan = EXCLUDED.slogan, expires_at = EXCLUDED.expires_at, created_at = NOW()`,
            [leaseId, userId, sloganFinal, adExpiresAt]
        );

        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'PROSPECTION', $3)`,
            [userId, lease.username, `📣 Publicité bail diffusée sur le bandeau (${dureeHeures}h, -${coutPub.toLocaleString()} €) : "${sloganFinal}"`]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: `📣 Annonce de location diffusée sur le bandeau pendant ${dureeHeures}h (+2 pts Notoriété) !` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /api/gold-ads/publish-lease :', err);
        res.status(500).json({ error: 'Erreur lors de la diffusion de l’annonce de bail' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 3. ACHAT À LA CARTE (QUANTITÉ LIBRE EN GRAMMES SUR UNE VENTE DIRECTE PDG)
// =========================================================================
router.post('/buy-partial', requireAuth, async (req, res) => {
    const buyerId = req.session.userId;
    const listingId = parseInt(req.body.listingId, 10);
    const qteDemandee = +(parseFloat(req.body.quantiteGrammes) || 0).toFixed(1);
    const cfg = getGameConfig();

    if (!listingId || qteDemandee < 1) {
        return res.status(400).json({ error: 'Indiquez une quantité valide (minimum 1 g).' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const listRes = await client.query(
            `SELECT g.*, us.username AS seller_name
             FROM gold_market_listings g
             JOIN users us ON us.id = g.seller_id
             WHERE g.id = $1
             FOR UPDATE OF g`,
            [listingId]
        );
        if (listRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Annonce d’or introuvable ou déjà vendue.' });
        }

        const lot = listRes.rows.at(0);
        if (new Date(lot.expires_at).getTime() <= Date.now()) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cette annonce d’or vient d’expirer.' });
        }
        if (Number(lot.seller_id) === Number(buyerId)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous ne pouvez pas acheter votre propre or.' });
        }
        if (!['VENTE_DIRECTE', 'BROCANTE'].includes(lot.mode_vente)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'L’achat partiel au gramme s’applique uniquement aux ventes directes (prix fixe).' });
        }

        const qteDispo = parseFloat(lot.quantite_grammes) || 0;
        if (qteDemandee > qteDispo) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Quantité disponible insuffisante (max ${qteDispo.toLocaleString()} g).` });
        }

        const prixTotalLot = parseFloat(lot.prix_actuel) || 0;
        const prixUnitaire = qteDispo > 0 ? +(prixTotalLot / qteDispo).toFixed(4) : 0;
        const montantBrut = +(qteDemandee * prixUnitaire).toFixed(2);

        const buyerMineRes = await client.query('SELECT argent FROM mines WHERE user_id = $1 FOR UPDATE', [buyerId]);
        const argentAcheteur = parseFloat(buyerMineRes.rows.at(0)?.argent) || 0;
        if (argentAcheteur < montantBrut) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante (${Math.round(montantBrut).toLocaleString()} € requis pour ${qteDemandee} g).` });
        }

        const commPct = parseFloat(cfg.commissionBrocantePct) || 0.05;
        const netVendeur = +(montantBrut * (1 - commPct)).toFixed(2);
        const qteRestante = +(qteDispo - qteDemandee).toFixed(1);
        const prixRestant = Math.max(0, +(prixTotalLot - montantBrut).toFixed(2));

        const buyerUserRes = await client.query('SELECT username FROM users WHERE id = $1', [buyerId]);
        const buyerName = buyerUserRes.rows.at(0)?.username || `PDG #${buyerId}`;

        await client.query(`UPDATE mines SET argent = argent - $1, stock_or = stock_or + $2 WHERE user_id = $3`, [montantBrut, qteDemandee, buyerId]);
        await client.query(`UPDATE mines SET argent = argent + $1 WHERE user_id = $2`, [netVendeur, lot.seller_id]);

        if (qteRestante < 1) {
            if (qteRestante > 0) {
                await client.query(`UPDATE mines SET stock_or = stock_or + $1 WHERE user_id = $2`, [qteRestante, lot.seller_id]);
            }
            await client.query(`DELETE FROM gold_market_listings WHERE id = $1`, [listingId]);
        } else {
            await client.query(
                `UPDATE gold_market_listings SET quantite_grammes = $1, prix_actuel = $2 WHERE id = $3`,
                [qteRestante, prixRestant, listingId]
            );
        }

        const prixAff = +(prixUnitaire).toFixed(2);
        await client.query(
            `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, quantite_vendue, prix_unitaire, montant_net, marge_demandee, statut, resolved_at)
             VALUES ($1, NULL, $2, $3, $3, $4, $5, 0, 'VENDU', NOW())`,
            [lot.seller_id, `🤝 Vente Directe (${buyerName})`, qteDemandee, prixAff, netVendeur]
        );
        await client.query(
            `INSERT INTO market_sell_orders (user_id, client_id, client_nom, quantite_grammes, quantite_vendue, prix_unitaire, montant_net, marge_demandee, statut, resolved_at)
             VALUES ($1, NULL, $2, $3, $3, $4, $5, 0, 'ACHAT_PDG', NOW())`,
            [buyerId, `🤝 Achat Direct (${lot.seller_name})`, qteDemandee, prixAff, -montantBrut]
        );

        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
            [lot.seller_id, lot.seller_name, `🪙 Vente partielle d'or (${qteDemandee} g à ${buyerName}, ${prixAff} €/g) : +${Math.round(netVendeur).toLocaleString()} € net${qteRestante >= 1 ? ` (reste ${qteRestante} g en vente)` : ' (lot soldé !)'}.`]
        );
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'FINANCE', $3)`,
            [buyerId, buyerName, `🪙 Achat d'or à la carte : +${qteDemandee} g acquis auprès de ${lot.seller_name} (${prixAff} €/g = ${Math.round(montantBrut).toLocaleString()} €).`]
        );

        await client.query('COMMIT');
        res.json({
            success: true,
            message: `🪙 Achat réussi : +${qteDemandee} g d'or ajoutés à votre coffre pour ${Math.round(montantBrut).toLocaleString()} € !`
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /api/gold-ads/buy-partial :', err);
        res.status(500).json({ error: 'Erreur lors de l’achat d’or' });
    } finally {
        client.release();
    }
});

module.exports = router;

