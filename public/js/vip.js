async function chargerModuleVip() {
    const container = document.getElementById('vip-main-container');
    if (!container) return;

    const res = await fetch('/api/vip/state');
    if (!res.ok) {
        container.innerHTML = '<div class="ui segment mine-card"><p style="color:#f87171;">Erreur de chargement de l’Espace VIP.</p></div>';
        return;
    }

    const data = await res.json();
    const b = data.boutique || {};

    const statutVipHtml = data.vipActif
        ? `<span class="ui yellow label">👑 PASS VIP ACTIF</span> <small style="color:#34d399;">Valable jusqu’au ${new Date(data.vipUntil).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</small>`
        : `<span class="ui grey label">Statut Standard</span>`;

    const statutTurboHtml = data.turboActif
        ? `<span class="ui orange label">⚡ TURBO 24H ACTIF (+${b.bonusTurboPct}%)</span> <small style="color:#fbbf24;">Fin le ${new Date(data.turboUntil).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</small>`
        : `<span style="color:#a8a29e; font-size:0.88em;">Booster Turbo 24h : Inactif</span>`;

    const nomsModesBot = { 1: 'Mode 1 Éco', 2: 'Mode 2 Standard', 3: 'Mode 3 Intégral' };
    const formaterDureeBot = (ms) => {
        const totMin = Math.max(1, Math.floor((Number(ms) || 0) / 60000));
        const j = Math.floor(totMin / 1440);
        const h = Math.floor((totMin % 1440) / 60);
        const m = totMin % 60;
        return j > 0 ? `${j}j ${h}h ${String(m).padStart(2, '0')}m` : `${h}h ${String(m).padStart(2, '0')}m`;
    };
    const statutBotHtml = data.botActif
        ? (data.botPaused
            ? `<span class="ui orange label">⏸️ CONTREMAÎTRE IA EN PAUSE (${nomsModesBot[data.botMode] || ''})</span> <small style="color:#fbbf24;">${formaterDureeBot(data.botRemainingMs)} conservées</small>`
            : `<span class="ui blue label">🤖 CONTREMAÎTRE IA : ${nomsModesBot[data.botMode] || 'ACTIF'}</span> <small style="color:#38bdf8;">Fin le ${new Date(data.botUntil).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</small>`)
        : `<span style="color:#a8a29e; font-size:0.88em;">Contremaître IA : Inactif</span>`;

    const detailsBonusActifs = [];
    if (data.vipActif) {
        detailsBonusActifs.push(`+${b.bonusConcessions} concessions`, `+${b.bonusVitesseForagePct}% carottage`, `+${b.bonusOrPct}% Or`, `-${b.reductionUsurePct}% usure`, `-${b.reductionConsoPct}% carburant/eau`);
    }
    if (data.turboActif) {
        detailsBonusActifs.push(`+${b.bonusTurboPct}% Or (Turbo 24h)`);
    }
    const resumeBonusHtml = detailsBonusActifs.length > 0
        ? `<div style="margin-top:6px; font-size:0.85em; color:#34d399; font-weight:700;">✅ Bonus actifs en jeu : ${detailsBonusActifs.join(' • ')}</div>`
        : '';

    const packsHtml = (data.packs || []).map(p => `
        <div class="column">
            <div style="background:#1c1917; border:1px solid #78350f; border-radius:8px; padding:16px; text-align:center; height:100%; display:flex; flex-direction:column; justify-content:space-between;">
                <div>
                    <span class="ui yellow mini label">${p.badge}</span>
                    <h4 style="color:#fbbf24; margin:10px 0 6px;">${p.nom}</h4>
                    <div style="font-size:1.7em; font-weight:900; color:#f5f5f4; margin:8px 0;">🪙 ${p.jetons} <span style="font-size:0.55em; color:#fbbf24;">Jetons VIP</span></div>
                    <div style="font-size:1.25em; font-weight:800; color:#34d399; margin-bottom:12px;">${p.euros.toFixed(2)} €</div>
                </div>
                <button class="ui fluid yellow button" onclick="lancerPaiementStripe('${p.id}')" ${!data.stripeConfigured ? 'disabled' : ''}>
                    💳 Payer via Stripe
                </button>
            </div>
        </div>
    `).join('');

    const bandeauCarteTest = data.stripeTestMode
        ? `<div style="background:rgba(56,189,248,0.12); border:1px solid #0284c7; border-left:4px solid #38bdf8; border-radius:6px; padding:10px 14px; margin-bottom:14px; color:#e0f2fe; font-size:0.9em;">
            🧪 <strong>Mode Test Bêta actif (aucun débit réel) :</strong> utilisez la carte officielle Stripe <code style="background:#0c0a09; color:#fbbf24; padding:2px 7px; border-radius:4px; font-weight:800;">4242 4242 4242 4242</code> • Date d'expiration : <strong>12/28</strong> (ou toute date future) • CVC : <strong>123</strong> (3 chiffres au choix).
           </div>`
        : '';

    const alerteStripe = data.stripeConfigured
        ? `${bandeauCarteTest}<span style="color:#34d399; font-size:0.88em;">🔒 Paiement sécurisé par <strong>Stripe</strong> (CB, Apple Pay, Google Pay) — Crédit instantané.</span>`
        : `<span style="color:#fb923c; font-size:0.88em;">⚠️ Paiement Stripe en cours de configuration par l'administrateur (utilisez la conversion d'or ci-dessous en attendant).</span>`;

    const blocConversionOr = b.grammesOrParJeton > 0
        ? `
            <div class="ui segment mine-card">
                <h3 class="ui dividing header mine-header">🪙 Convertir mon Or en Jetons VIP (Gratuit en jeu)</h3>
                <p style="color:#d6d3d1;">Taux actuel : <strong>${b.grammesOrParJeton} g d’or pur = 1 Jeton VIP</strong> (Coffre disponible : <strong class="gold-text">${Math.floor(data.stockOr).toLocaleString()} g</strong>).</p>
                <div style="display:flex; flex-wrap:wrap; align-items:center; gap:10px;">
                    <input type="number" id="vip-convert-qty" min="1" step="1" value="5" oninput="majApercuConversionVip(${b.grammesOrParJeton})" style="width:120px; padding:8px;">
                    <span style="color:#fbbf24; font-weight:700;">Jetons VIP</span>
                    <span id="vip-convert-cost" style="color:#a8a29e;">(Coût : ${5 * b.grammesOrParJeton} g d’or)</span>
                    <button class="ui green button" onclick="convertirOrEnVip()">🔄 Convertir maintenant</button>
                </div>
            </div>
        `
        : '';

    const txRows = (data.transactions || []).length === 0
        ? '<tr><td colspan="4" style="text-align:center; color:#a8a29e;">Aucune opération VIP enregistrée pour le moment.</td></tr>'
        : data.transactions.map(t => {
            const dt = new Date(t.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
            const deltaCol = t.jetons_delta >= 0 ? '#34d399' : '#f87171';
            const deltaStr = `${t.jetons_delta >= 0 ? '+' : ''}${t.jetons_delta} 🪙`;
            return `
                <tr>
                    <td style="color:#a8a29e; font-size:0.86em;">${dt}</td>
                    <td>${t.details}</td>
                    <td style="font-weight:800; color:${deltaCol};">${deltaStr}</td>
                    <td>${parseFloat(t.montant_euros) > 0 ? parseFloat(t.montant_euros).toFixed(2) + ' €' : '—'}</td>
                </tr>
            `;
        }).join('');

    container.innerHTML = `
        <div class="ui segment mine-card" style="border-left:4px solid #fbbf24;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
                <div>
                    <h3 class="ui header mine-header" style="margin:0 0 6px;">👑 Espace VIP & Boutique Officielle</h3>
                    <div>${statutVipHtml} • ${statutTurboHtml} • ${statutBotHtml}</div>
                    ${resumeBonusHtml}
                </div>
                <div style="background:#1c1917; border:1px solid #fbbf24; border-radius:8px; padding:10px 18px; text-align:right;">
                    <div style="font-size:0.8em; color:#a8a29e;">Mon Solde VIP</div>
                    <div style="font-size:1.5em; font-weight:900; color:#fbbf24;">🪙 ${data.vipTokens.toLocaleString()} Jetons</div>
                </div>
            </div>
        </div>

        <div class="ui segment mine-card" style="border-left:4px solid #38bdf8;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px; border-bottom:1px solid #44403c; padding-bottom:8px;">
                <div>
                    <h3 class="ui header mine-header" style="margin:0;">🤖 Contremaître Robot IA — Gestion Automatisée (${b.dureeBotJours || 7} jours)</h3>
                    <span style="color:#a8a29e; font-size:0.86em;">Pilote votre mine automatiquement toutes les heures même hors ligne</span>
                </div>
                ${data.botActif ? `
                    <button type="button" class="ui small ${data.botPaused ? 'green' : 'orange'} button" style="margin:0;" onclick="basculerPauseBotVip()">
                        ${data.botPaused
                            ? `▶️ Reprendre le Contremaître (${formaterDureeBot(data.botRemainingMs)})`
                            : `⏸️ Mettre en pause (${formaterDureeBot(data.botRemainingMs)})`}
                    </button>
                ` : ''}
            </div>

            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:14px;">
                <div style="background:#1c1917; border:1px solid ${data.botActif && data.botMode === 1 ? '#34d399' : '#44403c'}; border-radius:8px; padding:16px; display:flex; flex-direction:column; justify-content:space-between;">
                    <div>
                        <span class="ui green label">🛡️ MODE 1 • ÉCO</span>
                        <h4 style="color:#34d399; margin:10px 0 6px;">Maintenance & Factures</h4>
                        <ul style="color:#d6d3d1; padding-left:18px; font-size:0.88em; line-height:1.55;">
                            <li>Révision préventive des engins avant la panne</li>
                            <li>Paiement automatique des factures hebdomadaires</li>
                            <li>Maintien du moral de l’équipe en cas de baisse</li>
                        </ul>
                    </div>
                    <button class="ui fluid green button" onclick="acheterArticleVip('BOT_MODE_1')">
                        ${data.botActif && data.botMode === 1 ? `Prolonger +${b.dureeBotJours}j (${b.coutBotMode1} 🪙)` : `Activer Mode 1 (${b.coutBotMode1} 🪙)`}
                    </button>
                </div>

                <div style="background:#1c1917; border:1px solid ${data.botActif && data.botMode === 2 ? '#38bdf8' : '#44403c'}; border-radius:8px; padding:16px; display:flex; flex-direction:column; justify-content:space-between;">
                    <div>
                        <span class="ui blue label">⚙️ MODE 2 • STANDARD</span>
                        <h4 style="color:#38bdf8; margin:10px 0 6px;">Exploitation & RH</h4>
                        <ul style="color:#d6d3d1; padding-left:18px; font-size:0.88em; line-height:1.55;">
                            <li><strong>Tout le Mode 1</strong> (révisions, factures, moral)</li>
                            <li>Embauche automatique du personnel manquant (conducteurs, mécanos, chefs)</li>
                            <li>Réparation des pannes à l’atelier & bascule sur secteur ouvert à épuisement</li>
                        </ul>
                    </div>
                    <button class="ui fluid blue button" onclick="acheterArticleVip('BOT_MODE_2')">
                        ${data.botActif && data.botMode === 2 ? `Prolonger +${b.dureeBotJours}j (${b.coutBotMode2} 🪙)` : `Activer Mode 2 (${b.coutBotMode2} 🪙)`}
                    </button>
                </div>

                <div style="background:#1c1917; border:1px solid ${data.botActif && data.botMode === 3 ? '#fbbf24' : '#78350f'}; border-radius:8px; padding:16px; display:flex; flex-direction:column; justify-content:space-between;">
                    <div>
                        <span class="ui yellow label">👑 MODE 3 • INTÉGRAL</span>
                        <h4 style="color:#fbbf24; margin:10px 0 6px;">Pilote Automatique Total</h4>
                        <ul style="color:#d6d3d1; padding-left:18px; font-size:0.88em; line-height:1.55;">
                            <li><strong>Tout le Mode 2</strong> (maintenance, RH, atelier)</li>
                            <li>Prospection, carottage & ouverture de nouvelles fosses</li>
                            <li>Achat d’engins (chaîne 7/7) & vente de l’or au meilleur client</li>
                        </ul>
                        <div style="background:#141210; border:1px solid #44403c; border-radius:6px; padding:8px 10px; margin-bottom:10px;">
                            <label style="display:block; font-size:0.82em; color:#fbbf24; font-weight:700; margin-bottom:5px;">
                                🎯 Refuser les fosses de moins de (g/t) :
                            </label>
                            <div style="display:flex; gap:6px; align-items:center;">
                                <input type="number" id="vip-bot-min-purete" min="0.5" max="25" step="0.5" value="${data.botMinPurete || b.defautMinPurete || 3.0}" style="width:85px; padding:6px 8px; background:#1c1917; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                                <span style="color:#a8a29e; font-size:0.85em;">g/t</span>
                                <button type="button" class="ui mini yellow basic button" onclick="sauvegarderReglageBotVip()">💾 Enregistrer</button>
                            </div>
                        </div>
                    </div>
                    <button class="ui fluid yellow button" onclick="acheterArticleVip('BOT_MODE_3')">
                        ${data.botActif && data.botMode === 3 ? `Prolonger +${b.dureeBotJours}j (${b.coutBotMode3} 🪙)` : `Activer Mode 3 (${b.coutBotMode3} 🪙)`}
                    </button>
                </div>
            </div>
        </div>

        <div class="ui segment mine-card">
            <h3 class="ui dividing header mine-header">🛒 Boutique d'Avantages & Boosters (en Jetons VIP)</h3>
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(230px, 1fr)); gap:14px;">
                <div style="background:#1c1917; border:1px solid #fbbf24; border-radius:8px; padding:16px; display:flex; flex-direction:column; justify-content:space-between;">
                    <div>
                        <span class="ui yellow label">👑 30 JOURS</span>
                        <h4 style="color:#fbbf24; margin:10px 0 6px;">Pass VIP Compagnie (30j)</h4>
                        <ul style="color:#d6d3d1; padding-left:18px; font-size:0.88em; line-height:1.55;">
                            <li><strong>+${b.bonusConcessions} concessions</strong> ouvertes simultanément</li>
                            <li><strong>+${b.bonusVitesseForagePct}%</strong> de vitesse de carottage</li>
                            <li><strong>+${b.bonusOrPct}%</strong> de rendement d’or extrait</li>
                            <li><strong>-${b.reductionUsurePct}%</strong> d’usure & <strong>-${b.reductionConsoPct}%</strong> carburant/eau</li>
                            <li>Badge <strong>👑 VIP</strong> dans le classement</li>
                        </ul>
                    </div>
                    <button class="ui fluid yellow button" onclick="acheterArticleVip('PASS_VIP_30J')">
                        Activer (${b.coutPass30j} 🪙)
                    </button>
                </div>

                <div style="background:#1c1917; border:1px solid #f97316; border-radius:8px; padding:16px; display:flex; flex-direction:column; justify-content:space-between;">
                    <div>
                        <span class="ui orange label">⚡ 24 HEURES</span>
                        <h4 style="color:#fb923c; margin:10px 0 6px;">Booster Turbo Extraction</h4>
                        <ul style="color:#d6d3d1; padding-left:18px; font-size:0.88em; line-height:1.55;">
                            <li><strong>+${b.bonusTurboPct}%</strong> de production d’or pendant 24h</li>
                            <li>Cumulable avec le Pass VIP et la R&D</li>
                            <li>Idéal lors d’un pic du cours de l’or</li>
                        </ul>
                    </div>
                    <button class="ui fluid orange button" onclick="acheterArticleVip('TURBO_24H')">
                        Activer (${b.coutTurbo24h} 🪙)
                    </button>
                </div>

                <div style="background:#1c1917; border:1px solid #34d399; border-radius:8px; padding:16px; display:flex; flex-direction:column; justify-content:space-between;">
                    <div>
                        <span class="ui green label">🔧 ATELIER</span>
                        <h4 style="color:#34d399; margin:10px 0 6px;">Révision Express Flotte</h4>
                        <ul style="color:#d6d3d1; padding-left:18px; font-size:0.88em; line-height:1.55;">
                            <li>Retire immédiatement <strong>-${b.reductionUsureExpressPct}% d’usure</strong> sur tous vos engins actifs</li>
                            <li>Évite les pannes imprévues la nuit</li>
                        </ul>
                    </div>
                    <button class="ui fluid green button" onclick="acheterArticleVip('REVISION_EXPRESS')">
                        Réviser (${b.coutRevisionExpress} 🪙)
                    </button>
                </div>

                <div style="background:#1c1917; border:1px solid #38bdf8; border-radius:8px; padding:16px; display:flex; flex-direction:column; justify-content:space-between;">
                    <div>
                        <span class="ui blue label">🧰 LOGISTIQUE</span>
                        <h4 style="color:#38bdf8; margin:10px 0 6px;">Pack Pièces Détachées</h4>
                        <ul style="color:#d6d3d1; padding-left:18px; font-size:0.88em; line-height:1.55;">
                            <li><strong>+5 pièces</strong> de chaque gabarit (Petit, Moyen, Géant)</li>
                            <li>Couvre les 10 familles d’engins (150 pièces au total)</li>
                        </ul>
                    </div>
                    <button class="ui fluid blue button" onclick="acheterArticleVip('PACK_PIECES')">
                        Commander (${b.coutPackPieces} 🪙)
                    </button>
                </div>

                <div style="background:#1c1917; border:1px solid #c084fc; border-radius:8px; padding:16px; display:flex; flex-direction:column; justify-content:space-between;">
                    <div>
                        <span class="ui purple label">💶 TRÉSORERIE</span>
                        <h4 style="color:#c084fc; margin:10px 0 6px;">Caisse d’Urgence PDG</h4>
                        <ul style="color:#d6d3d1; padding-left:18px; font-size:0.88em; line-height:1.55;">
                            <li>Apport immédiat de <strong>+${(b.montantCaisseUrgence || 25000).toLocaleString()} €</strong></li>
                            <li>Indexé sur votre niveau géologique actuel</li>
                        </ul>
                    </div>
                    <button class="ui fluid purple button" onclick="acheterArticleVip('CAISSE_URGENCE')">
                        Encaisser (${b.coutCaisseUrgence} 🪙)
                    </button>
                </div>
            </div>
        </div>

        <div class="ui segment mine-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px; border-bottom:1px solid #44403c; padding-bottom:8px;">
                <h3 class="ui header mine-header" style="margin:0;">💳 Recharger des Jetons VIP (Paiement Sécurisé)</h3>
                ${alerteStripe}
            </div>
            <div class="ui three column grid">${packsHtml}</div>
        </div>

        ${blocConversionOr}

        <div class="ui segment mine-card">
            <h3 class="ui dividing header mine-header">📜 Historique de mes Opérations VIP</h3>
            <table class="ui table">
                <thead>
                    <tr>
                        <th>Date</th>
                        <th>Opération</th>
                        <th>Jetons</th>
                        <th>Montant</th>
                    </tr>
                </thead>
                <tbody>
                    ${txRows}
                </tbody>
            </table>
        </div>
    `;
}

function majApercuConversionVip(grParJeton) {
    const qty = Math.max(1, Math.floor(parseInt(document.getElementById('vip-convert-qty')?.value, 10) || 1));
    const el = document.getElementById('vip-convert-cost');
    if (el) el.innerText = `(Coût : ${(qty * grParJeton).toLocaleString()} g d’or)`;
}

async function lancerPaiementStripe(packId) {
    const res = await fetch('/api/vip/create-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packId })
    });
    const data = await res.json();
    if (data.success && data.url) {
        window.location.href = data.url;
    } else {
        afficherToast(data.error || 'Erreur paiement Stripe', true);
    }
}

