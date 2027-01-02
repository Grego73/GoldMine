const express = require('express');
const router = express.Router();
const { pool } = require('../config/db');
const { getGameConfig } = require('../config/gameConfig');

function normaliserTexteQuiz(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/['’\-.,!?;:()"]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function reponseEstValideQuiz(messageJoueur, reponseAttendue) {
    const msgNorm = normaliserTexteQuiz(messageJoueur);
    if (!msgNorm) return false;
    const variantes = String(reponseAttendue || '')
        .split('|')
        .map(v => normaliserTexteQuiz(v))
        .filter(Boolean);
    return variantes.some(v => {
        if (msgNorm === v) return true;
        if (v.length >= 4 && (` ${msgNorm} `).includes(` ${v} `)) return true;
        return false;
    });
}

function getSlotQuartHeureParis(date = new Date()) {
    const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
    });
    const parts = Object.fromEntries(fmt.formatToParts(date).map(p => [p.type, p.value]));
    const min = parseInt(parts.minute, 10) || 0;
    const quart = Math.floor(min / 15) * 15;
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${String(quart).padStart(2, '0')}`;
}

async function verifierEtAnimerQuizTchat(forcerNouvelleQuestion = false) {
    const cfg = getGameConfig();
    if (!forcerNouvelleQuestion && (parseInt(cfg.quizTchatActif, 10) ?? 1) !== 1) return null;

    const slotActuel = getSlotQuartHeureParis(new Date());
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mktRes = await client.query(
            'SELECT quiz_question_id, quiz_started_at, quiz_last_slot FROM market_state WHERE id = 1 FOR UPDATE'
        );
        const mkt = mktRes.rows.at(0);
        if (!mkt) {
            await client.query('ROLLBACK');
            return null;
        }

        const doitLancer = forcerNouvelleQuestion || (mkt.quiz_last_slot !== slotActuel);
        if (!doitLancer) {
            await client.query('COMMIT');
            return null;
        }

        if (mkt.quiz_question_id) {
            const oldQRes = await client.query('SELECT question, reponse FROM chat_quiz_questions WHERE id = $1', [mkt.quiz_question_id]);
            const oldQ = oldQRes.rows.at(0);
            if (oldQ) {
                const repPrincipale = String(oldQ.reponse || '').split('|').at(0).trim();
                await client.query(
                    `INSERT INTO game_chat_messages (canal_type, sender_id, sender_name, sender_role, sender_tag, sender_vip, contenu)
                     VALUES ('GENERAL', NULL, '🎙️ Maître du Quiz', 'admin', 'QUIZ', TRUE, $1)`,
                    [`⏰ Temps écoulé ! Personne n'a trouvé la réponse à la question précédente. La bonne réponse était : « ${repPrincipale} ».`]
                );
            }
        }

        const filtresRes = await client.query(
            `SELECT key, title FROM site_texts WHERE key IN ('quiz_filter_theme', 'quiz_filter_diff')`
        );
        const fMap = Object.fromEntries(filtresRes.rows.map(r => [r.key, (r.title || 'ALL').trim()]));
        const fTheme = fMap.quiz_filter_theme && fMap.quiz_filter_theme !== 'ALL' ? fMap.quiz_filter_theme : '';
        const fDiff = fMap.quiz_filter_diff && fMap.quiz_filter_diff !== 'ALL' ? fMap.quiz_filter_diff : '';

        const conds = ['actif = TRUE'];
        const qParams = [];
        if (fTheme) {
            qParams.push(fTheme);
            conds.push(`LOWER(theme) = LOWER($${qParams.length})`);
        }
        if (fDiff) {
            qParams.push(fDiff);
            conds.push(`LOWER(difficulte) = LOWER($${qParams.length})`);
        }

        let qRes = await client.query(
            `SELECT id, difficulte, theme, question FROM chat_quiz_questions
             WHERE ${conds.join(' AND ')}
             ORDER BY times_asked ASC, RANDOM()
             LIMIT 1`,
            qParams
        );
        if (qRes.rows.length === 0 && (fTheme || fDiff)) {
            qRes = await client.query(
                `SELECT id, difficulte, theme, question FROM chat_quiz_questions
                 WHERE actif = TRUE
                 ORDER BY times_asked ASC, RANDOM()
                 LIMIT 1`
            );
        }
        const q = qRes.rows.at(0);
        if (!q) {
            await client.query(
                'UPDATE market_state SET quiz_question_id = NULL, quiz_started_at = NULL, quiz_last_slot = $1 WHERE id = 1',
                [slotActuel]
            );
            await client.query('COMMIT');
            return null;
        }

        await client.query('UPDATE chat_quiz_questions SET times_asked = times_asked + 1 WHERE id = $1', [q.id]);
        await client.query(
            'UPDATE market_state SET quiz_question_id = $1, quiz_started_at = NOW(), quiz_last_slot = $2 WHERE id = 1',
            [q.id, slotActuel]
        );

        const gainEuros = Math.max(0, Math.round(parseFloat(cfg.quizRecompenseEuros) || 2500));
        const gainJetons = Math.max(0, parseInt(cfg.quizRecompenseJetons, 10) || 1);
        const gainPrestige = Math.max(0, parseInt(cfg.quizRecompensePrestige, 10) || 2);
        const extras = [
            gainJetons > 0 ? `+${gainJetons} 🪙 VIP` : '',
            gainPrestige > 0 ? `+${gainPrestige} pts Prestige` : ''
        ].filter(Boolean).join(' • ');

        const texteAnnonce = `🎙️ QUIZ [${q.theme} • ${q.difficulte || 'Moyen'}] — ${q.question} (Récompense : +${gainEuros.toLocaleString()} €${extras ? ` • ${extras}` : ''} — Répondez directement ici !)`;
        await client.query(
            `INSERT INTO game_chat_messages (canal_type, sender_id, sender_name, sender_role, sender_tag, sender_vip, contenu)
             VALUES ('GENERAL', NULL, '🎙️ Maître du Quiz', 'admin', 'QUIZ', TRUE, $1)`,
            [texteAnnonce]
        );

        await client.query('COMMIT');
        return q;
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur verifierEtAnimerQuizTchat :', err);
        return null;
    } finally {
        client.release();
    }
}

