const express = require('express');
const router = express.Router();
const { pool } = require('../config/db');
const LINKS = require('../config/links');

function requireAuth(req, res, next) {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ error: 'Session expirée.' });
    }
    next();
}

const CATEGORIES_VALIDES = ['GUIDE', 'AIDE', 'BUG', 'SUGGESTION', 'MAJ'];
let _lastGithubSyncMs = 0;

async function synchroniserMisesAJourGitHub() {
    if (Date.now() - _lastGithubSyncMs < 2 * 60 * 1000) return;
    _lastGithubSyncMs = Date.now();
    try {
        const apiUrl = (LINKS.githubCommitApiUrl || '').replace(/\/main$/, '');
        if (!apiUrl) return;
        const resp = await fetch(`${apiUrl}?per_page=15`, {
            headers: { 'User-Agent': 'GoldMine-Forum-Sync', 'Accept': 'application/vnd.github+json' }
        });
        if (!resp.ok) return;
        const commits = await resp.json();
        if (!Array.isArray(commits) || commits.length === 0) return;

        for (const c of [...commits].reverse()) {
            const shaCourt = String(c.sha || '').slice(0, 7);
            if (!shaCourt) continue;
            const exist = await pool.query(
                `SELECT id FROM forum_topics WHERE categorie = 'MAJ' AND titre LIKE $1 LIMIT 1`,
                [`%[${shaCourt}]%`]
            );
            if (exist.rows.length > 0) continue;

            const rawMsg = String(c.commit?.message || 'Mise à jour du jeu').trim();
            const lignes = rawMsg.split('\n').map(l => l.trim()).filter(Boolean);
            const titreCommit = (lignes.at(0) || 'Mise à jour').slice(0, 110);
            const detailsCommit = lignes.slice(1).join('\n');
            const dateIso = c.commit?.author?.date || new Date().toISOString();
            const auteur = c.commit?.author?.name || 'Direction Gold Mine';
            const htmlUrl = c.html_url || '';

            const titreTopic = `🚀 [${shaCourt}] ${titreCommit}`.slice(0, 140);
            const contenuTopic = [
                `📦 Déploiement automatique depuis GitHub (${new Date(dateIso).toLocaleString('fr-FR')})`,
                `👤 Auteur : ${auteur}`,
                detailsCommit ? `\n📝 Détails :\n${detailsCommit}` : '',
                htmlUrl ? `\n🔗 Voir le commit sur GitHub : ${htmlUrl}` : ''
            ].filter(Boolean).join('\n');

            await pool.query(
                `INSERT INTO forum_topics (user_id, author_name, author_role, categorie, titre, contenu, statut, is_pinned, last_reply_at, created_at)
                 VALUES (NULL, 'Direction Gold Mine', 'admin', 'MAJ', $1, $2, 'OUVERT', TRUE, $3, $3)`,
                [titreTopic, contenuTopic, dateIso]
            );
        }
    } catch (err) {
        console.error('Sync GitHub Forum ignorée :', err.message);
    }
}

// 1. LISTER LES SUJETS DU FORUM (FILTRABLE PAR CATÉGORIE)
router.get('/topics', requireAuth, async (req, res) => {
    const cat = (req.query.categorie || '').toUpperCase();
    try {
        await synchroniserMisesAJourGitHub();
        const params = [];
        let where = '';
        if (CATEGORIES_VALIDES.includes(cat)) {
            params.push(cat);
            where = 'WHERE t.categorie = $1';
        }
        const result = await pool.query(
            `SELECT t.*,
                    EXISTS(SELECT 1 FROM mines m WHERE m.user_id = t.user_id AND m.vip_until > CURRENT_TIMESTAMP) AS author_vip
             FROM forum_topics t
             ${where}
             ORDER BY t.is_pinned DESC, t.last_reply_at DESC
             LIMIT 100`,
            params
        );
        res.json(result.rows);
    } catch (err) {
        console.error('Erreur GET /forum/topics :', err);
        res.status(500).json({ error: 'Erreur chargement des sujets du forum.' });
    }
});

// 2. LIRE UN SUJET + TOUTES SES RÉPONSES
router.get('/topics/:id', requireAuth, async (req, res) => {
    const topicId = parseInt(req.params.id, 10);
    if (isNaN(topicId)) return res.status(400).json({ error: 'Sujet invalide.' });

    try {
        const tRes = await pool.query(
            `SELECT t.*,
                    EXISTS(SELECT 1 FROM mines m WHERE m.user_id = t.user_id AND m.vip_until > CURRENT_TIMESTAMP) AS author_vip
             FROM forum_topics t WHERE t.id = $1`,
            [topicId]
        );
        if (tRes.rows.length === 0) return res.status(404).json({ error: 'Sujet introuvable.' });

        const pRes = await pool.query(
            `SELECT p.*,
                    EXISTS(SELECT 1 FROM mines m WHERE m.user_id = p.user_id AND m.vip_until > CURRENT_TIMESTAMP) AS author_vip
             FROM forum_posts p
             WHERE p.topic_id = $1
             ORDER BY p.created_at ASC`,
            [topicId]
        );
        res.json({ topic: tRes.rows.at(0), posts: pRes.rows });
    } catch (err) {
        console.error('Erreur GET /forum/topics/:id :', err);
        res.status(500).json({ error: 'Erreur ouverture du sujet.' });
    }
});

