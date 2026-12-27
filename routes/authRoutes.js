const express = require('express');
const bcrypt = require('bcrypt');
const { pool } = require('../config/db');
const { getGameConfig, genererParcellesInitiales } = require('../config/gameConfig');
const { genererCodeSecurite, nettoyerEmail, TEXTES_SECOURS } = require('../utils/helpers');
const { envoyerEmail } = require('../utils/mailer');
const { logJoueur } = require('../utils/logger');

const router = express.Router();

function extraireIpClient(req) {
    const fwd = req.headers['x-forwarded-for'];
    const raw = (typeof fwd === 'string' && fwd.length > 0)
        ? fwd.split(',').at(0).trim()
        : (req.ip || req.socket?.remoteAddress || '');
    return raw.replace(/^::ffff:/, '').slice(0, 64);
}

// 0. TEXTE DE PRÉSENTATION DE L'ACCUEIL
router.get('/welcome-text', async (req, res) => {
    try {
        const result = await pool.query("SELECT title, content FROM site_texts WHERE key = 'welcome'");
        res.json(result.rows.at(0) || TEXTES_SECOURS.welcome_intro);
    } catch (err) {
        res.json(TEXTES_SECOURS.welcome_intro);
    }
});

// 0 BIS. VARIABLES PUBLIQUES D'ÉQUILIBRAGE (POUR RÈGLES & VITRINE 100% BDD)
router.get('/public-config', (req, res) => {
    try {
        const cfg = getGameConfig();
        const maxConcBase = parseInt(cfg.maxConcessionsActives, 10) || 5;
        const bonusVipConc = parseInt(cfg.vipBonusConcessions, 10) || 5;
        res.json({
            maxConcessionsActives: maxConcBase,
            maxConcessionsVip: maxConcBase + bonusVipConc,
            tauxOuvertureFossePct: Math.round((parseFloat(cfg.tauxOuvertureFossePct) || 0.12) * 100),
            delaiNouveauFilonHeures: parseInt(cfg.delaiNouveauFilonHeures, 10) || 24,
            dureeValiditePermisEauHeures: parseInt(cfg.dureeValiditePermisEauHeures, 10) || 72,
            delaiPaiementFactureJours: parseInt(cfg.delaiPaiementFactureJours, 10) || 3,
            penaliteRetardFacturePct: Math.round((parseFloat(cfg.penaliteRetardFacturePct) || 0.20) * 100),
            ratioEndettementMaxPct: Math.round((parseFloat(cfg.ratioEndettementMax) || 0.33) * 100),
            remiseMaxVenteOrPct: Math.round((parseFloat(cfg.remiseMaxVenteOrPct) || 0.30) * 100),
            commissionBrocantePct: Math.round((parseFloat(cfg.commissionBrocantePct) || 0.05) * 100),
            ecartMaxNiveauOccasion: parseInt(cfg.ecartMaxNiveauOccasion, 10) || 3,
            seuilSaturationMondePct: Math.round((parseFloat(cfg.seuilSaturationMondePct) || 0.70) * 100),
            niveauSaturationMonde: parseInt(cfg.niveauSaturationMonde, 10) || 10,
            vipBonusOrPct: Math.round((parseFloat(cfg.vipBonusOrPct) || 0.10) * 100),
            vipReductionUsurePct: Math.round((parseFloat(cfg.vipReductionUsurePct) || 0.15) * 100),
            vipGrammesOrParJeton: parseInt(cfg.vipGrammesOrParJeton, 10) || 50,
            bonusPrestigeMissionCarriere: parseInt(cfg.bonusPrestigeMissionCarriere, 10) || 25,
            bonusJetonsMissionBase: parseInt(cfg.bonusJetonsMissionBase, 10) || 5,
            bonusJetonsMissionFinale: parseInt(cfg.bonusJetonsMissionFinale, 10) || 50,
            totalJetonsMissionsCarriere: ((parseInt(cfg.bonusJetonsMissionBase, 10) || 5) * 32) + (parseInt(cfg.bonusJetonsMissionFinale, 10) || 50)
        });
    } catch (err) {
        res.status(503).json({ error: 'Configuration temporairement indisponible.' });
    }
});

