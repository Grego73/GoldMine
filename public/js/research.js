async function chargerModuleResearch() {
    const grid = document.getElementById('research-techs-grid');
    if (!grid) return;
    grid.innerHTML = '<p style="color:#a8a29e;">Chargement des programmes R&D...</p>';

    try {
        const res = await fetch('/api/research');
        if (!res.ok) {
            grid.innerHTML = '<p style="color:#f87171;">Erreur de chargement du Laboratoire R&D.</p>';
            return;
        }
        const data = await res.json();
        rendreInterfaceResearch(data);
    } catch (err) {
        grid.innerHTML = '<p style="color:#f87171;">Erreur réseau.</p>';
    }
}

function rendreInterfaceResearch(data) {
    const grid = document.getElementById('research-techs-grid');
    if (!grid) return;

    grid.innerHTML = (data.techs || []).map(t => {
        const niv = parseInt(t.niveau, 10) || 0;
        const maxNiv = parseInt(t.maxNiv, 10) || 5;
        const estMax = niv >= maxNiv;
        const pctBarre = Math.round((niv / maxNiv) * 100);
        const peutPayer = !estMax && (parseFloat(data.argent) || 0) >= t.coutProchain;
        const coutStr = typeof formaterNombreCompact === 'function'
            ? formaterNombreCompact(t.coutProchain, '€', 0)
            : `${Number(t.coutProchain).toLocaleString()} €`;

        const btnHtml = estMax
            ? `<button class="ui fluid green button" disabled>✅ Rang Max Niv. ${data.niveauJoueur || 1} (${maxNiv}/${maxNiv})</button>`
            : `<button class="ui fluid yellow button" ${!peutPayer ? 'disabled' : ''} onclick="ameliorerTechnologie('${t.key}')">🔬 Rang ${niv + 1} (${t.signe}${t.bonusProchainPct}% ${t.unite}) — ${coutStr}</button>`;

        return `
            <div class="ui segment mine-card" style="display:flex; flex-direction:column; justify-content:space-between;">
                <div>
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:6px;">
                        <strong style="color:#fbbf24; font-size:1.05em;">${t.nom}</strong>
                        <span class="ui blue label">Rang ${niv} / ${maxNiv}</span>
                    </div>
                    <p style="color:#d6d3d1; font-size:0.88em; margin-bottom:10px;">${t.desc}</p>
                    <div style="background:#292524; height:8px; border-radius:4px; overflow:hidden; margin-bottom:8px;">
                        <div style="background:#38bdf8; width:${pctBarre}%; height:100%;"></div>
                    </div>
                    <div style="font-size:0.88em; color:#34d399; font-weight:700; margin-bottom:12px;">
                        Effet actuel : ${niv > 0 ? `${t.signe}${t.bonusActuelPct}% ${t.unite}` : 'Aucun bonus débloqué'}
                    </div>
                </div>
                ${btnHtml}
            </div>
        `;
    }).join('');
}

async function ameliorerTechnologie(techKey) {
    const res = await fetch('/api/research/upgrade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ techKey })
    });
    const data = await res.json();
    afficherToast(data.message || data.error, !data.success);
    if (data.success) {
        await chargerEtatJeu();
        await chargerModuleResearch();
    }
}
