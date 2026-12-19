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

const FAMILLES_MATERIEL = ['Forage', 'Levage', 'Décapage', 'Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage'];

async function logEquipement(db, userId, details) {
    const uRes = await db.query('SELECT username FROM users WHERE id = $1', [userId]);
    const username = uRes.rows.at(0)?.username || `PDG #${userId}`;
    await db.query(
        `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'MATERIEL', $3)`,
        [userId, username, details]
    );
}

function calculerPrixPiece(cfg, categorie, gabarit) {
    const cat = (categorie || '').toLowerCase();
    let base = parseFloat(cfg.prixPieceExcavation) || 500;
    if (cat.includes('forag')) base = parseFloat(cfg.prixPieceForage) || 550;
    else if (cat.includes('levag') || cat.includes('grue')) base = parseFloat(cfg.prixPieceLevage) || 650;
    else if (cat.includes('décap') || cat.includes('decap')) base = parseFloat(cfg.prixPieceDecapage) || 650;
    else if (cat.includes('transport')) base = parseFloat(cfg.prixPieceTransport) || 600;
    else if (cat.includes('charg')) base = parseFloat(cfg.prixPieceChargement) || 550;
    else if (cat.includes('trém') || cat.includes('trem')) base = parseFloat(cfg.prixPieceTremie) || 450;
    else if (cat.includes('convoy')) base = parseFloat(cfg.prixPieceConvoyeur) || 500;
    else if (cat.includes('traitement')) base = parseFloat(cfg.prixPieceTraitement) || 800;
    else if (cat.includes('lavage')) base = parseFloat(cfg.prixPieceLavage) || 900;

    const gab = (gabarit || 'Moyen').toLowerCase();
    let coeff = parseFloat(cfg.coeffPieceMoyen) || 2;
    if (gab === 'petit') coeff = parseFloat(cfg.coeffPiecePetit) || 1;
    else if (gab.includes('g')) coeff = parseFloat(cfg.coeffPieceGeant) || 4;

    return Math.round(base * coeff);
}

function niveauGabarit(gabarit) {
    const g = (gabarit || 'Moyen').toLowerCase();
    if (g === 'petit') return 1;
    if (g.includes('g')) return 3;
    return 2;
}

async function getMultNiveau(db, userId, cfg) {
    return 1;
}

async function verifierGrueMaintenance(clientDb, userId, engin) {
    const catLower = (engin.categorie || '').toLowerCase();
    if (catLower.includes('levag') || catLower.includes('grue')) {
        return { ok: true, nivRequis: 0, nivGrueMax: 3 };
    }

    const nivRequis = niveauGabarit(engin.gabarit);
    const gruesRes = await clientDb.query(
        `SELECT gabarit FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND LOWER(categorie) LIKE '%levag%'
         UNION ALL
         SELECT c.gabarit FROM active_rentals r JOIN equipment_catalog c ON c.id = r.catalog_id WHERE r.renter_id = $1 AND r.statut = 'EN_COURS' AND LOWER(r.categorie) LIKE '%levag%'`,
        [userId]
    );
    let nivGrueMax = 0;
    for (const g of gruesRes.rows) {
        nivGrueMax = Math.max(nivGrueMax, niveauGabarit(g.gabarit));
    }
    return { ok: nivGrueMax >= nivRequis, nivRequis, nivGrueMax };
}

// =========================================================================
// 1. ÉTAT COMPLET DU MATÉRIEL (Ma Flotte, Boutique, Brocante/Enchères, Location)
// =========================================================================
router.get('/', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    try {
        const cfg = getGameConfig();

        await pool.query(
            `UPDATE player_fleet SET statut = 'ACTIF', usure_actuelle = 0, reparation_fin_at = NULL, reparation_grue_id = NULL
             WHERE owner_id = $1 AND statut = 'EN_REPARATION' AND reparation_fin_at <= NOW()`,
            [userId]
        );

        const multNiv = 1;
        const myFleetRes = await pool.query(`
            SELECT f.*, COALESCE(c.prix_neuf, 5000) AS prix_neuf
            FROM player_fleet f
            LEFT JOIN equipment_catalog c ON c.id = f.catalog_id
            WHERE f.owner_id = $1
            ORDER BY f.id ASC
        `, [userId]);
        await pool.query('UPDATE mines SET foreuses = $1 WHERE user_id = $2', [myFleetRes.rows.length, userId]);

        const catalogRes = await pool.query('SELECT * FROM equipment_catalog WHERE actif = TRUE ORDER BY prix_neuf ASC');

        // Annonces Brocante & Enchères en cours
        const auctionsRes = await pool.query(`
            SELECT a.*, f.nom, f.categorie, f.gabarit, f.prod_tonnes, f.vitesse_min_th, f.vitesse_max_th, f.carburant_jour, f.usure_jour, f.usure_actuelle,
                   u.username AS seller_name, hb.username AS bidder_name
            FROM market_auctions a
            JOIN player_fleet f ON f.id = a.fleet_id
            JOIN users u ON u.id = a.seller_id
            LEFT JOIN users hb ON hb.id = a.highest_bidder_id
            WHERE a.expires_at > NOW()
            ORDER BY a.expires_at ASC
        `);

        // Offres de location disponibles entre PDG + Locations actives du joueur
        const offersRes = await pool.query(`
            SELECT r.*, u.username AS owner_name, f.usure_actuelle
            FROM active_rentals r
            JOIN users u ON u.id = r.owner_id
            LEFT JOIN player_fleet f ON f.id = r.fleet_id
            WHERE r.statut = 'DISPONIBLE'
            ORDER BY r.loyer_jour ASC
        `);

        const myRentalsRes = await pool.query(`
            SELECT r.*, u.username AS owner_name
            FROM active_rentals r
            LEFT JOIN users u ON u.id = r.owner_id
            WHERE r.renter_id = $1 AND r.statut = 'EN_COURS'
            ORDER BY r.id ASC
        `, [userId]);

        const mineInfoRes = await pool.query('SELECT pieces_stock, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1', [userId]);
        const piecesStock = mineInfoRes.rows.at(0)?.pieces_stock || {};
        const nivActuel = Math.max(1, parseInt(mineInfoRes.rows.at(0)?.niveau, 10) || 1);
        const multEngCfg = Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 1.25);
        const coeffTonnageNiv = 1 + (nivActuel - 1) * (multEngCfg - 1);

        const tarifsPieces = {};
        for (const fam of FAMILLES_MATERIEL) {
            tarifsPieces[fam] = {
                Petit: Math.round(calculerPrixPiece(cfg, fam, 'Petit') * multNiv),
                Moyen: Math.round(calculerPrixPiece(cfg, fam, 'Moyen') * multNiv),
                Géant: Math.round(calculerPrixPiece(cfg, fam, 'Géant') * multNiv)
            };
        }

        const myFleetMult = myFleetRes.rows.map(f => ({
            ...f,
            prix_neuf: Math.round((parseFloat(f.prix_neuf) || 5000) * multNiv),
            carburant_jour: Math.round((parseFloat(f.carburant_jour) || 0) * multNiv)
        }));

        const catalogMult = catalogRes.rows.map(c => ({
            ...c,
            prix_neuf: Math.round((parseFloat(c.prix_neuf) || 0) * multNiv),
            carburant_jour: Math.round((parseFloat(c.carburant_jour) || 0) * multNiv),
            prod_tonnes: +(parseFloat(c.prod_tonnes || 0) * coeffTonnageNiv).toFixed(1),
            vitesse_min_th: Math.max(1, Math.round((parseFloat(c.vitesse_min_th) || 30) * coeffTonnageNiv)),
            vitesse_max_th: Math.max(2, Math.round((parseFloat(c.vitesse_max_th) || 60) * coeffTonnageNiv))
        }));

        res.json({
            piecesStock,
            tarifsPieces,
            coeffLoyerJeu: parseFloat(cfg.coeffLoyerJeu) || 0.08,
            tauxRevisionUsurePct: parseFloat(cfg.tauxRevisionUsurePct) || 0.35,
            myFleet: myFleetMult,
            catalog: catalogMult,
            auctions: auctionsRes.rows,
            rentalOffers: offersRes.rows,
            myActiveRentals: myRentalsRes.rows
        });

    } catch (err) {
        console.error('Erreur GET /api/equipment :', err);
        res.status(500).json({ error: 'Erreur chargement module matériel' });
    }
});

