let _holdingStateCache = null;

function escHold(str) {
    return String(str || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function chargerModuleHolding() {
    try {
        const res = await fetch('/api/holding/state');
        const data = await res.json();
        if (!res.ok) {
            if (typeof afficherToast === 'function') afficherToast(data.error || 'Erreur chargement Holding', 'error');
            return;
        }
        _holdingStateCache = data;
        rendrePageMaisonMere(data);
        rendrePageBourseEntreprises(data);
    } catch (e) {
        console.error('Erreur chargerModuleHolding :', e);
    }
}

function rendrePageMaisonMere(data) {
    const container = document.getElementById('holding-main-container');
    if (!container) return;

    const reg = data.reglages || {};
    const h = data.myHolding;
    const subs = Array.isArray(data.subsidiaries) ? data.subsidiaries : [];
    const execs = Array.isArray(data.executives) ? data.executives : [];
    const logs = Array.isArray(data.logs) ? data.logs : [];
    const nivOk = (data.niveauJoueur || 1) >= (reg.niveauMinCreationEntreprise || 3);

    const totalOrFiliales = subs.reduce((acc, s) => acc + (parseFloat(s.stock_or) || 0), 0);
    const totalTresoFiliales = subs.reduce((acc, s) => acc + (parseFloat(s.tresorerie) || 0), 0);
    const totalCapTh = subs.reduce((acc, s) => acc + (parseFloat(s.capacite_tonnes_h) || 0), 0);

    let html = `
        <div class="ui segment mine-card" style="border-left:4px solid #fbbf24;">
            <h3 class="ui dividing header mine-header">🏢 Empire Industriel — Maison-Mère (Holding) & Filiales Minières</h3>
            <p style="color:#d6d3d1; margin-bottom:12px;">
                Fondez plusieurs <strong>Filiales spécialisées</strong> (Niveau <strong>${reg.niveauMinCreationEntreprise || 3}+</strong> requis), regroupez-les dans votre <strong>Maison-Mère</strong> pour piloter vos grosses masses d'or et de trésorerie en un clic, et nommez des joueurs aux postes de <strong>PDG, DG, DAF ou Directeur Technique</strong>.
            </p>
            ${!nivOk ? `<div class="ui warning message">🔒 Débloqué à partir du <strong>Niveau ${reg.niveauMinCreationEntreprise || 3}</strong> (vous êtes actuellement Niveau ${data.niveauJoueur || 1}).</div>` : ''}
        </div>
    `;

    // BLOC MAISON-MÈRE OU CRÉATION MAISON-MÈRE
    if (h) {
        const capBoursiere = (parseInt(h.total_actions, 10) || 10000) * (parseFloat(h.prix_action) || 100);
        html += `
        <div class="ui segment mine-card" style="border:1px solid #d97706;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; border-bottom:1px solid #44403c; padding-bottom:10px; margin-bottom:14px;">
                <div>
                    <span class="ui yellow label">[${escHold(h.ticker)}]</span>
                    <strong style="font-size:1.25em; color:#fbbf24; margin-left:6px;">🏛️ ${escHold(h.nom)}</strong>
                    <span style="color:#a8a29e; font-size:0.88em; margin-left:8px;">Fondateur : ${escHold(h.founder_name)} • Frais structure : ${Math.round(parseFloat(h.frais_gestion_jour) || 0).toLocaleString()} €/j</span>
                </div>
                <div>
                    ${h.est_cotee
                        ? `<span class="ui green label">📈 Cotée en Bourse • ${parseFloat(h.prix_action).toFixed(2)} €/action (Dividende ${Math.round((parseFloat(h.taux_dividende_pct) || 0) * 100)}%)</span>`
                        : `<span class="ui grey label">🔒 Société Privée (Non cotée)</span>`}
                </div>
            </div>

            <div class="ui statistics" style="margin-bottom:16px;">
                <div class="statistic"><div class="value money-text">${Math.round(parseFloat(h.tresorerie) || 0).toLocaleString()} €</div><div class="label">Coffre Holding</div></div>
                <div class="statistic"><div class="value gold-text">${(parseFloat(h.stock_or) || 0).toFixed(1)} g</div><div class="label">Or Consolidé</div></div>
                <div class="statistic"><div class="value">${subs.length} / ${reg.maxFilialesParJoueur || 8}</div><div class="label">Filiales Intégrées</div></div>
                <div class="statistic"><div class="value" style="color:#38bdf8;">${totalCapTh.toLocaleString()} t/h</div><div class="label">Capacité Groupe</div></div>
                <div class="statistic"><div class="value" style="color:#c084fc;">${Math.round(capBoursiere).toLocaleString()} €</div><div class="label">Valorisation</div></div>
            </div>

            <div style="background:#1c1917; border:1px solid #44403c; border-radius:8px; padding:12px; margin-bottom:14px;">
                <h4 style="color:#fbbf24; margin-bottom:10px;">⚡ Commandes de Grosses Masses (Maison-Mère)</h4>
                <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
                    <button class="ui yellow button" onclick="executerActionMasseHolding('CONSOLIDATE_ALL')">
                        📦 Tout rapatrier des Filiales (+${Math.round(totalTresoFiliales).toLocaleString()} € • +${totalOrFiliales.toFixed(1)} g)
                    </button>
                    <button class="ui green button" onclick="executerActionMasseHolding('SELL_GROUP_GOLD')">
                        💰 Vendre tout l'or du Groupe (${(parseFloat(h.stock_or) || 0).toFixed(1)} g)
                    </button>
                    ${!h.est_cotee ? `
                    <div style="display:inline-flex; gap:6px; align-items:center; background:#141210; padding:4px 8px; border-radius:6px; border:1px solid #44403c;">
                        <input type="number" id="hold-withdraw-amount" min="1000" step="5000" value="50000" style="width:120px; padding:5px;">
                        <button class="ui mini orange button" onclick="executerActionMasseHolding('WITHDRAW_FOUNDER', null, document.getElementById('hold-withdraw-amount').value)">🏦 Prélever vers mon compte</button>
                    </div>` : ''}
                </div>

                ${subs.length > 0 ? `
                <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-top:10px; padding-top:10px; border-top:1px dashed #44403c;">
                    <span style="color:#d6d3d1; font-size:0.9em;">💉 Investir dans une filiale :</span>
                    <select id="hold-inject-sub" style="padding:6px; background:#292524; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                        ${subs.map(s => `<option value="${s.id}">${escHold(s.nom)} (${Math.round(parseFloat(s.capacite_tonnes_h) || 0)} t/h)</option>`).join('')}
                    </select>
                    <input type="number" id="hold-inject-amount" min="5000" step="5000" value="50000" style="width:130px; padding:6px;">
                    <button class="ui mini blue button" onclick="executerActionMasseHolding('INJECT_SUBSIDIARY', document.getElementById('hold-inject-sub').value, document.getElementById('hold-inject-amount').value)">🚀 Injecter & Agrandir</button>
                </div>` : ''}
            </div>

            <!-- LEVÉE DE FONDS / IPO -->
            <div style="background:#1c1917; border:1px solid #065f46; border-radius:8px; padding:12px;">
                <h4 style="color:#34d399; margin-bottom:8px;">📈 Levée de Fonds & Introduction en Bourse des Entreprises</h4>
                <p style="font-size:0.86em; color:#a8a29e; margin-bottom:10px;">
                    Émettez de nouvelles actions (jusqu'à <strong>${Math.round((reg.partMaxFlottantBoursePct || 0.49) * 100)}%</strong> de flottant ouvert aux joueurs) pour lever des millions d'euros. Les actionnaires percevront un dividende quotidien et voteront en Assemblée Générale.
                </p>
                <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:flex-end;">
                    <div>
                        <label style="display:block; font-size:0.8em; color:#a8a29e;">Actions à émettre</label>
                        <input type="number" id="hold-ipo-shares" min="500" max="20000" step="500" value="2500" style="width:120px; padding:6px;">
                    </div>
                    <div>
                        <label style="display:block; font-size:0.8em; color:#a8a29e;">Taux Dividende (%)</label>
                        <input type="number" id="hold-ipo-div" min="0" max="80" step="5" value="${Math.round((parseFloat(h.taux_dividende_pct) || 0.2) * 100)}" style="width:100px; padding:6px;">
                    </div>
                    <button class="ui green button" onclick="lancerLeveeDeFondsHolding()">📣 Ouvrir / Augmenter le Capital en Bourse</button>
                </div>
            </div>
        </div>
        `;
    } else if (nivOk) {
        html += `
        <div class="ui segment mine-card" style="border:1px dashed #fbbf24;">
            <h4 style="color:#fbbf24; margin-bottom:8px;">🏛️ Constituer votre Maison-Mère (Holding)</h4>
            <p style="color:#d6d3d1; font-size:0.9em; margin-bottom:10px;">
                Une fois que vous avez fondé au moins <strong>1 Filiale</strong> ci-dessous, créez votre <strong>Maison-Mère</strong> (${Math.round(reg.coutCreationHolding || 1000000).toLocaleString()} € — dont 50% crédités au coffre du Groupe) pour regrouper toutes vos entreprises et entrer en Bourse.
            </p>
            <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:flex-end;">
                <div>
                    <label style="display:block; font-size:0.8em; color:#a8a29e;">Nom de la Maison-Mère</label>
                    <input type="text" id="new-holding-name" placeholder="Ex: Titan Gold Group" style="width:210px; padding:7px;">
                </div>
                <div>
                    <label style="display:block; font-size:0.8em; color:#a8a29e;">Symbole Bourse (Ticker)</label>
                    <input type="text" id="new-holding-ticker" placeholder="Ex: TITAN" maxlength="6" style="width:110px; padding:7px; text-transform:uppercase;">
                </div>
                <div>
                    <label style="display:block; font-size:0.8em; color:#a8a29e;">Devise / Stratégie</label>
                    <input type="text" id="new-holding-desc" placeholder="Ex: Extraction & Affinage mondial" style="width:230px; padding:7px;">
                </div>
                <button class="ui yellow button" onclick="creerMaisonMere()">🏛️ Créer la Maison-Mère (${Math.round(reg.coutCreationHolding || 1000000).toLocaleString()} €)</button>
            </div>
        </div>
        `;
    }

    // CRÉER ET GÉRER LES FILIALES
    html += `
        <div class="ui segment mine-card">
            <h3 class="ui dividing header mine-header">🏭 Mes Filiales Minières (${subs.length} / ${reg.maxFilialesParJoueur || 8})</h3>
            ${nivOk ? `
            <div style="background:#1c1917; border:1px solid #44403c; border-radius:8px; padding:12px; margin-bottom:14px;">
                <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:flex-end;">
                    <div>
                        <label style="display:block; font-size:0.8em; color:#a8a29e;">Nom de la nouvelle Filiale</label>
                        <input type="text" id="new-sub-name" placeholder="Ex: Yukon Extraction SARL" style="width:210px; padding:7px;">
                    </div>
                    <div>
                        <label style="display:block; font-size:0.8em; color:#a8a29e;">Spécialisation</label>
                        <select id="new-sub-spec" style="padding:7px; background:#292524; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                            <option value="EXTRACTION">⛏️ Extraction Haute Capacité (60 t/h)</option>
                            <option value="RAFFINAGE">⚗️ Affinage Haute Pureté (45 t/h • 6.2 g/t)</option>
                            <option value="PROSPECTION">🧭 Prospection Profonde (35 t/h • 5.4 g/t)</option>
                        </select>
                    </div>
                    <div>
                        <label style="display:block; font-size:0.8em; color:#a8a29e;">Capital initial (€)</label>
                        <input type="number" id="new-sub-cap" min="50000" step="50000" value="100000" style="width:130px; padding:7px;">
                    </div>
                    <button class="ui green button" onclick="creerFilialeMiniere()">➕ Fonder la Filiale (Frais ${Math.round(reg.coutCreationFiliale || 250000).toLocaleString()} € + Capital)</button>
                </div>
            </div>` : ''}

            <table class="ui table">
                <thead>
                    <tr>
                        <th>Filiale</th>
                        <th>Spécialisation</th>
                        <th>PDG Nommé</th>
                        <th>Capacité</th>
                        <th>Coffre & Or</th>
                        <th>Frais / Jour</th>
                    </tr>
                </thead>
                <tbody>
                    ${subs.length === 0
                        ? `<tr><td colspan="6" style="text-align:center; color:#a8a29e;">Aucune filiale fondée pour le moment.</td></tr>`
                        : subs.map(s => `
                            <tr>
                                <td><strong>${escHold(s.nom)}</strong> ${s.holding_ticker ? `<span class="ui mini yellow label">[${escHold(s.holding_ticker)}]</span>` : ''}</td>
                                <td>${escHold(s.specialisation)}</td>
                                <td><strong style="color:#38bdf8;">${escHold(s.pdg_name || s.owner_name)}</strong></td>
                                <td>${Math.round(parseFloat(s.capacite_tonnes_h) || 0)} t/h (${parseFloat(s.purete_moyenne).toFixed(1)} g/t)</td>
                                <td><span class="money-text">${Math.round(parseFloat(s.tresorerie) || 0).toLocaleString()} €</span> • <span class="gold-text">${(parseFloat(s.stock_or) || 0).toFixed(1)} g</span></td>
                                <td>-${Math.round(parseFloat(s.frais_gestion_jour) || 0).toLocaleString()} €/j</td>
                            </tr>
                        `).join('')}
                </tbody>
            </table>
        </div>
    `;

    // GOUVERNANCE & NOMINATION DE JOUEURS (PDG, DG, DAF, DT)
    if (h) {
        html += `
        <div class="ui segment mine-card" style="border-left:4px solid #38bdf8;">
            <h3 class="ui dividing header mine-header">👔 Direction & Nomination de Joueurs (PDG de Filiale, DG, DAF, DT)</h3>
            <p style="color:#d6d3d1; font-size:0.9em; margin-bottom:12px;">
                Nommez de vrais joueurs du serveur aux postes clés de votre Groupe. Leur <strong>salaire journalier</strong> et leur <strong>prime sur bénéfices (%)</strong> sont versés automatiquement chaque jour depuis le coffre de la Maison-Mère. (Le <strong>Directeur Technique DT</strong> apporte +15% de production à toutes les filiales).
            </p>
            <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:flex-end; background:#1c1917; border:1px solid #44403c; border-radius:8px; padding:12px; margin-bottom:14px;">
                <div>
                    <label style="display:block; font-size:0.8em; color:#a8a29e;">Pseudo du Joueur</label>
                    <input type="text" id="exec-target-user" placeholder="Pseudo exact" style="width:165px; padding:7px;">
                </div>
                <div>
                    <label style="display:block; font-size:0.8em; color:#a8a29e;">Fonction / Poste</label>
                    <select id="exec-poste" onchange="document.getElementById('exec-sub-wrap').style.display = this.value === 'PDG_FILIALE' ? 'block' : 'none';" style="padding:7px; background:#292524; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                        <option value="DG">🎖️ Directeur Général (DG)</option>
                        <option value="PDG_FILIALE">🏭 PDG d'une Filiale</option>
                        <option value="DAF">💼 Directeur Financier (DAF)</option>
                        <option value="DT">⚙️ Directeur Technique (DT +15% prod)</option>
                    </select>
                </div>
                <div id="exec-sub-wrap" style="display:none;">
                    <label style="display:block; font-size:0.8em; color:#a8a29e;">Filiale confiée</label>
                    <select id="exec-sub-id" style="padding:7px; background:#292524; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                        ${subs.map(s => `<option value="${s.id}">${escHold(s.nom)}</option>`).join('')}
                    </select>
                </div>
                <div>
                    <label style="display:block; font-size:0.8em; color:#a8a29e;">Salaire (€/jour)</label>
                    <input type="number" id="exec-salary" min="0" step="500" value="5000" style="width:115px; padding:7px;">
                </div>
                <div>
                    <label style="display:block; font-size:0.8em; color:#a8a29e;">Prime bénéfices (%)</label>
                    <input type="number" id="exec-bonus" min="0" max="25" step="0.5" value="2" style="width:100px; padding:7px;">
                </div>
                <button class="ui blue button" onclick="nommerDirigeantHolding()">✍️ Signer la Nomination</button>
            </div>

            <table class="ui table">
                <thead>
                    <tr>
                        <th>Dirigeant</th>
                        <th>Poste</th>
                        <th>Périmètre</th>
                        <th>Salaire / Jour</th>
                        <th>Prime Bénéfices</th>
                        <th>Action</th>
                    </tr>
                </thead>
                <tbody>
                    ${execs.length === 0
                        ? `<tr><td colspan="6" style="text-align:center; color:#a8a29e;">Aucun cadre joueur nommé pour l'instant.</td></tr>`
                        : execs.map(e => `
                            <tr>
                                <td><strong style="color:#fbbf24;">${escHold(e.username)}</strong></td>
                                <td><span class="ui mini blue label">${escHold(e.poste)}</span></td>
                                <td>${e.subsidiary_name ? escHold(e.subsidiary_name) : 'Maison-Mère (Groupe)'}</td>
                                <td>${Math.round(parseFloat(e.salaire_jour) || 0).toLocaleString()} €/j</td>
                                <td>${((parseFloat(e.prime_benefice_pct) || 0) * 100).toFixed(1)} %</td>
                                <td><button class="ui mini red button" onclick="revoquerDirigeantHolding(${e.id})">Révoquer</button></td>
                            </tr>
                        `).join('')}
                </tbody>
            </table>

            ${logs.length > 0 ? `
                <h4 style="color:#a8a29e; margin-top:16px;">📜 Registre des Décisions & Mouvements du Groupe</h4>
                <div style="max-height:170px; overflow-y:auto; background:#141210; border:1px solid #292524; border-radius:6px; padding:8px; font-size:0.85em;">
                    ${logs.map(l => `<div style="padding:4px 0; border-bottom:1px solid #1c1917;"><strong style="color:#fbbf24;">[${escHold(l.actor_name)}]</strong> ${escHold(l.details)}</div>`).join('')}
                </div>
            ` : ''}
        </div>
        `;
    }

    container.innerHTML = html;
}

function rendrePageBourseEntreprises(data) {
    const container = document.getElementById('bourse-groupes-container');
    if (!container) return;

    const holdings = Array.isArray(data.bourseHoldings) ? data.bourseHoldings : [];
    const portfolio = Array.isArray(data.myPortfolio) ? data.myPortfolio : [];
    const proposals = Array.isArray(data.proposals) ? data.proposals : [];
    const shareholders = Array.isArray(data.shareholders) ? data.shareholders : [];
    const reg = data.reglages || {};

    const valeurPortefeuille = portfolio.reduce((acc, p) => acc + (parseInt(p.actions_detenues, 10) || 0) * (parseFloat(p.prix_action) || 0), 0);

    let html = `
        <div class="ui segment mine-card" style="border-left:4px solid #34d399;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                <div>
                    <h3 class="ui header mine-header" style="margin:0;">📊 Bourse des Entreprises & Groupes Industriels</h3>
                    <p style="color:#d6d3d1; margin-top:6px; margin-bottom:0;">
                        Investissez dans les Holdings cotées, touchez des <strong>dividendes quotidiens</strong> (fiscalité ${Math.round((reg.taxeDividendesBoursePct || 0.10) * 100)}%) et participez aux <strong>votes des actionnaires</strong>.
                    </p>
                </div>
                <div style="background:#1c1917; border:1px solid #44403c; border-radius:8px; padding:10px 14px; text-align:right;">
                    <div style="font-size:0.8em; color:#a8a29e;">Mon Portefeuille Boursier</div>
                    <div class="money-text" style="font-size:1.2em; font-weight:800;">${Math.round(valeurPortefeuille).toLocaleString()} €</div>
                </div>
            </div>
        </div>

        <div class="ui segment mine-card">
            <h3 class="ui dividing header mine-header">🏛️ Cotations des Groupes & Holdings</h3>
            <table class="ui table">
                <thead>
                    <tr>
                        <th>Groupe [Ticker]</th>
                        <th>Fondateur</th>
                        <th>Filiales / Débit</th>
                        <th>Cours Action</th>
                        <th>Dividende</th>
                        <th>Dispo / Mes Parts</th>
                        <th>Ordre Boursier</th>
                    </tr>
                </thead>
                <tbody>
                    ${holdings.length === 0
                        ? `<tr><td colspan="7" style="text-align:center; color:#a8a29e;">Aucun Groupe industriel constitué sur le serveur pour le moment.</td></tr>`
                        : holdings.map(g => {
                            const varPct = parseFloat(g.variation_24h_pct) || 0;
                            const varColor = varPct >= 0 ? '#34d399' : '#f87171';
                            const dispo = Math.max(0, (parseInt(g.total_actions, 10) || 0) - (parseInt(g.actions_attribuees, 10) || 0));
                            const mesAct = parseInt(g.mes_actions, 10) || 0;
                            return `
                            <tr>
                                <td>
                                    <span class="ui mini yellow label">[${escHold(g.ticker)}]</span>
                                    <strong>${escHold(g.nom)}</strong>
                                    ${!g.est_cotee ? `<br><small style="color:#a8a29e;">Non cotée en Bourse</small>` : ''}
                                </td>
                                <td>${escHold(g.founder_name)}</td>
                                <td>${g.nb_filiales} filiale(s) • ${Math.round(parseFloat(g.capacite_totale_th) || 0)} t/h</td>
                                <td>
                                    <strong class="gold-text">${parseFloat(g.prix_action).toFixed(2)} €</strong>
                                    <br><small style="color:${varColor}; font-weight:700;">${varPct >= 0 ? '+' : ''}${varPct.toFixed(2)}%</small>
                                </td>
                                <td>${Math.round((parseFloat(g.taux_dividende_pct) || 0) * 100)} %</td>
                                <td>
                                    Dispo : <strong>${dispo.toLocaleString()}</strong>
                                    <br><span style="color:#38bdf8;">Moi : ${mesAct.toLocaleString()}</span>
                                </td>
                                <td>
                                    ${g.est_cotee ? `
                                        <div style="display:flex; gap:5px; align-items:center;">
                                            <input type="number" id="trade-qty-${g.id}" min="1" value="10" style="width:72px; padding:5px;">
                                            <button class="ui mini green button" onclick="passerOrdreBourseGroupe(${g.id}, 'BUY')">Acheter</button>
                                            ${mesAct > 0 ? `<button class="ui mini red button" onclick="passerOrdreBourseGroupe(${g.id}, 'SELL')">Vendre</button>` : ''}
                                        </div>
                                    ` : `<span style="color:#78716c;">Fermé</span>`}
                                </td>
                            </tr>
                            `;
                        }).join('')}
                </tbody>
            </table>
        </div>
    `;

    // ASSEMBLÉE GÉNÉRALE & VOTES ENTRE ACTIONNAIRES
    const targetHolding = data.myHolding || (portfolio.length > 0 ? { id: portfolio.at(0).target_id, nom: portfolio.at(0).nom, ticker: portfolio.at(0).ticker } : null);
    if (targetHolding) {
        html += `
        <div class="ui segment mine-card" style="border-left:4px solid #c084fc;">
            <h3 class="ui dividing header mine-header">🗳️ Assemblée Générale & Votes des Actionnaires — [${escHold(targetHolding.ticker)}] ${escHold(targetHolding.nom)}</h3>
            <p style="color:#d6d3d1; font-size:0.9em; margin-bottom:12px;">
                Chaque action détenue donne <strong>1 voix</strong>. Soumettez au vote des actionnaires le taux de distribution des dividendes ou un dividende exceptionnel.
            </p>
            <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:flex-end; background:#1c1917; border:1px solid #44403c; border-radius:8px; padding:12px; margin-bottom:14px;">
                <div>
                    <label style="display:block; font-size:0.8em; color:#a8a29e;">Type de résolution</label>
                    <select id="ag-type-decision" style="padding:7px; background:#292524; color:#f5f5f4; border:1px solid #57534e; border-radius:4px;">
                        <option value="DIVIDENDE_RATE">💸 Modifier le taux de dividende quotidien (%)</option>
                        <option value="DIVIDENDE_EXCEPTIONNEL">🎁 Verser un dividende exceptionnel (€)</option>
                        <option value="AUGMENTATION_CAPITAL">📈 Autoriser une nouvelle émission d'actions</option>
                    </select>
                </div>
                <div>
                    <label style="display:block; font-size:0.8em; color:#a8a29e;">Valeur (% ou € ou nb actions)</label>
                    <input type="number" id="ag-valeur" min="1" value="25" style="width:120px; padding:7px;">
                </div>
                <div>
                    <label style="display:block; font-size:0.8em; color:#a8a29e;">Intitulé de la résolution</label>
                    <input type="text" id="ag-titre" placeholder="Ex: Passer le dividende à 25%" style="width:240px; padding:7px;">
                </div>
                <button class="ui purple button" onclick="soumettreResolutionActionnaires(${targetHolding.id})">🗳️ Ouvrir le Scrutin</button>
            </div>

            <table class="ui table">
                <thead>
                    <tr>
                        <th>Résolution</th>
                        <th>Proposée par</th>
                        <th>Pour / Contre (Voix)</th>
                        <th>Statut / Fin</th>
                        <th>Voter</th>
                    </tr>
                </thead>
                <tbody>
                    ${proposals.length === 0
                        ? `<tr><td colspan="5" style="text-align:center; color:#a8a29e;">Aucune résolution en Assemblée Générale pour le moment.</td></tr>`
                        : proposals.map(p => `
                            <tr>
                                <td><strong>${escHold(p.titre)}</strong></td>
                                <td>${escHold(p.proposer_name || 'Actionnaire')}</td>
                                <td><span style="color:#34d399;">${(parseInt(p.voix_pour, 10) || 0).toLocaleString()}</span> / <span style="color:#f87171;">${(parseInt(p.voix_contre, 10) || 0).toLocaleString()}</span></td>
                                <td><span class="ui mini ${p.statut === 'EN_COURS' ? 'yellow' : (p.statut === 'ADOPTEE' ? 'green' : 'red')} label">${escHold(p.statut)}</span></td>
                                <td>
                                    ${p.statut === 'EN_COURS' && !p.my_vote ? `
                                        <button class="ui mini green button" onclick="voterResolutionActionnaires(${p.id}, 'POUR')">Pour</button>
                                        <button class="ui mini red button" onclick="voterResolutionActionnaires(${p.id}, 'CONTRE')">Contre</button>
                                    ` : (p.my_vote ? `<span style="color:#fbbf24; font-weight:700;">Voté : ${escHold(p.my_vote)}</span>` : '—')}
                                </td>
                            </tr>
                        `).join('')}
                </tbody>
            </table>

            ${shareholders.length > 0 ? `
                <h4 style="color:#a8a29e; margin-top:14px;">👥 Répartition du Capital (Actionnaires)</h4>
                <div style="display:flex; flex-wrap:wrap; gap:8px;">
                    ${shareholders.map(sh => `<span class="ui label">${escHold(sh.username)} : <strong>${(parseInt(sh.actions_detenues, 10) || 0).toLocaleString()}</strong> actions</span>`).join('')}
                </div>
            ` : ''}
        </div>
        `;
    }

    container.innerHTML = html;
}

async function creerFilialeMiniere() {
    const nom = document.getElementById('new-sub-name')?.value || '';
    const specialisation = document.getElementById('new-sub-spec')?.value || 'EXTRACTION';
    const capitalInitial = document.getElementById('new-sub-cap')?.value || 100000;
    const res = await fetch('/api/holding/create-subsidiary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nom, specialisation, capitalInitial })
    });
    const d = await res.json();
    if (typeof afficherToast === 'function') afficherToast(d.message || d.error, res.ok ? 'success' : 'error');
    if (res.ok) {
        if (typeof chargerEtat === 'function') chargerEtat();
        chargerModuleHolding();
    }
}

async function creerMaisonMere() {
    const nom = document.getElementById('new-holding-name')?.value || '';
    const ticker = document.getElementById('new-holding-ticker')?.value || '';
    const description = document.getElementById('new-holding-desc')?.value || '';
    const res = await fetch('/api/holding/create-holding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nom, ticker, description })
    });
    const d = await res.json();
    if (typeof afficherToast === 'function') afficherToast(d.message || d.error, res.ok ? 'success' : 'error');
    if (res.ok) {
        if (typeof chargerEtat === 'function') chargerEtat();
        chargerModuleHolding();
    }
}

async function executerActionMasseHolding(action, subsidiaryId = null, montant = 0) {
    const res = await fetch('/api/holding/mass-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, subsidiaryId, montant })
    });
    const d = await res.json();
    if (typeof afficherToast === 'function') afficherToast(d.message || d.error, res.ok ? 'success' : 'error');
    if (res.ok) {
        if (typeof chargerEtat === 'function') chargerEtat();
        chargerModuleHolding();
    }
}

async function nommerDirigeantHolding() {
    const targetUsername = document.getElementById('exec-target-user')?.value || '';
    const poste = document.getElementById('exec-poste')?.value || 'DG';
    const subsidiaryId = document.getElementById('exec-sub-id')?.value || null;
    const salaireJour = document.getElementById('exec-salary')?.value || 5000;
    const primeBeneficePct = document.getElementById('exec-bonus')?.value || 0;
    const res = await fetch('/api/holding/appoint-executive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUsername, poste, subsidiaryId, salaireJour, primeBeneficePct })
    });
    const d = await res.json();
    if (typeof afficherToast === 'function') afficherToast(d.message || d.error, res.ok ? 'success' : 'error');
    if (res.ok) chargerModuleHolding();
}

async function revoquerDirigeantHolding(execId) {
    const res = await fetch('/api/holding/revoke-executive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ execId })
    });
    const d = await res.json();
    if (typeof afficherToast === 'function') afficherToast(d.message || d.error, res.ok ? 'success' : 'error');
    if (res.ok) chargerModuleHolding();
}

async function lancerLeveeDeFondsHolding() {
    const nouvellesActions = document.getElementById('hold-ipo-shares')?.value || 2500;
    const tauxDividendePct = document.getElementById('hold-ipo-div')?.value || 20;
    const res = await fetch('/api/holding/ipo-or-raise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nouvellesActions, tauxDividendePct })
    });
    const d = await res.json();
    if (typeof afficherToast === 'function') afficherToast(d.message || d.error, res.ok ? 'success' : 'error');
    if (res.ok) chargerModuleHolding();
}

async function passerOrdreBourseGroupe(holdingId, side) {
    const quantite = document.getElementById(`trade-qty-${holdingId}`)?.value || 1;
    const res = await fetch('/api/holding/trade-shares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ holdingId, side, quantite })
    });
    const d = await res.json();
    if (typeof afficherToast === 'function') afficherToast(d.message || d.error, res.ok ? 'success' : 'error');
    if (res.ok) {
        if (typeof chargerEtat === 'function') chargerEtat();
        chargerModuleHolding();
    }
}

async function soumettreResolutionActionnaires(holdingId) {
    const typeDecision = document.getElementById('ag-type-decision')?.value || 'DIVIDENDE_RATE';
    const val = parseFloat(document.getElementById('ag-valeur')?.value) || 20;
    const titre = document.getElementById('ag-titre')?.value || `${typeDecision} (${val})`;
    const payload = typeDecision === 'DIVIDENDE_RATE'
        ? { tauxDividendePct: val / 100 }
        : (typeDecision === 'DIVIDENDE_EXCEPTIONNEL' ? { montantTotal: val } : { nouvellesActions: val });

    const res = await fetch('/api/holding/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ holdingId, typeDecision, titre, payload })
    });
    const d = await res.json();
    if (typeof afficherToast === 'function') afficherToast(d.message || d.error, res.ok ? 'success' : 'error');
    if (res.ok) chargerModuleHolding();
}

async function voterResolutionActionnaires(proposalId, choix) {
    const res = await fetch('/api/holding/vote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proposalId, choix })
    });
    const d = await res.json();
    if (typeof afficherToast === 'function') afficherToast(d.message || d.error, res.ok ? 'success' : 'error');
    if (res.ok) chargerModuleHolding();
}
