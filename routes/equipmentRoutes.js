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

const FAMILLES_MATERIEL = ['Forage', 'Levage', 'Décapage', 'Niveleuse', 'Compacteur', 'Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage'];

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
    else if (cat.includes('niveleus')) base = parseFloat(cfg.prixPieceNiveleuse) || 620;
    else if (cat.includes('compact')) base = parseFloat(cfg.prixPieceCompacteur) || 580;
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
            `UPDATE player_fleet SET statut = 'ACTIF', usure_actuelle = 0, panne_gravite = 0, panne_motif = '', reparation_fin_at = NULL, reparation_grue_id = NULL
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
            SELECT r.*, u.username AS owner_name,
                   COALESCE(f.gabarit, c.gabarit, 'Moyen') AS gabarit,
                   COALESCE(f.type_minerai, c.type_minerai, 'ALLUVIONNAIRE') AS type_minerai
            FROM active_rentals r
            LEFT JOIN users u ON u.id = r.owner_id
            LEFT JOIN player_fleet f ON f.id = r.fleet_id
            LEFT JOIN equipment_catalog c ON c.id = r.catalog_id
            WHERE r.renter_id = $1 AND r.statut = 'EN_COURS'
            ORDER BY r.id ASC
        `, [userId]);

        const mineInfoRes = await pool.query('SELECT pieces_stock, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1', [userId]);
        const piecesStock = mineInfoRes.rows.at(0)?.pieces_stock || {};
        const nivActuel = Math.max(1, parseInt(mineInfoRes.rows.at(0)?.niveau, 10) || 1);
        const multEngCfg = Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 2.0);
        const coeffTonnageNiv = Math.pow(multEngCfg, nivActuel - 1);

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
        const multEngCfg = Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 2.0);
        const coeffTonnageAchat = Math.pow(multEngCfg, nivAchat - 1);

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
        const vDefaut = vMin;

        for (let i = 0; i < qte; i++) {
            await client.query(
                `INSERT INTO player_fleet (owner_id, catalog_id, nom, categorie, gabarit, type_minerai, prod_tonnes, vitesse_min_th, vitesse_max_th, vitesse_reglee_th, carburant_jour, usure_jour, pieces_panne, usure_actuelle, parcelle_index, statut)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 0, -1, 'ACTIF')`,
                [userId, item.id, item.nom, item.categorie, item.gabarit || 'Moyen', item.type_minerai || 'ALLUVIONNAIRE', prodTonnesNiv, vMin, vMax, vDefaut, item.carburant_jour, item.usure_jour, item.pieces_panne || 1]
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
        if (engin.lot_id) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `📦 Cet engin fait partie du lot "${engin.lot_nom || engin.lot_id}". Retirez-le du lot ou dissolvez le lot avant de le vendre.` });
        }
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
        if (engin.lot_id) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `📦 Cet engin fait partie du lot "${engin.lot_nom || engin.lot_id}". Retirez-le du lot ou dissolvez le lot avant de le louer.` });
        }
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
            const multEngCfgLoc = Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 2.0);
            const coeffTonnageLoc = Math.pow(multEngCfgLoc, nivLocOff - 1);

            const prodTonnesLoc = +(parseFloat(item.prod_tonnes || 0) * coeffTonnageLoc).toFixed(1);
            const vMin = Math.max(1, Math.round((parseFloat(item.vitesse_min_th) || 30) * coeffTonnageLoc));
            const vMax = Math.max(2, Math.round((parseFloat(item.vitesse_max_th) || 60) * coeffTonnageLoc));
            const vDefaut = vMin;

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
                `SELECT id, gabarit FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND LOWER(categorie) LIKE '%levag%'
                 UNION ALL
                 SELECT -r.id AS id, COALESCE(f.gabarit, c.gabarit, 'Moyen') AS gabarit
                 FROM active_rentals r
                 LEFT JOIN player_fleet f ON f.id = r.fleet_id
                 LEFT JOIN equipment_catalog c ON c.id = r.catalog_id
                 WHERE r.renter_id = $1 AND r.statut = 'EN_COURS' AND LOWER(r.categorie) LIKE '%levag%'
                 ORDER BY id ASC`,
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

        const sansAccent = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        const famNorm = FAMILLES_MATERIEL.find(f => sansAccent(engin.categorie).includes(sansAccent(f))) || 'Excavation';
        const gabRaw = sansAccent(engin.gabarit || 'Moyen');
        const gabNorm = gabRaw === 'petit' ? 'Petit' : (gabRaw.includes('g') ? 'Géant' : 'Moyen');
        const stockKey = `${famNorm}:${gabNorm}`;
        const piecesRequises = parseInt(engin.pieces_panne) || 1;

        const stock = { ...(mineRes.rows.at(0).pieces_stock || {}) };
        let dispo = 0;
        const clesMatch = [];
        for (const [k, v] of Object.entries(stock)) {
            const [kFam, kGab] = k.split(':');
            const fMatch = sansAccent(kFam) === sansAccent(famNorm) || (famNorm === 'Levage' && (sansAccent(kFam).includes('levag') || sansAccent(kFam).includes('grue')));
            const gNormK = sansAccent(kGab) === 'petit' ? 'Petit' : (sansAccent(kGab).includes('g') ? 'Géant' : 'Moyen');
            if (fMatch && gNormK === gabNorm) {
                const q = parseInt(v, 10) || 0;
                if (q > 0) {
                    dispo += q;
                    clesMatch.push(k);
                }
            }
        }

        if (dispo < piecesRequises) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Pièce manquante : il faut ${piecesRequises} pièce(s) [${famNorm} — ${gabNorm}] (en stock : ${dispo}).` });
        }

        const gabLower = gabNorm.toLowerCase();
        let dureeH = parseFloat(cfg.dureeReparationMoyenH) || 2;
        if (gabLower === 'petit') dureeH = parseFloat(cfg.dureeReparationPetitH) || 1;
        else if (gabLower.includes('g')) dureeH = parseFloat(cfg.dureeReparationGeantH) || 4;

        const finAt = new Date(Date.now() + dureeH * 3600 * 1000);
        let aDebiter = piecesRequises;
        for (const k of clesMatch) {
            const q = parseInt(stock[k], 10) || 0;
            const pris = Math.min(q, aDebiter);
            stock[k] = q - pris;
            aDebiter -= pris;
            if (aDebiter <= 0) break;
        }

        const msgGrue = grueAssigneeId ? ' + 1 grue avec équipage' : '';
        const msgFix = `🔧 Réparation lancée sur ${engin.nom} — évacué vers l'atelier (${piecesRequises} pièce(s) ${famNorm} ${gabNorm}, 1 mécanicien${msgGrue} mobilisé pendant ${dureeH}h).`;
        await client.query('UPDATE mines SET pieces_stock = $1 WHERE user_id = $2', [JSON.stringify(stock), userId]);
        await client.query(
            `UPDATE player_fleet SET statut = 'EN_REPARATION', panne_gravite = 0, panne_motif = '', parcelle_index = -1, reparation_fin_at = $1, reparation_grue_id = $2 WHERE id = $3`,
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
// 9B. ÉVACUATION D'URGENCE VERS LE DÉPÔT (GRUE DE LEVAGE OU REMORQUAGE)
// =========================================================================
router.post('/tow-to-depot', requireAuth, async (req, res) => {
    const { fleetId, mode } = req.body;
    const userId = req.session.userId;
    const cfg = getGameConfig();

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
        if (engin.statut !== 'EN_PANNE' || parseInt(engin.parcelle_index, 10) < 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cet engin n’est pas immobilisé en panne sur une parcelle.' });
        }

        if (mode === 'GRUE') {
            const verifGrue = await verifierGrueMaintenance(client, userId, engin);
            if (!verifGrue.ok) {
                await client.query('ROLLBACK');
                return res.status(400).json({
                    error: `Grue de Levage Niveau ${verifGrue.nivRequis}+ requise pour dégager ${engin.nom} (${engin.gabarit || 'Moyen'}). Utilisez le Remorquage au treuil.`
                });
            }
            const msgGrue = `🏗️ ${engin.nom} dégagé de la parcelle par votre Grue de Levage et rapatrié au dépôt (piste libérée).`;
            await client.query('UPDATE player_fleet SET parcelle_index = -1 WHERE id = $1', [fleetId]);
            await logEquipement(client, userId, msgGrue);
            await client.query('COMMIT');
            return res.json({ success: true, message: msgGrue });
        }

        const coeffGab = niveauGabarit(engin.gabarit);
        const coutRemorquage = Math.round((parseFloat(cfg.coutRemorquagePisteEuros) || 2500) * coeffGab);
        const mineRes = await client.query('SELECT argent FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const argent = parseFloat(mineRes.rows.at(0)?.argent) || 0;
        if (argent < coutRemorquage) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Trésorerie insuffisante pour le remorquage (${coutRemorquage.toLocaleString()} € requis).` });
        }

        const msgRemorq = `🚛 Remorquage d'urgence : ${engin.nom} évacué vers le dépôt (-${coutRemorquage.toLocaleString()} € — piste libérée).`;
        await client.query('UPDATE mines SET argent = argent - $1 WHERE user_id = $2', [coutRemorquage, userId]);
        await client.query('UPDATE player_fleet SET parcelle_index = -1 WHERE id = $1', [fleetId]);
        await logEquipement(client, userId, msgRemorq);

        await client.query('COMMIT');
        res.json({ success: true, message: msgRemorq });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur /tow-to-depot :', err);
        res.status(500).json({ error: 'Erreur lors de l’évacuation de l’engin' });
    } finally {
        client.release();
    }
});


// =========================================================================
// 10. VARIATEUR DE VITESSE : RÉGLER LE DÉBIT EN TONNES/HEURE (T/H)
// =========================================================================
function vitesseBulldozerRouteMh(item, coeffNiv = 1) {
    const vMin = parseFloat(item.vitesse_min_th) || 30;
    const vMax = parseFloat(item.vitesse_max_th) || 75;
    const vReg = parseFloat(item.vitesse_reglee_th) || vMin;
    const pct = vMax > vMin ? Math.max(0, Math.min(1, (vReg - vMin) / (vMax - vMin))) : 1;
    const gab = (item.gabarit || 'Moyen').toLowerCase();
    const rMin = (gab === 'petit' ? 12 : gab.includes('g') ? 55 : 25) * coeffNiv;
    const rMax = (gab === 'petit' ? 25 : gab.includes('g') ? 110 : 55) * coeffNiv;
    return +(rMin + pct * (rMax - rMin)).toFixed(1);
}

router.post('/set-speed', requireAuth, async (req, res) => {
    const { targetType, targetId, vitesseTh, estRouteBull } = req.body;
    const userId = req.session.userId;
    const val = parseFloat(vitesseTh);
    if (isNaN(val)) return res.status(400).json({ error: 'Vitesse invalide.' });

    try {
        const table = targetType === 'RENTAL' ? 'active_rentals' : 'player_fleet';
        const ownerCol = targetType === 'RENTAL' ? 'renter_id' : 'owner_id';

        const checkRes = await pool.query(`SELECT id, nom, categorie, gabarit, parcelle_index, vitesse_min_th, vitesse_max_th, vitesse_reglee_th FROM ${table} WHERE id = $1 AND ${ownerCol} = $2`, [targetId, userId]);
        if (checkRes.rows.length === 0) return res.status(404).json({ error: 'Engin introuvable.' });

        const item = checkRes.rows.at(0);
        const vMin = parseFloat(item.vitesse_min_th) || 30;
        const vMax = parseFloat(item.vitesse_max_th) || 60;
        let cibleTh = val;
        if (estRouteBull) {
            const cfg = getGameConfig();
            const mNivRes = await pool.query('SELECT COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1', [userId]);
            const nivB = Math.max(1, parseInt(mNivRes.rows.at(0)?.niveau, 10) || 1);
            const coeffB = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 1.25), nivB - 1);
            const gab = (item.gabarit || 'Moyen').toLowerCase();
            const rMin = (gab === 'petit' ? 12 : gab.includes('g') ? 55 : 25) * coeffB;
            const rMax = (gab === 'petit' ? 25 : gab.includes('g') ? 110 : 55) * coeffB;
            const ratioPos = rMax > rMin ? Math.max(0, Math.min(1, (val - rMin) / (rMax - rMin))) : 1;
            cibleTh = vMin + ratioPos * (vMax - vMin);
        }
        const vClamped = Math.max(vMin, Math.min(vMax, Math.round(cibleTh)));

        const pIdx = parseInt(item.parcelle_index, 10);
        if (!isNaN(pIdx) && pIdx >= 0 && vClamped > (parseFloat(item.vitesse_reglee_th) || 0)) {
            const mineRes = await pool.query('SELECT parcelles, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1', [userId]);
            const mRow = mineRes.rows.at(0);
            const nivCheck = Math.max(1, parseInt(mRow?.niveau, 10) || 1);
            const coeffCheck = Math.pow(Math.max(1, parseFloat(getGameConfig().multTonnageEnginParNiveau) || 1.25), nivCheck - 1);
            const pSecCheck = (mRow?.parcelles || []).at(pIdx);
            const estRouteCheck = pSecCheck && pSecCheck.estSondee && pSecCheck.estOuverte && pSecCheck.estRouteConstruite === false && (parseFloat(pSecCheck.routeRestanteMetres) || 0) > 0;

            if (estRouteCheck && (item.categorie || '').toLowerCase().includes('décap')) {
                const ancienMh = vitesseBulldozerRouteMh(item, coeffCheck);
                const nouveauMh = vitesseBulldozerRouteMh({ ...item, vitesse_reglee_th: vClamped }, coeffCheck);
                const deltaMh = Math.max(0, nouveauMh - ancienMh);
                if (deltaMh > 0) {
                    const autresBullsRes = await pool.query(
                        `SELECT COALESCE(c.gabarit, 'Moyen') AS gabarit, f.vitesse_min_th, f.vitesse_max_th, COALESCE(f.vitesse_reglee_th, f.vitesse_min_th) AS vitesse_reglee_th
                         FROM player_fleet f LEFT JOIN equipment_catalog c ON c.id = f.catalog_id
                         WHERE f.owner_id = $1 AND f.parcelle_index = $2 AND f.statut IN ('ACTIF', 'EN_PANNE') AND LOWER(f.categorie) LIKE '%décap%'
                         UNION ALL
                         SELECT COALESCE(c.gabarit, 'Moyen') AS gabarit, r.vitesse_min_th, r.vitesse_max_th, COALESCE(r.vitesse_reglee_th, r.vitesse_min_th) AS vitesse_reglee_th
                         FROM active_rentals r LEFT JOIN equipment_catalog c ON c.id = r.catalog_id
                         WHERE r.renter_id = $1 AND r.parcelle_index = $2 AND r.statut = 'EN_COURS' AND LOWER(r.categorie) LIKE '%décap%'`,
                        [userId, pIdx]
                    );
                    const sommeActuelleMh = autresBullsRes.rows.reduce((acc, b) => acc + vitesseBulldozerRouteMh(b, coeffCheck), 0);
                    const totalApresMh = +(sommeActuelleMh + deltaMh).toFixed(1);
                    const cfgR = getGameConfig();
                    const palierR = (nivCheck - 1) * (parseFloat(cfgR.profondeurParNiveauMetres) || 100);
                    const maxPR = (parseFloat(cfgR.profondeurMaxForagePetit) || 20) + palierR;
                    const maxMR = (parseFloat(cfgR.profondeurMaxForageMoyen) || 40) + palierR;
                    const profR = parseInt(pSecCheck.profondeurMetres, 10) || 20;
                    const multR = profR <= maxPR ? 1 : (profR <= maxMR ? (parseFloat(cfgR.multDebitParcelleMoyen) || 1.5) : (parseFloat(cfgR.multDebitParcelleGeant) || 2.2));
                    const plafondRMh = Math.max(20, Math.round((parseFloat(cfgR.maxDebitRouteBaseMh) || 60) * coeffCheck * multR));
                    if (totalApresMh > plafondRMh) {
                        return res.status(400).json({ error: `🛣️ Cadence routière maximale atteinte sur ${pSecCheck.nom || 'ce secteur'} : le total Bulldozer (${Math.round(totalApresMh)} m/h) dépasserait ${plafondRMh} m/h max.` });
                    }
                }
            } else {
                const deltaVit = vClamped - (parseFloat(item.vitesse_reglee_th) || 0);
                const errPlafond = await verifierPlafondDebitParcelle(pool, userId, mRow, pIdx, [{ categorie: item.categorie, gabarit: item.gabarit, vitesse_reglee_th: deltaVit, vitesse_max_th: vMax }]);
                if (errPlafond) return res.status(400).json({ error: errPlafond });
            }
        }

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
    if (cat.includes('niveleus')) return 'Niveleuse';
    if (cat.includes('compact')) return 'Compacteur';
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
        const mineRes = await client.query('SELECT vip_until, parcelles, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1', [userId]);
        const mine = mineRes.rows.at(0);
        const estVip = Boolean(mine && mine.vip_until && new Date(mine.vip_until).getTime() > Date.now());
        if (!estVip) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: '👑 Fonctionnalité réservée aux membres ayant un Pass VIP actif !' });
        }

        const fleetRes = await client.query(
            `SELECT id, nom, categorie, gabarit, vitesse_min_th, vitesse_max_th, usure_actuelle FROM player_fleet WHERE owner_id = $1 AND parcelle_index = $2 AND statut = 'ACTIF' FOR UPDATE`,
            [userId, pIdx]
        );
        const rentRes = await client.query(
            `SELECT r.id, r.nom, r.categorie, COALESCE(c.gabarit, 'Moyen') AS gabarit, r.vitesse_min_th, r.vitesse_max_th, 0 AS usure_actuelle
             FROM active_rentals r LEFT JOIN equipment_catalog c ON c.id = r.catalog_id
             WHERE r.renter_id = $1 AND r.parcelle_index = $2 AND r.statut = 'EN_COURS' FOR UPDATE OF r`,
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

        const cfg = getGameConfig();
        const pCibleSec = (mine.parcelles || []).at(pIdx) || {};
        const nivSec = Math.max(1, parseInt(mine.niveau, 10) || 1);
        const coeffNivSec = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 1.25), nivSec - 1);
        const palierSec = (nivSec - 1) * (parseFloat(cfg.profondeurParNiveauMetres) || 100);
        const maxPSec = (parseFloat(cfg.profondeurMaxForagePetit) || 20) + palierSec;
        const maxMSec = (parseFloat(cfg.profondeurMaxForageMoyen) || 40) + palierSec;
        const profSec = parseInt(pCibleSec.profondeurMetres, 10) || 20;
        const multTailleSec = profSec <= maxPSec ? 1 : (profSec <= maxMSec ? (parseFloat(cfg.multDebitParcelleMoyen) || 1.5) : (parseFloat(cfg.multDebitParcelleGeant) || 2.2));
        const catMaxSecRes = await client.query(`SELECT COALESCE(MAX(vitesse_max_th), 60) AS max_v FROM equipment_catalog WHERE actif = TRUE`);
        const plancherUnEnginSec = Math.max(60, Math.round((parseFloat(catMaxSecRes.rows.at(0)?.max_v) || 60) * coeffNivSec));
        const heuresMinSec = Math.max(0.25, parseFloat(cfg.dureeMinChantierHeures) || 0.5);
        const masseRestSec = pCibleSec.enCoursRehab
            ? (parseFloat(pCibleSec.remblaiRestant) || parseFloat(pCibleSec.remblaiTotal) || 1000)
            : (pCibleSec.estDecapee === false && (parseFloat(pCibleSec.sterilesRestants) || 0) > 0)
                ? (parseFloat(pCibleSec.sterilesRestants) || 1000)
                : (parseFloat(pCibleSec.reserveReelle) || parseFloat(pCibleSec.reserveInitiale) || 1000);
        const plafondParcelleSec = Math.min(
            Math.max(plancherUnEnginSec, Math.round(masseRestSec / heuresMinSec)),
            Math.max(plancherUnEnginSec, Math.round((parseFloat(cfg.maxDebitParcelleBaseTh) || 150) * coeffNivSec * multTailleSec))
        );

        const estRouteSec = Boolean(pCibleSec.estSondee && pCibleSec.estOuverte && pCibleSec.estRouteConstruite === false && (parseFloat(pCibleSec.routeRestanteMetres) || 0) > 0);
        const plafondRouteSec = Math.max(20, Math.round((parseFloat(cfg.maxDebitRouteBaseMh) || 60) * coeffNivSec * multTailleSec));
        const plafondActifSec = estRouteSec ? plafondRouteSec : plafondParcelleSec;

        let debitCibleParEtape = null;
        if (mode === 'SYNC' || mode === 'BALANCE_SURPLUS') {
            const maxParEtape = {};
            for (const e of engins) {
                const et = detecterEtapeCategorie(e.categorie);
                const vMax = parseFloat(e.vitesse_max_th) || 5;
                const valEffMax = (estRouteSec && et === 'Decapage')
                    ? vitesseBulldozerRouteMh({ ...e, vitesse_reglee_th: vMax }, coeffNivSec)
                    : vMax;
                maxParEtape[et] = (maxParEtape[et] || 0) + valEffMax;
            }
            const valeurs = Object.values(maxParEtape);
            debitCibleParEtape = valeurs.length > 0 ? Math.min(plafondActifSec, ...valeurs) : 0;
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
                let cibleThEtape = debitCibleParEtape;
                if (estRouteSec && et === 'Decapage') {
                    const maxRouteBullGrp = groupe.reduce((acc, item) => acc + vitesseBulldozerRouteMh({ ...item, vitesse_reglee_th: item.vitesse_max_th }, coeffNivSec), 0);
                    const minRouteBullGrp = groupe.reduce((acc, item) => acc + vitesseBulldozerRouteMh({ ...item, vitesse_reglee_th: item.vitesse_min_th }, coeffNivSec), 0);
                    const maxThBullGrp = groupe.reduce((acc, item) => acc + (parseFloat(item.vitesse_max_th) || 75), 0);
                    const minThBullGrp = groupe.reduce((acc, item) => acc + (parseFloat(item.vitesse_min_th) || 30), 0);
                    const ratioR = maxRouteBullGrp > minRouteBullGrp ? Math.max(0, Math.min(1, (debitCibleParEtape - minRouteBullGrp) / (maxRouteBullGrp - minRouteBullGrp))) : 1;
                    cibleThEtape = Math.round(minThBullGrp + ratioR * (maxThBullGrp - minThBullGrp));
                }
                let resteCible = cibleThEtape;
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
                let diff = Math.round(cibleThEtape - vitesses.reduce((a, b) => a + b, 0));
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
                const vitessesPct = groupe.map(item => {
                    const vMin = parseFloat(item.vitesse_min_th) || 2;
                    const vMax = parseFloat(item.vitesse_max_th) || 5;
                    return Math.max(vMin, Math.min(vMax, Math.round(vMin + (vMax - vMin) * ratioGroupe)));
                });
                const calcDebitEffPct = () => groupe.reduce((acc, item, idxItem) => {
                    if (estRouteSec && et === 'Decapage') {
                        return acc + vitesseBulldozerRouteMh({ ...item, vitesse_reglee_th: vitessesPct[idxItem] }, coeffNivSec);
                    }
                    return acc + vitessesPct[idxItem];
                }, 0);
                while (calcDebitEffPct() > plafondActifSec) {
                    let reduit = false;
                    for (let i = 0; i < groupe.length && calcDebitEffPct() > plafondActifSec; i++) {
                        const vMin = parseFloat(groupe.at(i).vitesse_min_th) || 2;
                        if (vitessesPct[i] > vMin) {
                            vitessesPct[i] -= 1;
                            reduit = true;
                        }
                    }
                    if (!reduit) break;
                }
                for (let i = 0; i < groupe.length; i++) {
                    await client.query(`UPDATE ${groupe.at(i).table} SET vitesse_reglee_th = $1 WHERE id = $2`, [vitessesPct.at(i), groupe.at(i).id]);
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
    if (isNaN(pIdx) || pIdx < 0 || pIdx > 20) return;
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

async function verifierPlafondDebitParcelle(db, userId, mine, pIdx, enginsAjoutes, lotIdExclu = null) {
    if (pIdx < 0) return null;
    const parcelles = Array.isArray(mine.parcelles) ? mine.parcelles : [];
    const pCible = parcelles.at(pIdx);
    if (!pCible) return null;

    const cfg = getGameConfig();
    const heuresMinChantier = Math.max(0.25, parseFloat(cfg.dureeMinChantierHeures) || 0.5);
    const niv = Math.max(1, parseInt(mine.niveau, 10) || 1);
    const coeffNiv = Math.pow(Math.max(1, parseFloat(cfg.multTonnageEnginParNiveau) || 2.0), niv - 1);

    const masseRestante = pCible.enCoursRehab
        ? (parseFloat(pCible.remblaiRestant) || parseFloat(pCible.remblaiTotal) || 1000)
        : (pCible.estDecapee === false && (parseFloat(pCible.sterilesRestants) || 0) > 0)
            ? (parseFloat(pCible.sterilesRestants) || 1000)
            : (parseFloat(pCible.reserveReelle) || parseFloat(pCible.reserveInitiale) || 1000);

    const catMaxRes = await db.query(`SELECT COALESCE(MAX(vitesse_max_th), 60) AS max_v FROM equipment_catalog WHERE actif = TRUE`);
    const plancherUnEnginTh = Math.max(60, Math.round((parseFloat(catMaxRes.rows.at(0)?.max_v) || 60) * coeffNiv));
    const plafondDebitTh = Math.max(plancherUnEnginTh, Math.round(masseRestante / heuresMinChantier));

    const existFleetRes = await db.query(
        `SELECT f.categorie, COALESCE(c.gabarit, 'Moyen') AS gabarit, f.vitesse_min_th, f.vitesse_max_th, COALESCE(f.vitesse_reglee_th, f.vitesse_max_th, 0) AS vit
         FROM player_fleet f
         LEFT JOIN equipment_catalog c ON c.id = f.catalog_id
         WHERE f.owner_id = $1 AND f.parcelle_index = $2 AND f.statut IN ('ACTIF', 'EN_PANNE')
           AND ($3::text IS NULL OR f.lot_id IS NULL OR f.lot_id <> $3)`,
        [userId, pIdx, lotIdExclu]
    );
    const existRentRes = await db.query(
        `SELECT r.categorie, COALESCE(c.gabarit, 'Moyen') AS gabarit, r.vitesse_min_th, r.vitesse_max_th, COALESCE(r.vitesse_reglee_th, r.vitesse_max_th, 0) AS vit
         FROM active_rentals r LEFT JOIN equipment_catalog c ON c.id = r.catalog_id
         WHERE r.renter_id = $1 AND r.parcelle_index = $2 AND r.statut = 'EN_COURS'`,
        [userId, pIdx]
    );

    const palierNiv = (niv - 1) * (parseFloat(cfg.profondeurParNiveauMetres) || 100);
    const maxProfPetit = (parseFloat(cfg.profondeurMaxForagePetit) || 20) + palierNiv;
    const maxProfMoyen = (parseFloat(cfg.profondeurMaxForageMoyen) || 40) + palierNiv;
    const profParcelle = parseInt(pCible.profondeurMetres, 10) || 20;
    const tailleParcelleLabel = profParcelle <= maxProfPetit ? 'Petit' : (profParcelle <= maxProfMoyen ? 'Moyen' : 'Géant');
    const multTailleParcelle = tailleParcelleLabel === 'Petit'
        ? 1
        : tailleParcelleLabel === 'Moyen'
            ? (parseFloat(cfg.multDebitParcelleMoyen) || 1.5)
            : (parseFloat(cfg.multDebitParcelleGeant) || 2.2);

    const debitBaseTh = Math.max(10, parseFloat(cfg.maxDebitParcelleBaseTh) || 150);
    const plafondTailleTh = Math.max(plancherUnEnginTh, Math.round(debitBaseTh * coeffNiv * multTailleParcelle));
    const plafondEffectifTh = Math.min(plafondDebitTh, plafondTailleTh);

    const estPhaseRoute = pCible.estSondee && pCible.estOuverte && pCible.estRouteConstruite === false && (parseFloat(pCible.routeRestanteMetres) || 0) > 0;
    const plafondRouteMh = Math.max(20, Math.round((parseFloat(cfg.maxDebitRouteBaseMh) || 60) * coeffNiv * multTailleParcelle));

    const debitParEtape = {};
    for (const row of [...existFleetRes.rows, ...existRentRes.rows]) {
        const et = detecterEtapeCategorie(row.categorie);
        if (!et) continue;
        const vitRow = parseFloat(row.vit) || 0;
        const valAjout = (estPhaseRoute && et === 'Decapage')
            ? vitesseBulldozerRouteMh({ ...row, vitesse_reglee_th: vitRow }, coeffNiv)
            : vitRow;
        debitParEtape[et] = (debitParEtape[et] || 0) + valAjout;
    }

    for (const eng of enginsAjoutes) {
        const et = detecterEtapeCategorie(eng.categorie);
        if (!et) continue;
        const vitEng = parseFloat(eng.vitesse_reglee_th) || parseFloat(eng.vitesse_max_th) || 0;
        const valEng = (estPhaseRoute && et === 'Decapage')
            ? vitesseBulldozerRouteMh({ ...eng, vitesse_reglee_th: vitEng }, coeffNiv)
            : vitEng;
        debitParEtape[et] = (debitParEtape[et] || 0) + valEng;

        if (estPhaseRoute && ['Decapage', 'Niveleuse', 'Compacteur'].includes(et)) {
            if (debitParEtape[et] > plafondRouteMh) {
                const nomSec = pCible.nom || `Secteur ${String.fromCharCode(65 + pIdx)}`;
                return `🛣️ Cadence routière maximale atteinte sur ${nomSec} (Niv. ${niv}) : l'avancement sur le maillon ${et} (${Math.round(debitParEtape[et]).toLocaleString()} m/h) dépasserait la limite réaliste de ${plafondRouteMh.toLocaleString()} m/h max.`;
            }
        } else if (debitParEtape[et] > plafondEffectifTh) {
            const nomSec = pCible.nom || `Secteur ${String.fromCharCode(65 + pIdx)}`;
            return `🚧 Capacité maximale atteinte sur ${nomSec} (Gabarit ${tailleParcelleLabel} • Niv. ${niv}) : le débit sur le maillon ${et} (${Math.round(debitParEtape[et]).toLocaleString()} t/h) dépasserait le plafond de ${plafondEffectifTh.toLocaleString()} t/h max.`;
        }
    }
    return null;
}

router.post('/assign-sector', requireAuth, async (req, res) => {
    const { targetType, targetId, parcelleIndex } = req.body;
    const userId = req.session.userId;
    const pIdx = parseInt(parcelleIndex);
    if (isNaN(pIdx) || pIdx < -1 || pIdx > 20) return res.status(400).json({ error: 'Secteur invalide.' });

    try {
        try { await require('../utils/gameEngine').synchroniserHorlogeServeur(); } catch (eSync) {}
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
            await pool.query(
                `UPDATE ${table}
                 SET parcelle_index = -1,
                     vitesse_reglee_th = COALESCE(vitesse_min_th, 1)
                 WHERE id = $1 AND ${ownerCol} = $2`,
                [targetId, userId]
            );
            if (estForeuse && prevIdx >= 0) await recalculerCarottageSecteur(userId, prevIdx);
            return res.json({ success: true, message: `🅿️ Engin désaffecté, rapatrié au dépôt et remis au régime minimum.` });
        }

        const mineRes = await pool.query('SELECT parcelles, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1', [userId]);
        const parcelles = mineRes.rows.at(0)?.parcelles || [];
        const pCible = parcelles.at(pIdx);
        const nomSecteur = pCible?.nom || `Secteur ${String.fromCharCode(65 + pIdx)}`;

        if (pCible && pCible.enAttenteNouveauFilon && pCible.nouveauFilonAt && Date.now() < Number(pCible.nouveauFilonAt)) {
            return res.status(400).json({ error: `⏳ ${nomSecteur} est gelé en attente d'un nouveau filon : impossible d'y affecter du matériel.` });
        }

        if (prevIdx !== pIdx) {
            const engVitRes = targetType === 'RENTAL'
                ? await pool.query(
                    `SELECT r.categorie, COALESCE(c.gabarit, 'Moyen') AS gabarit,
                            COALESCE(r.vitesse_min_th, 1) AS vitesse_reglee_th,
                            r.vitesse_min_th, r.vitesse_max_th
                     FROM active_rentals r
                     LEFT JOIN equipment_catalog c ON c.id = r.catalog_id
                     WHERE r.id = $1`,
                    [targetId]
                )
                : await pool.query(
                    `SELECT f.categorie, COALESCE(c.gabarit, 'Moyen') AS gabarit,
                            COALESCE(f.vitesse_min_th, 1) AS vitesse_reglee_th,
                            f.vitesse_min_th, f.vitesse_max_th
                     FROM player_fleet f
                     LEFT JOIN equipment_catalog c ON c.id = f.catalog_id
                     WHERE f.id = $1`,
                    [targetId]
                );
            const errPlafond = await verifierPlafondDebitParcelle(pool, userId, mineRes.rows.at(0), pIdx, engVitRes.rows);
            if (errPlafond) return res.status(400).json({ error: errPlafond });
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

        await pool.query(
            `UPDATE ${table}
             SET parcelle_index = $1::int,
                 vitesse_reglee_th = CASE WHEN $4::int <> $1::int THEN COALESCE(vitesse_min_th, 1) ELSE vitesse_reglee_th END
             WHERE id = $2 AND ${ownerCol} = $3`,
            [pIdx, targetId, userId, prevIdx]
        );
        if (estForeuse) {
            if (prevIdx >= 0 && prevIdx !== pIdx) await recalculerCarottageSecteur(userId, prevIdx);
            await recalculerCarottageSecteur(userId, pIdx);
        }
        res.json({ success: true, message: `🗺️ Engin affecté au chantier ${nomSecteur} (régime initialisé au minimum) !` });
    } catch (err) {
        console.error('Erreur /assign-sector :', err);
        res.status(500).json({ error: `Erreur affectation secteur : ${err.message}` });
    }
});

// =========================================================================
// 12. LOTS & CHAÎNES CLÉS EN MAIN VIP (CRÉER, AJOUTER, ENLEVER/DIVISER, PILOTER, DISSOUDRE)
// =========================================================================
const MAILLONS_CHAINE_7 = new Array('Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage');
const MAILLONS_DECAPAGE_3 = new Array('Décapage', 'Excavation', 'Transport');
const MAILLONS_ROUTE_3 = new Array('Décapage', 'Niveleuse', 'Compacteur');

function normaliserMaillonLot(cat) {
    const c = (cat || '').toLowerCase();
    if (c.includes('forag')) return 'Forage';
    if (c.includes('levag') || c.includes('grue')) return 'Levage';
    if (c.includes('décap') || c.includes('decap')) return 'Décapage';
    if (c.includes('niveleus')) return 'Niveleuse';
    if (c.includes('compact')) return 'Compacteur';
    if (c.includes('transport')) return 'Transport';
    if (c.includes('charg')) return 'Chargement';
    if (c.includes('trém') || c.includes('trem')) return 'Trémie';
    if (c.includes('convoy')) return 'Convoyeur';
    if (c.includes('traitement')) return 'Traitement';
    if (c.includes('lavage')) return 'Lavage';
    return 'Excavation';
}

async function verifierPassVipActif(clientDb, userId) {
    const mRes = await clientDb.query('SELECT vip_until, parcelles, argent, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
    const mine = mRes.rows.at(0);
    const estVip = Boolean(mine && mine.vip_until && new Date(mine.vip_until).getTime() > Date.now());
    return { estVip, mine };
}

router.post('/vip-lots/create', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const { lotType, lotNom, fleetIds, parcelleSource, quantiteLots, catalogId, gabaritFiltre } = req.body;
    const typeNorm = new Array('SONDAGE', 'ROUTE', 'DECAPAGE', 'CHAINE_7', 'HOMOGENE').includes(lotType) ? lotType : 'HOMOGENE';
    const cfg = getGameConfig();
    const maxEnginsLot = Math.max(2, parseInt(cfg.vipMaxEnginsParLot, 10) || 50);
    const maxLotsActifs = Math.max(1, parseInt(cfg.vipMaxLotsActifs, 10) || 25);

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { estVip, mine } = await verifierPassVipActif(client, userId);
        if (!estVip) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: '👑 Fonctionnalité réservée aux PDG disposant d’un Pass VIP actif !' });
        }

        const lotsExistRes = await client.query(
            `SELECT COUNT(DISTINCT lot_id) AS cnt FROM player_fleet WHERE owner_id = $1 AND lot_id IS NOT NULL`,
            [userId]
        );
        if ((parseInt(lotsExistRes.rows.at(0)?.cnt, 10) || 0) >= maxLotsActifs) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Limite atteinte : maximum ${maxLotsActifs} lots/chaînes actifs simultanément.` });
        }

        let selectionIds = Array.isArray(fleetIds)
            ? fleetIds.map(id => parseInt(id, 10)).filter(id => !isNaN(id) && id > 0)
            : new Array();

        const pSrc = parcelleSource !== undefined && parcelleSource !== null && parcelleSource !== '' ? parseInt(parcelleSource, 10) : -1;
        const nbMult = Math.max(1, Math.min(50, parseInt(quantiteLots, 10) || 1));

        // Mode assemblage automatique clé en main si fleetIds n'est pas fourni
        if (selectionIds.length === 0) {
            const dispoRes = await client.query(
                `SELECT * FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND lot_id IS NULL AND parcelle_index = $2 ORDER BY usure_actuelle ASC, id ASC FOR UPDATE`,
                [userId, isNaN(pSrc) ? -1 : pSrc]
            );
            const libres = dispoRes.rows;

            if (typeNorm === 'CHAINE_7') {
                for (let n = 0; n < nbMult; n++) {
                    const prisCeTour = new Array();
                    for (const maillon of MAILLONS_CHAINE_7) {
                        const cand = libres.find(e => !selectionIds.includes(e.id) && !prisCeTour.includes(e.id) && normaliserMaillonLot(e.categorie) === maillon && (!gabaritFiltre || e.gabarit === gabaritFiltre));
                        if (!cand) {
                            await client.query('ROLLBACK');
                            return res.status(400).json({ error: `Matériel libre insuffisant pour assembler ${nbMult}× Chaîne 7/7 complète (manque : ${maillon}${gabaritFiltre ? ` ${gabaritFiltre}` : ''}).` });
                        }
                        prisCeTour.push(cand.id);
                    }
                    selectionIds.push(...prisCeTour);
                }
            } else if (typeNorm === 'ROUTE') {
                for (let n = 0; n < nbMult; n++) {
                    const prisCeTour = new Array();
                    for (const maillon of MAILLONS_ROUTE_3) {
                        const cand = libres.find(e => !selectionIds.includes(e.id) && !prisCeTour.includes(e.id) && normaliserMaillonLot(e.categorie) === maillon && (!gabaritFiltre || e.gabarit === gabaritFiltre));
                        if (!cand) {
                            await client.query('ROLLBACK');
                            return res.status(400).json({ error: `Matériel libre insuffisant pour assembler ${nbMult}× Équipe Route & Piste (manque : ${maillon}).` });
                        }
                        prisCeTour.push(cand.id);
                    }
                    selectionIds.push(...prisCeTour);
                }
            } else if (typeNorm === 'DECAPAGE') {
                for (let n = 0; n < nbMult; n++) {
                    const prisCeTour = new Array();
                    for (const maillon of MAILLONS_DECAPAGE_3) {
                        const cand = libres.find(e => !selectionIds.includes(e.id) && !prisCeTour.includes(e.id) && normaliserMaillonLot(e.categorie) === maillon && (!gabaritFiltre || e.gabarit === gabaritFiltre));
                        if (!cand) {
                            await client.query('ROLLBACK');
                            return res.status(400).json({ error: `Matériel libre insuffisant pour assembler ${nbMult}× Équipe Décapage/Réhabilitation (manque : ${maillon}).` });
                        }
                        prisCeTour.push(cand.id);
                    }
                    selectionIds.push(...prisCeTour);
                }
            } else if (typeNorm === 'SONDAGE') {
                const foreusesLibres = libres.filter(e => normaliserMaillonLot(e.categorie) === 'Forage' && (!gabaritFiltre || e.gabarit === gabaritFiltre));
                if (foreusesLibres.length < nbMult) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `Il faut au moins ${nbMult} foreuse(s) libre(s) sur cet emplacement (disponibles : ${foreusesLibres.length}).` });
                }
                selectionIds = foreusesLibres.slice(0, nbMult).map(e => e.id);
            } else if (typeNorm === 'HOMOGENE') {
                const catIdNum = parseInt(catalogId, 10);
                const cands = libres.filter(e => (!catIdNum || parseInt(e.catalog_id, 10) === catIdNum));
                if (cands.length === 0) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: 'Aucun engin libre correspondant trouvé.' });
                }
                const refUsure = Math.round(parseFloat(cands.at(0).usure_actuelle) || 0);
                const refCat = parseInt(cands.at(0).catalog_id, 10);
                const memes = cands.filter(e => parseInt(e.catalog_id, 10) === refCat && Math.round(parseFloat(e.usure_actuelle) || 0) === refUsure);
                if (memes.length < Math.max(2, nbMult)) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `Il faut au moins ${Math.max(2, nbMult)} engins identiques ayant exactement le même taux d'usure (${refUsure}%) pour un lot homogène.` });
                }
                selectionIds = memes.slice(0, Math.max(2, nbMult)).map(e => e.id);
            }
        }

        if (selectionIds.length < 2 && typeNorm === 'HOMOGENE') {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Sélectionnez au moins 2 engins pour créer un lot homogène.' });
        }
        if (selectionIds.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Aucun engin valide sélectionné pour ce lot.' });
        }

        const enginsRes = await client.query(
            `SELECT * FROM player_fleet WHERE owner_id = $1 AND id = ANY($2::int[]) FOR UPDATE`,
            [userId, selectionIds]
        );
        if (enginsRes.rows.length !== selectionIds.length) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Certains engins sélectionnés sont introuvables.' });
        }

        const premier = enginsRes.rows.at(0);
        const refParcelle = parseInt(premier.parcelle_index, 10);
        const refUsure = Math.round(parseFloat(premier.usure_actuelle) || 0);
        const refCatalog = parseInt(premier.catalog_id, 10);

        for (const e of enginsRes.rows) {
            if (e.statut !== 'ACTIF') {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `L'engin ${e.nom} n'est pas ACTIF (${e.statut}).` });
            }
            if (e.lot_id) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `L'engin ${e.nom} appartient déjà au lot "${e.lot_nom}".` });
            }
            if (parseInt(e.parcelle_index, 10) !== refParcelle) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Tous les engins d’un lot doivent être au même endroit (Dépôt ou même Secteur).' });
            }
            const errFor = await verifierForeuseDisponiblePourRetrait(client, userId, e);
            if (errFor) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: errFor });
            }
            if (typeNorm === 'HOMOGENE') {
                if (parseInt(e.catalog_id, 10) !== refCatalog) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: 'Un lot homogène exige strictement le même modèle d’engin.' });
                }
                if (Math.round(parseFloat(e.usure_actuelle) || 0) !== refUsure) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `Usure différente détectée (${Math.round(parseFloat(e.usure_actuelle) || 0)}% vs ${refUsure}%) : un lot homogène exige le même taux d'usure.` });
                }
            }
        }

        if (typeNorm === 'CHAINE_7') {
            const presents = new Set(enginsRes.rows.map(e => normaliserMaillonLot(e.categorie)));
            const manquants = MAILLONS_CHAINE_7.filter(m => !presents.has(m));
            if (manquants.length > 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Chaîne 7/7 incomplète (manque : ${manquants.join(', ')}).` });
            }
        } else if (typeNorm === 'ROUTE') {
            const presents = new Set(enginsRes.rows.map(e => normaliserMaillonLot(e.categorie)));
            const manquants = MAILLONS_ROUTE_3.filter(m => !presents.has(m));
            if (manquants.length > 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Équipe Route & Piste incomplète (manque : ${manquants.join(', ')}).` });
            }
        } else if (typeNorm === 'DECAPAGE') {
            const presents = new Set(enginsRes.rows.map(e => normaliserMaillonLot(e.categorie)));
            const manquants = MAILLONS_DECAPAGE_3.filter(m => !presents.has(m));
            if (manquants.length > 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Équipe Décapage/Réhabilitation incomplète (manque : ${manquants.join(', ')}).` });
            }
        } else if (typeNorm === 'SONDAGE') {
            if (enginsRes.rows.some(e => normaliserMaillonLot(e.categorie) !== 'Forage')) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Une équipe de Sondage ne peut contenir que des Foreuses.' });
            }
        }

        const lotId = `LOT_${userId}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        const nomDefaut = typeNorm === 'CHAINE_7'
            ? `Chaîne Extraction 7/7 (${enginsRes.rows.length} engins)`
            : typeNorm === 'ROUTE'
                ? `Équipe Route & Piste (${enginsRes.rows.length} engins)`
                : typeNorm === 'DECAPAGE'
                    ? `Équipe Décapage & Réhab (${enginsRes.rows.length} engins)`
                    : typeNorm === 'SONDAGE'
                        ? `Équipe Sondage (${enginsRes.rows.length}× Foreuse)`
                        : `Lot ${premier.nom} (×${enginsRes.rows.length} • ${refUsure}% usure)`;
        const nomFinal = (lotNom && String(lotNom).trim()) ? String(lotNom).trim().slice(0, 80) : nomDefaut;

        await client.query(
            `UPDATE player_fleet SET lot_id = $1, lot_nom = $2, lot_type = $3 WHERE owner_id = $4 AND id = ANY($5::int[])`,
            [lotId, nomFinal, typeNorm, userId, selectionIds]
        );

        await logEquipement(client, userId, `📦 Création lot VIP "${nomFinal}" (${selectionIds.length} engin(s)).`);
        await client.query('COMMIT');
        res.json({ success: true, lotId, message: `👑 Lot VIP créé : "${nomFinal}" (${selectionIds.length} engin(s)) !` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur /vip-lots/create :', err);
        res.status(500).json({ error: 'Erreur création du lot VIP' });
    } finally {
        client.release();
    }
});

router.post('/vip-lots/modify', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const { lotId, action, fleetIds, splitCount, nouveauNomSplit } = req.body;
    const cfg = getGameConfig();
    const maxEnginsLot = Math.max(2, parseInt(cfg.vipMaxEnginsParLot, 10) || 50);

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { estVip } = await verifierPassVipActif(client, userId);
        if (!estVip) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: '👑 Pass VIP actif requis.' });
        }

        const membresRes = await client.query(
            `SELECT * FROM player_fleet WHERE owner_id = $1 AND lot_id = $2 ORDER BY id ASC FOR UPDATE`,
            [userId, lotId]
        );
        if (membresRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Lot introuvable.' });
        }

        const membres = membresRes.rows;
        const ref = membres.at(0);

        if (action === 'RENAME') {
            const nomClean = String(req.body.nouveauNom || '').trim().slice(0, 80);
            if (!nomClean) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Veuillez saisir un nom valide pour le lot.' });
            }
            await client.query(
                `UPDATE player_fleet SET lot_nom = $1 WHERE owner_id = $2 AND lot_id = $3`,
                [nomClean, userId, lotId]
            );
            await logEquipement(client, userId, `✏️ Lot VIP "${ref.lot_nom}" renommé en "${nomClean}".`);
            await client.query('COMMIT');
            return res.json({ success: true, message: `✏️ Lot renommé en "${nomClean}" !` });
        }

        if (action === 'DISSOLVE') {

            await client.query(
                `UPDATE player_fleet SET lot_id = NULL, lot_nom = NULL, lot_type = NULL WHERE owner_id = $1 AND lot_id = $2`,
                [userId, lotId]
            );
            await logEquipement(client, userId, `💥 Lot VIP "${ref.lot_nom}" dissous (${membres.length} engin(s) libérés).`);
            await client.query('COMMIT');
            return res.json({ success: true, message: `💥 Lot "${ref.lot_nom}" dissous : ${membres.length} engin(s) remis en gestion individuelle.` });
        }

        if (action === 'ADD') {
            const idsAjouter = Array.isArray(fleetIds)
                ? fleetIds.map(id => parseInt(id, 10)).filter(id => !isNaN(id) && id > 0)
                : new Array();
            if (idsAjouter.length === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Aucun engin sélectionné à ajouter.' });
            }

            const candRes = await client.query(
                `SELECT * FROM player_fleet WHERE owner_id = $1 AND id = ANY($2::int[]) FOR UPDATE`,
                [userId, idsAjouter]
            );
            if (candRes.rows.length !== idsAjouter.length) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Engins à ajouter introuvables.' });
            }

            const membreActifLot = membres.find(m => m.statut === 'ACTIF') || ref;
            const refParc = parseInt(membreActifLot.parcelle_index, 10);
            const refUsure = Math.round(parseFloat(membreActifLot.usure_actuelle) || 0);
            const refCat = parseInt(membreActifLot.catalog_id, 10);

            if ((membres.length + idsAjouter.length) > maxEnginsLot) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Limite atteinte : maximum ${maxEnginsLot} engins par lot VIP.` });
            }

            for (const c of candRes.rows) {
                if (c.statut !== 'ACTIF' || c.lot_id) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `${c.nom} n'est pas libre (statut ${c.statut} ou déjà dans un lot).` });
                }
                const cParc = parseInt(c.parcelle_index, 10);
                if (cParc !== refParc && cParc !== -1) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `${c.nom} est affecté à un autre chantier : rapatriez-le d'abord au Dépôt.` });
                }
                const errForC = await verifierForeuseDisponiblePourRetrait(client, userId, c);
                if (errForC) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: errForC });
                }
                if (ref.lot_type === 'HOMOGENE' && (parseInt(c.catalog_id, 10) !== refCat || Math.round(parseFloat(c.usure_actuelle) || 0) !== refUsure)) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `Un lot homogène exige le même modèle et le même taux d'usure (${refUsure}%).` });
                }
                if (ref.lot_type === 'SONDAGE' && normaliserMaillonLot(c.categorie) !== 'Forage') {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: 'Seules des Foreuses peuvent être ajoutées à une équipe de Sondage.' });
                }
            }

            if (refParc >= 0) {
                const { mine } = await verifierPassVipActif(client, userId);
                const errPlafAdd = await verifierPlafondDebitParcelle(client, userId, mine, refParc, candRes.rows);
                if (errPlafAdd) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: errPlafAdd });
                }
                const niv = Math.min(10, Math.max(1, parseInt(mine.niveau, 10) || 1));
                const palier = (niv - 1) * (parseFloat(cfg.profondeurParNiveauMetres) || 100);
                const maxP = (parseFloat(cfg.profondeurMaxForagePetit) || 20) + palier;
                const maxM = (parseFloat(cfg.profondeurMaxForageMoyen) || 40) + palier;
                const maxG = Math.min(1000, (parseFloat(cfg.profondeurMaxForageGeant) || 60) + palier);
                const prof = parseInt(mine.parcelles?.at(refParc)?.profondeurMetres, 10) || 20;
                for (const c of candRes.rows) {
                    if (normaliserMaillonLot(c.categorie) === 'Forage') {
                        const g = (c.gabarit || '').toLowerCase();
                        const capMax = g.includes('g') ? maxG : (g === 'moyen' ? maxM : maxP);
                        if (capMax < prof) {
                            await client.query('ROLLBACK');
                            return res.status(400).json({ error: `⛔ Foreuse ${c.nom} (${capMax} m) incompatible avec ce secteur (${prof} m).` });
                        }
                    }
                }
            }

            await client.query(
                `UPDATE player_fleet SET lot_id = $1, lot_nom = $2, lot_type = $3, parcelle_index = $4 WHERE owner_id = $5 AND id = ANY($6::int[])`,
                [lotId, ref.lot_nom, ref.lot_type, refParc, userId, idsAjouter]
            );
            const aDesForeusesAdd = candRes.rows.some(c => normaliserMaillonLot(c.categorie) === 'Forage');
            await logEquipement(client, userId, `➕ +${idsAjouter.length} engin(s) ajouté(s) au lot VIP "${ref.lot_nom}".`);
            await client.query('COMMIT');
            if (aDesForeusesAdd && refParc >= 0) await recalculerCarottageSecteur(userId, refParc);
            return res.json({ success: true, message: `➕ +${idsAjouter.length} engin(s) ajouté(s) au lot "${ref.lot_nom}" !` });
        }

        if (action === 'ADD_CHAINS') {
            const nbChainesAjouter = Math.max(1, parseInt(req.body.chainCount, 10) || 1);
            const membreSurTerrain = membres.find(m => m.statut === 'ACTIF' && parseInt(m.parcelle_index, 10) >= 0) || ref;
            const refParc = parseInt(membreSurTerrain.parcelle_index, 10);

            const dispoRes = await client.query(
                `SELECT * FROM player_fleet
                 WHERE owner_id = $1 AND statut = 'ACTIF' AND lot_id IS NULL
                   AND (parcelle_index = -1 OR parcelle_index = $2)
                 ORDER BY CASE WHEN parcelle_index = $2 THEN 0 ELSE 1 END, usure_actuelle ASC, id ASC
                 FOR UPDATE`,
                [userId, refParc]
            );
            const libres = dispoRes.rows;
            const idsAjouter = new Array();

            if (ref.lot_type === 'CHAINE_7' || ref.lot_type === 'DECAPAGE' || ref.lot_type === 'ROUTE') {
                const modele = ref.lot_type === 'CHAINE_7' ? MAILLONS_CHAINE_7 : (ref.lot_type === 'ROUTE' ? MAILLONS_ROUTE_3 : MAILLONS_DECAPAGE_3);
                for (let n = 0; n < nbChainesAjouter; n++) {
                    const tour = new Array();
                    for (const m of modele) {
                        const cand = libres.find(e => !idsAjouter.includes(e.id) && !tour.includes(e.id) && normaliserMaillonLot(e.categorie) === m);
                        if (!cand) {
                            await client.query('ROLLBACK');
                            return res.status(400).json({ error: `Matériel libre insuffisant (dépôt + secteur) pour ajouter ${nbChainesAjouter}× chaîne(s) complète(s) (manque : ${m}).` });
                        }
                        tour.push(cand.id);
                    }
                    idsAjouter.push(...tour);
                }
            } else if (ref.lot_type === 'SONDAGE') {
                const foreusesLibres = libres.filter(e => normaliserMaillonLot(e.categorie) === 'Forage');
                if (foreusesLibres.length < nbChainesAjouter) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `Seulement ${foreusesLibres.length} foreuse(s) libre(s) disponible(s).` });
                }
                idsAjouter.push(...foreusesLibres.slice(0, nbChainesAjouter).map(e => e.id));
            } else {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Ajout groupé réservé aux chaînes 7/7, équipes de décapage ou équipes de sondage.' });
            }

            if (refParc >= 0) {
                const { mine } = await verifierPassVipActif(client, userId);
                const enginsAjoutRes = await client.query(`SELECT categorie, vitesse_reglee_th, vitesse_max_th FROM player_fleet WHERE id = ANY($1::int[])`, [idsAjouter]);
                const errPlafondAjout = await verifierPlafondDebitParcelle(client, userId, mine, refParc, enginsAjoutRes.rows);
                if (errPlafondAjout) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: errPlafondAjout });
                }
            }

            await client.query(
                `UPDATE player_fleet SET lot_id = $1, lot_nom = $2, lot_type = $3, parcelle_index = $4 WHERE owner_id = $5 AND id = ANY($6::int[])`,
                [lotId, ref.lot_nom, ref.lot_type, refParc, userId, idsAjouter]
            );
            await client.query('COMMIT');
            return res.json({ success: true, message: `➕ +${nbChainesAjouter}× équipe(s) (${idsAjouter.length} engin(s)) ajoutée(s) au lot "${ref.lot_nom}" !` });
        }

        if (action === 'REPLACE_DEFECTIVE') {
            const targetId = Array.isArray(fleetIds) ? parseInt(fleetIds.at(0), 10) : parseInt(req.body.fleetId, 10);
            const defectueux = membres.find(m => Number(m.id) === targetId);
            if (!defectueux) {
                await client.query('ROLLBACK');
                return res.status(404).json({ error: 'Engin à remplacer introuvable dans ce lot.' });
            }
            if (defectueux.statut === 'ACTIF') {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `${defectueux.nom} est ACTIF : utilisez "Enlever" si vous souhaitez simplement le retirer.` });
            }

            const membreActifRef = membres.find(m => m.statut === 'ACTIF') || ref;
            const refParc = parseInt(membreActifRef.parcelle_index, 10);
            const emplacementsAutorises = refParc === -1 ? new Array(-1) : new Array(refParc, -1);
            const maillonCible = normaliserMaillonLot(defectueux.categorie);

            const dispoRes = await client.query(
                `SELECT * FROM player_fleet
                 WHERE owner_id = $1 AND statut = 'ACTIF' AND lot_id IS NULL AND parcelle_index = ANY($2::int[])
                 FOR UPDATE`,
                [userId, emplacementsAutorises]
            );

            const catCibleId = parseInt(defectueux.catalog_id, 10) || 0;
            const candidatsTries = [...dispoRes.rows].sort((a, b) => {
                const aSameCat = (parseInt(a.catalog_id, 10) || 0) === catCibleId ? 0 : 1;
                const bSameCat = (parseInt(b.catalog_id, 10) || 0) === catCibleId ? 0 : 1;
                if (aSameCat !== bSameCat) return aSameCat - bSameCat;
                const aSameParc = parseInt(a.parcelle_index, 10) === refParc ? 0 : 1;
                const bSameParc = parseInt(b.parcelle_index, 10) === refParc ? 0 : 1;
                if (aSameParc !== bSameParc) return aSameParc - bSameParc;
                const diffUsure = (parseFloat(a.usure_actuelle) || 0) - (parseFloat(b.usure_actuelle) || 0);
                return diffUsure !== 0 ? diffUsure : (Number(a.id) - Number(b.id));
            });

            const remplacant = candidatsTries.find(c => {
                if (ref.lot_type === 'HOMOGENE') {
                    return parseInt(c.catalog_id, 10) === parseInt(defectueux.catalog_id, 10) &&
                        Math.round(parseFloat(c.usure_actuelle) || 0) === Math.round(parseFloat(membreActifRef.usure_actuelle) || 0);
                }
                return normaliserMaillonLot(c.categorie) === maillonCible;
            });

            if (!remplacant) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Aucun engin libre compatible (${maillonCible}) disponible au dépôt ou sur ce secteur pour remplacer ${defectueux.nom}.` });
            }

            await client.query(
                `UPDATE player_fleet SET lot_id = NULL, lot_nom = NULL, lot_type = NULL WHERE owner_id = $1 AND id = $2`,
                [userId, defectueux.id]
            );
            await client.query(
                `UPDATE player_fleet SET lot_id = $1, lot_nom = $2, lot_type = $3, parcelle_index = $4 WHERE owner_id = $5 AND id = $6`,
                [lotId, ref.lot_nom, ref.lot_type, refParc, userId, remplacant.id]
            );
            await logEquipement(client, userId, `🔄 Remplacement dans le lot "${ref.lot_nom}" : #${defectueux.id} ${defectueux.nom} (${defectueux.statut}) remplacé par #${remplacant.id} ${remplacant.nom}.`);
            await client.query('COMMIT');
            return res.json({ success: true, message: `🔄 #${defectueux.id} ${defectueux.nom} retiré du lot et remplacé par #${remplacant.id} ${remplacant.nom} !` });
        }

        if (action === 'REMOVE') {
            const idsRetirer = Array.isArray(fleetIds)
                ? fleetIds.map(id => parseInt(id, 10)).filter(id => !isNaN(id) && id > 0)
                : new Array();
            if (idsRetirer.length === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Sélectionnez les engins à retirer du lot.' });
            }
            if (membres.length - idsRetirer.length <= 0) {
                await client.query(
                    `UPDATE player_fleet SET lot_id = NULL, lot_nom = NULL, lot_type = NULL WHERE owner_id = $1 AND lot_id = $2`,
                    [userId, lotId]
                );
                await client.query('COMMIT');
                return res.json({ success: true, message: `💥 Tous les engins ont été retirés : le lot "${ref.lot_nom}" a été dissous.` });
            }

            await client.query(
                `UPDATE player_fleet SET lot_id = NULL, lot_nom = NULL, lot_type = NULL WHERE owner_id = $1 AND lot_id = $2 AND id = ANY($3::int[])`,
                [userId, lotId, idsRetirer]
            );
            await client.query('COMMIT');
            return res.json({ success: true, message: `➖ ${idsRetirer.length} engin(s) retiré(s) du lot "${ref.lot_nom}".` });
        }

        if (action === 'SPLIT') {
            const k = Math.max(1, parseInt(splitCount, 10) || 1);
            let idsExtraire = new Array();

            if (ref.lot_type === 'CHAINE_7' || ref.lot_type === 'DECAPAGE' || ref.lot_type === 'ROUTE') {
                const modele = ref.lot_type === 'CHAINE_7' ? MAILLONS_CHAINE_7 : (ref.lot_type === 'ROUTE' ? MAILLONS_ROUTE_3 : MAILLONS_DECAPAGE_3);
                for (let n = 0; n < k; n++) {
                    const tour = new Array();
                    for (const m of modele) {
                        const cand = membres.find(e => !idsExtraire.includes(e.id) && !tour.includes(e.id) && normaliserMaillonLot(e.categorie) === m);
                        if (!cand) {
                            await client.query('ROLLBACK');
                            return res.status(400).json({ error: `Impossible d'extraire ${k}× chaîne(s) complète(s) de ce lot.` });
                        }
                        tour.push(cand.id);
                    }
                    idsExtraire.push(...tour);
                }
            } else {
                if (k >= membres.length) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `Indiquez un nombre strictement inférieur à la taille actuelle du lot (${membres.length}).` });
                }
                idsExtraire = membres.slice(-k).map(e => e.id);
            }

            if (idsExtraire.length >= membres.length) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Il doit rester au moins 1 engin ou 1 chaîne dans le lot d’origine après division.' });
            }

            const newLotId = `LOT_${userId}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
            const newNom = (nouveauNomSplit && String(nouveauNomSplit).trim())
                ? String(nouveauNomSplit).trim().slice(0, 80)
                : `${ref.lot_nom} — Division (${idsExtraire.length})`;

            await client.query(
                `UPDATE player_fleet SET lot_id = $1, lot_nom = $2 WHERE owner_id = $3 AND lot_id = $4 AND id = ANY($5::int[])`,
                [newLotId, newNom, userId, lotId, idsExtraire]
            );
            await client.query('COMMIT');
            return res.json({ success: true, message: `✂️ Lot divisé : "${newNom}" créé avec ${idsExtraire.length} engin(s) !` });
        }

        await client.query('ROLLBACK');
        res.status(400).json({ error: 'Action de modification inconnue.' });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur /vip-lots/modify :', err);
        res.status(500).json({ error: 'Erreur modification lot VIP : ' + (err.message || 'inconnue') });
    } finally {
        client.release();
    }
});

router.post('/vip-lots/action', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const { lotId, action, parcelleIndex } = req.body;
    const cfg = getGameConfig();

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { estVip, mine } = await verifierPassVipActif(client, userId);
        if (!estVip) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: '👑 Pass VIP actif requis.' });
        }

        const membresRes = await client.query(
            `SELECT f.*, COALESCE(c.prix_neuf, 5000) AS prix_neuf FROM player_fleet f LEFT JOIN equipment_catalog c ON c.id = f.catalog_id WHERE f.owner_id = $1 AND f.lot_id = $2 FOR UPDATE OF f`,
            [userId, lotId]
        );
        if (membresRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Lot introuvable.' });
        }
        const membres = membresRes.rows;
        const ref = membres.at(0);

        if (action === 'MOVE') {
            const pIdx = parseInt(parcelleIndex, 10);
            if (isNaN(pIdx) || pIdx < -1 || pIdx > 20) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Secteur cible invalide.' });
            }
            const prevIdx = parseInt(ref.parcelle_index, 10);

            const membresActifsMove = pIdx === -1 ? membres : membres.filter(e => e.statut === 'ACTIF');
            if (membresActifsMove.length === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Aucun engin ACTIF dans ce lot à déployer (tous sont en panne ou à l’atelier).' });
            }
            for (const e of membresActifsMove) {
                const errFor = await verifierForeuseDisponiblePourRetrait(client, userId, e);
                if (errFor) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: errFor });
                }
            }

            if (pIdx >= 0) {
                const parcelles = mine.parcelles || new Array();
                const pCible = parcelles.at(pIdx);
                const nomSec = pCible?.nom || `Secteur ${String.fromCharCode(65 + pIdx)}`;
                if (pCible && pCible.enAttenteNouveauFilon && pCible.nouveauFilonAt && Date.now() < Number(pCible.nouveauFilonAt)) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `⏳ ${nomSec} est en attente d'un nouveau filon.` });
                }

                const membresDebitMin = membresActifsMove.map(e => ({
                    ...e,
                    vitesse_reglee_th: Math.max(1, parseFloat(e.vitesse_min_th) || 1)
                }));
                const errPlafondLot = await verifierPlafondDebitParcelle(client, userId, mine, pIdx, membresDebitMin, lotId);
                if (errPlafondLot) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: errPlafondLot });
                }

                const niv = Math.min(10, Math.max(1, parseInt(mine.niveau, 10) || 1));
                const palier = (niv - 1) * (parseFloat(cfg.profondeurParNiveauMetres) || 100);
                const maxP = (parseFloat(cfg.profondeurMaxForagePetit) || 20) + palier;
                const maxM = (parseFloat(cfg.profondeurMaxForageMoyen) || 40) + palier;
                const maxG = Math.min(1000, (parseFloat(cfg.profondeurMaxForageGeant) || 60) + palier);
                const prof = parseInt(pCible?.profondeurMetres, 10) || 20;

                for (const e of membres) {
                    if (normaliserMaillonLot(e.categorie) === 'Forage') {
                        const g = (e.gabarit || '').toLowerCase();
                        const capMax = g.includes('g') ? maxG : (g === 'moyen' ? maxM : maxP);
                        if (capMax < prof) {
                            await client.query('ROLLBACK');
                            return res.status(400).json({ error: `⛔ Foreuse ${e.nom} (${capMax} m) incompatible avec ${nomSec} (${prof} m).` });
                        }
                    }
                }
            }

            const idsActifsMove = membresActifsMove.map(e => e.id);
            const nbIgnoresMove = membres.length - membresActifsMove.length;
            await client.query(
                `UPDATE player_fleet
                 SET parcelle_index = $1,
                     vitesse_reglee_th = COALESCE(vitesse_min_th, 1)
                 WHERE owner_id = $2 AND id = ANY($3::int[])`,
                [pIdx, userId, idsActifsMove]
            );
            const aDesForeuses = membresActifsMove.some(e => normaliserMaillonLot(e.categorie) === 'Forage');
            await client.query('COMMIT');
            if (aDesForeuses) {
                if (prevIdx >= 0 && prevIdx !== pIdx) await recalculerCarottageSecteur(userId, prevIdx);
                if (pIdx >= 0) await recalculerCarottageSecteur(userId, pIdx);
            }
            const destNom = pIdx === -1 ? 'au Dépôt' : `sur ${mine.parcelles?.at(pIdx)?.nom || `Secteur ${String.fromCharCode(65 + pIdx)}`}`;
            const infoAtelier = nbIgnoresMove > 0 ? ` (${nbIgnoresMove} engin(s) en panne/atelier laissé(s) sur place)` : '';
            return res.json({ success: true, message: `🚀 Lot "${ref.lot_nom}" (${idsActifsMove.length} engin(s)) déployé ${destNom}${infoAtelier} !` });
        }

        if (action === 'SYNC_SPEED') {
            const prodMembres = membres.filter(e => detecterEtapeCategorie(e.categorie) !== null);
            if (prodMembres.length === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Ce lot ne contient aucun engin à variateur de cadence t/h.' });
            }
            const maxParEtape = {};
            for (const e of prodMembres) {
                const et = detecterEtapeCategorie(e.categorie);
                maxParEtape[et] = (maxParEtape[et] || 0) + (parseFloat(e.vitesse_max_th) || 5);
            }
            const cibleTh = Math.min(...Object.values(maxParEtape));
            for (const et of Object.keys(maxParEtape)) {
                const grp = prodMembres.filter(e => detecterEtapeCategorie(e.categorie) === et);
                const ratio = Math.min(1, cibleTh / Math.max(1, maxParEtape[et]));
                for (const e of grp) {
                    const vMin = parseFloat(e.vitesse_min_th) || 2;
                    const vMax = parseFloat(e.vitesse_max_th) || 5;
                    const vReg = Math.max(vMin, Math.min(vMax, Math.round(vMax * ratio)));
                    await client.query(`UPDATE player_fleet SET vitesse_reglee_th = $1 WHERE id = $2`, [vReg, e.id]);
                }
            }
            await client.query('COMMIT');
            return res.json({ success: true, message: `⚡ Cadence du lot "${ref.lot_nom}" synchronisée sur ${Math.round(cibleTh)} t/h !` });
        }

        if (action === 'REPAIR') {
            const tauxRev = parseFloat(cfg.tauxRevisionUsurePct) || 0.35;
            let coutTotal = 0;
            const aReviser = new Array();
            for (const e of membres) {
                const u = parseFloat(e.usure_actuelle) || 0;
                if (u > 0 && e.statut === 'ACTIF') {
                    const c = Math.max(50, Math.round((parseFloat(e.prix_neuf) || 5000) * tauxRev * (u / 100)));
                    coutTotal += c;
                    aReviser.push(e.id);
                }
            }
            if (aReviser.length === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Tous les engins actifs de ce lot sont déjà à 0 % d’usure.' });
            }
            const argent = parseFloat(mine.argent) || 0;
            if (argent < coutTotal) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Trésorerie insuffisante pour réviser tout le lot (${coutTotal.toLocaleString()} € requis).` });
            }
            await client.query(`UPDATE mines SET argent = argent - $1 WHERE user_id = $2`, [coutTotal, userId]);
            await client.query(`UPDATE player_fleet SET usure_actuelle = 0 WHERE owner_id = $1 AND id = ANY($2::int[])`, [userId, aReviser]);
            await logEquipement(client, userId, `🔧 Révision groupée du lot "${ref.lot_nom}" (${aReviser.length} engin(s) remis à 0 %, -${coutTotal.toLocaleString()} €).`);
            await client.query('COMMIT');
            return res.json({ success: true, message: `🔧 Lot "${ref.lot_nom}" révisé (${aReviser.length} engin(s) remis à 0 % pour ${coutTotal.toLocaleString()} €) !` });
        }

        if (action === 'FIX_BREAKDOWN') {
            const enPanne = membres.filter(e => e.statut === 'EN_PANNE');
            if (enPanne.length === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Aucun engin en panne dans ce lot.' });
            }
            const mInfoRes = await client.query('SELECT pieces_stock, mecaniciens, conducteurs FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
            const mInfo = mInfoRes.rows.at(0);
            const stock = { ...(mInfo.pieces_stock || {}) };
            const totalMeca = parseInt(mInfo.mecaniciens, 10) || 0;
            const totalCond = parseInt(mInfo.conducteurs, 10) || 0;
            const condParEngin = parseInt(cfg.conducteursRequisParEngin, 10) || 2;

            const enCoursRes = await client.query(
                `SELECT id, reparation_grue_id FROM player_fleet WHERE owner_id = $1 AND statut = 'EN_REPARATION' AND reparation_fin_at > NOW()`,
                [userId]
            );
            let mecaOccupes = enCoursRes.rows.length;
            const gruesOccupIds = new Set(enCoursRes.rows.map(r => parseInt(r.reparation_grue_id, 10)).filter(id => !isNaN(id) && id > 0));
            const gruesDispoRes = await client.query(
                `SELECT id, gabarit FROM player_fleet WHERE owner_id = $1 AND statut = 'ACTIF' AND LOWER(categorie) LIKE '%levag%'
                 UNION ALL
                 SELECT -r.id AS id, COALESCE(f.gabarit, c.gabarit, 'Moyen') AS gabarit
                 FROM active_rentals r
                 LEFT JOIN player_fleet f ON f.id = r.fleet_id
                 LEFT JOIN equipment_catalog c ON c.id = r.catalog_id
                 WHERE r.renter_id = $1 AND r.statut = 'EN_COURS' AND LOWER(r.categorie) LIKE '%levag%'
                 ORDER BY id ASC`,
                [userId]
            );

            let reparesCount = 0;
            for (const eng of enPanne) {
                if (mecaOccupes >= totalMeca) break;
                const sansAccLot = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
                const famNorm = FAMILLES_MATERIEL.find(f => sansAccLot(eng.categorie).includes(sansAccLot(f))) || 'Excavation';
                const gabRawLot = sansAccLot(eng.gabarit || 'Moyen');
                const gabNorm = gabRawLot === 'petit' ? 'Petit' : (gabRawLot.includes('g') ? 'Géant' : 'Moyen');
                const stockKey = `${famNorm}:${gabNorm}`;
                const piecesReq = parseInt(eng.pieces_panne, 10) || 1;
                if ((parseInt(stock[stockKey], 10) || 0) < piecesReq) continue;

                const catL = (eng.categorie || '').toLowerCase();
                const isGrue = catL.includes('levag') || catL.includes('grue');
                let grueId = null;
                if (!isGrue) {
                    const nivReq = niveauGabarit(gabNorm);
                    const grueLibre = gruesDispoRes.rows.find(g => niveauGabarit(g.gabarit) >= nivReq && !gruesOccupIds.has(parseInt(g.id, 10)));
                    if (!grueLibre) continue;
                    if (totalCond < (gruesOccupIds.size + 1) * condParEngin) continue;
                    grueId = parseInt(grueLibre.id, 10);
                    gruesOccupIds.add(grueId);
                }

                const gabL = gabNorm.toLowerCase();
                let dureeH = parseFloat(cfg.dureeReparationMoyenH) || 2;
                if (gabL === 'petit') dureeH = parseFloat(cfg.dureeReparationPetitH) || 1;
                else if (gabL.includes('g')) dureeH = parseFloat(cfg.dureeReparationGeantH) || 4;
                const finAt = new Date(Date.now() + dureeH * 3600 * 1000);

                stock[stockKey] = (parseInt(stock[stockKey], 10) || 0) - piecesReq;
                mecaOccupes += 1;
                reparesCount += 1;

                await client.query(
                    `UPDATE player_fleet SET statut = 'EN_REPARATION', panne_gravite = 0, panne_motif = '', parcelle_index = -1, reparation_fin_at = $1, reparation_grue_id = $2 WHERE id = $3`,
                    [finAt, grueId, eng.id]
                );
            }

            if (reparesCount === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Impossible de lancer les réparations du lot (vérifiez vos pièces détachées, mécaniciens et grues libres).' });
            }

            await client.query('UPDATE mines SET pieces_stock = $1 WHERE user_id = $2', [JSON.stringify(stock), userId]);
            await logEquipement(client, userId, `🚨 Dépannage groupé du lot "${ref.lot_nom}" : ${reparesCount}/${enPanne.length} engin(s) envoyé(s) en atelier.`);
            await client.query('COMMIT');
            return res.json({ success: true, message: `🚨 Dépannage du lot "${ref.lot_nom}" : ${reparesCount}/${enPanne.length} engin(s) envoyé(s) en atelier !` });
        }

        await client.query('ROLLBACK');
        res.status(400).json({ error: 'Action sur le lot inconnue.' });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur /vip-lots/action :', err);
        res.status(500).json({ error: 'Erreur exécution action lot VIP' });
    } finally {
        client.release();
    }
});

module.exports = router;