// =========================================================================
// 2. BOUTIQUE NEUF : ACHAT D'UN ENGIN GARANTI 0% USURE
// =========================================================================
router.post('/buy-new', requireAuth, async (req, res) => {
    const { catalogId } = req.body;
    const userId = req.session.userId;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const catRes = await client.query('SELECT * FROM equipment_catalog WHERE id = $1 AND actif = TRUE', [catalogId]);
        if (catRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Engin introuvable dans le catalogue.' });
        }
        const cfg = getGameConfig();
        const multNiv = await getMultNiveau(client, userId, cfg);
        const item = catRes.rows.at(0);
        const prixUnitaire = Math.round(parseFloat(item.prix_neuf) * multNiv);

        const mineRes = await client.query('SELECT argent, vip_until, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const estVip = Boolean(mineRes.rows.at(0).vip_until && new Date(mineRes.rows.at(0).vip_until).getTime() > Date.now());
        const qte = estVip ? Math.max(1, Math.min(50, parseInt(req.body.quantite, 10) || 1)) : 1;
        const prix = prixUnitaire * qte;

        const nivAchat = Math.max(1, parseInt(mineRes.rows.at(0).niveau, 10) || 1);
        const multEngCfg = Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 1.25);
        const coeffTonnageAchat = 1 + (nivAchat - 1) * (multEngCfg - 1);

        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const argent = parseFloat(mineRes.rows.at(0).argent);

        if (argent < prix) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante pour cet achat (${prix.toLocaleString()} € requis).` });
        }

        await client.query('UPDATE mines SET argent = argent - $1, foreuses = foreuses + $2 WHERE user_id = $3', [prix, qte, userId]);
        const prodTonnesNiv = +(parseFloat(item.prod_tonnes || 0) * coeffTonnageAchat).toFixed(1);
        const vMin = Math.max(1, Math.round((parseFloat(item.vitesse_min_th) || 30) * coeffTonnageAchat));
        const vMax = Math.max(2, Math.round((parseFloat(item.vitesse_max_th) || 60) * coeffTonnageAchat));
        const vDefaut = Math.round((vMin + vMax) / 2);

        for (let i = 0; i < qte; i++) {
            await client.query(
                `INSERT INTO player_fleet (owner_id, catalog_id, nom, categorie, gabarit, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, pieces_panne, usure_actuelle, parcelle_index, statut)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 0, -1, 'ACTIF')`,
                [userId, item.id, item.nom, item.categorie, item.gabarit || 'Moyen', prodTonnesNiv, vMin, vMax, vDefaut, item.carburant_jour, item.usure_jour, item.pieces_panne || 1]
            );
        }

        const msg = qte > 1
            ? `👑 Achat neuf VIP : ${qte}x ${item.nom} (-${prix.toLocaleString()} €)`
            : `Achat neuf : ${item.nom} (-${prix.toLocaleString()} €)`;
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'MATERIEL', $3)`,
            [userId, userRes.rows.at(0).username, msg]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur buy-new :', err);
        res.status(500).json({ error: 'Erreur lors de l’achat neuf' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 3. BROCANTE & ENCHÈRES : METTRE UN ENGIN EN VENTE (DURÉE LIBRE JUSQU'À 7J)
// =========================================================================
async function verifierForeuseDisponiblePourRetrait(client, userId, engin) {
    if (!engin || !(engin.categorie || '').toLowerCase().includes('forag')) return null;
    const pIdx = parseInt(engin.parcelle_index, 10);
    if (isNaN(pIdx) || pIdx < 0) return null;

    const mineRes = await client.query('SELECT parcelles FROM mines WHERE user_id = $1', [userId]);
    const sec = mineRes.rows.at(0)?.parcelles?.at(pIdx);
    if (sec && !sec.estSondee && sec.enCoursForage && sec.forageFinAt && Date.now() < Number(sec.forageFinAt)) {
        return `🛢️ Impossible : cette foreuse travaille actuellement sur le carottage de ${sec.nom}. Rapatriez-la d'abord au dépôt !`;
    }
    return null;
}

router.post('/list-sale', requireAuth, async (req, res) => {
    const { fleetId, modeVente, prixDepart, dureeHeures } = req.body;
    const userId = req.session.userId;
    const cfg = getGameConfig();

    const maxHeures = parseInt(cfg.dureeMaxEnchereHeures) || 168;
    const heures = Math.max(1, Math.min(maxHeures, parseInt(dureeHeures) || parseInt(cfg.dureeEnchereDefautHeures) || 4));
    const prix = Math.max(100, Math.round(parseFloat(prixDepart) || 0));
    const mode = modeVente === 'BROCANTE' ? 'BROCANTE' : 'ENCHERE';

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const fleetRes = await client.query(
            'SELECT * FROM player_fleet WHERE id = $1 AND owner_id = $2 FOR UPDATE',
            [fleetId, userId]
        );
        if (fleetRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Engin introuvable dans votre flotte.' });
        }
        const engin = fleetRes.rows.at(0);
        if (engin.statut !== 'ACTIF') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cet engin est déjà en vente ou en location.' });
        }
        const errForageVente = await verifierForeuseDisponiblePourRetrait(client, userId, engin);
        if (errForageVente) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: errForageVente });
        }
                const grueOccRes = await client.query(
            `SELECT id FROM player_fleet WHERE owner_id = $1 AND statut = 'EN_REPARATION' AND reparation_grue_id = $2 AND reparation_fin_at > NOW()`,
            [userId, fleetId]
        );
        if (grueOccRes.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cette grue est actuellement mobilisée sur une réparation en atelier.' });
        }

        const expiresAt = new Date(Date.now() + heures * 3600 * 1000);
        const msgSale = `🏷️ ${engin.nom} mis en ${mode === 'BROCANTE' ? 'vente directe' : 'enchères'} (${prix.toLocaleString()} € / ${heures}h).`;
        await client.query(`UPDATE player_fleet SET statut = 'EN_VENTE' WHERE id = $1`, [fleetId]);
        await client.query(
            `INSERT INTO market_auctions (fleet_id, seller_id, mode_vente, prix_depart, prix_actuel, expires_at)
             VALUES ($1, $2, $3, $4, $4, $5)`,
            [fleetId, userId, mode, prix, expiresAt]
        );
        await logEquipement(client, userId, msgSale);

        await client.query('COMMIT');
        res.json({
            success: true,
            message: msgSale
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur list-sale :', err);
        res.status(500).json({ error: 'Erreur mise en vente' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 4. BROCANTE & ENCHÈRES : ACHETER DIRECTEMENT OU SURENCHÉRIR
// =========================================================================
router.post('/bid', requireAuth, async (req, res) => {
    const { auctionId, montantOffre } = req.body;
    const userId = req.session.userId;
    const cfg = getGameConfig();

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const aucRes = await client.query(`
            SELECT a.*, f.nom FROM market_auctions a
            JOIN player_fleet f ON f.id = a.fleet_id
            WHERE a.id = $1 FOR UPDATE
        `, [auctionId]);

        if (aucRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Annonce terminée ou introuvable.' });
        }

        const auc = aucRes.rows.at(0);
        if (new Date(auc.expires_at) <= new Date()) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cette annonce vient d’expirer.' });
        }
        if (auc.seller_id === userId) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous ne pouvez pas acheter votre propre engin.' });
        }

        const mineRes = await client.query('SELECT argent, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const sellerRes = await client.query('SELECT COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1', [auc.seller_id]);
        const nivAcheteur = parseInt(mineRes.rows.at(0).niveau) || 1;
        const nivVendeur = sellerRes.rows.length > 0 ? (parseInt(sellerRes.rows.at(0).niveau) || 1) : 1;
        const ecartMax = parseInt(cfg.ecartMaxNiveauOccasion) || 3;
        if (Math.abs(nivAcheteur - nivVendeur) > ecartMax) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Écart de niveau trop important pour ce matériel d'occasion (Niv. ${nivVendeur} vs votre Niv. ${nivAcheteur}, écart max autorisé : ${ecartMax} niveaux).` });
        }

        const argent = parseFloat(mineRes.rows.at(0).argent);
        const prixActuel = parseFloat(auc.prix_actuel);

        if (auc.mode_vente === 'BROCANTE') {
            if (argent < prixActuel) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Trésorerie insuffisante.' });
            }

            const comm = prixActuel * (parseFloat(cfg.commissionBrocantePct) || 0.05);
            const netVendeur = +(prixActuel - comm).toFixed(2);

            await client.query('UPDATE mines SET argent = argent - $1, foreuses = foreuses + 1 WHERE user_id = $2', [prixActuel, userId]);
            await client.query('UPDATE mines SET argent = argent + $1, foreuses = GREATEST(0, foreuses - 1) WHERE user_id = $2', [netVendeur, auc.seller_id]);
            await client.query(`UPDATE player_fleet SET owner_id = $1, statut = 'ACTIF', parcelle_index = -1 WHERE id = $2`, [userId, auc.fleet_id]);
            await client.query('DELETE FROM market_auctions WHERE id = $1', [auctionId]);
            await logEquipement(client, userId, `🛒 Achat brocante : ${auc.nom} (-${prixActuel.toLocaleString()} €)`);
            await logEquipement(client, auc.seller_id, `💰 Vente brocante : ${auc.nom} (+${Math.round(netVendeur).toLocaleString()} € net)`);

            await client.query('COMMIT');
            return res.json({ success: true, message: `Achat brocante réussi : ${auc.nom} pour ${prixActuel.toLocaleString()} € !` });
        }

        const pasMin = parseFloat(cfg.pasEnchereMinPct) || 0.05;
        const minimumRequis = auc.highest_bidder_id
            ? Math.ceil(prixActuel * (1 + pasMin))
            : Math.ceil(prixActuel);
        const offre = Math.round(parseFloat(montantOffre) || minimumRequis);

        if (offre < minimumRequis) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Enchère minimale requise : ${minimumRequis.toLocaleString()} €.` });
        }
        if (argent < offre) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Trésorerie insuffisante pour couvrir cette enchère.' });
        }

        if (auc.highest_bidder_id) {
            await client.query('UPDATE mines SET argent = argent + $1 WHERE user_id = $2', [prixActuel, auc.highest_bidder_id]);
        }

        const msgBid = `🔨 Enchère placée : ${offre.toLocaleString()} € sur ${auc.nom} !`;
        await client.query('UPDATE mines SET argent = argent - $1 WHERE user_id = $2', [offre, userId]);
        await client.query(
            'UPDATE market_auctions SET prix_actuel = $1, highest_bidder_id = $2 WHERE id = $3',
            [offre, userId, auctionId]
        );
        await logEquipement(client, userId, msgBid);

        await client.query('COMMIT');
        res.json({ success: true, message: msgBid });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur bid :', err);
        res.status(500).json({ error: 'Erreur lors de la transaction' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5. LOCATION : PROPOSER SON PROPRE ENGIN AUX AUTRES PDG (1 À 7 JOURS MAX)
// =========================================================================
router.post('/offer-rental', requireAuth, async (req, res) => {
    const { fleetId, loyerJour, dureeJours } = req.body;
    const userId = req.session.userId;
    const cfg = getGameConfig();

    const maxJours = parseInt(cfg.dureeMaxLocationJours) || 7;
    const jours = Math.max(1, Math.min(maxJours, parseInt(dureeJours) || 3));
    const loyer = Math.max(50, Math.round(parseFloat(loyerJour) || 0));

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const fleetRes = await client.query(
            'SELECT * FROM player_fleet WHERE id = $1 AND owner_id = $2 FOR UPDATE',
            [fleetId, userId]
        );
        if (fleetRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Engin introuvable.' });
        }
        const engin = fleetRes.rows.at(0);
        if (engin.statut !== 'ACTIF') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cet engin n’est pas disponible.' });
        }
        const errForageLoc = await verifierForeuseDisponiblePourRetrait(client, userId, engin);
        if (errForageLoc) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: errForageLoc });
        }

        await client.query(`UPDATE player_fleet SET statut = 'OFFRE_LOC' WHERE id = $1`, [fleetId]);
        await client.query(
            `INSERT INTO active_rentals (source_type, fleet_id, owner_id, nom, categorie, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, loyer_jour, jours_restants, statut)
             VALUES ('PDG', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'DISPONIBLE')`,
            [fleetId, userId, engin.nom, engin.categorie, engin.prod_tonnes, engin.vitesse_min_th, engin.vitesse_max_th, engin.vitesse_reglee_th, engin.carburant_jour, engin.usure_jour, loyer, jours]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: `${engin.nom} proposé en location (${loyer.toLocaleString()} €/j pendant ${jours}j).` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur offer-rental :', err);
        res.status(500).json({ error: 'Erreur mise en location' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 5B. LOCATION : RETIRER UNE OFFRE NON LOUÉE
// =========================================================================
router.post('/cancel-rental-offer', requireAuth, async (req, res) => {
    const { fleetId } = req.body;
    const userId = req.session.userId;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const fleetRes = await client.query(
            'SELECT * FROM player_fleet WHERE id = $1 AND owner_id = $2 FOR UPDATE',
            [fleetId, userId]
        );
        if (fleetRes.rows.length === 0 || fleetRes.rows.at(0).statut !== 'OFFRE_LOC') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Aucune offre de location annulable pour cet engin.' });
        }

        await client.query(`DELETE FROM active_rentals WHERE fleet_id = $1 AND statut = 'DISPONIBLE'`, [fleetId]);
        await client.query(`UPDATE player_fleet SET statut = 'ACTIF' WHERE id = $1`, [fleetId]);

        await client.query('COMMIT');
        res.json({ success: true, message: `${fleetRes.rows.at(0).nom} retiré des offres de location et remis en service.` });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur annulation offre location' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 6. LOCATION : LOUER UN ENGIN (PARC OFFICIEL OU OFFRE D'UN PDG)
// =========================================================================
router.post('/rent', requireAuth, async (req, res) => {
    const { sourceType, catalogId, rentalId, dureeJours } = req.body;
    const userId = req.session.userId;
    const cfg = getGameConfig();
    const maxJours = parseInt(cfg.dureeMaxLocationJours) || 7;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const mineRes = await client.query('SELECT argent, facture_en_attente FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const argent = parseFloat(mineRes.rows.at(0).argent) || 0;
        const factureAttente = parseFloat(mineRes.rows.at(0).facture_en_attente) || 0;

        if (factureAttente > 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Réglez d’abord votre facture hebdomadaire en attente avant de louer du matériel.' });
        }

        const engRes = await client.query(`SELECT COALESCE(SUM(loyer_jour), 0) AS total_loyers FROM active_rentals WHERE renter_id = $1 AND statut = 'EN_COURS'`, [userId]);
        const loyersEngages = parseFloat(engRes.rows.at(0).total_loyers) || 0;

        if (sourceType === 'OFFICIEL') {
            const jours = Math.max(1, Math.min(maxJours, parseInt(dureeJours) || 1));
            const catRes = await client.query('SELECT * FROM equipment_catalog WHERE id = $1 AND actif = TRUE', [catalogId]);
            if (catRes.rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(404).json({ error: 'Modèle introuvable.' });
            }
            const item = catRes.rows.at(0);
            const multNiv = await getMultNiveau(client, userId, cfg);
            const coeff = parseFloat(cfg.coeffLoyerJeu) || 0.08;
            const loyerJour = Math.round(parseFloat(item.prix_neuf) * multNiv * coeff);

            if (argent < (loyersEngages + loyerJour)) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Trésorerie insuffisante pour couvrir vos loyers quotidiens (${(loyersEngages + loyerJour).toLocaleString()} €/j requis).` });
            }

            const nivLocOffRes = await client.query('SELECT COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1', [userId]);
            const nivLocOff = Math.max(1, parseInt(nivLocOffRes.rows.at(0)?.niveau, 10) || 1);
            const multEngCfgLoc = Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 1.25);
            const coeffTonnageLoc = 1 + (nivLocOff - 1) * (multEngCfgLoc - 1);

            const prodTonnesLoc = +(parseFloat(item.prod_tonnes || 0) * coeffTonnageLoc).toFixed(1);
            const vMin = Math.max(1, Math.round((parseFloat(item.vitesse_min_th) || 30) * coeffTonnageLoc));
            const vMax = Math.max(2, Math.round((parseFloat(item.vitesse_max_th) || 60) * coeffTonnageLoc));
            const vDefaut = Math.round((vMin + vMax) / 2);

            const msgLocOff = `🤝 Location officielle validée : ${item.nom} (${loyerJour.toLocaleString()} €/j pendant ${jours}j).`;
            await client.query(
                `INSERT INTO active_rentals (source_type, catalog_id, renter_id, nom, categorie, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, loyer_jour, jours_restants, parcelle_index, statut)
                 VALUES ('OFFICIEL', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, -1, 'EN_COURS')`,
                [item.id, userId, item.nom, item.categorie, prodTonnesLoc, vMin, vMax, vDefaut, item.carburant_jour, item.usure_jour, loyerJour, jours]
            );

            await logEquipement(client, userId, msgLocOff);

            await client.query('COMMIT');
            return res.json({ success: true, message: msgLocOff });
        }

        const rentRes = await client.query(
            `SELECT * FROM active_rentals WHERE id = $1 AND statut = 'DISPONIBLE' FOR UPDATE`,
            [rentalId]
        );
        if (rentRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Cette offre de location n’est plus disponible.' });
        }
        const offre = rentRes.rows.at(0);
        if (offre.owner_id === userId) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Vous ne pouvez pas louer votre propre engin.' });
        }
        const nivLocRes = await client.query('SELECT COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1', [userId]);
        const nivPropRes = await client.query('SELECT COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1', [offre.owner_id]);
        const nivLoc = nivLocRes.rows.length > 0 ? (parseInt(nivLocRes.rows.at(0).niveau) || 1) : 1;
        const nivProp = nivPropRes.rows.length > 0 ? (parseInt(nivPropRes.rows.at(0).niveau) || 1) : 1;
        const ecartMaxLoc = parseInt(cfg.ecartMaxNiveauOccasion) || 3;
        if (Math.abs(nivLoc - nivProp) > ecartMaxLoc) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Écart de niveau trop important pour louer cet engin (Niv. ${nivProp} vs votre Niv. ${nivLoc}, max ${ecartMaxLoc} niveaux d'écart).` });
        }
        if (argent < (loyersEngages + parseFloat(offre.loyer_jour))) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante pour couvrir vos loyers quotidiens (${Math.round(loyersEngages + parseFloat(offre.loyer_jour)).toLocaleString()} €/j requis).` });
        }


        const msgLocPdg = `🤝 Contrat signé : ${offre.nom} loué pour ${offre.jours_restants}j (${offre.loyer_jour} €/j) !`;
        await client.query(`UPDATE active_rentals SET renter_id = $1, parcelle_index = -1, statut = 'EN_COURS' WHERE id = $2`, [userId, rentalId]);
        await client.query(`UPDATE player_fleet SET statut = 'LOUE' WHERE id = $1`, [offre.fleet_id]);
        await logEquipement(client, userId, msgLocPdg);
        await logEquipement(client, offre.owner_id, `💰 Votre engin ${offre.nom} a été loué (${offre.loyer_jour} €/j pendant ${offre.jours_restants}j).`);

        await client.query('COMMIT');
        res.json({ success: true, message: msgLocPdg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur rent :', err);
        res.status(500).json({ error: 'Erreur lors de la location' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 6B. LOCATION : RÉSILIER UN CONTRAT DE LOCATION EN COURS
// =========================================================================
router.post('/cancel-rental', requireAuth, async (req, res) => {
    const { rentalId } = req.body;
    const userId = req.session.userId;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const rentRes = await client.query(
            `SELECT * FROM active_rentals WHERE id = $1 AND renter_id = $2 AND statut = 'EN_COURS' FOR UPDATE`,
            [rentalId, userId]
        );
        if (rentRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Contrat de location introuvable ou déjà terminé.' });
        }

        const contrat = rentRes.rows.at(0);
        const prevIdx = parseInt(contrat.parcelle_index, 10);
        const estForeuse = (contrat.categorie || '').toLowerCase().includes('forag');

        await client.query(
            `UPDATE active_rentals SET statut = 'TERMINE', parcelle_index = -1 WHERE id = $1`,
            [rentalId]
        );

        if (contrat.source_type === 'PDG' && contrat.fleet_id) {
            await client.query(
                `UPDATE player_fleet SET statut = 'ACTIF', parcelle_index = -1 WHERE id = $1`,
                [contrat.fleet_id]
            );
            await logEquipement(client, contrat.owner_id, `↩️ Contrat résilié par le locataire : ${contrat.nom} restitué dans votre dépôt.`);
        }

        const msg = `↩️ Contrat de location résilié : ${contrat.nom} (${Math.round(contrat.loyer_jour).toLocaleString()} €/j stoppés).`;
        await logEquipement(client, userId, msg);

        await client.query('COMMIT');
        if (estForeuse && !isNaN(prevIdx) && prevIdx >= 0) {
            await recalculerCarottageSecteur(userId, prevIdx);
        }
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur cancel-rental :', err);
        res.status(500).json({ error: 'Erreur lors de la résiliation du contrat' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 7. ATELIER : RÉVISER UN ENGIN PRÉCIS DE SA FLOTTE (PRIX PROPORTIONNEL À L'USURE)
// =========================================================================
router.post('/repair', requireAuth, async (req, res) => {
    const { fleetId } = req.body;
    const userId = req.session.userId;
    const cfg = getGameConfig();
    const tauxRev = parseFloat(cfg.tauxRevisionUsurePct) || 0.35;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const multNiv = await getMultNiveau(client, userId, cfg);
        const mineRes = await client.query('SELECT argent FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const fleetRes = await client.query(`
            SELECT f.*, COALESCE(c.prix_neuf, 5000) AS prix_neuf
            FROM player_fleet f
            LEFT JOIN equipment_catalog c ON c.id = f.catalog_id
            WHERE f.id = $1 AND f.owner_id = $2
            FOR UPDATE OF f
        `, [fleetId, userId]);

        if (fleetRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Engin introuvable.' });
        }

        const engin = fleetRes.rows.at(0);
        if (engin.statut !== 'ACTIF') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cet engin n’est pas disponible pour une révision préventive.' });
        }
        const errForageRev = await verifierForeuseDisponiblePourRetrait(client, userId, engin);
        if (errForageRev) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: errForageRev });
        }

        const usure = parseFloat(engin.usure_actuelle) || 0;
        if (usure <= 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cet engin est déjà à 0 % d’usure.' });
        }

        const prixNeufNiv = parseFloat(engin.prix_neuf) * multNiv;
        const coutRev = Math.max(Math.round(50 * multNiv), Math.round(prixNeufNiv * tauxRev * (usure / 100)));
        const argent = parseFloat(mineRes.rows.at(0).argent) || 0;

        if (argent < coutRev) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante pour cette révision (${coutRev.toLocaleString()} € requis).` });
        }

        const msgRev = `🔧 Révision préventive effectuée sur ${engin.nom} : usure remise à 0 % (-${coutRev.toLocaleString()} €).`;
        await client.query('UPDATE mines SET argent = argent - $1 WHERE user_id = $2', [coutRev, userId]);
        await client.query('UPDATE player_fleet SET usure_actuelle = 0 WHERE id = $1', [fleetId]);
        await logEquipement(client, userId, msgRev);

        await client.query('COMMIT');
        res.json({ success: true, message: msgRev });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur /repair :', err);
        res.status(500).json({ error: 'Erreur révision engin' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 8. CONCESSIONNAIRES : ACHETER UNE PIÈCE PAR FAMILLE & GABARIT
// =========================================================================
router.post('/buy-parts', requireAuth, async (req, res) => {
    const { categorie, gabarit } = req.body;
    const quantite = Math.max(1, Math.min(20, parseInt(req.body.quantite) || 1));
    const userId = req.session.userId;
    const cfg = getGameConfig();

    const famNorm = FAMILLES_MATERIEL.find(f => f.toLowerCase() === (categorie || '').toLowerCase());
    const gabNorm = ['Petit', 'Moyen', 'Géant'].find(g => g.toLowerCase() === (gabarit || '').toLowerCase());
    if (!famNorm || !gabNorm) return res.status(400).json({ error: 'Concessionnaire ou gabarit invalide.' });

    const prixUnitaire = calculerPrixPiece(cfg, famNorm, gabNorm);
    const total = prixUnitaire * quantite;
    const stockKey = `${famNorm}:${gabNorm}`;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query('SELECT argent, pieces_stock FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        if (parseFloat(mineRes.rows.at(0).argent) < total) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Trésorerie insuffisante chez le concessionnaire.' });
        }

        const stock = mineRes.rows.at(0).pieces_stock || {};
        stock[stockKey] = (parseInt(stock[stockKey]) || 0) + quantite;

        const msgParts = `🏢 Concessionnaire ${famNorm} (${gabNorm}) : +${quantite} pièce(s) achetée(s) (-${total.toLocaleString()} €).`;
        await client.query(
            'UPDATE mines SET argent = argent - $1, pieces_stock = $2 WHERE user_id = $3',
            [total, JSON.stringify(stock), userId]
        );
        await logEquipement(client, userId, msgParts);
        await client.query('COMMIT');
        res.json({ success: true, message: msgParts });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur achat concessionnaire' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 9. DÉPANNAGE : RÉPARER UN ENGIN EN PANNE AVEC PIÈCE + MÉCANICIEN + GRUE + DÉLAI
// =========================================================================
router.post('/fix-breakdown', requireAuth, async (req, res) => {
    const { fleetId } = req.body;
    const userId = req.session.userId;
    const cfg = getGameConfig();

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query('SELECT pieces_stock, mecaniciens, conducteurs FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const fleetRes = await client.query('SELECT * FROM player_fleet WHERE id = $1 AND owner_id = $2 FOR UPDATE', [fleetId, userId]);

        if (fleetRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Engin introuvable.' });
        }

        const engin = fleetRes.rows.at(0);
        if (engin.statut !== 'EN_PANNE') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cet engin n’est pas en panne.' });
        }

        const totalMeca = parseInt(mineRes.rows.at(0).mecaniciens) || 0;
        if (totalMeca <= 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Aucun mécanicien employé ! Recrutez au moins 1 mécanicien dans RH & Direction.' });
        }

        const enCoursRes = await client.query(
            `SELECT id, reparation_grue_id FROM player_fleet WHERE owner_id = $1 AND statut = 'EN_REPARATION' AND reparation_fin_at > NOW()`,
            [userId]
        );
        const mecaOccupes = enCoursRes.rows.length;
        if (mecaOccupes >= totalMeca) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Tous vos mécaniciens sont occupés en atelier (${mecaOccupes}/${totalMeca}). Attendez la fin d'une réparation ou recrutez un mécanicien.` });
        }

        const catLower = (engin.categorie || '').toLowerCase();
        const isEnginGrue = catLower.includes('levag') || catLower.includes('grue');
        let grueAssigneeId = null;

        if (!isEnginGrue) {
            const nivRequis = niveauGabarit(engin.gabarit);
            const gruesOccupIds = new Set(
                enCoursRes.rows.map(r => parseInt(r.reparation_grue_id)).filter(id => !isNaN(id) && id > 0)
            );

            const gruesDispoRes = await client.query(
                `SELECT id, gabarit FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND LOWER(categorie) LIKE '%levag%' ORDER BY id ASC`,
                [userId]
            );
            const grueLibre = gruesDispoRes.rows.find(g => niveauGabarit(g.gabarit) >= nivRequis && !gruesOccupIds.has(parseInt(g.id)));

            if (!grueLibre) {
                await client.query('ROLLBACK');
                return res.status(400).json({
                    error: `Aucune Grue Niveau ${nivRequis}+ libre disponible pour dépanner un engin de gabarit ${engin.gabarit || 'Moyen'} (${gruesOccupIds.size} grue(s) déjà mobilisée(s) en atelier).`
                });
            }

            const totalCond = parseInt(mineRes.rows.at(0).conducteurs) || 0;
            const condParEngin = parseInt(cfg.conducteursRequisParEngin) || 2;
            const nbGruesTotalAtelier = gruesOccupIds.size + 1;
            if (totalCond < nbGruesTotalAtelier * condParEngin) {
                await client.query('ROLLBACK');
                return res.status(400).json({
                    error: `Conducteurs insuffisants pour piloter les grues en atelier (${nbGruesTotalAtelier * condParEngin} conducteurs requis pour ${nbGruesTotalAtelier} grue(s) mobilisée(s), vous en avez ${totalCond}).`
                });
            }

            grueAssigneeId = parseInt(grueLibre.id);
        }

        const famNorm = FAMILLES_MATERIEL.find(f => (engin.categorie || '').toLowerCase().includes(f.toLowerCase())) || 'Excavation';
        const gabNorm = engin.gabarit || 'Moyen';
        const stockKey = `${famNorm}:${gabNorm}`;
        const piecesRequises = parseInt(engin.pieces_panne) || 1;

        const stock = mineRes.rows.at(0).pieces_stock || {};
        const dispo = parseInt(stock[stockKey]) || 0;

        if (dispo < piecesRequises) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Pièce manquante : il faut ${piecesRequises} pièce(s) [${famNorm} — ${gabNorm}] (en stock : ${dispo}).` });
        }

        const gabLower = gabNorm.toLowerCase();
        let dureeH = parseFloat(cfg.dureeReparationMoyenH) || 2;
        if (gabLower === 'petit') dureeH = parseFloat(cfg.dureeReparationPetitH) || 1;
        else if (gabLower.includes('g')) dureeH = parseFloat(cfg.dureeReparationGeantH) || 4;

        const finAt = new Date(Date.now() + dureeH * 3600 * 1000);
        stock[stockKey] = dispo - piecesRequises;

        const msgGrue = grueAssigneeId ? ' + 1 grue avec équipage' : '';
        const msgFix = `🔧 Réparation lancée sur ${engin.nom} — évacué vers l'atelier (${piecesRequises} pièce(s) ${famNorm} ${gabNorm}, 1 mécanicien${msgGrue} mobilisé pendant ${dureeH}h).`;
        await client.query('UPDATE mines SET pieces_stock = $1 WHERE user_id = $2', [JSON.stringify(stock), userId]);
        await client.query(
            `UPDATE player_fleet SET statut = 'EN_REPARATION', parcelle_index = -1, reparation_fin_at = $1, reparation_grue_id = $2 WHERE id = $3`,
            [finAt, grueAssigneeId, fleetId]
        );
        await logEquipement(client, userId, msgFix);

        await client.query('COMMIT');
        res.json({ success: true, message: msgFix });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur /fix-breakdown :', err);
        res.status(500).json({ error: 'Erreur réparation panne' });
    } finally {
        client.release();
    }
});


