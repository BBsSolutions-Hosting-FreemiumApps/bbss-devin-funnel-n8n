# Signaal — PR- en leadfunnel

Nederlandse landingspagina voor B2B-adviesbureaus. Het formulier stuurt vijf
intakevelden via een server-side POST naar n8n. De bezoeker krijgt pas een
bevestiging nadat n8n de intake heeft opgeslagen en HTTP 202 terugstuurt.

## Online zetten

![Preview](preview.png)


1. Publiceer **AI PR & Lead Funnel** in n8n en kopieer de **Production URL**
   uit de node **Intake POST**.
2. Deploy deze repo op een Node.js-host met **Node.js 22 of hoger**. Er zijn
   geen npm-afhankelijkheden en er is geen buildstap. Stel de startopdracht
   in op `npm start` en gebruik `/healthz` als je host een healthcheck vraagt.
3. Zet `N8N_WEBHOOK_URL` op de productie-URL in de privé-omgeving van de
   server. Voor lokaal gebruik: kopieer `.env.example` naar `.env`, vul de
   URL in en voer `npm start` uit. De lokale poort is standaard 4173.

Gebruik HTTPS en zet de webhook-URL nooit in browsercode of Git. Voor publieke
hosting: configureer in n8n desgewenst een aparte **Header Auth**-credential
met de header `X-Signaal-Webhook-Token` en zet dezelfde waarde als
`N8N_WEBHOOK_AUTH_TOKEN` op de sitehost. Beperk spam ook aan de rand van je
hosting en stel je privacyverklaring en bewaartermijn in. Staat de app uitsluitend
achter een vertrouwde proxy, zet `TRUST_PROXY_HOPS` dan op het exacte aantal
bekende proxyhops en blokkeer rechtstreekse toegang tot de Node-poort. Laat
de waarde anders op `0`.

## Testaanvraag

Open de site, vul alle velden in met fictieve gegevens (bijvoorbeeld
`[TEST] Voorbeeld Adviesbureau`, `test@example.com` en `https://example.com`)
en verstuur het formulier. Controleer de bevestiging op de site, de
opgeslagen rij in de n8n-tabel en het score- en voorstelbericht in de
ingestelde privé-Telegramchat. Dit is een echte aanvraag; verwijder de
testregel daarna desgewenst. Gebruik voor een test-webhook een aparte
site-instantie met de **Test URL** en klik eerst op **Listen for test event** in n8n.

Lokaal: `npm run check` en `npm test`.

## n8n-back-up herstellen

Importeer [de JSON-back-up](n8n/ai-pr-lead-funnel.json) in n8n. Deze export
is inactief en bevat geen live endpoint, authenticatie, tabel-ID of chat-ID.
Kies een nieuw onvoorspelbaar pad in **Intake POST** en selecteer je
Mistral- en Telegram-credentials. Maak of selecteer bij **Bewaar intake**
een n8n Data Table met de tekstkolommen `name`, `company`, `email`,
`website` en `challenge`, en vul bij **Stuur Telegram-bericht** het ID van
je eigen privéchat in. Test vóór publicatie en neem daarna de nieuwe
productie-URL over in de serveromgeving.
