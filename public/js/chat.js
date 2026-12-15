let chatCanalActif = 'GENERAL';
let chatDestinataireId = 0;
let chatContextCache = { consortium: null, players: [], unreadBySender: [] };
let chatPollTimer = null;

function echapperHtmlChat(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

async function chargerModuleChat() {
    const container = document.getElementById('native-chat-container');
    if (!container) return;

    const resCtx = await fetch('/api/chat/context');
    if (resCtx.ok) {
        chatContextCache = await resCtx.json();
    }

    if (chatCanalActif === 'ALLIANCE' && chatContextCache.latestAllianceMsg?.id) {
        localStorage.setItem('gm_last_alliance_msg_id', String(chatContextCache.latestAllianceMsg.id));
    }
    const aAllianceNonLu = verifierNouveauMessageAlliance(chatContextCache);
    majBadgeTchatMenu(chatContextCache);

    const totalMpNonLus = (chatContextCache.unreadBySender || []).reduce((acc, u) => acc + (parseInt(u.nb, 10) || 0), 0);
    const badgeAllianceHtml = aAllianceNonLu ? ` <span class="ui red mini circular label" style="margin-left:4px;">!</span>` : '';
    const labelAlliance = chatContextCache.consortium
        ? `🤝 Alliance [${echapperHtmlChat(chatContextCache.consortium.tag)}]${badgeAllianceHtml}`
        : '🤝 Alliance (Aucune)';

    const joueurActifObj = (chatContextCache.players || []).find(p => Number(p.id) === Number(chatDestinataireId));
    const pseudoActifInit = joueurActifObj ? joueurActifObj.username : (window._chatTargetUsername || '');

    const convsRecentes = Array.isArray(chatContextCache.recentConversations) && chatContextCache.recentConversations.length > 0
        ? chatContextCache.recentConversations
        : (chatContextCache.unreadBySender || []).map(u => ({ peer_id: u.sender_id, peer_name: u.sender_name, unread_count: u.nb }));

    const raccourcisMpHtml = convsRecentes.length > 0
        ? `<div style="display:flex; align-items:center; justify-content:flex-end; gap:6px; flex-wrap:wrap; margin-left:auto;">
            <span style="font-size:0.82em; color:#a8a29e; font-weight:700;">📩 Récents :</span>
            ${convsRecentes.slice(0, 3).map(c => {
                const nbNonLu = parseInt(c.unread_count, 10) || 0;
                const pseudoEsc = echapperHtmlChat(c.peer_name).replace(/'/g, "\\'");
                const estActif = Number(c.peer_id) === Number(chatDestinataireId);
                const btnCls = nbNonLu > 0 ? 'red' : (estActif ? 'yellow' : '');
                const badge = nbNonLu > 0 ? ` (${nbNonLu})` : '';
                return `<button type="button" class="ui mini ${btnCls} button" style="margin:0; padding:4px 8px;" onclick="choisirSuggestionPseudoChat(${c.peer_id}, '${pseudoEsc}')">${nbNonLu > 0 ? '🔴' : '💬'} ${echapperHtmlChat(c.peer_name)}${badge}</button>`;
            }).join('')}
           </div>`
        : '';

    container.innerHTML = `
        <div class="ui segment mine-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
                <h3 class="ui header mine-header" style="margin:0;">💬 Radio & Messagerie des PDG</h3>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    <button class="ui small ${chatCanalActif === 'GENERAL' ? 'yellow' : ''} button" onclick="changerCanalChat('GENERAL')">🌍 Général</button>
                    <button class="ui small ${chatCanalActif === 'ALLIANCE' ? 'yellow' : ''} button" onclick="changerCanalChat('ALLIANCE')">${labelAlliance}</button>
                    <button class="ui small ${chatCanalActif === 'PRIVE' ? 'yellow' : ''} button" onclick="changerCanalChat('PRIVE')">
                        ✉️ Messages Privés ${totalMpNonLus > 0 ? `<span class="ui red mini circular label" style="margin-left:4px;">${totalMpNonLus}</span>` : ''}
                    </button>
                </div>
            </div>

            <div id="chat-prive-bar" style="display:${chatCanalActif === 'PRIVE' ? 'flex' : 'none'}; align-items:center; gap:8px; flex-wrap:wrap; background:#1c1917; border:1px solid #44403c; border-radius:6px; padding:10px; margin-bottom:12px;">
                <span style="color:#fbbf24; font-weight:700;">👤 Destinataire :</span>
                <div style="position:relative; flex:0 1 250px; min-width:190px;">
                    <input type="text" id="chat-target-username" autocomplete="off" value="${echapperHtmlChat(pseudoActifInit)}" oninput="saisirPseudoDestinataireChat(this.value)" onfocus="afficherSuggestionsPseudosChat(this.value)" placeholder="🔍 Taper une lettre du pseudo..." style="width:100%; padding:7px 10px; background:#141210; color:#fbbf24; font-weight:700; border:1px solid #57534e; border-radius:4px;">
                    <div id="chat-pseudo-suggestions" style="display:none; position:absolute; top:100%; left:0; right:0; z-index:500; background:#141210; border:1px solid #d97706; border-radius:6px; margin-top:4px; max-height:220px; overflow-y:auto; box-shadow:0 10px 25px rgba(0,0,0,0.95);"></div>
                </div>
                <span id="chat-target-profile-btn">${pseudoActifInit ? `<button type="button" class="ui mini blue button" style="margin:0;" onclick="ouvrirProfilJoueur('${echapperHtmlChat(pseudoActifInit).replace(/'/g, "\\'")}')">🪪 Profil</button> <button type="button" class="ui mini button" style="margin:0;" onclick="revenirBoiteMpChat()">📥 Récents</button>` : ''}</span>
                ${raccourcisMpHtml}
            </div>

            <div id="chat-messages-box" style="height:420px; overflow-y:auto; background:#141210; border:1px solid #44403c; border-radius:8px; padding:12px; display:flex; flex-direction:column; gap:8px; margin-bottom:12px;">
                <div style="color:#a8a29e; text-align:center;">Chargement des transmissions...</div>
            </div>

            <div id="chat-emoji-picker" style="display:none; flex-wrap:wrap; gap:6px; background:#1c1917; border:1px solid #57534e; border-radius:8px; padding:8px 10px; margin-bottom:8px;">
                ${['😀', '😂', '😉', '😎', '🥳', '🤔', '😅', '😮', '😢', '😡', '👍', '👎', '👏', '🙏', '🤝', '💪', '🎉', '🔥', '⛏️', '🪙', '💰', '💎', '🚜', '🚛', '🛢️', '⚙️', '📈', '📉', '👑', '🏆', '⚠️', '✅'].map(em => `<button type="button" onclick="insererSmileyChat('${em}')" style="cursor:pointer; background:#141210; border:1px solid #292524; border-radius:6px; padding:4px 7px; font-size:1.25em; line-height:1;">${em}</button>`).join('')}
            </div>

            <form onsubmit="envoyerMessageChat(event)" style="display:flex; gap:8px;">
                <button type="button" onclick="basculerPaletteSmileysChat()" title="Insérer un smiley" style="cursor:pointer; background:#1c1917; border:1px solid #57534e; color:#fbbf24; border-radius:6px; padding:0 12px; font-size:1.25em;">😀</button>
                <input type="text" id="chat-input-msg" maxlength="600" placeholder="Écrire un message sur la radio..." style="flex:1; padding:10px 12px; background:#1c1917; color:#f5f5f4; border:1px solid #57534e; border-radius:6px;">
                <button type="submit" class="ui yellow button" style="margin:0;">📤 Envoyer</button>
            </form>
        </div>
    `;

    await rafraichirMessagesChat(true);

    if (chatPollTimer) clearInterval(chatPollTimer);
    chatPollTimer = setInterval(() => {
        const tabTchat = document.getElementById('tab-tchat');
        if (tabTchat && tabTchat.style.display !== 'none') {
            rafraichirMessagesChat(false);
        }
    }, 3500);
}

window._chatInboxLimit = 5;
window._chatConvLimit = 60;

async function revenirBoiteMpChat() {
    chatDestinataireId = 0;
    window._chatTargetUsername = '';
    window._chatInboxLimit = 5;
    await chargerModuleChat();
}

async function remonterHistoriqueMpChat() {
    if (chatDestinataireId > 0) {
        window._chatConvLimit = Math.min(200, (window._chatConvLimit || 60) + 40);
    } else {
        window._chatInboxLimit = Math.min(100, (window._chatInboxLimit || 5) + 10);
    }
    await rafraichirMessagesChat(false);
}

async function changerCanalChat(nouveauCanal) {
    chatCanalActif = nouveauCanal;
    if (nouveauCanal === 'PRIVE') {
        window._chatInboxLimit = 5;
        window._chatConvLimit = 60;
    }
    await chargerModuleChat();
}

function afficherSuggestionsPseudosChat(val) {
    const box = document.getElementById('chat-pseudo-suggestions');
    if (!box) return;
    const filtre = (val || '').trim().toLowerCase();
    if (!filtre) {
        box.style.display = 'none';
        return;
    }

    const liste = (chatContextCache.players || []).filter(p => (p.username || '').toLowerCase().includes(filtre));
    if (liste.length === 0) {
        box.innerHTML = `<div style="padding:8px 10px; color:#a8a29e; font-size:0.88em;">Aucun PDG trouvé pour « ${echapperHtmlChat(val)} »</div>`;
        box.style.display = 'block';
        return;
    }

    box.innerHTML = liste.slice(0, 25).map(p => {
        const dot = p.is_online ? '🟢' : '⚪';
        const tag = p.consortium_tag ? `<span style="color:#38bdf8; font-weight:800;">[${echapperHtmlChat(p.consortium_tag)}]</span> ` : '';
        const vip = p.is_vip ? ' 👑' : '';
        const pseudoEsc = echapperHtmlChat(p.username).replace(/'/g, "\\'");
        return `
            <div onmousedown="choisirSuggestionPseudoChat(${p.id}, '${pseudoEsc}')" style="cursor:pointer; padding:8px 10px; border-bottom:1px solid #292524; color:#f5f5f4; display:flex; justify-content:space-between; align-items:center;" onmouseover="this.style.background='#292524'" onmouseout="this.style.background='transparent'">
                <span>${dot} ${tag}<strong>${echapperHtmlChat(p.username)}</strong>${vip}</span>
                <small style="color:#fbbf24;">Sélectionner</small>
            </div>
        `;
    }).join('');
    box.style.display = 'block';
}

async function choisirSuggestionPseudoChat(userId, username) {
    chatDestinataireId = Number(userId) || 0;
    window._chatTargetUsername = username;
    const inp = document.getElementById('chat-target-username');
    if (inp) inp.value = username;
    const box = document.getElementById('chat-pseudo-suggestions');
    if (box) box.style.display = 'none';
    window._chatConvLimit = 60;
    const btnProf = document.getElementById('chat-target-profile-btn');
    if (btnProf) {
        const pseudoEsc = echapperHtmlChat(username).replace(/'/g, "\\'");
        btnProf.innerHTML = `<button type="button" class="ui mini blue button" style="margin:0;" onclick="ouvrirProfilJoueur('${pseudoEsc}')">🪪 Profil</button> <button type="button" class="ui mini button" style="margin:0;" onclick="revenirBoiteMpChat()">📥 Récents</button>`;
    }
    await rafraichirMessagesChat(true);
}

async function saisirPseudoDestinataireChat(val) {
    const pseudo = (val || '').trim();
    window._chatTargetUsername = pseudo;
    afficherSuggestionsPseudosChat(val);

    const match = (chatContextCache.players || []).find(p => (p.username || '').toLowerCase() === pseudo.toLowerCase());
    const btnProf = document.getElementById('chat-target-profile-btn');
    if (match) {
        chatDestinataireId = Number(match.id);
        if (btnProf) {
            const pseudoEsc = echapperHtmlChat(match.username).replace(/'/g, "\\'");
            btnProf.innerHTML = `<button type="button" class="ui mini blue button" style="margin:0;" onclick="ouvrirProfilJoueur('${pseudoEsc}')">🪪 Voir profil</button>`;
        }
        await rafraichirMessagesChat(true);
    } else {
        chatDestinataireId = 0;
        if (btnProf) btnProf.innerHTML = '';
    }
}

document.addEventListener('click', (ev) => {
    const box = document.getElementById('chat-pseudo-suggestions');
    const inp = document.getElementById('chat-target-username');
    if (box && ev.target !== inp && !box.contains(ev.target)) {
        box.style.display = 'none';
    }
});

async function rafraichirMessagesChat(forcerBas = false) {
    const box = document.getElementById('chat-messages-box');
    if (!box) return;

    const limitParam = chatCanalActif === 'PRIVE'
        ? (chatDestinataireId > 0 ? (window._chatConvLimit || 60) : (window._chatInboxLimit || 5))
        : 60;
    const url = `/api/chat/messages?canal=${encodeURIComponent(chatCanalActif)}&targetId=${chatDestinataireId}&limit=${limitParam}`;
    const res = await fetch(url);
    if (!res.ok) {
        box.innerHTML = `<div style="text-align:center; color:#f87171; margin:auto;">⚠️ Impossible de charger les messages (Erreur ${res.status}).</div>`;
        return;
    }
    const data = await res.json();

    if (data.noAlliance) {
        box.innerHTML = `<div style="text-align:center; color:#fbbf24; margin:auto;">🤝 Vous n’appartenez à aucun Consortium pour le moment.<br><small style="color:#a8a29e;">Rendez-vous dans Réseau & Monde → Consortium pour créer ou rejoindre une alliance !</small></div>`;
        return;
    }

    if (chatCanalActif === 'PRIVE' && !chatDestinataireId && !(window._chatTargetUsername || '').trim()) {
        const recents = data.messages || [];
        const total = parseInt(data.totalCount, 10) || recents.length;
        if (recents.length === 0) {
            box.innerHTML = `<div style="text-align:center; color:#a8a29e; margin:auto;">✉️ Aucun message privé reçu ou envoyé pour le moment.<br><small>Tapez le pseudo d'un PDG ci-dessus pour démarrer une discussion privée.</small></div>`;
            return;
        }
        const monNomInbox = document.getElementById('stat-username')?.innerText || '';
        const btnPlus = total > recents.length
            ? `<div style="text-align:center; margin-top:6px;">
                <button type="button" class="ui mini yellow basic button" onclick="remonterHistoriqueMpChat()">⬆️ Remonter dans l'historique (${recents.length} / ${total} affichés)</button>
               </div>`
            : `<div style="text-align:center; font-size:0.8em; color:#78716c; margin-top:4px;">Tous vos messages privés (${total}) sont affichés.</div>`;

        box.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #292524; padding-bottom:6px; margin-bottom:4px;">
                <strong style="color:#fbbf24; font-size:0.9em;">📥 Derniers messages privés (Non lus en priorité)</strong>
                <small style="color:#a8a29e;">Cliquez sur un message pour répondre</small>
            </div>
            ${recents.map(m => {
                const estRecu = monNomInbox && m.recipient_name === monNomInbox;
                const estNonLu = estRecu && !m.is_read;
                const peerId = parseInt(m.peer_id, 10) || 0;
                const peerName = m.peer_name || (estRecu ? m.sender_name : m.recipient_name) || 'PDG';
                const peerEsc = echapperHtmlChat(peerName).replace(/'/g, "\\'");
                const dt = new Date(m.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
                const sens = estRecu ? `De <strong>${echapperHtmlChat(peerName)}</strong>` : `À <strong>${echapperHtmlChat(peerName)}</strong>`;
                const badgeLu = estNonLu
                    ? `<span class="ui red mini label" style="margin-left:6px;">🔴 Non lu</span>`
                    : `<span style="color:#78716c; font-size:0.82em; margin-left:6px;">✓ Lu</span>`;
                return `
                    <div onclick="choisirSuggestionPseudoChat(${peerId}, '${peerEsc}')" style="cursor:pointer; background:${estNonLu ? 'rgba(239,68,68,0.12)' : '#1c1917'}; border:1px solid ${estNonLu ? '#ef4444' : '#292524'}; border-radius:8px; padding:9px 12px;" onmouseover="this.style.borderColor='#fbbf24'" onmouseout="this.style.borderColor='${estNonLu ? '#ef4444' : '#292524'}'">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; font-size:0.84em; color:#d6d3d1; margin-bottom:4px;">
                            <span>${estRecu ? '📩' : '📤'} ${sens}${badgeLu}</span>
                            <span style="color:#a8a29e;">${dt} • <strong style="color:#fbbf24;">↪️ Ouvrir</strong></span>
                        </div>
                        <div style="color:#f5f5f4; font-size:0.92em; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${echapperHtmlChat(m.contenu)}</div>
                    </div>
                `;
            }).join('')}
            ${btnPlus}
        `;
        return;
    }

    const msgs = data.messages || [];
    if (msgs.length === 0) {
        box.innerHTML = `<div style="text-align:center; color:#a8a29e; margin:auto;">Aucun message dans ce salon pour le moment. Lancez la discussion !</div>`;
        return;
    }

    const etaitEnBas = (box.scrollHeight - box.scrollTop - box.clientHeight) < 80;
    const isStaff = Boolean(document.getElementById('btn-admin-link')?.style.display !== 'none');
    const monNom = document.getElementById('stat-username')?.innerText || (typeof etat !== 'undefined' ? etat.username : '');

    const btnRemonterConv = (chatCanalActif === 'PRIVE' && msgs.length >= (window._chatConvLimit || 60))
        ? `<div style="text-align:center; margin-bottom:6px;"><button type="button" class="ui mini yellow basic button" onclick="remonterHistoriqueMpChat()">⬆️ Charger les messages plus anciens</button></div>`
        : '';

    box.innerHTML = btnRemonterConv + msgs.map(m => {
        const isMe = monNom && m.sender_name === monNom;
        const heure = new Date(m.created_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        const tagHtml = m.sender_tag ? `<span style="color:#38bdf8; font-weight:800;">[${echapperHtmlChat(m.sender_tag)}]</span> ` : '';
        const vipHtml = m.sender_vip ? ' 👑' : '';
        const staffHtml = m.sender_role === 'admin' ? ' 🛡️' : m.sender_role === 'moderator' ? ' ⚔️' : '';
        const delBtn = isStaff ? ` <span onclick="supprimerMessageChat(${m.id})" style="cursor:pointer; color:#f87171; margin-left:6px;" title="Supprimer">🗑️</span>` : '';
        const pseudoEsc = echapperHtmlChat(m.sender_name).replace(/'/g, "\\'");

        return `
            <div style="align-self:${isMe ? 'flex-end' : 'flex-start'}; max-width:80%; background:${isMe ? 'rgba(245,158,11,0.16)' : '#1c1917'}; border:1px solid ${isMe ? '#b45309' : '#292524'}; border-radius:8px; padding:8px 12px;">
                <div style="font-size:0.8em; margin-bottom:3px; color:#a8a29e; display:flex; justify-content:space-between; gap:12px;">
                    <span>${tagHtml}<strong onclick="ouvrirProfilJoueur('${pseudoEsc}')" title="Voir le profil de ${echapperHtmlChat(m.sender_name)}" style="cursor:pointer; text-decoration:underline dotted; color:${isMe ? '#fbbf24' : '#f5f5f4'};">${echapperHtmlChat(m.sender_name)}</strong>${vipHtml}${staffHtml}</span>
                    <span>${heure}${delBtn}</span>
                </div>
                <div style="color:#f5f5f4; word-break:break-word; line-height:1.45;">${echapperHtmlChat(m.contenu)}</div>
            </div>
        `;
    }).join('');

    if (forcerBas || etaitEnBas) {
        box.scrollTop = box.scrollHeight;
    }
}

function basculerPaletteSmileysChat() {
    const picker = document.getElementById('chat-emoji-picker');
    if (!picker) return;
    picker.style.display = picker.style.display === 'none' ? 'flex' : 'none';
}

function insererSmileyChat(smiley) {
    const input = document.getElementById('chat-input-msg');
    if (!input) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = input.value.slice(0, start) + smiley + input.value.slice(end);
    input.focus();
    const pos = start + smiley.length;
    input.setSelectionRange(pos, pos);
}

async function envoyerMessageChat(ev) {
    if (ev) ev.preventDefault();
    const input = document.getElementById('chat-input-msg');
    if (!input) return;
    const contenu = input.value.trim();
    if (!contenu) return;

    const targetUsername = (document.getElementById('chat-target-username')?.value || window._chatTargetUsername || '').trim();
    const res = await fetch('/api/chat/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            canal: chatCanalActif,
            targetId: chatDestinataireId,
            targetUsername,
            contenu
        })
    });
    const data = await res.json();
    if (!data.success) {
        afficherToast(data.error || 'Erreur envoi', true);
    } else {
        input.value = '';
        if (chatCanalActif === 'PRIVE' && data.recipient) {
            chatDestinataireId = Number(data.recipient.id) || 0;
            window._chatTargetUsername = data.recipient.username;
            await chargerModuleChat();
        } else {
            await rafraichirMessagesChat(true);
        }
    }
}

async function supprimerMessageChat(msgId) {
    const res = await fetch(`/api/chat/messages/${msgId}`, { method: 'DELETE' });
    if (res.ok) await rafraichirMessagesChat(false);
}

// 4B. BADGE NON-LU SUR LE BOUTON TCHAT + NOTIFICATIONS MP & ALLIANCE
function verifierNouveauMessageAlliance(ctx) {
    const last = ctx?.latestAllianceMsg;
    if (!last || !last.id) return false;
    if (Number(last.sender_id) === Number(ctx.currentUserId)) {
        localStorage.setItem('gm_last_alliance_msg_id', String(last.id));
        return false;
    }
    const vuId = parseInt(localStorage.getItem('gm_last_alliance_msg_id') || '0', 10);
    return Number(last.id) > vuId;
}

function majBadgeTchatMenu(ctx) {
    const btnTchat = document.getElementById('nav-tchat');
    if (!btnTchat) return;
    const totalMp = (ctx?.unreadBySender || []).reduce((acc, u) => acc + (parseInt(u.nb, 10) || 0), 0);
    const allNonLu = verifierNouveauMessageAlliance(ctx);
    const totalAlertes = totalMp + (allNonLu ? 1 : 0);

    if (totalAlertes > 0) {
        btnTchat.innerHTML = `💬 Tchat Joueurs <span style="display:inline-block; background:#ef4444; color:#ffffff; border-radius:999px; padding:1px 7px; font-size:0.8em; font-weight:900; margin-left:4px; box-shadow:0 0 8px rgba(239,68,68,0.8);">${totalAlertes}</span>`;
    } else {
        btnTchat.innerHTML = `💬 Tchat Joueurs`;
    }
}

function notifierNouveauxMessagesChat(ctx) {
    if (!ctx) return;
    const tabTchat = document.getElementById('tab-tchat');
    const tchatOuvert = tabTchat && tabTchat.style.display !== 'none';

    const maxMpId = (ctx.unreadBySender || []).reduce((mx, u) => Math.max(mx, parseInt(u.last_id, 10) || 0), 0);
    const prevMpId = window._lastNotifiedMpId;
    if (prevMpId === undefined) {
        window._lastNotifiedMpId = maxMpId;
    } else if (maxMpId > prevMpId) {
        window._lastNotifiedMpId = maxMpId;
        const expediteur = (ctx.unreadBySender || []).find(u => parseInt(u.last_id, 10) === maxMpId);
        if ((!tchatOuvert || chatCanalActif !== 'PRIVE') && typeof afficherToast === 'function') {
            afficherToast(`✉️ Nouveau message privé reçu de ${expediteur?.sender_name || 'un PDG'} !`, false);
        }
    }

    const lastAll = ctx.latestAllianceMsg;
    if (lastAll && lastAll.id && Number(lastAll.sender_id) !== Number(ctx.currentUserId)) {
        const prevAllId = window._lastNotifiedAllId;
        const vuAllId = parseInt(localStorage.getItem('gm_last_alliance_msg_id') || '0', 10);
        if (prevAllId === undefined) {
            window._lastNotifiedAllId = Math.max(Number(lastAll.id), vuAllId);
        } else if (Number(lastAll.id) > prevAllId && Number(lastAll.id) > vuAllId) {
            window._lastNotifiedAllId = Number(lastAll.id);
            if ((!tchatOuvert || chatCanalActif !== 'ALLIANCE') && typeof afficherToast === 'function') {
                afficherToast(`🤝 Nouveau message d'Alliance [${ctx.consortium?.tag || ''}] de ${lastAll.sender_name} !`, false);
            }
        }
    }
}

