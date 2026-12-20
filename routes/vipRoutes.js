const express = require('express');
const router = express.Router();
const { pool } = require('../config/db');
const { getGameConfig } = require('../config/gameConfig');

function getStripeClient() {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) return null;
    const Stripe = require('stripe');
    return new Stripe(key);
}

function getSessionUserId(req) {
    if (!req.session) return null;
    if (req.session.userId) return req.session.userId;
    if (req.session.user && req.session.user.id) return req.session.user.id;
    return null;
}

function requireAuth(req, res, next) {
    const uid = getSessionUserId(req);
    if (!uid) return res.status(401).json({ error: 'Non connecté' });
    req.session.userId = uid;
    next();
}

function construirePacksStripe(cfg) {
    return [
        {
            id: 'PACK_1',
            nom: 'Pack Prospecteur',
            euros: +(parseFloat(cfg.vipPack1Euros) || 4.99).toFixed(2),
            jetons: parseInt(cfg.vipPack1Jetons, 10) || 100,
            badge: 'Découverte'
        },
        {
            id: 'PACK_2',
            nom: 'Pack Compagnie Minière',
            euros: +(parseFloat(cfg.vipPack2Euros) || 9.99).toFixed(2),
            jetons: parseInt(cfg.vipPack2Jetons, 10) || 230,
            badge: 'Populaire (+15%)'
        },
        {
            id: 'PACK_3',
            nom: 'Pack Magnat de l’Or',
            euros: +(parseFloat(cfg.vipPack3Euros) || 24.99).toFixed(2),
            jetons: parseInt(cfg.vipPack3Jetons, 10) || 650,
            badge: 'Meilleure offre (+30%)'
        }
    ];
}