async function verifierReponseJoueurQuiz(userId, username, messageJoueur) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const mktRes = await client.query('SELECT quiz_question_id FROM market_state WHERE id = 1 FOR UPDATE');
        const qId = mktRes.rows.at(0)?.quiz_question_id;
        if (!qId) {
            await client.query('COMMIT');
            return false;
        }

        const qRes = await client.query('SELECT theme, question, reponse FROM chat_quiz_questions WHERE id = $1', [qId]);
        const q = qRes.rows.at(0);
        if (!q || !reponseEstValideQuiz(messageJoueur, q.reponse)) {
            await client.query('COMMIT');
            return false;
        }

        const cfg = getGameConfig();
        const gainEuros = Math.max(0, Math.round(parseFloat(cfg.quizRecompenseEuros) || 2500));
        const gainJetons = Math.max(0, parseInt(cfg.quizRecompenseJetons, 10) || 1);
        const gainPrestige = Math.max(0, parseInt(cfg.quizRecompensePrestige, 10) || 2);

        await client.query('UPDATE market_state SET quiz_question_id = NULL, quiz_started_at = NULL WHERE id = 1');
        await client.query(
            `UPDATE mines
             SET argent = argent + $1,
                 vip_tokens = COALESCE(vip_tokens, 0) + $2,
                 prestige_points = COALESCE(prestige_points, 0) + $3
             WHERE user_id = $4`,
            [gainEuros, gainJetons, gainPrestige, userId]
        );

        const repOfficielle = String(q.reponse || '').split('|').at(0).trim();
        const extras = [
            gainJetons > 0 ? `+${gainJetons} 🪙 VIP` : '',
            gainPrestige > 0 ? `+${gainPrestige} pts Prestige` : ''
        ].filter(Boolean).join(' • ');

        const annonceVictoire = `🏆 BRAVO ${username} ! Bonne réponse : « ${repOfficielle} » ! Gain crédité : +${gainEuros.toLocaleString()} €${extras ? ` (${extras})` : ''}. Prochain quiz au prochain quart d'heure !`;
        await client.query(
            `INSERT INTO game_chat_messages (canal_type, sender_id, sender_name, sender_role, sender_tag, sender_vip, contenu)
             VALUES ('GENERAL', NULL, '🎙️ Maître du Quiz', 'admin', 'QUIZ', TRUE, $1)`,
            [annonceVictoire]
        );
        await client.query(
            `INSERT INTO player_logs (user_id, username, category, details) VALUES ($1, $2, 'VIP', $3)`,
            [userId, username, `🎙️ Quiz Tchat remporté (« ${repOfficielle} ») : +${gainEuros.toLocaleString()} €${extras ? ` (${extras})` : ''} !`]
        );

        await client.query('COMMIT');
        return true;
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur verifierReponseJoueurQuiz :', err);
        return false;
    } finally {
        client.release();
    }
}