// 5. COMPTEUR CONNECTÉS EN BAS DE PAGE + FENÊTRE DES CONNECTÉS + ÉDITION PROFIL PDG
async function rafraichirJoueursConnectesFooter() {
    const link = document.getElementById('online-count-link');
    try {
        const res = await fetch('/api/chat/context');
        if (!res.ok) return;
        const data = await res.json();
        chatContextCache = data;
        const tabTchat = document.getElementById('tab-tchat');
        if (tabTchat && tabTchat.style.display !== 'none' && chatCanalActif === 'ALLIANCE' && data.latestAllianceMsg?.id) {
            localStorage.setItem('gm_last_alliance_msg_id', String(data.latestAllianceMsg.id));
        }
        majBadgeTchatMenu(data);
        notifierNouveauxMessagesChat(data);
        if (link) {
            const online = Array.isArray(data.onlinePlayers) ? data.onlinePlayers : [];
            const nb = online.length;
            link.innerText = `🟢 ${nb} connecté${nb > 1 ? 's' : ''}`;
        }
    } catch (e) {}
}

async function ouvrirListeConnectes() {
    let modal = document.getElementById('online-players-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'online-players-modal';
        modal.style.cssText = 'display:none; position:fixed; inset:0; background:rgba(0,0,0,0.82); z-index:9998; align-items:center; justify-content:center; padding:16px;';
        modal.onclick = (ev) => { if (ev.target === modal) modal.style.display = 'none'; };
        document.body.appendChild(modal);
    }

    modal.style.display = 'flex';
    modal.innerHTML = `<div style="background:#1c1917; border:2px solid #d97706; border-radius:10px; padding:20px; max-width:540px; width:100%; color:#f5f5f4; text-align:center;">Actualisation des PDG connectés...</div>`;

    const res = await fetch('/api/chat/context');
    if (res.ok) chatContextCache = await res.json();
    const online = Array.isArray(chatContextCache.onlinePlayers) ? chatContextCache.onlinePlayers : [];
    const monNom = document.getElementById('stat-username')?.innerText || '';

    const lignesHtml = online.length === 0
        ? `<div style="text-align:center; color:#a8a29e; padding:16px;">Aucun PDG connecté actuellement.</div>`
        : online.map(p => {
            const estMoi = monNom && monNom.toLowerCase() === p.username.toLowerCase();
            const tag = p.consortium_tag ? `<span style="color:#38bdf8; font-weight:800;">[${echapperHtmlChat(p.consortium_tag)}]</span> ` : '';
            const vip = p.is_vip ? ' 👑' : '';
            const staff = p.role === 'admin' ? ' 🛡️' : p.role === 'moderator' ? ' ⚔️' : '';
            const pseudoEsc = echapperHtmlChat(p.username).replace(/'/g, "\\'");

            const pseudoHtml = p.has_profile
                ? `<a href="#" onclick="event.preventDefault(); ouvrirProfilJoueur('${pseudoEsc}')" style="color:#fbbf24; font-weight:800; text-decoration:underline;" title="Cliquer pour voir le profil rempli de ${echapperHtmlChat(p.username)}">${echapperHtmlChat(p.username)}</a>`
                : `<span style="color:#e7e5e4; font-weight:700;">${echapperHtmlChat(p.username)}</span> <small style="color:#78716c;">(profil vide)</small>`;

            const btnProfil = p.has_profile
                ? `<button type="button" class="ui mini blue button" style="margin:0;" onclick="ouvrirProfilJoueur('${pseudoEsc}')">🪪 Voir profil</button>`
                : '';

            const btnMp = estMoi
                ? `<button type="button" class="ui mini yellow basic button" style="margin:0;" onclick="ouvrirEditionMonProfil()">✏️ Mon profil</button>`
                : `<button type="button" class="ui mini yellow button" style="margin:0;" onclick="fermerListeConnectesEtMp(${p.id}, '${pseudoEsc}')">✉️ Envoyer un MP</button>`;

            return `
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; background:#141210; border:1px solid #292524; border-radius:8px; padding:8px 12px;">
                    <div>🟢 ${tag}${pseudoHtml}${vip}${staff}</div>
                    <div style="display:flex; align-items:center; gap:6px;">
                        ${btnProfil}
                        ${btnMp}
                    </div>
                </div>
            `;
        }).join('');

    modal.innerHTML = `
        <div style="background:#1c1917; border:2px solid #d97706; border-radius:12px; padding:20px; max-width:560px; width:100%; color:#f5f5f4; box-shadow:0 16px 40px rgba(0,0,0,0.95);">
            <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #44403c; padding-bottom:10px; margin-bottom:12px;">
                <h3 style="margin:0; color:#fbbf24;">🟢 PDG Connectés en Ligne (${online.length})</h3>
                <div style="display:flex; gap:6px;">
                    <button type="button" class="ui mini blue button" style="margin:0;" onclick="ouvrirEditionMonProfil()">✏️ Éditer mon profil</button>
                    <button type="button" onclick="document.getElementById('online-players-modal').style.display='none'" style="cursor:pointer; background:#292524; border:1px solid #57534e; color:#e7e5e4; border-radius:6px; padding:4px 10px; font-weight:800;">✕</button>
                </div>
            </div>
            <p style="font-size:0.84em; color:#a8a29e; margin-bottom:12px;">Cliquez sur le pseudo d'un PDG ayant rempli sa fiche pour consulter son profil, ou envoyez-lui un message privé.</p>
            <div style="max-height:360px; overflow-y:auto; display:flex; flex-direction:column; gap:8px;">
                ${lignesHtml}
            </div>
        </div>
    `;
}

function fermerListeConnectesEtMp(userId, username) {
    const listModal = document.getElementById('online-players-modal');
    if (listModal) listModal.style.display = 'none';
    demarrerMpDepuisProfil(userId, username);
}

async function ouvrirEditionMonProfil() {
    const monNom = document.getElementById('stat-username')?.innerText || '';
    if (!monNom) return;
    const listModal = document.getElementById('online-players-modal');
    if (listModal) listModal.style.display = 'none';

    let modal = document.getElementById('player-profile-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'player-profile-modal';
        modal.style.cssText = 'display:none; position:fixed; inset:0; background:rgba(0,0,0,0.82); z-index:9999; align-items:center; justify-content:center; padding:16px;';
        modal.onclick = (ev) => { if (ev.target === modal) modal.style.display = 'none'; };
        document.body.appendChild(modal);
    }
    modal.style.display = 'flex';
    modal.innerHTML = `<div style="background:#1c1917; border:2px solid #d97706; border-radius:10px; padding:20px; max-width:460px; width:100%; color:#f5f5f4; text-align:center;">Chargement de votre profil...</div>`;

    const res = await fetch(`/api/chat/profile/${encodeURIComponent(monNom)}`);
    const p = res.ok ? await res.json() : { region: '', motto: '', bio: '' };

    modal.innerHTML = `
        <div style="background:#1c1917; border:2px solid #d97706; border-radius:12px; padding:20px; max-width:480px; width:100%; color:#f5f5f4; box-shadow:0 16px 40px rgba(0,0,0,0.95);">
            <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #44403c; padding-bottom:10px; margin-bottom:14px;">
                <h3 style="margin:0; color:#fbbf24;">✏️ Éditer ma Fiche Profil PDG</h3>
                <button type="button" onclick="document.getElementById('player-profile-modal').style.display='none'" style="cursor:pointer; background:#292524; border:1px solid #57534e; color:#e7e5e4; border-radius:6px; padding:4px 10px; font-weight:800;">✕</button>
            </div>
            <form onsubmit="sauvegarderMonProfil(event)" style="display:flex; flex-direction:column; gap:10px;">
                <div>
                    <label style="display:block; font-size:0.84em; color:#a8a29e; margin-bottom:4px;">📍 Région / Pays d'exploitation</label>
                    <input type="text" id="prof-edit-region" maxlength="80" value="${echapperHtmlChat(p.region)}" placeholder="Ex: Yukon, Guyane, Savoie..." style="width:100%; padding:8px 10px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:6px;">
                </div>
                <div>
                    <label style="display:block; font-size:0.84em; color:#a8a29e; margin-bottom:4px;">💬 Devise de la compagnie</label>
                    <input type="text" id="prof-edit-motto" maxlength="140" value="${echapperHtmlChat(p.motto)}" placeholder="Ex: L'or récompense les plus tenaces." style="width:100%; padding:8px 10px; background:#141210; color:#fbbf24; border:1px solid #57534e; border-radius:6px;">
                </div>
                <div>
                    <label style="display:block; font-size:0.84em; color:#a8a29e; margin-bottom:4px;">📝 Présentation du PDG & de la société</label>
                    <textarea id="prof-edit-bio" rows="4" maxlength="800" placeholder="Présentez votre parcours, vos objectifs ou votre recherche d'alliance..." style="width:100%; padding:8px 10px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:6px;">${echapperHtmlChat(p.bio)}</textarea>
                </div>
                <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:6px;">
                    <button type="button" class="ui button" onclick="document.getElementById('player-profile-modal').style.display='none'">Annuler</button>
                    <button type="submit" class="ui green button">💾 Enregistrer mon profil</button>
                </div>
            </form>
        </div>
    `;
}

async function sauvegarderMonProfil(ev) {
    if (ev) ev.preventDefault();
    const region = document.getElementById('prof-edit-region')?.value || '';
    const motto = document.getElementById('prof-edit-motto')?.value || '';
    const bio = document.getElementById('prof-edit-bio')?.value || '';
    const res = await fetch('/api/chat/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ region, motto, bio })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        const modal = document.getElementById('player-profile-modal');
        if (modal) modal.style.display = 'none';
            await rafraichirJoueursConnectesFooter();
    }
}
async function ouvrirProfilJoueur(username) {
    if (!username) return;
    let modal = document.getElementById('player-profile-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'player-profile-modal';
        modal.style.cssText = 'display:none; position:fixed; inset:0; background:rgba(0,0,0,0.82); z-index:9999; align-items:center; justify-content:center; padding:16px;';
        modal.onclick = (ev) => { if (ev.target === modal) modal.style.display = 'none'; };
        document.body.appendChild(modal);
    }

    modal.style.display = 'flex';
    modal.innerHTML = `<div style="background:#1c1917; border:2px solid #d97706; border-radius:10px; padding:20px; max-width:460px; width:100%; color:#f5f5f4; text-align:center;">Chargement du dossier PDG...</div>`;

    const res = await fetch(`/api/chat/profile/${encodeURIComponent(username)}`);
    if (!res.ok) {
        modal.innerHTML = `<div style="background:#1c1917; border:2px solid #ef4444; border-radius:10px; padding:20px; max-width:420px; width:100%; color:#f87171; text-align:center;">❌ Profil introuvable.<br><br><button class="ui mini button" onclick="document.getElementById('player-profile-modal').style.display='none'">Fermer</button></div>`;
        return;
    }

    const p = await res.json();
    const monNom = document.getElementById('stat-username')?.innerText || '';
    const estMoi = monNom && monNom.toLowerCase() === p.username.toLowerCase();
    const dateInsc = p.createdAt ? new Date(p.createdAt).toLocaleDateString('fr-FR') : '---';
    const badgeStatut = p.isOnline
        ? '<span style="color:#34d399; font-weight:700;">🟢 En ligne</span>'
        : '<span style="color:#a8a29e;">⚪ Hors ligne</span>';
    const badgeRole = p.role === 'admin' ? ' 🛡️ Admin' : p.role === 'moderator' ? ' ⚔️ Modérateur' : '';
    const badgeVip = p.isVip ? ' <span class="ui yellow mini label">👑 VIP</span>' : '';
    const allianceTxt = p.consortiumNom ? `[${echapperHtmlChat(p.consortiumTag)}] ${echapperHtmlChat(p.consortiumNom)}` : 'Indépendant (Aucune alliance)';
    const pseudoEsc = echapperHtmlChat(p.username).replace(/'/g, "\\'");
    const blocBio = p.hasProfile
        ? `
            <div style="background:#141210; border:1px solid #44403c; border-radius:8px; padding:10px; margin-bottom:14px;">
                ${p.region ? `<div style="font-size:0.86em; color:#38bdf8; margin-bottom:4px;">📍 <strong>Siège / Région :</strong> ${echapperHtmlChat(p.region)}</div>` : ''}
                ${p.motto ? `<div style="font-size:0.88em; color:#fbbf24; font-style:italic; margin-bottom:6px;">« ${echapperHtmlChat(p.motto)} »</div>` : ''}
                ${p.bio ? `<div style="font-size:0.88em; color:#d6d3d1; line-height:1.45; white-space:pre-line;">${echapperHtmlChat(p.bio)}</div>` : ''}
            </div>
        `
        : `<div style="background:#141210; border:1px dashed #44403c; border-radius:8px; padding:10px; margin-bottom:14px; color:#a8a29e; font-size:0.86em;">Ce PDG n'a pas encore rédigé sa présentation.</div>`;

    modal.innerHTML = `
        <div style="background:#1c1917; border:2px solid #d97706; border-radius:12px; padding:20px; max-width:500px; width:100%; color:#f5f5f4; box-shadow:0 16px 40px rgba(0,0,0,0.95);">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; border-bottom:1px solid #44403c; padding-bottom:12px; margin-bottom:14px;">
                <div>
                    <div style="font-size:1.25em; font-weight:900; color:#fbbf24;">🪪 ${echapperHtmlChat(p.username)}${badgeRole}${badgeVip}</div>
                    <div style="font-size:0.84em; color:#a8a29e; margin-top:4px;">${badgeStatut} • Inscrit le ${dateInsc}</div>
                </div>
                <button type="button" onclick="document.getElementById('player-profile-modal').style.display='none'" style="cursor:pointer; background:#292524; border:1px solid #57534e; color:#e7e5e4; border-radius:6px; padding:4px 10px; font-weight:800;">✕</button>
            </div>

            ${blocBio}

            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:14px;">
                <div style="background:#141210; border:1px solid #292524; border-radius:8px; padding:10px;">
                    <div style="font-size:0.78em; color:#a8a29e;">🏆 Niveau & Prestige</div>
                    <div style="font-size:1em; font-weight:800; color:#c084fc; margin-top:2px;">Niv. ${p.niveau} • ${p.prestigePoints} pts</div>
                </div>
                <div style="background:#141210; border:1px solid #292524; border-radius:8px; padding:10px;">
                    <div style="font-size:0.78em; color:#a8a29e;">📅 Ancienneté mine</div>
                    <div style="font-size:1em; font-weight:800; color:#f5f5f4; margin-top:2px;">Jour ${p.jour}</div>
                </div>
                <div style="background:#141210; border:1px solid #292524; border-radius:8px; padding:10px;">
                    <div style="font-size:0.78em; color:#a8a29e;">⛏️ Exploitations</div>
                    <div style="font-size:1em; font-weight:800; color:#34d399; margin-top:2px;">${p.fossesActives} fosse(s) • ${p.nbEngins} engin(s)</div>
                </div>
                <div style="background:#141210; border:1px solid #292524; border-radius:8px; padding:10px;">
                    <div style="font-size:0.78em; color:#a8a29e;">📣 Notoriété</div>
                    <div style="font-size:1em; font-weight:800; color:#fbbf24; margin-top:2px;">${p.marketingPoints} pts</div>
                </div>
            </div>

            <div style="background:#141210; border:1px solid #292524; border-radius:8px; padding:10px; margin-bottom:16px;">
                <div style="font-size:0.78em; color:#a8a29e;">🤝 Consortium / Alliance</div>
                <div style="font-size:0.95em; font-weight:800; color:#38bdf8; margin-top:2px;">${allianceTxt}</div>
            </div>

            <div style="display:flex; justify-content:flex-end; gap:8px; flex-wrap:wrap;">
                <button type="button" class="ui button" onclick="document.getElementById('player-profile-modal').style.display='none'">Fermer</button>
                ${estMoi ? `<button type="button" class="ui blue button" onclick="ouvrirEditionMonProfil()">✏️ Modifier mon profil</button>` : `<button type="button" class="ui yellow button" onclick="demarrerMpDepuisProfil(${p.id}, '${pseudoEsc}')">✉️ Envoyer un message privé</button>`}
            </div>
        </div>
    `;
}

async function demarrerMpDepuisProfil(userId, username) {
    const modal = document.getElementById('player-profile-modal');
    if (modal) modal.style.display = 'none';
    chatCanalActif = 'PRIVE';
    chatDestinataireId = Number(userId) || 0;
    window._chatTargetUsername = username;
    if (typeof changerOnglet === 'function') {
        changerOnglet('tchat', document.getElementById('nav-tchat'));
    }
    await chargerModuleChat();
    const inpMsg = document.getElementById('chat-input-msg');
    if (inpMsg) inpMsg.focus();
}

document.addEventListener('DOMContentLoaded', () => {
    rafraichirJoueursConnectesFooter();
    setInterval(rafraichirJoueursConnectesFooter, 10 * 1000);
});