// =========================================================================
// 10. VARIATEUR DE VITESSE : RÉGLER LE DÉBIT EN TONNES/HEURE (T/H)
// =========================================================================
router.post('/set-speed', requireAuth, async (req, res) => {
    const { targetType, targetId, vitesseTh } = req.body;
    const userId = req.session.userId;
    const val = parseFloat(vitesseTh);
    if (isNaN(val)) return res.status(400).json({ error: 'Vitesse invalide.' });

    try {
        const table = targetType === 'RENTAL' ? 'active_rentals' : 'player_fleet';
        const ownerCol = targetType === 'RENTAL' ? 'renter_id' : 'owner_id';

        const checkRes = await pool.query(`SELECT id, nom, vitesse_min_th, vitesse_max_th FROM ${table} WHERE id = $1 AND ${ownerCol} = $2`, [targetId, userId]);
        if (checkRes.rows.length === 0) return res.status(404).json({ error: 'Engin introuvable.' });

        const item = checkRes.rows.at(0);
        const vMin = parseFloat(item.vitesse_min_th) || 30;
        const vMax = parseFloat(item.vitesse_max_th) || 60;
        const vClamped = Math.max(vMin, Math.min(vMax, Math.round(val)));

        await pool.query(`UPDATE ${table} SET vitesse_reglee_th = $1 WHERE id = $2`, [vClamped, targetId]);
        res.json({ success: true, message: `⚙️ Régime de ${item.nom} réglé à ${vClamped} t/h (${Math.round((vClamped / vMax) * 100)}% de charge).` });
    } catch (err) {
        console.error('Erreur /set-speed :', err);
        res.status(500).json({ error: 'Erreur réglage vitesse' });
    }
});