function requireAuth(req, res, next) {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ error: 'Session expirée.' });
    }
    next();
}

// 1. RÉCUPÉRER LE CONTEXTE TCHAT (CONSORTIUM, LISTE PDG, CONNECTÉS, NON-LUS MP)
router.get('/context', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    try {
        await pool.query('UPDATE users SET last_active_at = CURRENT_TIMESTAMP WHERE id = $1', [userId]).catch(() => {});
        const consRes = await pool.query(
            `SELECT c.id, c.nom, c.tag FROM consortium_members cm JOIN consortiums c ON c.id = cm.consortium_id WHERE cm.user_id = $1`,
            [userId]
        );
        const playersRes = await pool.query(
            `SELECT u.id, u.username, u.role, c.tag AS consortium_tag,
                    (m.vip_until IS NOT NULL AND m.vip_until > CURRENT_TIMESTAMP) AS is_vip,
                    (u.last_active_at IS NOT NULL AND u.last_active_at > CURRENT_TIMESTAMP - INTERVAL '3 minutes') AS is_online
             FROM users u
             LEFT JOIN mines m ON m.user_id = u.id
             LEFT JOIN consortium_members cm ON cm.user_id = u.id
             LEFT JOIN consortiums c ON c.id = cm.consortium_id
             WHERE COALESCE(u.is_banned, FALSE) = FALSE AND u.id <> $1
             ORDER BY is_online DESC, u.username ASC`,
            [userId]
        );
        const onlineRes = await pool.query(
            `SELECT u.id, u.username, u.role, c.tag AS consortium_tag,
                    (m.vip_until IS NOT NULL AND m.vip_until > CURRENT_TIMESTAMP) AS is_vip,
                    (COALESCE(TRIM(u.profile_region), '') <> '' OR COALESCE(TRIM(u.profile_motto), '') <> '' OR COALESCE(TRIM(u.profile_bio), '') <> '') AS has_profile
             FROM users u
             LEFT JOIN mines m ON m.user_id = u.id
             LEFT JOIN consortium_members cm ON cm.user_id = u.id
             LEFT JOIN consortiums c ON c.id = cm.consortium_id
             WHERE COALESCE(u.is_banned, FALSE) = FALSE AND u.last_active_at IS NOT NULL AND u.last_active_at > CURRENT_TIMESTAMP - INTERVAL '3 minutes'
             ORDER BY u.username ASC`
        );
        const unreadRes = await pool.query(
            `SELECT sender_id, sender_name, COUNT(*) AS nb, MAX(id) AS last_id
             FROM game_chat_messages
             WHERE canal_type = 'PRIVE' AND recipient_id = $1 AND is_read = FALSE
             GROUP BY sender_id, sender_name
             ORDER BY MAX(id) DESC`,
            [userId]
        );
        const recentConvRes = await pool.query(
            `SELECT peer_id, peer_name,
                    MAX(id) AS last_id,
                    SUM(CASE WHEN recipient_id = $1 AND is_read = FALSE THEN 1 ELSE 0 END) AS unread_count
             FROM (
                 SELECT id, recipient_id, is_read,
                        CASE WHEN sender_id = $1 THEN recipient_id ELSE sender_id END AS peer_id,
                        CASE WHEN sender_id = $1 THEN recipient_name ELSE sender_name END AS peer_name
                 FROM game_chat_messages
                 WHERE canal_type = 'PRIVE' AND (sender_id = $1 OR recipient_id = $1)
             ) sub
             WHERE peer_id IS NOT NULL
             GROUP BY peer_id, peer_name
             ORDER BY unread_count DESC, MAX(id) DESC
             LIMIT 10`,
            [userId]
        );
        const consRow = consRes.rows.at(0) || null;
        let latestAllianceMsg = null;
        if (consRow) {
            const allRes = await pool.query(
                `SELECT id, sender_id, sender_name FROM game_chat_messages
                 WHERE canal_type = 'ALLIANCE' AND consortium_id = $1
                 ORDER BY id DESC LIMIT 1`,
                [consRow.id]
            );
            latestAllianceMsg = allRes.rows.at(0) || null;
        }
        res.json({
            currentUserId: userId,
            consortium: consRow,
            players: playersRes.rows,
            onlinePlayers: onlineRes.rows,
            unreadBySender: unreadRes.rows,
            recentConversations: recentConvRes.rows,
            latestAllianceMsg
        });
    } catch (err) {
        console.error('Erreur GET /chat/context :', err);
        res.status(500).json({ error: 'Erreur chargement contexte tchat.' });
    }
});