// 3. CRÉER UN NOUVEAU SUJET
router.post('/topics', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const catReq = (req.body.categorie || '').toUpperCase();
    const categorie = (CATEGORIES_VALIDES.includes(catReq) && catReq !== 'MAJ')
        ? catReq
        : 'AIDE';
    const titre = (req.body.titre || '').trim().slice(0, 140);
    const contenu = (req.body.contenu || '').trim().slice(0, 4000);

    if (titre.length < 4 || contenu.length < 8) {
        return res.status(400).json({ error: 'Veuillez saisir un titre (4 car. min.) et un message détaillé (8 car. min.).' });
    }

    try {
        const uRes = await pool.query('SELECT username, role FROM users WHERE id = $1', [userId]);
        const u = uRes.rows.at(0);
        if (!u) return res.status(404).json({ error: 'Utilisateur introuvable.' });

        const ins = await pool.query(
            `INSERT INTO forum_topics (user_id, author_name, author_role, categorie, titre, contenu)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [userId, u.username, u.role || 'player', categorie, titre, contenu]
        );
        res.json({ success: true, topicId: ins.rows.at(0).id, message: '📝 Votre sujet a été publié sur le forum !' });
    } catch (err) {
        console.error('Erreur POST /forum/topics :', err);
        res.status(500).json({ error: 'Erreur publication du sujet.' });
    }
});

// 4. RÉPONDRE À UN SUJET
router.post('/topics/:id/reply', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const topicId = parseInt(req.params.id, 10);
    const contenu = (req.body.contenu || '').trim().slice(0, 3000);

    if (isNaN(topicId) || contenu.length < 2) {
        return res.status(400).json({ error: 'Votre réponse est trop courte.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const uRes = await client.query('SELECT username, role FROM users WHERE id = $1', [userId]);
        const u = uRes.rows.at(0);

        const tRes = await client.query('SELECT id, statut FROM forum_topics WHERE id = $1 FOR UPDATE', [topicId]);
        if (tRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Sujet introuvable.' });
        }
        if (tRes.rows.at(0).statut === 'VERROUILLE' && u.role !== 'admin' && u.role !== 'moderator') {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Ce sujet est verrouillé par la modération.' });
        }

        await client.query(
            `INSERT INTO forum_posts (topic_id, user_id, author_name, author_role, contenu)
             VALUES ($1, $2, $3, $4, $5)`,
            [topicId, userId, u.username, u.role || 'player', contenu]
        );
        await client.query(
            `UPDATE forum_topics SET replies_count = replies_count + 1, last_reply_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [topicId]
        );
        await client.query('COMMIT');
        res.json({ success: true, message: '💬 Réponse ajoutée !' });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Erreur POST /forum/topics/:id/reply :', err);
        res.status(500).json({ error: 'Erreur envoi de la réponse.' });
    } finally {
        client.release();
    }
});

// 5. MODÉRATION & STATUT (AUTEUR OU ADMIN/MODO)
router.post('/topics/:id/moderate', requireAuth, async (req, res) => {
    const userId = req.session.userId;
    const topicId = parseInt(req.params.id, 10);
    const action = (req.body.action || '').toUpperCase();

    try {
        const uRes = await pool.query('SELECT role FROM users WHERE id = $1', [userId]);
        const role = uRes.rows.at(0)?.role || 'player';
        const isStaff = role === 'admin' || role === 'moderator';

        const tRes = await pool.query('SELECT user_id FROM forum_topics WHERE id = $1', [topicId]);
        if (tRes.rows.length === 0) return res.status(404).json({ error: 'Sujet introuvable.' });
        const isAuthor = Number(tRes.rows.at(0).user_id) === Number(userId);

        if (action === 'RESOLVE' && (isStaff || isAuthor)) {
            await pool.query(`UPDATE forum_topics SET statut = 'RESOLU' WHERE id = $1`, [topicId]);
            return res.json({ success: true, message: '✅ Sujet marqué comme résolu !' });
        }
        if (action === 'REOPEN' && (isStaff || isAuthor)) {
            await pool.query(`UPDATE forum_topics SET statut = 'OUVERT' WHERE id = $1`, [topicId]);
            return res.json({ success: true, message: '🔓 Sujet réouvert.' });
        }
        if (action === 'PIN' && isStaff) {
            await pool.query(`UPDATE forum_topics SET is_pinned = NOT is_pinned WHERE id = $1`, [topicId]);
            return res.json({ success: true, message: '📌 Épinglage mis à jour.' });
        }
        if (action === 'LOCK' && isStaff) {
            await pool.query(`UPDATE forum_topics SET statut = 'VERROUILLE' WHERE id = $1`, [topicId]);
            return res.json({ success: true, message: '🔒 Sujet verrouillé (réponses fermées).' });
        }
        if (action === 'DELETE' && isStaff) {
            await pool.query(`DELETE FROM forum_topics WHERE id = $1`, [topicId]);
            return res.json({ success: true, message: '🗑️ Sujet supprimé.' });
        }

        res.status(403).json({ error: 'Action non autorisée.' });
    } catch (err) {
        console.error('Erreur /forum/topics/:id/moderate :', err);
        res.status(500).json({ error: 'Erreur modération forum.' });
    }
});

module.exports = router;