// =========================================================================
// 10B. VARIATEUR GLOBAL VIP : RÉGLER OU SYNCHRONISER TOUTE LA CHAÎNE D'UN SECTEUR
// =========================================================================
function detecterEtapeCategorie(categorie) {
    const cat = (categorie || '').toLowerCase();
    if (cat.includes('forag') || cat.includes('levag') || cat.includes('grue')) return null;
    if (cat.includes('décap') || cat.includes('decap')) return 'Decapage';
    if (cat.includes('transport')) return 'Transport';
    if (cat.includes('charg')) return 'Chargement';
    if (cat.includes('trém') || cat.includes('trem')) return 'Tremie';
    if (cat.includes('convoy')) return 'Convoyeur';
    if (cat.includes('traitement')) return 'Traitement';
    if (cat.includes('lavage')) return 'Lavage';
    return 'Excavation';
}

router.post('/set-sector-speed', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const pIdx = parseInt(req.body.parcelleIndex, 10);
    const mode = ['SYNC', 'BALANCE_SURPLUS'].includes(req.body.mode) ? req.body.mode : 'PCT';
    const pct = Math.max(10, Math.min(100, parseFloat(req.body.pct) || 100));

    if (isNaN(pIdx) || pIdx < 0 || pIdx > 20) {
        return res.status(400).json({ error: 'Secteur invalide.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query('SELECT vip_until, parcelles FROM mines WHERE user_id = $1', [userId]);
        const mine = mineRes.rows.at(0);
        const estVip = Boolean(mine && mine.vip_until && new Date(mine.vip_until).getTime() > Date.now());
        if (!estVip) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: '👑 Fonctionnalité réservée aux membres ayant un Pass VIP actif !' });
        }

        const fleetRes = await client.query(
            `SELECT id, nom, categorie, vitesse_min_th, vitesse_max_th, usure_actuelle FROM player_fleet WHERE owner_id = $1 AND parcelle_index = $2 AND statut = 'ACTIF' FOR UPDATE`,
            [userId, pIdx]
        );
        const rentRes = await client.query(
            `SELECT id, nom, categorie, vitesse_min_th, vitesse_max_th, 0 AS usure_actuelle FROM active_rentals WHERE renter_id = $1 AND parcelle_index = $2 AND statut = 'EN_COURS' FOR UPDATE`,
            [userId, pIdx]
        );

        const engins = [
            ...fleetRes.rows.map(f => ({ ...f, table: 'player_fleet' })),
            ...rentRes.rows.map(r => ({ ...r, table: 'active_rentals' }))
        ].filter(e => detecterEtapeCategorie(e.categorie) !== null);

        if (engins.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Aucun engin de production affecté à ce secteur.' });
        }

        let debitCibleParEtape = null;
        if (mode === 'SYNC' || mode === 'BALANCE_SURPLUS') {
            const maxParEtape = {};
            for (const e of engins) {
                const et = detecterEtapeCategorie(e.categorie);
                const vMax = parseFloat(e.vitesse_max_th) || 5;
                maxParEtape[et] = (maxParEtape[et] || 0) + vMax;
            }
            const valeurs = Object.values(maxParEtape);
            debitCibleParEtape = valeurs.length > 0 ? Math.min(...valeurs) : 0;
        }

        const parEtape = {};
        for (const e of engins) {
            const et = detecterEtapeCategorie(e.categorie);
            if (!parEtape[et]) parEtape[et] = [];
            parEtape[et].push(e);
        }

        let nbRenvoyesDepot = 0;
        if (mode === 'BALANCE_SURPLUS') {
            for (const et of Object.keys(parEtape)) {
                parEtape[et].sort((a, b) => (parseFloat(b.usure_actuelle) || 0) - (parseFloat(a.usure_actuelle) || 0));
                let sommeMax = parEtape[et].reduce((acc, item) => acc + (parseFloat(item.vitesse_max_th) || 60), 0);
                while (parEtape[et].length > 1) {
                    const candidat = parEtape[et].at(0);
                    const capCand = parseFloat(candidat.vitesse_max_th) || 60;
                    if ((sommeMax - capCand) >= debitCibleParEtape) {
                        parEtape[et].shift();
                        sommeMax -= capCand;
                        nbRenvoyesDepot += 1;
                        await client.query(`UPDATE ${candidat.table} SET parcelle_index = -1 WHERE id = $1`, [candidat.id]);
                    } else {
                        break;
                    }
                }
            }
        }

        let nbRestants = 0;
        for (const et of Object.keys(parEtape)) {
            const groupe = parEtape[et];
            nbRestants += groupe.length;

            if (mode === 'SYNC' || mode === 'BALANCE_SURPLUS') {
                let resteCible = debitCibleParEtape;
                const vitesses = groupe.map(item => {
                    const vMin = parseFloat(item.vitesse_min_th) || 2;
                    resteCible -= vMin;
                    return vMin;
                });
                if (resteCible > 0) {
                    const margeTotale = groupe.reduce((acc, item) => {
                        const vMin = parseFloat(item.vitesse_min_th) || 2;
                        const vMax = parseFloat(item.vitesse_max_th) || 5;
                        return acc + Math.max(0, vMax - vMin);
                    }, 0);
                    if (margeTotale > 0) {
                        for (let i = 0; i < groupe.length; i++) {
                            const vMin = parseFloat(groupe.at(i).vitesse_min_th) || 2;
                            const vMax = parseFloat(groupe.at(i).vitesse_max_th) || 5;
                            const part = Math.round((resteCible * Math.max(0, vMax - vMin)) / margeTotale);
                            vitesses[i] = Math.min(vMax, vMin + part);
                        }
                    }
                }
                let diff = Math.round(debitCibleParEtape - vitesses.reduce((a, b) => a + b, 0));
                for (let i = 0; i < groupe.length && diff !== 0; i++) {
                    const vMin = parseFloat(groupe.at(i).vitesse_min_th) || 2;
                    const vMax = parseFloat(groupe.at(i).vitesse_max_th) || 5;
                    if (diff > 0 && vitesses.at(i) < vMax) {
                        const ajout = Math.min(diff, vMax - vitesses.at(i));
                        vitesses[i] += ajout;
                        diff -= ajout;
                    } else if (diff < 0 && vitesses.at(i) > vMin) {
                        const retrait = Math.min(-diff, vitesses.at(i) - vMin);
                        vitesses[i] -= retrait;
                        diff += retrait;
                    }
                }
                for (let i = 0; i < groupe.length; i++) {
                    await client.query(`UPDATE ${groupe.at(i).table} SET vitesse_reglee_th = $1 WHERE id = $2`, [vitesses.at(i), groupe.at(i).id]);
                }
            } else {
                const ratioGroupe = pct / 100;
                for (const item of groupe) {
                    const vMin = parseFloat(item.vitesse_min_th) || 2;
                    const vMax = parseFloat(item.vitesse_max_th) || 5;
                    const vCible = Math.round(vMin + (vMax - vMin) * ratioGroupe);
                    const vClamped = Math.max(vMin, Math.min(vMax, vCible));
                    await client.query(`UPDATE ${item.table} SET vitesse_reglee_th = $1 WHERE id = $2`, [vClamped, item.id]);
                }
            }
        }

        await client.query('COMMIT');
        const nomSecteur = mine.parcelles?.at(pIdx)?.nom || `Secteur ${String.fromCharCode(65 + pIdx)}`;
        const resume = mode === 'BALANCE_SURPLUS'
            ? (nbRenvoyesDepot > 0
                ? `⚖️ Surplus équilibré sur ${nomSecteur} : ${nbRenvoyesDepot} engin(s) excédentaire(s) renvoyé(s) au dépôt et ${nbRestants} engin(s) aligné(s) sur ${Math.round(debitCibleParEtape)} t/h !`
                : `⚖️ Aucun engin en surplus sur ${nomSecteur} — ${nbRestants} engin(s) synchronisé(s) à ${Math.round(debitCibleParEtape)} t/h !`)
            : mode === 'SYNC'
            ? `⚖️ Auto-Synchro VIP appliquée sur ${nomSecteur} (${nbRestants} engin(s) alignés sur ~${Math.round(debitCibleParEtape)} t/h) !`
            : `👑 Variateur VIP : ${nbRestants} engin(s) de ${nomSecteur} réglés à ${Math.round(pct)}% de régime !`;
        res.json({ success: true, message: resume });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur /set-sector-speed :', err);
        res.status(500).json({ error: 'Erreur variateur global VIP' });
    } finally {
        client.release();
    }
});