// 2. LIRE LES MESSAGES D'UN CANAL (GENERAL, ALLIANCE OU PRIVE)
router.get('/messages', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const canal = (req.query.canal || 'GENERAL').toUpperCase();
    const targetId = parseInt(req.query.targetId, 10) || 0;

    try {
        if (canal === 'ALLIANCE') {
            const consRes = await pool.query('SELECT consortium_id FROM consortium_members WHERE user_id = $1', [userId]);
            const consId = consRes.rows.at(0)?.consortium_id;
            if (!consId) return res.json({ messages: [], noAlliance: true });

            const msgRes = await pool.query(
                `SELECT * FROM (
                    SELECT * FROM game_chat_messages
                    WHERE canal_type = 'ALLIANCE' AND consortium_id = $1
                    ORDER BY id DESC LIMIT 60
                 ) sub ORDER BY id ASC`,
                [consId]
            );
            return res.json({ messages: msgRes.rows });
        }

        if (canal === 'PRIVE') {
            if (targetId <= 0) {
                const limitRecent = Math.min(100, Math.max(5, parseInt(req.query.limit, 10) || 5));
                const recentMsgsRes = await pool.query(
                    `SELECT m.*,
                            CASE WHEN m.sender_id = $1 THEN m.recipient_id ELSE m.sender_id END AS peer_id,
                            CASE WHEN m.sender_id = $1 THEN m.recipient_name ELSE m.sender_name END AS peer_name
                     FROM game_chat_messages m
                     WHERE m.canal_type = 'PRIVE' AND (m.sender_id = $1 OR m.recipient_id = $1)
                     ORDER BY m.is_read ASC, m.id DESC
                     LIMIT $2`,
                    [userId, limitRecent]
                );
                const countRes = await pool.query(
                    `SELECT COUNT(*) AS total FROM game_chat_messages WHERE canal_type = 'PRIVE' AND (sender_id = $1 OR recipient_id = $1)`,
                    [userId]
                );
                return res.json({
                    messages: recentMsgsRes.rows,
                    isInboxOverview: true,
                    totalCount: parseInt(countRes.rows.at(0)?.total, 10) || 0
                });
            }
            await pool.query(
                `UPDATE game_chat_messages SET is_read = TRUE
                 WHERE canal_type = 'PRIVE' AND sender_id = $1 AND recipient_id = $2 AND is_read = FALSE`,
                [targetId, userId]
            );
            const limitConv = Math.min(200, Math.max(60, parseInt(req.query.limit, 10) || 60));
            const msgRes = await pool.query(
                `SELECT * FROM (
                    SELECT * FROM game_chat_messages
                    WHERE canal_type = 'PRIVE'
                      AND ((sender_id = $1 AND recipient_id = $2) OR (sender_id = $2 AND recipient_id = $1))
                    ORDER BY id DESC LIMIT $3
                 ) sub ORDER BY id ASC`,
                [userId, targetId, limitConv]
            );
            return res.json({ messages: msgRes.rows });
        }

        // GENERAL par défaut
        await verifierEtAnimerQuizTchat(false);
        const msgRes = await pool.query(
            `SELECT * FROM (
                SELECT * FROM game_chat_messages
                WHERE canal_type = 'GENERAL'
                ORDER BY id DESC LIMIT 60
             ) sub ORDER BY id ASC`
        );
        res.json({ messages: msgRes.rows });
    } catch (err) {
        console.error('Erreur GET /chat/messages :', err);
        res.status(500).json({ error: 'Erreur chargement messages.' });
    }
});