// 1. ÉTAT COMPLET DE L'ESPACE VIP & BOUTIQUE
router.get('/state', requireAuth, async (req, res) => {
    try {
        const cfg = getGameConfig();
        const userId = req.session.userId;

        const mineRes = await pool.query(
            `SELECT vip_tokens, vip_until, vip_turbo_until,
                    COALESCE(vip_bot_mode, 0) AS vip_bot_mode, vip_bot_until,
                    COALESCE(vip_bot_paused, FALSE) AS vip_bot_paused,
                    COALESCE(vip_bot_remaining_ms, 0) AS vip_bot_remaining_ms,
                    COALESCE(vip_bot_min_purete, 3.0) AS vip_bot_min_purete,
                    stock_or, COALESCE(niveau, 1) AS niveau
             FROM mines WHERE user_id = $1`,
            [userId]
        );
        const txRes = await pool.query(
            `SELECT id, type_tx, montant_euros, jetons_delta, details, created_at
             FROM vip_transactions
             WHERE user_id = $1
             ORDER BY created_at DESC LIMIT 20`,
            [userId]
        );

        const mine = mineRes.rows.at(0) || {};
        const now = Date.now();
        const vipUntilMs = mine.vip_until ? new Date(mine.vip_until).getTime() : 0;
        const turboUntilMs = mine.vip_turbo_until ? new Date(mine.vip_turbo_until).getTime() : 0;
        const botModeNum = parseInt(mine.vip_bot_mode, 10) || 0;
        const botPaused = Boolean(mine.vip_bot_paused) && botModeNum > 0 && (Number(mine.vip_bot_remaining_ms) || 0) > 0;
        const botUntilMs = mine.vip_bot_until ? new Date(mine.vip_bot_until).getTime() : 0;
        const botActif = botModeNum > 0 && (botPaused || botUntilMs > now);

        res.json({
            stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
            stripeTestMode: String(process.env.STRIPE_SECRET_KEY || '').startsWith('sk_test_'),
            vipTokens: parseInt(mine.vip_tokens, 10) || 0,
            stockOr: parseFloat(mine.stock_or) || 0,
            vipActif: vipUntilMs > now,
            vipUntil: vipUntilMs > now ? mine.vip_until : null,
            turboActif: turboUntilMs > now,
            turboUntil: turboUntilMs > now ? mine.vip_turbo_until : null,
            botActif,
            botPaused,
            botRemainingMs: botPaused ? Math.max(0, Number(mine.vip_bot_remaining_ms) || 0) : Math.max(0, botUntilMs - now),
            botMode: botActif ? botModeNum : 0,
            botUntil: (botActif && !botPaused) ? mine.vip_bot_until : null,
            botMinPurete: +(parseFloat(mine.vip_bot_min_purete) || parseFloat(cfg.vipBotDefautMinPurete) || 3.0).toFixed(2),
            packs: construirePacksStripe(cfg),
            boutique: {
                coutPass30j: parseInt(cfg.vipCoutPass30jJetons, 10) || 150,
                bonusConcessions: parseInt(cfg.vipBonusConcessions, 10) || 2,
                bonusVitesseForagePct: Math.round((parseFloat(cfg.vipBonusVitesseForagePct) || 0.20) * 100),
                bonusOrPct: Math.round((parseFloat(cfg.vipBonusOrPct) || 0.10) * 100),
                reductionUsurePct: Math.round((parseFloat(cfg.vipReductionUsurePct) || 0.15) * 100),
                reductionConsoPct: Math.round((parseFloat(cfg.vipReductionConsoPct) || 0.05) * 100),
                coutTurbo24h: parseInt(cfg.vipCoutTurbo24hJetons, 10) || 60,
                bonusTurboPct: Math.round((parseFloat(cfg.vipBonusTurboPct) || 0.20) * 100),
                coutPackPieces: parseInt(cfg.vipCoutPackPiecesJetons, 10) || 40,
                coutRevisionExpress: parseInt(cfg.vipCoutRevisionExpressJetons, 10) || 35,
                reductionUsureExpressPct: parseInt(cfg.vipReductionUsureExpressPct, 10) || 25,
                coutCaisseUrgence: parseInt(cfg.vipCoutCaisseUrgenceJetons, 10) || 50,
                montantCaisseUrgence: Math.round((parseFloat(cfg.vipMontantCaisseUrgenceBase) || 25000) * Math.max(1, parseInt(mine.niveau, 10) || 1)),
                grammesOrParJeton: parseFloat(cfg.vipGrammesOrParJeton) || 0,
                coutBotMode1: parseInt(cfg.vipCoutBotMode1Jetons, 10) || 50,
                coutBotMode2: parseInt(cfg.vipCoutBotMode2Jetons, 10) || 120,
                coutBotMode3: parseInt(cfg.vipCoutBotMode3Jetons, 10) || 250,
                dureeBotJours: parseInt(cfg.vipDureeBotJours, 10) || 7,
                defautMinPurete: +(parseFloat(cfg.vipBotDefautMinPurete) || 3.0).toFixed(2)
            },
            transactions: txRes.rows
        });
    } catch (err) {
        console.error('Erreur GET /api/vip/state :', err);
        res.status(500).json({ error: 'Erreur chargement Espace VIP' });
    }
});

