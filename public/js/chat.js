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

    const totalMpNonLus = (chatContextCache.unreadBySender || []).reduce((acc, u) => acc + (parseInt(u.nb, 10) || 0), 0);
    const labelAlliance = chatContextCache.consortium
        ? `🤝 Alliance [${echapperHtmlChat(chatContextCache.consortium.tag)}]`
        : '🤝 Alliance (Aucune)';

    const optionsJoueurs = `<option value="0">-- Choisir un PDG --</option>` +
        (chatContextCache.players || []).map(p => {
            const unreadRow = (chatContextCache.unreadBySender || []).find(u => Number(u.sender_id) === Number(p.id));
            const badgeMp = unreadRow ? ` (🔴 ${unreadRow.nb} non lu)` : '';
            const tag = p.consortium_tag ? `[${p.consortium_tag}] ` : '';
            return `<option value="${p.id}" ${Number(p.id) === Number(chatDestinataireId) ? 'selected' : ''}>${tag}${echapperHtmlChat(p.username)}${badgeMp}</option>`;
        }).join('');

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

            <div id="chat-prive-bar" style="display:${chatCanalActif === 'PRIVE' ? 'flex' : 'none'}; align-items:center; gap:10px; flex-wrap:wrap; background:#1c1917; border:1px solid #44403c; border-radius:6px; padding:10px; margin-bottom:12px;">
                <span style="color:#fbbf24; font-weight:700;">👤 Conversation privée avec :</span>
                <select id="chat-target-select" onchange="selectionnerDestinataireChat(this.value)" style="padding:6px 10px; background:#141210; color:#f5f5f4; border:1px solid #57534e; border-radius:4px; min-width:220px;">
                    ${optionsJoueurs}
                </select>
            </div>

            <div id="chat-messages-box" style="height:420px; overflow-y:auto; background:#141210; border:1px solid #44403c; border-radius:8px; padding:12px; display:flex; flex-direction:column; gap:8px; margin-bottom:12px;">
                <div style="color:#a8a29e; text-align:center;">Chargement des transmissions...</div>
            </div>

            <form onsubmit="envoyerMessageChat(event)" style="display:flex; gap:8px;">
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

async function changerCanalChat(nouveauCanal) {
    chatCanalActif = nouveauCanal;
    if (nouveauCanal === 'PRIVE' && !chatDestinataireId && (chatContextCache.unreadBySender || []).length > 0) {
        chatDestinataireId = parseInt(chatContextCache.unreadBySender.at(0).sender_id, 10) || 0;
    }
    await chargerModuleChat();
}

async function selectionnerDestinataireChat(val) {
    chatDestinataireId = parseInt(val, 10) || 0;
    await rafraichirMessagesChat(true);
}

async function rafraichirMessagesChat(forcerBas = false) {
    const box = document.getElementById('chat-messages-box');
    if (!box) return;

    const url = `/api/chat/messages?canal=${encodeURIComponent(chatCanalActif)}&targetId=${chatDestinataireId}`;
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();

    if (data.noAlliance) {
        box.innerHTML = `<div style="text-align:center; color:#fbbf24; margin:auto;">🤝 Vous n’appartenez à aucun Consortium pour le moment.<br><small style="color:#a8a29e;">Rendez-vous dans Réseau & Monde → Consortium pour créer ou rejoindre une alliance !</small></div>`;
        return;
    }

    if (chatCanalActif === 'PRIVE' && !chatDestinataireId) {
        box.innerHTML = `<div style="text-align:center; color:#a8a29e; margin:auto;">✉️ Sélectionnez un PDG dans la liste ci-dessus pour démarrer une discussion privée.</div>`;
        return;
    }

    const msgs = data.messages || [];
    if (msgs.length === 0) {
        box.innerHTML = `<div style="text-align:center; color:#a8a29e; margin:auto;">Aucun message dans ce salon pour le moment. Lancez la discussion !</div>`;
        return;
    }

    const etaitEnBas = (box.scrollHeight - box.scrollTop - box.clientHeight) < 80;
    const isStaff = typeof etat !== 'undefined' && (etat.role === 'admin' || etat.role === 'moderator');
    const monNom = typeof etat !== 'undefined' ? etat.username : '';

    box.innerHTML = msgs.map(m => {
        const isMe = monNom && m.sender_name === monNom;
        const heure = new Date(m.created_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        const tagHtml = m.sender_tag ? `<span style="color:#38bdf8; font-weight:800;">[${echapperHtmlChat(m.sender_tag)}]</span> ` : '';
        const vipHtml = m.sender_vip ? ' 👑' : '';
        const staffHtml = m.sender_role === 'admin' ? ' 🛡️' : m.sender_role === 'moderator' ? ' ⚔️' : '';
        const delBtn = isStaff ? ` <span onclick="supprimerMessageChat(${m.id})" style="cursor:pointer; color:#f87171; margin-left:6px;" title="Supprimer">🗑️</span>` : '';

        return `
            <div style="align-self:${isMe ? 'flex-end' : 'flex-start'}; max-width:80%; background:${isMe ? 'rgba(245,158,11,0.16)' : '#1c1917'}; border:1px solid ${isMe ? '#b45309' : '#292524'}; border-radius:8px; padding:8px 12px;">
                <div style="font-size:0.8em; margin-bottom:3px; color:#a8a29e; display:flex; justify-content:space-between; gap:12px;">
                    <span>${tagHtml}<strong style="color:${isMe ? '#fbbf24' : '#f5f5f4'};">${echapperHtmlChat(m.sender_name)}</strong>${vipHtml}${staffHtml}</span>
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

async function envoyerMessageChat(ev) {
    if (ev) ev.preventDefault();
    const input = document.getElementById('chat-input-msg');
    if (!input) return;
    const contenu = input.value.trim();
    if (!contenu) return;

    input.value = '';
    const res = await fetch('/api/chat/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            canal: chatCanalActif,
            targetId: chatDestinataireId,
            contenu
        })
    });
    const data = await res.json();
    if (!data.success) {
        afficherToast(data.error || 'Erreur envoi', true);
    } else {
        await rafraichirMessagesChat(true);
    }
}

async function supprimerMessageChat(msgId) {
    const res = await fetch(`/api/chat/messages/${msgId}`, { method: 'DELETE' });
    if (res.ok) await rafraichirMessagesChat(false);
}
