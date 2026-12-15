/** Description OpenAPI 3.1 publiée avec la console (CDC §7.2). Schémas détaillés : packages/shared/src/schemas.ts. */
type Op = [method: string, path: string, summary: string, tag: string, auth?: 'session' | 'device' | 'none'];
const ops: Op[] = [
  ['post', '/auth/login', 'Connexion', 'Authentification', 'none'], ['post', '/auth/totp', 'Code de double authentification', 'Authentification'],
  ['post', '/auth/totp/setup', 'Enrôlement TOTP', 'Authentification'], ['post', '/auth/logout', 'Déconnexion', 'Authentification'], ['get', '/auth/me', 'Utilisateur courant', 'Authentification'],
  ['post', '/setup', 'Assistant de première configuration', 'Système', 'none'],
  ['get', '/extensions', 'Liste des extensions (filtres : q, filter=registered|offline|mobile)', 'Extensions'], ['post', '/extensions', 'Créer une extension', 'Extensions'],
  ['post', '/extensions/range', 'Créer une plage d’extensions', 'Extensions'], ['post', '/extensions/import', 'Import CSV', 'Extensions'], ['get', '/extensions/export.csv', 'Export CSV', 'Extensions'],
  ['get', '/extensions/{id}', 'Fiche extension', 'Extensions'], ['patch', '/extensions/{id}', 'Modifier une extension', 'Extensions'], ['delete', '/extensions/{id}', 'Supprimer une extension', 'Extensions'],
  ['post', '/extensions/{id}/sip-password', 'Afficher ou régénérer le mot de passe SIP', 'Extensions'],
  ['get', '/extensions/{id}/devices', 'Appareils de l’extension', 'Provisioning'], ['post', '/extensions/{id}/devices/provision', 'Générer un QR code de provisioning (15 min)', 'Provisioning'],
  ['delete', '/devices/{id}', 'Révoquer un appareil', 'Provisioning'],
  ['get', '/provisioning/keys', 'Clé publique de signature des profils', 'Mobile', 'none'], ['get', '/provisioning/{token}', 'Échanger le jeton contre le profil signé (JWS ES256)', 'Mobile', 'none'],
  ['get', '/devices/me/profile', 'Relire le profil', 'Mobile', 'device'], ['post', '/devices', 'Enregistrer le jeton FCM', 'Mobile', 'device'],
  ['post', '/calls/{callId}/decline', 'Refuser un appel depuis la notification', 'Mobile', 'device'],
  ['get', '/me/voicemail', 'Messagerie visuelle', 'Self-service', 'device'], ['get', '/me/voicemail/{id}/audio', 'Audio d’un message', 'Self-service', 'device'],
  ['patch', '/me/voicemail/{id}', 'Marquer lu', 'Self-service', 'device'], ['delete', '/me/voicemail/{id}', 'Supprimer un message', 'Self-service', 'device'],
  ['get', '/me/forwards', 'Renvois', 'Self-service', 'device'], ['put', '/me/forwards', 'Modifier les renvois', 'Self-service', 'device'],
  ['get', '/me/dnd', 'Ne pas déranger', 'Self-service', 'device'], ['put', '/me/dnd', 'Modifier Ne pas déranger', 'Self-service', 'device'],
  ['get', '/me/cdr', 'Historique du poste', 'Self-service', 'device'], ['get', '/me/queues', 'Files du poste', 'Self-service', 'device'],
  ['put', '/me/queues/{id}', 'Connexion / déconnexion à une file', 'Self-service', 'device'], ['get', '/me/parking', 'Appels parqués', 'Self-service', 'device'],
  ['post', '/me/provision', 'QR code de son propre mobile (portail)', 'Self-service'], ['get', '/directory', 'Annuaire d’entreprise', 'Self-service', 'device'],
  ['get', '/trunks', 'Trunks', 'Trunks'], ['post', '/trunks', 'Créer un trunk', 'Trunks'], ['patch', '/trunks/{id}', 'Modifier un trunk', 'Trunks'], ['delete', '/trunks/{id}', 'Supprimer un trunk', 'Trunks'],
  ['post', '/trunks/{id}/test', 'Test OPTIONS', 'Trunks'], ['get', '/trunk-templates', 'Modèles d’opérateurs', 'Trunks'],
  ['get', '/dids', 'Numéros externes (SDA)', 'Routage'], ['get', '/inbound-routes', 'Routes entrantes', 'Routage'], ['get', '/outbound-routes', 'Routes sortantes', 'Routage'],
  ['post', '/outbound-routes/simulate', 'Testeur de route', 'Routage'], ['get', '/calendars', 'Calendriers', 'Routage'], ['post', '/calendars/{id}/force', 'Forcer ouvert / fermé', 'Routage'],
  ['get', '/calendars/holidays/{year}', 'Jours fériés français', 'Routage'],
  ['get', '/ivr-menus', 'SVI', 'Services'], ['get', '/queues', 'Files d’attente', 'Services'], ['get', '/queues/live', 'Mur de supervision des files', 'Services'],
  ['post', '/queues/{id}/members/{extensionId}/pause', 'Pause d’un agent', 'Services'], ['get', '/ring-groups', 'Groupes d’appel', 'Services'],
  ['get', '/voicemail-boxes', 'Boîtes vocales', 'Services'], ['get', '/voicemail/{mailbox}/messages', 'Messages d’une boîte', 'Services'],
  ['get', '/sounds', 'Bibliothèque de sons', 'Sons'], ['post', '/sounds', 'Importer un son (multipart)', 'Sons'], ['post', '/sounds/tts', 'Synthèse vocale', 'Sons'],
  ['get', '/moh-classes', 'Musiques d’attente', 'Sons'], ['get', '/feature-codes', 'Codes étoile et conflits', 'Services'], ['put', '/feature-codes/{key}', 'Modifier un code étoile', 'Services'],
  ['get', '/conference-rooms', 'Salles de conférence', 'Services'],
  ['get', '/config/pending', 'Changements en attente et contrôles', 'Configuration'], ['post', '/config/apply', 'Appliquer la configuration', 'Configuration'],
  ['post', '/config/rollback/{version}', 'Retour arrière', 'Configuration'], ['post', '/config/discard', 'Abandonner les brouillons', 'Configuration'], ['get', '/config/versions', 'Versions', 'Configuration'],
  ['get', '/cdr', 'Historique des appels', 'CDR'], ['get', '/cdr/{id}', 'Détail et chronologie', 'CDR'], ['get', '/cdr/{id}/recording', 'Enregistrement', 'CDR'],
  ['get', '/cdr/export', 'Export CSV ou XLSX', 'CDR'], ['get', '/cdr/stats', 'Volumes 24 h / 7 j', 'CDR'],
  ['get', '/live/summary', 'Indicateurs et alertes', 'Supervision'], ['get', '/live/calls', 'Appels actifs', 'Supervision'],
  ['post', '/live/calls/{id}/hangup', 'Raccrocher', 'Supervision'], ['post', '/live/calls/{id}/transfer', 'Transférer', 'Supervision'], ['post', '/live/calls/{id}/spy', 'Écouter, chuchoter, intervenir', 'Supervision'],
  ['get', '/settings', 'Paramètres généraux', 'Système'], ['put', '/settings', 'Modifier les paramètres', 'Système'], ['get', '/users', 'Utilisateurs de la console', 'Système'],
  ['get', '/roles', 'Rôles et permissions', 'Système'], ['get', '/audit', 'Journal d’audit', 'Système'], ['get', '/backups', 'Sauvegardes', 'Système'], ['post', '/backups', 'Créer une sauvegarde', 'Système'],
  ['get', '/firewall/bans', 'Adresses bannies', 'Système'], ['get', '/system/install', 'Rapport d’installation', 'Système'], ['get', '/system/resources', 'Ressources', 'Système'],
];

const paths: Record<string, Record<string, unknown>> = {};
for (const [m, p, summary, tag, auth = 'session'] of ops) {
  const params = [...p.matchAll(/\{(\w+)\}/g)].map((x) => ({ name: x[1], in: 'path', required: true, schema: { type: 'string' } }));
  (paths[p] ??= {})[m] = { summary, tags: [tag], parameters: params, security: auth === 'none' ? [] : auth === 'device' ? [{ deviceToken: [] }, { session: [] }] : [{ session: [] }], responses: { 200: { description: 'OK' }, 400: { $ref: '#/components/responses/Error' }, 401: { $ref: '#/components/responses/Error' }, 403: { $ref: '#/components/responses/Error' } } };
}

export const openapi = {
  openapi: '3.1.0',
  info: { title: 'API AstraPBX', version: '1.0.0', description: 'API REST de la console d’administration Asterisk AstraPBX. Toutes les routes sont préfixées /api/v1. WebSocket temps réel : Socket.IO sur /live.' },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'astrapbx_sid' }, deviceToken: { type: 'http', scheme: 'bearer' } },
    responses: { Error: { description: 'Erreur', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } } } } } } } },
  },
  paths,
};