// 2. CRÉATION SESSION STRIPE CHECKOUT
router.post('/create-checkout', requireAuth, async (req, res) => {
    const stripe = getStripeClient();
    if (!stripe) {
        return res.status(503).json({
            error: 'Le paiement en ligne Stripe n’est pas encore activé par l’administrateur (clé STRIPE_SECRET_KEY manquante).'
        });
    }

    const { packId } = req.body;
    const cfg = getGameConfig();
    const pack = construirePacksStripe(cfg).find(p => p.id === packId);
    if (!pack) {
        return res.status(400).json({ error: 'Pack de jetons invalide.' });
    }

    try {
        const userId = req.session.userId;
        const userRes = await pool.query('SELECT username, email FROM users WHERE id = $1', [userId]);
        const user = userRes.rows.at(0);
        const baseUrl = `${req.protocol}://${req.get('host')}`;

        const session = await stripe.checkout.sessions.create({
            mode: 'payment',
            customer_email: user?.email || undefined,
            line_items: [
                {
                    price_data: {
                        currency: 'eur',
                        product_data: {
                            name: `Gold Mine — ${pack.nom} (${pack.jetons} Jetons VIP)`,
                            description: `Crédit instantané de ${pack.jetons} Jetons VIP sur le compte PDG ${user?.username || ''}`
                        },
                        unit_amount: Math.round(pack.euros * 100)
                    },
                    quantity: 1
                }
            ],
            metadata: {
                userId: String(userId),
                packId: pack.id,
                jetons: String(pack.jetons),
                euros: String(pack.euros)
            },
            success_url: `${baseUrl}/game.html?vip_payment=success&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${baseUrl}/game.html?vip_payment=cancel`
        });

        res.json({ success: true, url: session.url });
    } catch (err) {
        console.error('Erreur Stripe create-checkout :', err);
        res.status(500).json({ error: 'Impossible d’initialiser le paiement Stripe : ' + err.message });
    }
});

async function crediterSessionStripe(session) {
    if (!session || session.payment_status !== 'paid') return { credited: false };
    const userId = parseInt(session.metadata?.userId, 10);
    const jetons = parseInt(session.metadata?.jetons, 10) || 0;
    const euros = parseFloat(session.metadata?.euros) || 0;

    if (userId <= 0 || jetons <= 0) return { credited: false };

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const insTx = await client.query(
            `INSERT INTO vip_transactions (user_id, type_tx, stripe_session_id, montant_euros, jetons_delta, details)
             VALUES ($1, 'STRIPE', $2, $3, $4, $5)
             ON CONFLICT (stripe_session_id) DO NOTHING
             RETURNING id`,
            [userId, session.id, euros, jetons, `💳 Achat Stripe (${euros.toFixed(2)} €) : +${jetons} Jetons VIP`]
        );

        let newlyCredited = false;
        if (insTx.rows.length > 0) {
            newlyCredited = true;
            await client.query(
                'UPDATE mines SET vip_tokens = COALESCE(vip_tokens, 0) + $1 WHERE user_id = $2',
                [jetons, userId]
            );
            const uRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
            if (uRes.rows.length > 0) {
                await client.query(
                    `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'VIP', $3)`,
                    [userId, uRes.rows.at(0).username, `👑 Boutique Stripe : +${jetons} Jetons VIP crédités (${euros.toFixed(2)} €) !`]
                );
            }
        }
        await client.query('COMMIT');
        return { credited: true, newlyCredited, jetons };
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

router.post('/verify-session', requireAuth, async (req, res) => {
    const stripe = getStripeClient();
    const { sessionId } = req.body;
    if (!stripe || !sessionId) {
        return res.status(400).json({ error: 'Session Stripe invalide.' });
    }
    try {
        const session = await stripe.checkout.sessions.retrieve(sessionId);
        if (String(session.metadata?.userId) !== String(req.session.userId)) {
            return res.status(403).json({ error: 'Cette session ne correspond pas à votre compte.' });
        }
        const result = await crediterSessionStripe(session);
        if (!result.credited) {
            return res.status(400).json({ error: 'Paiement non encore validé par Stripe.' });
        }
        res.json({
            success: true,
            message: result.newlyCredited
                ? `👑 Paiement confirmé : +${result.jetons} Jetons VIP crédités sur votre compte !`
                : `👑 Vos ${result.jetons} Jetons VIP ont déjà été crédités !`
        });
    } catch (err) {
        console.error('Erreur /api/vip/verify-session :', err);
        res.status(500).json({ error: 'Erreur vérification paiement Stripe : ' + err.message });
    }
});

// 3. WEBHOOK OFFICIEL STRIPE (MONTÉ EN EXPRESS.RAW DANS SERVER.JS)
async function stripeWebhookHandler(req, res) {
    const stripe = getStripeClient();
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!stripe || !webhookSecret) {
        return res.status(400).send('Webhook Stripe non configuré.');
    }

    let event;
    try {
        const sig = req.headers['stripe-signature'];
        event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);
    } catch (err) {
        console.error('Signature webhook Stripe invalide :', err.message);
        return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    if (event.type === 'checkout.session.completed') {
        try {
            await crediterSessionStripe(event.data.object);
        } catch (err) {
            console.error('Erreur crédit webhook Stripe :', err);
            return res.status(500).send('Erreur traitement base de données');
        }
    }

    res.json({ received: true });
}