// 3. ENVOYER UN MESSAGE
router.post('/send', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const canal = ['GENERAL', 'ALLIANCE', 'PRIVE'].includes((req.body.canal || '').toUpperCase())
        ? req.body.canal.toUpperCase()
        : 'GENERAL';
    const contenu = (req.body.contenu || '').trim().slice(0, 600);
    const targetId = parseInt(req.body.targetId, 10) || 0;

    if (!contenu) return res.status(400).json({ error: 'Message vide.' });

    try {
        const uRes = await pool.query(
            `SELECT u.username, u.role, c.id AS consortium_id, c.tag AS consortium_tag,
                    EXISTS(SELECT 1 FROM mines m WHERE m.user_id = u.id AND m.vip_until > CURRENT_TIMESTAMP) AS is_vip
             FROM users u
             LEFT JOIN consortium_members cm ON cm.user_id = u.id
             LEFT JOIN consortiums c ON c.id = cm.consortium_id
             WHERE u.id = $1`,
            [userId]
        );
        const sender = uRes.rows.at(0);
        if (!sender) return res.status(404).json({ error: 'Utilisateur introuvable.' });

        if (canal === 'ALLIANCE') {
            if (!sender.consortium_id) {
                return res.status(400).json({ error: 'Rejoignez ou fondez d’abord un Consortium pour écrire dans le salon d’alliance.' });
            }
            await pool.query(
                `INSERT INTO game_chat_messages (canal_type, consortium_id, sender_id, sender_name, sender_role, sender_tag, sender_vip, contenu)
                 VALUES ('ALLIANCE', $1, $2, $3, $4, $5, $6, $7)`,
                [sender.consortium_id, userId, sender.username, sender.role, sender.consortium_tag, sender.is_vip, contenu]
            );
            return res.json({ success: true });
        }

        if (canal === 'PRIVE') {
            const targetUsername = (req.body.targetUsername || '').trim();
            let dest = null;
            if (targetUsername) {
                const destRes = await pool.query('SELECT id, username FROM users WHERE LOWER(username) = LOWER($1) AND COALESCE(is_banned, FALSE) = FALSE', [targetUsername]);
                dest = destRes.rows.at(0);
            } else if (targetId > 0) {
                const destRes = await pool.query('SELECT id, username FROM users WHERE id = $1 AND COALESCE(is_banned, FALSE) = FALSE', [targetId]);
                dest = destRes.rows.at(0);
            }
            if (!dest) return res.status(404).json({ error: 'PDG destinataire introuvable. Vérifiez l’orthographe du pseudo.' });
            if (dest.id === userId) return res.status(400).json({ error: 'Vous ne pouvez pas vous envoyer un message privé à vous-même.' });

            await pool.query(
                `INSERT INTO game_chat_messages (canal_type, sender_id, sender_name, sender_role, sender_tag, sender_vip, recipient_id, recipient_name, contenu)
                 VALUES ('PRIVE', $1, $2, $3, $4, $5, $6, $7, $8)`,
                [userId, sender.username, sender.role, sender.consortium_tag, sender.is_vip, dest.id, dest.username, contenu]
            );
            return res.json({ success: true, recipient: { id: dest.id, username: dest.username } });
        }

        await pool.query(
            `INSERT INTO game_chat_messages (canal_type, sender_id, sender_name, sender_role, sender_tag, sender_vip, contenu)
             VALUES ('GENERAL', $1, $2, $3, $4, $5, $6)`,
            [userId, sender.username, sender.role, sender.consortium_tag, sender.is_vip, contenu]
        );
        await verifierReponseJoueurQuiz(userId, sender.username, contenu);
        res.json({ success: true });
    } catch (err) {
        console.error('Erreur POST /chat/send :', err);
        res.status(500).json({ error: 'Erreur envoi du message.' });
    }
});