async function verifierEtCrediterParrainage(filleulId) {
    const cfg = getGameConfig();
    if ((parseInt(cfg.parrainageActif, 10) ?? 1) !== 1) return false;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const uRes = await client.query(
            `SELECT u.id, u.username, u.is_verified, u.referred_by_id, u.referral_rewarded, u.register_ip, u.last_ip,
                    COALESCE(m.jour, 1) AS jour,
                    p.username AS parrain_name, p.register_ip AS parrain_reg_ip, p.last_ip AS parrain_last_ip, p.is_banned AS parrain_banned
             FROM users u
             LEFT JOIN mines m ON m.user_id = u.id
             LEFT JOIN users p ON p.id = u.referred_by_id
             WHERE u.id = $1
             FOR UPDATE OF u`,
            [filleulId]
        );
        const f = uRes.rows.at(0);
        if (!f || !f.referred_by_id || f.referral_rewarded || !f.is_verified || !f.parrain_name || f.parrain_banned) {
            await client.query('ROLLBACK');
            return false;
        }

        const jourReq = Math.max(1, parseInt(cfg.parrainageJourFilleulRequis, 10) || 2);
        if ((parseInt(f.jour, 10) || 1) < jourReq) {
            await client.query('ROLLBACK');
            return false;
        }

        const ipsFilleul = new Set([f.register_ip, f.last_ip].filter(Boolean));
        const memeIp = (f.parrain_reg_ip && ipsFilleul.has(f.parrain_reg_ip)) || (f.parrain_last_ip && ipsFilleul.has(f.parrain_last_ip));
        if (memeIp) {
            await client.query(`UPDATE users SET referred_by_id = NULL WHERE id = $1`, [f.id]);
            await client.query('COMMIT');
            return false;
        }

        const primeParrain = Math.max(0, Math.round(parseFloat(cfg.parrainagePrimeParrainEuros) || 25000));
        const jetonsParrain = Math.max(0, parseInt(cfg.parrainageJetonsParrain, 10) || 10);
        const prestigeParrain = Math.max(0, parseInt(cfg.parrainagePrestigeParrain, 10) || 15);
        const primeFilleul = Math.max(0, Math.round(parseFloat(cfg.parrainagePrimeFilleulEuros) || 15000));
        const jetonsFilleul = Math.max(0, parseInt(cfg.parrainageJetonsFilleul, 10) || 5);

        await client.query(
            `UPDATE mines
             SET argent = argent + $1,
                 vip_tokens = COALESCE(vip_tokens, 0) + $2,
                 prestige_points = COALESCE(prestige_points, 0) + $3
             WHERE user_id = $4`,
            [primeParrain, jetonsParrain, prestigeParrain, f.referred_by_id]
        );

        await client.query(
            `UPDATE mines
             SET argent = argent + $1,
                 vip_tokens = COALESCE(vip_tokens, 0) + $2
             WHERE user_id = $3`,
            [primeFilleul, jetonsFilleul, f.id]
        );

        await client.query(
            `UPDATE users SET referral_rewarded = TRUE, referral_rewarded_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [f.id]
        );

        await client.query(
            `INSERT INTO referral_logs (parrain_id, filleul_id, prime_parrain_euros, jetons_parrain, prestige_parrain, prime_filleul_euros, jetons_filleul)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (filleul_id) DO NOTHING`,
            [f.referred_by_id, f.id, primeParrain, jetonsParrain, prestigeParrain, primeFilleul, jetonsFilleul]
        );

        const msgParrain = `🤝 Parrainage validé ! Votre filleul ${f.username} a atteint le Jour ${jourReq} : +${primeParrain.toLocaleString()} € • +${jetonsParrain} 🪙 VIP • +${prestigeParrain} pts Prestige !`;
        const msgFilleul = `🎁 Bonus de parrainage débloqué (parrain : ${f.parrain_name}) : +${primeFilleul.toLocaleString()} € • +${jetonsFilleul} 🪙 VIP !`;

        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'PARRAINAGE', $3), ($4, $5, 'PARRAINAGE', $6)`,
            [f.referred_by_id, f.parrain_name, msgParrain, f.id, f.username, msgFilleul]
        );

        await client.query('COMMIT');
        return true;
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur verifierEtCrediterParrainage :', err);
        return false;
    } finally {
        client.release();
    }
}