// 4. CONVERSION D'OR DU COFFRE EN JETONS VIP
router.post('/convert-gold', requireAuth, async (req, res) => {
    const cfg = getGameConfig();
    const grParJeton = parseFloat(cfg.vipGrammesOrParJeton) || 0;
    if (grParJeton <= 0) {
        return res.status(400).json({ error: 'La conversion d’or en Jetons VIP est désactivée.' });
    }

    const jetonsVoulus = Math.max(1, Math.floor(parseInt(req.body.jetons, 10) || 0));
    const orRequis = +(jetonsVoulus * grParJeton).toFixed(2);
    const userId = req.session.userId;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query('SELECT stock_or FROM mines WHERE user_id = $1 FOR UPDATE', [userId]);
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const stockOr = parseFloat(mineRes.rows.at(0)?.stock_or) || 0;

        if (stockOr < orRequis) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Stock d’or insuffisant (${orRequis.toLocaleString()} g requis dans votre coffre).` });
        }

        await client.query(
            'UPDATE mines SET stock_or = stock_or - $1, vip_tokens = COALESCE(vip_tokens, 0) + $2 WHERE user_id = $3',
            [orRequis, jetonsVoulus, userId]
        );
        const msg = `🪙 Conversion Or → VIP : ${orRequis.toLocaleString()} g échangés contre +${jetonsVoulus} Jeton(s) VIP !`;
        await client.query(
            `INSERT INTO vip_transactions (user_id, type_tx, jetons_delta, details) VALUES ($1, 'CONVERSION_OR', $2, $3)`,
            [userId, jetonsVoulus, msg]
        );
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'VIP', $3)`,
            [userId, userRes.rows.at(0).username, msg]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'Erreur lors de la conversion d’or' });
    } finally {
        client.release();
    }
});

