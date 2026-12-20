require('dotenv').config();

async function envoyerEmail(destinataire, sujet, contenuHtml) {
    const apiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL;

    if (!apiKey || !senderEmail) {
        console.log(`⚠️ [MODE TEST SANS BREVO] Mail pour ${destinataire} | Sujet: ${sujet} | Contenu: ${contenuHtml}`);
        return false;
    }

    const texteBrut = contenuHtml.replace(/<[^>]*>?/gm, ' ').replace(/\s+/g, ' ').trim();
    const contenuLisible = contenuHtml.replace(/<(p|div|span|strong|b|h[1-4])(?![^>]*style=)/gi, '<$1 style="color: #f5f5f4;"');

    const htmlComplet = `
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #0c0a09; padding: 24px 12px; font-family: Arial, Helvetica, sans-serif;">
            <tr>
                <td align="center">
                    <table width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#1c1917" style="max-width: 540px; background-color: #1c1917; color: #f5f5f4; border-radius: 10px; border: 1px solid #78350f; overflow: hidden;">
                        <tr>
                            <td bgcolor="#14110f" style="background-color: #14110f; padding: 18px 24px; border-bottom: 2px solid #d97706;">
                                <table cellpadding="0" cellspacing="0" border="0">
                                    <tr>
                                        <td align="center" valign="middle" width="44" height="44" bgcolor="#d97706" style="background-color: #d97706; border-radius: 8px; font-size: 22px; font-weight: bold; color: #1c1917;">
                                            &#9935;
                                        </td>
                                        <td style="padding-left: 14px;">
                                            <div style="color: #fbbf24; font-size: 19px; font-weight: bold; letter-spacing: 1px;">GOLD MINE</div>
                                            <div style="color: #d6d3d1; font-size: 12px; margin-top: 2px;">Simulation Mini&egrave;re &amp; Gestion Industrielle</div>
                                        </td>
                                    </tr>
                                </table>
                            </td>
                        </tr>
                        <tr>
                            <td bgcolor="#1c1917" style="background-color: #1c1917; padding: 24px; color: #f5f5f4; line-height: 1.6; font-size: 15px;">
                                <div style="color: #f5f5f4 !important;">
                                    ${contenuLisible}
                                </div>
                            </td>
                        </tr>
                        <tr>
                            <td bgcolor="#14110f" style="background-color: #14110f; padding: 14px 24px; border-top: 1px solid #44403c; font-size: 12px; color: #a8a29e; line-height: 1.4;">
                                Cet e-mail automatique vous a &eacute;t&eacute; envoy&eacute; suite &agrave; une demande sur votre compte <strong style="color: #fbbf24;">Gold Mine</strong>. Si vous n'&ecirc;tes pas &agrave; l'origine de cette action, vous pouvez ignorer ce message.
                            </td>
                        </tr>
                    </table>
                </td>
            </tr>
        </table>
    `;

    try {
        const LINKS = require('../config/links');
        // ... et dans fetch :
        const response = await fetch(LINKS.brevoApiUrl, {
            method: 'POST',
            headers: {
                'accept': 'application/json',
                'api-key': apiKey,
                'content-type': 'application/json'
            },
            body: JSON.stringify({
                sender: { name: 'Gold Mine', email: senderEmail },
                to: new Array({ email: destinataire }),
                subject: sujet,
                htmlContent: htmlComplet,
                textContent: texteBrut
            })
        });

        if (!response.ok) {
            const errText = await response.text();
            console.error('❌ Erreur API Brevo :', errText);
            return false;
        }
        return true;
    } catch (err) {
        console.error('❌ Erreur envoi mail :', err);
        return false;
    }
}

module.exports = { envoyerEmail };