// 1. INSCRIPTION
router.post('/register', async (req, res) => {
    const { username, email, password, refCode } = req.body;
    const cleanEmail = nettoyerEmail(email);

    if (!username || !cleanEmail || !password || password.length < 6) {
        return res.status(400).json({ error: "Veuillez remplir tous les champs (mot de passe : 6 caractères min)." });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const hash = await bcrypt.hash(password, 10);
        const countRes = await client.query('SELECT COUNT(*) FROM users');
        const role = parseInt(countRes.rows.at(0).count) === 0 ? 'admin' : 'player';
        const codeValidation = genererCodeSecurite();
        const clientIp = extraireIpClient(req);

        let parrainId = null;
        const cleanRef = String(refCode || '').trim().toUpperCase();
        if (cleanRef) {
            const parRes = await client.query(
                `SELECT id, register_ip, last_ip FROM users WHERE UPPER(referral_code) = $1 AND is_banned = FALSE AND COALESCE(is_bot, FALSE) = FALSE`,
                [cleanRef]
            );
            const par = parRes.rows.at(0);
            if (par) {
                const memeIp = clientIp && (par.register_ip === clientIp || par.last_ip === clientIp);
                if (!memeIp) {
                    parrainId = par.id;
                }
            }
        }

        const userRes = await client.query(
            'INSERT INTO users (username, email, password_hash, role, is_verified, verification_code, register_ip, last_ip, referred_by_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8) RETURNING id, username, role',
            [username.trim(), cleanEmail, hash, role, false, codeValidation, clientIp, parrainId]
        );
        const user = userRes.rows.at(0);
        const nouveauCodeRef = `GM-${user.id}${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
        await client.query(`UPDATE users SET referral_code = $1 WHERE id = $2`, [nouveauCodeRef, user.id]);

        const cfg = getGameConfig();
        const parcellesInit = genererParcellesInitiales();
        await client.query(
            'INSERT INTO mines (user_id, argent, parcelles) VALUES ($1, $2, $3)',
            [user.id, cfg.argentDepart, JSON.stringify(parcellesInit)]
        );

        await client.query('COMMIT');

        await envoyerEmail(
            cleanEmail,
            "Code de validation de votre compte Gold Mine",
            `<p>Bienvenue PDG <strong>${username.trim()}</strong>,</p><p>Voici votre code de validation à 6 chiffres pour activer votre compagnie minière :</p><p style="font-size: 26px; font-weight: bold; color: #fbbf24; letter-spacing: 4px;">${codeValidation}</p>`
        );

        res.json({ success: true, requireVerification: true, email: cleanEmail });
    } catch (err) {
        await client.query('ROLLBACK');
        if (err.code === '23505') {
            return res.status(400).json({ error: "Ce nom de PDG ou cet e-mail est déjà utilisé." });
        }
        console.error("Erreur inscription :", err);
        res.status(500).json({ error: "Erreur serveur lors de l'inscription." });
    } finally {
        client.release();
    }
});

async function synchroniserCompteTchatGC(userId, username, email = null) {
    const tchatUrl = (process.env.TCHATGC_URL || 'https://onrender.com').replace(/\/$/, '');
    const ssoSecret = process.env.TCHATGC_SSO_SECRET || '';
    if (!ssoSecret) return `${tchatUrl}/?pseudo=${encodeURIComponent(username)}`;

    try {
        const consRes = await pool.query(
            `SELECT c.nom, c.tag FROM consortium_members cm JOIN consortiums c ON c.id = cm.consortium_id WHERE cm.user_id = $1`,
            [userId]
        ).catch(() => ({ rows: [] }));
        const alliance = consRes.rows.at(0) ? `[${consRes.rows.at(0).tag}] ${consRes.rows.at(0).nom}` : null;

        const resp = await fetch(`${tchatUrl}/api/sso/goldmine`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-sso-secret': ssoSecret
            },
            body: JSON.stringify({
                externalId: `gm_${userId}`,
                username,
                email,
                alliance
            })
        });
        if (resp.ok) {
            const data = await resp.json();
            if (data.ssoUrl) return data.ssoUrl;
            if (data.token) return `${tchatUrl}/?sso_token=${encodeURIComponent(data.token)}`;
        }
    } catch (e) {
        console.error('Sync TchatGC ignorée :', e.message);
    }
    return `${tchatUrl}/?pseudo=${encodeURIComponent(username)}`;
}

// 1 BIS. VALIDATION DU CODE REÇU PAR E-MAIL
router.post('/verify-email', async (req, res) => {
    const { email, code } = req.body;
    const cleanEmail = nettoyerEmail(email);

    try {
        const result = await pool.query(
            'UPDATE users SET is_verified = TRUE, verification_code = NULL WHERE email = $1 AND verification_code = $2 RETURNING id, username, role',
            [cleanEmail, (code || '').trim()]
        );
        const user = result.rows.at(0);
        if (!user) return res.status(400).json({ error: "Code de validation incorrect." });

        req.session.user = user;
        req.session.userId = user.id;
        await logJoueur(user.id, user.username, 'AUTH', 'Compte validé par e-mail (Inscription terminée)');
        await verifierEtCrediterParrainage(user.id);
        await synchroniserCompteTchatGC(user.id, user.username, cleanEmail);

        res.json({ success: true, user });
    } catch (err) {
        console.error("Erreur verify-email :", err);
        res.status(500).json({ error: "Erreur serveur." });
    }
});

// 2. CONNEXION
router.post('/login', async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
        return res.status(400).json({ error: "Veuillez saisir votre identifiant et votre mot de passe." });
    }

    try {
        const result = await pool.query('SELECT * FROM users WHERE username = $1', [username.trim()]);
        const user = result.rows.at(0);

        if (!user || !(await bcrypt.compare(password, user.password_hash))) {
            return res.status(401).json({ error: "Identifiant ou mot de passe incorrect." });
        }
        if (user.is_banned) {
            return res.status(403).json({ error: "Votre compagnie a été suspendue par l'administration." });
        }
        if (!user.is_verified) {
            return res.status(403).json({ error: "Veuillez valider votre e-mail avec le code reçu.", unverifiedEmail: user.email });
        }

        const mineCheck = await pool.query('SELECT user_id FROM mines WHERE user_id = $1', [user.id]);
        if (mineCheck.rows.length === 0) {
            const cfg = getGameConfig();
            await pool.query(
                'INSERT INTO mines (user_id, argent, parcelles) VALUES ($1, $2, $3)',
                [user.id, cfg.argentDepart, JSON.stringify(genererParcellesInitiales())]
            );
        }

        const loginIp = extraireIpClient(req);
        req.session.user = { id: user.id, username: user.username, role: user.role };
        req.session.userId = user.id;
        await pool.query(
            `UPDATE users SET last_active_at = CURRENT_TIMESTAMP,
             last_ip = CASE WHEN $2 <> '' THEN $2 ELSE last_ip END,
             register_ip = CASE WHEN COALESCE(register_ip, '') = '' AND $2 <> '' THEN $2 ELSE register_ip END
             WHERE id = $1`,
            [user.id, loginIp]
        );
        await logJoueur(user.id, user.username, 'AUTH', `Connexion au jeu (IP: ${loginIp || 'inconnue'})`);

        res.json({ success: true, user: req.session.user });
    } catch (err) {
        console.error("Erreur connexion :", err);
        res.status(500).json({ error: "Erreur serveur." });
    }
});

// 3. MOT DE PASSE PERDU
router.post('/forgot-password', async (req, res) => {
    const cleanEmail = nettoyerEmail(req.body.email);
    if (!cleanEmail) return res.status(400).json({ error: "Veuillez saisir votre adresse e-mail." });

    try {
        const result = await pool.query('SELECT id, username FROM users WHERE email = $1', [cleanEmail]);
        const user = result.rows.at(0);
        if (!user) return res.status(404).json({ error: "Aucun compte trouvé avec cet e-mail." });

        const code = genererCodeSecurite();
        await pool.query('UPDATE users SET reset_code = $1 WHERE id = $2', [code, user.id]);

        await envoyerEmail(
            cleanEmail,
            "Reinitialisation de votre mot de passe Gold Mine",
            `<p>Bonjour <strong>${user.username}</strong>,</p><p>Voici votre code de sécurité à 6 chiffres pour choisir un nouveau mot de passe :</p><p style="font-size: 26px; font-weight: bold; color: #fbbf24; letter-spacing: 4px;">${code}</p>`
        );
        res.json({ success: true, message: "Un code de secours à 6 chiffres vient d'être envoyé sur votre e-mail." });
    } catch (err) {
        console.error("Erreur forgot-password :", err);
        res.status(500).json({ error: "Erreur serveur." });
    }
});

// 4. RÉINITIALISATION DU MOT DE PASSE
router.post('/reset-password', async (req, res) => {
    const { email, code, newPassword } = req.body;
    const cleanEmail = nettoyerEmail(email);

    if (!cleanEmail || !code || !newPassword || newPassword.length < 6) {
        return res.status(400).json({ error: "Veuillez remplir tous les champs (6 caractères minimum)." });
    }

    try {
        const result = await pool.query(
            'SELECT id, username FROM users WHERE email = $1 AND reset_code = $2',
            [cleanEmail, code.trim()]
        );
        const user = result.rows.at(0);
        if (!user) return res.status(400).json({ error: "Code invalide." });

        const hash = await bcrypt.hash(newPassword, 10);
        await pool.query('UPDATE users SET password_hash = $1, reset_code = NULL WHERE id = $2', [hash, user.id]);
        await logJoueur(user.id, user.username, 'AUTH', 'Mot de passe réinitialisé via code de secours');

        res.json({ success: true, message: "Mot de passe modifié ! Vous pouvez vous connecter." });
    } catch (err) {
        console.error("Erreur reset-password :", err);
        res.status(500).json({ error: "Erreur serveur." });
    }
});

router.get('/me', (req, res) => {
    if (req.session && (req.session.user || req.session.userId)) {
        return res.json({ loggedIn: true, user: req.session.user });
    }
    res.json({ loggedIn: false });
});

router.get('/tchat-sso', async (req, res) => {
    const uid = req.session?.userId || req.session?.user?.id;
    if (!uid) return res.status(401).json({ error: 'Non connecté' });
    try {
        const uRes = await pool.query('SELECT id, username, email FROM users WHERE id = $1', [uid]);
        const u = uRes.rows.at(0);
        if (!u) return res.status(404).json({ error: 'Utilisateur introuvable' });
        const url = await synchroniserCompteTchatGC(u.id, u.username, u.email);
        res.json({ success: true, url });
    } catch (err) {
        res.status(500).json({ error: 'Erreur génération lien TchatGC' });
    }
});

router.post('/logout', async (req, res) => {
    const uid = req.session?.userId || req.session?.user?.id;
    if (uid) {
        await pool.query('UPDATE users SET last_active_at = NULL WHERE id = $1', [uid]).catch(() => {});
    }
    req.session.destroy();
    res.json({ success: true });
});

module.exports = router;
module.exports.synchroniserCompteTchatGC = synchroniserCompteTchatGC;
module.exports.verifierEtCrediterParrainage = verifierEtCrediterParrainage;