// 5. ACHAT D'AVANTAGES EN JETONS VIP (PASS VIP 30J, TURBO 24H, PACK PIÈCES)
router.post('/buy-item', requireAuth, async (req, res) => {
    const { itemId } = req.body;
    const cfg = getGameConfig();
    const userId = req.session.userId;

    let coutJetons = 0;
    let libelle = '';
    if (itemId === 'PASS_VIP_30J') {
        coutJetons = parseInt(cfg.vipCoutPass30jJetons, 10) || 150;
        libelle = 'Pass VIP 30 jours';
    } else if (itemId === 'TURBO_24H') {
        coutJetons = parseInt(cfg.vipCoutTurbo24hJetons, 10) || 60;
        libelle = 'Booster Turbo Extraction 24h';
    } else if (itemId === 'PACK_PIECES') {
        coutJetons = parseInt(cfg.vipCoutPackPiecesJetons, 10) || 40;
        libelle = 'Pack Logistique (+5 pièces de chaque gabarit)';
    } else if (itemId === 'REVISION_EXPRESS') {
        coutJetons = parseInt(cfg.vipCoutRevisionExpressJetons, 10) || 35;
        libelle = `Révision Express d’Atelier (-${parseInt(cfg.vipReductionUsureExpressPct, 10) || 25}% usure flotte)`;
    } else if (itemId === 'CAISSE_URGENCE') {
        coutJetons = parseInt(cfg.vipCoutCaisseUrgenceJetons, 10) || 50;
        libelle = 'Caisse de Trésorerie d’Urgence';
    } else if (itemId === 'BOT_MODE_1' || itemId === 'BOT_MODE_2' || itemId === 'BOT_MODE_3') {
        const dureeJ = Math.max(1, parseInt(cfg.vipDureeBotJours, 10) || 7);
        if (itemId === 'BOT_MODE_1') {
            coutJetons = parseInt(cfg.vipCoutBotMode1Jetons, 10) || 50;
            libelle = `Contremaître IA — Mode 1 Éco / Maintenance (${dureeJ}j)`;
        } else if (itemId === 'BOT_MODE_2') {
            coutJetons = parseInt(cfg.vipCoutBotMode2Jetons, 10) || 120;
            libelle = `Contremaître IA — Mode 2 Standard / Exploitation (${dureeJ}j)`;
        } else {
            coutJetons = parseInt(cfg.vipCoutBotMode3Jetons, 10) || 250;
            libelle = `Contremaître IA — Mode 3 Intégral / Autonome (${dureeJ}j)`;
        }
    } else {
        return res.status(400).json({ error: 'Article VIP inconnu.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query(
            'SELECT vip_tokens, vip_until, vip_turbo_until, vip_bot_mode, vip_bot_until, COALESCE(vip_bot_paused, FALSE) AS vip_bot_paused, COALESCE(vip_bot_remaining_ms, 0) AS vip_bot_remaining_ms, pieces_stock, COALESCE(niveau, 1) AS niveau FROM mines WHERE user_id = $1 FOR UPDATE',
            [userId]
        );
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mine = mineRes.rows.at(0);
        const solde = parseInt(mine.vip_tokens, 10) || 0;

        if (solde < coutJetons) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Jetons VIP insuffisants (${coutJetons} requis, vous en avez ${solde}).` });
        }

        if (itemId === 'PASS_VIP_30J') {
            const baseMs = (mine.vip_until && new Date(mine.vip_until).getTime() > Date.now())
                ? new Date(mine.vip_until).getTime()
                : Date.now();
            const nouvelleFin = new Date(baseMs + 30 * 24 * 3600 * 1000);
            await client.query(
                'UPDATE mines SET vip_tokens = vip_tokens - $1, vip_until = $2 WHERE user_id = $3',
                [coutJetons, nouvelleFin, userId]
            );
        } else if (itemId === 'TURBO_24H') {
            const baseMs = (mine.vip_turbo_until && new Date(mine.vip_turbo_until).getTime() > Date.now())
                ? new Date(mine.vip_turbo_until).getTime()
                : Date.now();
            const nouvelleFin = new Date(baseMs + 24 * 3600 * 1000);
            await client.query(
                'UPDATE mines SET vip_tokens = vip_tokens - $1, vip_turbo_until = $2 WHERE user_id = $3',
                [coutJetons, nouvelleFin, userId]
            );
        } else if (itemId === 'PACK_PIECES') {
            const stock = (mine.pieces_stock && typeof mine.pieces_stock === 'object') ? { ...mine.pieces_stock } : {};
            const familles = ['Forage', 'Décapage', 'Excavation', 'Transport', 'Chargement', 'Trémie', 'Convoyeur', 'Traitement', 'Lavage', 'Levage'];
            const gabarits = ['Petit', 'Moyen', 'Géant'];
            for (const fam of familles) {
                for (const gab of gabarits) {
                    const cle = `${fam}:${gab}`;
                    stock[cle] = (parseInt(stock[cle], 10) || 0) + 5;
                }
            }
            await client.query(
                'UPDATE mines SET vip_tokens = vip_tokens - $1, pieces_stock = $2 WHERE user_id = $3',
                [coutJetons, JSON.stringify(stock), userId]
            );
        } else if (itemId === 'REVISION_EXPRESS') {
            const gainUsure = Math.max(1, parseInt(cfg.vipReductionUsureExpressPct, 10) || 25);
            await client.query(
                'UPDATE mines SET vip_tokens = vip_tokens - $1, usure = GREATEST(0, usure - $2) WHERE user_id = $3',
                [coutJetons, gainUsure, userId]
            );
            await client.query(
                `UPDATE player_fleet SET usure_actuelle = GREATEST(0, usure_actuelle - $1) WHERE owner_id = $2 AND statut IN ('ACTIF', 'INACTIF')`,
                [gainUsure, userId]
            );
        } else if (itemId === 'CAISSE_URGENCE') {
            const niv = Math.max(1, parseInt(mine.niveau, 10) || 1);
            const montant = Math.round((parseFloat(cfg.vipMontantCaisseUrgenceBase) || 25000) * niv);
            libelle = `Caisse de Trésorerie d’Urgence (+${montant.toLocaleString()} €)`;
            await client.query(
                'UPDATE mines SET vip_tokens = vip_tokens - $1, argent = argent + $2 WHERE user_id = $3',
                [coutJetons, montant, userId]
            );
        } else if (itemId === 'BOT_MODE_1' || itemId === 'BOT_MODE_2' || itemId === 'BOT_MODE_3') {
            const modeNum = itemId === 'BOT_MODE_1' ? 1 : (itemId === 'BOT_MODE_2' ? 2 : 3);
            const dureeJ = Math.max(1, parseInt(cfg.vipDureeBotJours, 10) || 7);
            const curMode = parseInt(mine.vip_bot_mode, 10) || 0;
            const curPaused = Boolean(mine.vip_bot_paused);
            const curRemMs = Math.max(0, Number(mine.vip_bot_remaining_ms) || 0);
            const curUntilMs = mine.vip_bot_until ? new Date(mine.vip_bot_until).getTime() : 0;
            let baseMs = Date.now();
            if (curMode === modeNum) {
                if (curPaused && curRemMs > 0) baseMs = Date.now() + curRemMs;
                else if (curUntilMs > Date.now()) baseMs = curUntilMs;
            }
            const nouvelleFin = new Date(baseMs + dureeJ * 24 * 3600 * 1000);
            await client.query(
                'UPDATE mines SET vip_tokens = vip_tokens - $1, vip_bot_mode = $2, vip_bot_until = $3, vip_bot_paused = FALSE, vip_bot_remaining_ms = 0 WHERE user_id = $4',
                [coutJetons, modeNum, nouvelleFin, userId]
            );
        }

        const msg = `👑 Achat Boutique VIP : ${libelle} (-${coutJetons} Jetons VIP)`;
        await client.query(
            `INSERT INTO vip_transactions (user_id, type_tx, jetons_delta, details) VALUES ($1, 'ACHAT_BOUTIQUE', $2, $3)`,
            [userId, -coutJetons, msg]
        );
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'VIP', $3)`,
            [userId, userRes.rows.at(0).username, msg]
        );

        await client.query('COMMIT');
        res.json({ success: true, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /api/vip/buy-item :', err);
        res.status(500).json({ error: 'Erreur lors de l’achat en boutique VIP' });
    } finally {
        client.release();
    }
});

// 6. RÉGLAGE DU SEUIL DE TENEUR MINIMALE POUR LE CONTREMAÎTRE IA (MODE 3)
router.post('/bot-settings', requireAuth, async (req, res) => {
    const minPureteRaw = parseFloat(req.body.minPurete);
    if (isNaN(minPureteRaw) || minPureteRaw < 0.5 || minPureteRaw > 25) {
        return res.status(400).json({ error: 'Teneur minimale invalide (doit être comprise entre 0.5 et 25 g/t).' });
    }
    const minPurete = +(minPureteRaw.toFixed(2));
    const userId = req.session.userId;

    try {
        await pool.query(
            'UPDATE mines SET vip_bot_min_purete = $1 WHERE user_id = $2',
            [minPurete, userId]
        );
        const uRes = await pool.query('SELECT username FROM users WHERE id = $1', [userId]);
        if (uRes.rows.length > 0) {
            await pool.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'VIP', $3)`,
                [userId, uRes.rows.at(0).username, `🤖 Réglage Contremaître IA Mode 3 : refus automatique des fosses < ${minPurete} g/t.`]
            );
        }
        res.json({ success: true, minPurete, message: `🤖 Seuil du Contremaître IA enregistré : refus des fosses < ${minPurete} g/t.` });
    } catch (err) {
        console.error('Erreur POST /api/vip/bot-settings :', err);
        res.status(500).json({ error: 'Erreur lors de la sauvegarde du réglage IA' });
    }
});

// 7. MISE EN PAUSE / REPRISE DU CONTREMAÎTRE IA AVEC CONSERVATION DU TEMPS RESTANT
router.post('/toggle-bot-pause', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mineRes = await client.query(
            `SELECT COALESCE(vip_bot_mode, 0) AS vip_bot_mode, vip_bot_until,
                    COALESCE(vip_bot_paused, FALSE) AS vip_bot_paused,
                    COALESCE(vip_bot_remaining_ms, 0) AS vip_bot_remaining_ms
             FROM mines WHERE user_id = $1 FOR UPDATE`,
            [userId]
        );
        const userRes = await client.query('SELECT username FROM users WHERE id = $1', [userId]);
        const mine = mineRes.rows.at(0);
        const modeNum = parseInt(mine?.vip_bot_mode, 10) || 0;

        if (modeNum <= 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Aucun Contremaître IA actif ou en pause sur votre compte.' });
        }

        const estEnPause = Boolean(mine.vip_bot_paused);
        const now = Date.now();
        let msg = '';

        if (!estEnPause) {
            const untilMs = mine.vip_bot_until ? new Date(mine.vip_bot_until).getTime() : 0;
            const resteMs = Math.max(0, untilMs - now);
            if (resteMs <= 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Votre contrat Contremaître IA est déjà expiré.' });
            }
            await client.query(
                `UPDATE mines SET vip_bot_paused = TRUE, vip_bot_remaining_ms = $1, vip_bot_until = NULL WHERE user_id = $2`,
                [resteMs, userId]
            );
            const hRest = Math.floor(resteMs / 3600000);
            const mRest = Math.floor((resteMs % 3600000) / 60000);
            msg = `⏸️ Contremaître IA mis en pause — ${hRest}h ${String(mRest).padStart(2, '0')}m conservées intactes.`;
        } else {
            const resteMs = Math.max(0, Number(mine.vip_bot_remaining_ms) || 0);
            if (resteMs <= 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Aucun temps restant à réactiver.' });
            }
            const nouvelleFin = new Date(now + resteMs);
            await client.query(
                `UPDATE mines SET vip_bot_paused = FALSE, vip_bot_remaining_ms = 0, vip_bot_until = $1 WHERE user_id = $2`,
                [nouvelleFin, userId]
            );
            const hRest = Math.floor(resteMs / 3600000);
            const mRest = Math.floor((resteMs % 3600000) / 60000);
            msg = `▶️ Contremaître IA réactivé — ${hRest}h ${String(mRest).padStart(2, '0')}m restantes remises en service !`;
        }

        if (userRes.rows.length > 0) {
            await client.query(
                `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'VIP', $3)`,
                [userId, userRes.rows.at(0).username, msg]
            );
        }

        await client.query('COMMIT');
        res.json({ success: true, paused: !estEnPause, message: msg });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /api/vip/toggle-bot-pause :', err);
        res.status(500).json({ error: 'Erreur lors de la mise en pause/reprise du Contremaître IA' });
    } finally {
        client.release();
    }
});

module.exports = { router, stripeWebhookHandler };