// 3B. PROFIL PUBLIC D'UN PDG
router.get('/profile/:username', requireAuth, async (req, res) => {
    const pseudo = (req.params.username || '').trim();
    if (!pseudo) return res.status(400).json({ error: 'Pseudo manquant.' });
    try {
        const pRes = await pool.query(
            `SELECT u.id, u.username, u.role, u.created_at,
                    u.profile_region, u.profile_motto, u.profile_bio,
                    m.jour, m.niveau, m.prestige_points, m.marketing_points, m.mineurs, m.foreuses,
                    m.parcelles, m.updated_at,
                    (m.vip_until IS NOT NULL AND m.vip_until > CURRENT_TIMESTAMP) AS is_vip,
                    (u.last_active_at IS NOT NULL AND u.last_active_at > CURRENT_TIMESTAMP - INTERVAL '3 minutes') AS is_online,
                    c.nom AS consortium_nom, c.tag AS consortium_tag,
                    (SELECT COUNT(*) FROM player_fleet pf WHERE pf.owner_id = u.id) AS nb_engins
             FROM users u
             LEFT JOIN mines m ON m.user_id = u.id
             LEFT JOIN consortium_members cm ON cm.user_id = u.id
             LEFT JOIN consortiums c ON c.id = cm.consortium_id
             WHERE LOWER(u.username) = LOWER($1) AND u.is_banned = FALSE`,
            [pseudo]
        );
        const row = pRes.rows.at(0);
        if (!row) return res.status(404).json({ error: 'Profil PDG introuvable.' });

        const parcelles = Array.isArray(row.parcelles) ? row.parcelles : [];
        const fossesActives = parcelles.filter((p, idx) => !p.enCoursRehab && (p.estOuverte || idx === 0) && (parseFloat(p.reserveReelle) || 0) > 0).length;
        const region = (row.profile_region || '').trim();
        const motto = (row.profile_motto || '').trim();
        const bio = (row.profile_bio || '').trim();

        res.json({
            id: row.id,
            username: row.username,
            role: row.role,
            createdAt: row.created_at,
            jour: row.jour || 1,
            niveau: row.niveau || 1,
            prestigePoints: row.prestige_points || 0,
            marketingPoints: Math.round(parseFloat(row.marketing_points) || 10),
            mineurs: row.mineurs || 0,
            nbEngins: parseInt(row.nb_engins, 10) || 0,
            fossesActives,
            isVip: Boolean(row.is_vip),
            isOnline: Boolean(row.is_online),
            consortiumNom: row.consortium_nom || null,
            consortiumTag: row.consortium_tag || null,
            region,
            motto,
            bio,
            hasProfile: Boolean(region || motto || bio)
        });
    } catch (err) {
        console.error('Erreur GET /chat/profile :', err);
        res.status(500).json({ error: 'Erreur chargement du profil.' });
    }
});

// 3C. ENREGISTRER SON PROPRE PROFIL PDG
router.post('/profile', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const region = (req.body.region || '').trim().slice(0, 80);
    const motto = (req.body.motto || '').trim().slice(0, 140);
    const bio = (req.body.bio || '').trim().slice(0, 800);
    try {
        await pool.query(
            `UPDATE users SET profile_region = $1, profile_motto = $2, profile_bio = $3 WHERE id = $4`,
            [region, motto, bio, userId]
        );
        res.json({ success: true, message: '✅ Votre fiche profil PDG a bien été enregistrée.' });
    } catch (err) {
        console.error('Erreur POST /chat/profile :', err);
        res.status(500).json({ error: 'Erreur lors de la sauvegarde du profil.' });
    }
});

// 4. SUPPRIMER UN MESSAGE (MODÉRATION ADMIN)
router.delete('/messages/:id', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const msgId = parseInt(req.params.id, 10);
    try {
        const uRes = await pool.query('SELECT role FROM users WHERE id = $1', [userId]);
        const role = uRes.rows.at(0)?.role || 'player';
        if (role !== 'admin' && role !== 'moderator') {
            return res.status(403).json({ error: 'Réservé à la modération.' });
        }
        await pool.query('DELETE FROM game_chat_messages WHERE id = $1', [msgId]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Erreur suppression message.' });
    }
});

router.verifierEtAnimerQuizTchat = verifierEtAnimerQuizTchat;
module.exports = router;