async function convertirOrEnVip() {
    const jetons = Math.max(1, Math.floor(parseInt(document.getElementById('vip-convert-qty')?.value, 10) || 1));
    const res = await fetch('/api/vip/convert-gold', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jetons })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerModuleVip();
    }
}

async function acheterArticleVip(itemId) {
    const res = await fetch('/api/vip/buy-item', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerModuleVip();
    }
}

async function sauvegarderReglageBotVip() {
    const inp = document.getElementById('vip-bot-min-purete');
    const minPurete = parseFloat(inp?.value);
    if (isNaN(minPurete) || minPurete < 0.5 || minPurete > 25) {
        return afficherToast('Saisissez une teneur entre 0.5 et 25 g/t.', true);
    }
    const res = await fetch('/api/vip/bot-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ minPurete })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerModuleVip();
    }
}

async function basculerPauseBotVip() {
    const res = await fetch('/api/vip/toggle-bot-pause', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerModuleVip();
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    const params = new URLSearchParams(window.location.search);
    const payStatus = params.get('vip_payment');
    const sessionId = params.get('session_id');
    if (payStatus === 'success') {
        window.history.replaceState({}, document.title, '/game.html');
        if (sessionId) {
            try {
                const res = await fetch('/api/vip/verify-session', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ sessionId })
                });
                const data = await res.json();
                afficherToast(data.message || data.error || '👑 Paiement Stripe confirmé !', !data.success);
            } catch (e) {
                afficherToast('👑 Paiement Stripe confirmé !', false);
            }
        } else {
            afficherToast('👑 Paiement Stripe confirmé ! Vos Jetons VIP ont été crédités.', false);
        }
        if (typeof chargerEtatJeu === 'function') await chargerEtatJeu();
        const navVip = document.getElementById('nav-vip');
        if (navVip) {
            changerOnglet('vip', navVip);
            await chargerModuleVip();
        }
    } else if (payStatus === 'cancel') {
        setTimeout(() => afficherToast('Paiement Stripe annulé.', true), 600);
        window.history.replaceState({}, document.title, '/game.html');
    }
});

