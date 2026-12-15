# Contrat entre la console et l'application AsterPhone

La référence est le document écrit avec l'application Android : `asterphone/docs/contrat-api-console-app.md` (contrat v1), repris tel quel par la console. La spécification OpenAPI servie par la console est disponible sur `/api/v1/openapi.json`.

## Ce que la console implémente

| Route | Authentification | Rôle |
|---|---|---|
| `GET /api/v1/provisioning/keys` | aucune | clé publique ES256 de signature des profils et son empreinte |
| `GET /api/v1/provisioning/:token` | jeton à usage unique (15 min) | profil signé (JWS compact ES256, `typ: asterphone-profile+jwt`) ; 404 inconnu, 410 utilisé ou expiré, 429 trop de tentatives |
| `GET /api/v1/devices/me/profile` | jeton d'appareil (Bearer) | profil à jour (après une notification `profile_changed`) |
| `POST /api/v1/devices` | jeton d'appareil | enregistre le jeton FCM et les informations de l'appareil (204) |
| `POST /api/v1/calls/:callId/decline` | jeton d'appareil | refus d'un appel présenté par push (`busy`, `declined`, `voicemail`) |
| `GET/PUT /api/v1/me/forwards`, `GET/PUT /api/v1/me/dnd` | jeton d'appareil ou session | renvois et ne pas déranger (effet immédiat) |
| `GET /api/v1/me/voicemail`, `…/:id/audio`, `PATCH`, `DELETE` | idem | messagerie visuelle |
| `GET /api/v1/me/cdr`, `GET /api/v1/me/queues`, `PUT /api/v1/me/queues/:id`, `GET /api/v1/me/parking`, `GET /api/v1/directory` | idem | historique, files, parking, annuaire et BLF |

Erreurs : `{ "error": { "code": "...", "message": "..." } }`.

## Lien et QR code

`asterphone://provision?url=…&token=…&fp=sha256:…` dans le QR code. Le lien envoyé par email est `https://<console>/provision#url=…&token=…&fp=…` : une petite page publique ouvre AsterPhone ; le jeton reste dans le fragment et n'est jamais envoyé au serveur par cette page.

## Push et appels entrants

Quand un poste qui a des mobiles est appelé, le dialplan passe l'appel à l'application ARI `pushgw`, qui envoie une notification FCM `incoming_call` (données : `callId`, appelant, file éventuelle) puis fait sonner les mobiles en même temps que les postes. L'INVITE envoyé au mobile porte les en-têtes `X-Asterphone-Call-Id` (identique au `callId` du push, c'est l'`UNIQUEID` de l'appel) et `X-Asterphone-Queue` quand l'appel vient d'une file. Autres notifications : `call_cancelled`, `mwi`, `revoked`, `profile_changed`.

## Codes étoile envoyés dans le profil

Valeurs par défaut, modifiables dans la console (Attente et transferts → Codes étoile) : messagerie `*97`, renvoi immédiat `*72` / `#72`, interception de groupe `*8`, transfert aveugle `##`, transfert supervisé `*2`, ne pas déranger `*76`, parking `700` (places `701` à `720`).

## Un mobile, un endpoint

Chaque mobile a son propre endpoint PJSIP (`207-mob-1`, `207-mob-2`…) avec ses identifiants. La révocation supprime l'endpoint, désenregistre le contact et envoie `revoked`.