// =========================================================================
// 11. CHANTIERS : AFFECTER UN ENGIN À UN SECTEUR SONDÉ (A À L)
// =========================================================================
async function recalculerCarottageSecteur(userId, pIdx) {
    if (isNaN(pIdx) || pIdx < 0 || pIdx > 11) return;
    const cfg = getGameConfig();
    const mineRes = await pool.query('SELECT parcelles, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1', [userId]);
    const mine = mineRes.rows.at(0);
    if (!mine || !Array.isArray(mine.parcelles)) return;

    const p = mine.parcelles.at(pIdx);
    if (!p || p.estSondee || !p.enCoursForage || !p.forageFinAt || Date.now() >= Number(p.forageFinAt)) return;

    const niv = Math.min(10, Math.max(1, parseInt(mine.niveau, 10) || 1));
    const palier = (niv - 1) * (parseFloat(cfg.profondeurParNiveauMetres) || 100);
    const maxP = (parseFloat(cfg.profondeurMaxForagePetit) || 20) + palier;
    const maxM = (parseFloat(cfg.profondeurMaxForageMoyen) || 40) + palier;
    const maxG = Math.min(1000, (parseFloat(cfg.profondeurMaxForageGeant) || 60) + palier);
    const prof = parseInt(p.profondeurMetres, 10) || 20;

    const foreusesRes = await pool.query(
        `SELECT nom, gabarit, COALESCE(vitesse_reglee_th, vitesse_max_th, 1) AS vit, COALESCE(vitesse_max_th, 1) AS vmax
         FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND parcelle_index = $2 AND LOWER(categorie) LIKE '%forag%'
         UNION ALL
         SELECT r.nom, c.gabarit, COALESCE(r.vitesse_reglee_th, r.vitesse_max_th, 1) AS vit, COALESCE(r.vitesse_max_th, 1) AS vmax
         FROM active_rentals r LEFT JOIN equipment_catalog c ON c.id = r.catalog_id
         WHERE r.renter_id = $1 AND r.statut = 'EN_COURS' AND r.parcelle_index = $2 AND LOWER(r.categorie) LIKE '%forag%'`,
        [userId, pIdx]
    );

    const compatibles = foreusesRes.rows.filter(f => {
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

    const nivReqRecalc = prof <= maxP ? 1 : (prof <= maxM ? 2 : 3);
    const puissAvant = Math.max(0.5, parseFloat(p.foragePuissance) || parseInt(p.forageNbForeuses, 10) || 1);
    const nbApres = compatibles.length;
    if (nbApres === 0) {
        // Plus aucune foreuse compatible sur le secteur : le carottage est annulé / mis en pause
        mine.parcelles[pIdx] = { ...p, enCoursForage: false, forageFinAt: null, forageTotalMs: null, forageNbForeuses: 0, foragePuissance: 0 };
        await pool.query('UPDATE mines SET parcelles = $1 WHERE user_id = $2', [JSON.stringify(mine.parcelles), userId]);
        return;
    }

    const puissApres = compatibles.reduce((acc, f) => {
        let g = (f.gabarit || '').toLowerCase();
        if (!g) {
            const nomL = (f.nom || '').toLowerCase();
            if (nomL.includes('60m') || nomL.includes('géant') || nomL.includes('geant')) g = 'géant';
            else if (nomL.includes('40m') || nomL.includes('moyen') || nomL.includes('hydraulique')) g = 'moyen';
            else g = 'petit';
        }
        const nivGab = g.includes('g') ? 3 : (g === 'moyen' ? 2 : 1);
        const multGab = 1 + Math.max(0, nivGab - nivReqRecalc) * 0.5;
        const ratioVit = Math.max(0.2, (parseFloat(f.vit) || 1) / Math.max(1, parseFloat(f.vmax) || 1));
        return acc + ratioVit * multGab;
    }, 0) || nbApres;

    const restantActuelMs = Math.max(60000, Number(p.forageFinAt) - Date.now());
    const nouveauRestantMs = Math.max(60000, Math.round((restantActuelMs * puissAvant) / puissApres));
    const ancienTotalMs = Math.max(restantActuelMs, Number(p.forageTotalMs) || restantActuelMs);
    const dejaFaitMs = Math.max(0, ancienTotalMs - restantActuelMs);

    mine.parcelles[pIdx] = {
        ...p,
        forageNbForeuses: nbApres,
        foragePuissance: +puissApres.toFixed(2),
        forageTotalMs: dejaFaitMs + nouveauRestantMs,
        forageFinAt: Date.now() + nouveauRestantMs
    };
    await pool.query('UPDATE mines SET parcelles = $1 WHERE user_id = $2', [JSON.stringify(mine.parcelles), userId]);
}

router.post('/assign-sector', requireAuth, async (req, res) => {
    const { targetType, targetId, parcelleIndex } = req.body;
    const userId = req.session.userId;
    const pIdx = parseInt(parcelleIndex);
    if (isNaN(pIdx) || pIdx < -1 || pIdx > 20) return res.status(400).json({ error: 'Secteur invalide.' });

    try {
        const table = targetType === 'RENTAL' ? 'active_rentals' : 'player_fleet';
        const ownerCol = targetType === 'RENTAL' ? 'renter_id' : 'owner_id';

        const prevRes = await pool.query(`SELECT parcelle_index, categorie, statut FROM ${table} WHERE id = $1 AND ${ownerCol} = $2`, [targetId, userId]);
        if (prevRes.rows.length === 0) return res.status(404).json({ error: 'Engin introuvable.' });
        const statutActuel = prevRes.rows.at(0).statut;
        const statutAttendu = targetType === 'RENTAL' ? 'EN_COURS' : 'ACTIF';
        if (statutActuel !== statutAttendu) {
            return res.status(400).json({ error: `Action impossible : cet engin est actuellement "${statutActuel}".` });
        }
        const prevIdx = parseInt(prevRes.rows.at(0).parcelle_index, 10);
        const estForeuse = (prevRes.rows.at(0)?.categorie || '').toLowerCase().includes('forag');

        if (pIdx === -1) {
            await pool.query(`UPDATE ${table} SET parcelle_index = -1 WHERE id = $1 AND ${ownerCol} = $2`, [targetId, userId]);
            if (estForeuse && prevIdx >= 0) await recalculerCarottageSecteur(userId, prevIdx);
            return res.json({ success: true, message: `🅿️ Engin désaffecté et rapatrié au dépôt (à l'arrêt).` });
        }

        const mineRes = await pool.query('SELECT parcelles, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1', [userId]);
        const parcelles = mineRes.rows.at(0)?.parcelles || [];
        const pCible = parcelles.at(pIdx);
        const nomSecteur = pCible?.nom || `Secteur ${String.fromCharCode(65 + pIdx)}`;

        if (pCible && pCible.enAttenteNouveauFilon && pCible.nouveauFilonAt && Date.now() < Number(pCible.nouveauFilonAt)) {
            return res.status(400).json({ error: `⏳ ${nomSecteur} est gelé en attente d'un nouveau filon : impossible d'y affecter du matériel.` });
        }

        if (estForeuse && pCible) {
            const cfg = getGameConfig();
            const niv = Math.min(10, Math.max(1, parseInt(mineRes.rows.at(0)?.niveau, 10) || 1));
            const palier = (niv - 1) * (parseFloat(cfg.profondeurParNiveauMetres) || 100);
            const maxP = (parseFloat(cfg.profondeurMaxForagePetit) || 20) + palier;
            const maxM = (parseFloat(cfg.profondeurMaxForageMoyen) || 40) + palier;
            const maxG = Math.min(1000, (parseFloat(cfg.profondeurMaxForageGeant) || 60) + palier);
            const prof = parseInt(pCible.profondeurMetres, 10) || 20;

            const engInfoRes = targetType === 'RENTAL'
                ? await pool.query('SELECT r.nom, c.gabarit FROM active_rentals r LEFT JOIN equipment_catalog c ON c.id = r.catalog_id WHERE r.id = $1', [targetId])
                : await pool.query('SELECT nom, gabarit FROM player_fleet WHERE id = $1', [targetId]);
            const engInfo = engInfoRes.rows.at(0) || {};
            let g = (engInfo.gabarit || '').toLowerCase();
            if (!g) {
                const nomL = (engInfo.nom || '').toLowerCase();
                if (nomL.includes('60m') || nomL.includes('géant') || nomL.includes('geant')) g = 'géant';
                else if (nomL.includes('40m') || nomL.includes('moyen') || nomL.includes('hydraulique')) g = 'moyen';
                else g = 'petit';
            }
            const capMax = g.includes('g') ? maxG : (g === 'moyen' ? maxM : maxP);
            if (capMax < prof) {
                const gabRequis = prof <= maxP ? `Petit (≤ ${maxP} m)` : prof <= maxM ? `Moyen (≤ ${maxM} m)` : `Géant (≤ ${maxG} m)`;
                return res.status(400).json({
                    error: `⛔ Foreuse incompatible : ${engInfo.nom || 'cette foreuse'} (max ${capMax} m) ne peut pas forer ${nomSecteur} (${prof} m). Gabarit requis : ${gabRequis}.`
                });
            }
        }

        await pool.query(`UPDATE ${table} SET parcelle_index = $1 WHERE id = $2 AND ${ownerCol} = $3`, [pIdx, targetId, userId]);
        if (estForeuse) {
            if (prevIdx >= 0 && prevIdx !== pIdx) await recalculerCarottageSecteur(userId, prevIdx);
            await recalculerCarottageSecteur(userId, pIdx);
        }
        res.json({ success: true, message: `🗺️ Engin affecté au chantier ${nomSecteur} !` });
    } catch (err) {
        console.error('Erreur /assign-sector :', err);
        res.status(500).json({ error: 'Erreur affectation secteur' });
    }
});

module.exports = router;

