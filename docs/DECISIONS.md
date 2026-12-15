# Décisions prises pendant le développement

Le cahier des charges laissait certains points ouverts. Voici les choix faits, pour pouvoir les revoir facilement.

## Architecture

| Sujet | Choix | Pourquoi |
|---|---|---|
| Organisation du code | Monorepo pnpm : `apps/api`, `apps/web`, `packages/shared`, `packages/asterisk-gen`, `deploy` | Les schémas de validation et les codes étoile sont partagés entre l'interface, l'API et le générateur |
| Base de données | PostgreSQL + Prisma, une seule base pour la console, le temps réel PJSIP, les CDR et les CEL | Asterisk lit ses postes et trunks directement dans la base (res_config_pgsql) |
| Tests | Vitest plutôt que Jest | Même outil pour le front, l'API et le générateur, compatible ESM sans configuration |
| Interface | React 19, Vite, Tailwind 4, TanStack Query, Socket.IO | Pas de bibliothèque de composants lourde ; les écrans suivent la maquette |
| Éditeur de SVI | Arbre des menus + panneau de propriétés + simulateur au clavier, sans éditeur de graphe (type React Flow) | Plus simple à utiliser au clavier et plus accessible ; un graphe pourra être ajouté ensuite |
| Langue | Interface en français uniquement pour la v1 | Les textes sont regroupés par écran pour une traduction future |

## Asterisk

| Sujet | Choix |
|---|---|
| Version | Asterisk 24 LTS, compilé depuis les sources officielles dans l'image Docker (pas de paquet 24 dans les distributions à ce jour) |
| Authentification SIP | `auth_type = digest` avec `md5_cred` (mot de passe jamais stocké en clair pour les postes). Demande Asterisk 20.12, 21.7, 22.2 ou plus récent. Les trunks gardent un mot de passe (chiffré dans la console) car l'authentification sortante l'exige |
| Mobiles | Chaque mobile a son endpoint **et son AOR** (`207-mob-1`). Le cahier des charges parlait de l'AOR du poste ; un AOR propre permet de révoquer un mobile sans toucher aux autres contacts. Le dialplan compose ensemble les contacts du poste et de ses mobiles |
| Application de la configuration | Fichiers générés dans `/etc/asterisk/astrapbx/` (échange atomique du dossier) + tables temps réel ; rechargement module par module ; restauration automatique si un rechargement échoue |
| Rechargement PJSIP | Les objets temps réel sont lus à la demande : seuls `res_pjsip_outbound_registration` et `res_pjsip_endpoint_identifier_ip` sont rechargés. Un changement de ports SIP (transports) demande un redémarrage d'Asterisk (`astrapbx restart asterisk`), comme le veut Asterisk |
| États immédiats | Ne pas déranger, renvois, connexion aux files, bascule de calendrier : stockés dans l'AstDB, sans passer par « Appliquer », et exclus des versions (un retour arrière ne réactive pas un vieux renvoi) |
| PIN de messagerie | Chiffrés dans la console, mais écrits en clair dans `astrapbx/voicemail.conf` (format imposé par Asterisk) ; ce fichier est lisible par Asterisk seul (droits 640) et masqué dans l'affichage des versions |
| Opus | Négocié en passthrough. Le transcodage Opus nécessite le module `codec_opus` (binaire, non libre) : à ajouter dans l'image si besoin |
| Synthèse vocale | `espeak-ng` dans l'image (libre, qualité moyenne). Un autre moteur se branche via `TTS_COMMAND` |
| Emails de messagerie | Envoyés par Asterisk via `msmtp` avec le SMTP saisi à l'installation |

## Installation

| Sujet | Choix |
|---|---|
| Réseau | Asterisk en réseau hôte (SIP et RTP sans NAT Docker) ; base, API et nginx sur le réseau dédié `astrapbx`. AMI et ARI n'écoutent que sur la passerelle de ce réseau ; PostgreSQL n'est publié que sur 127.0.0.1 |
| Ports occupés | Remplacés automatiquement par les suivants libres (HTTPS 8443, SIP 5160…), sauf s'ils ont été demandés explicitement |
| Asterisk existant | Cohabitation par défaut. Arrêt seulement avec `--existing-asterisk=stop`, mémorisé et annulé par la désinstallation |
| Pare-feu | Une chaîne `ASTRAPBX` dédiée ; aucune règle existante n'est modifiée ni supprimée. L'ouverture des ports reste à l'administrateur, sauf `--open-ports` |
| Installation sans Docker | `--mode native` (demande d'Idriss, 15/12/2026) : PostgreSQL dédié dans /opt/astrapbx, Asterisk compilé dans /opt/astrapbx/asterisk/opt et lancé avec `-C`, services systemd sous l'utilisateur `astrapbx`. nginx et MySQL/MariaDB ne sont jamais touchés : vhost fourni, base propre. Le mode est mémorisé (DEPLOY_MODE) ; passer d'un mode à l'autre demande de désinstaller d'abord |

## Fonctions reportées

- Rappel automatique proposé à l’appelant en file : prévu dans le modèle de données, pas encore proposé dans l’interface.
- Sauvegarde vers un stockage S3 : les sauvegardes sont locales et téléchargeables.
- Transcription des messages vocaux : l'option existe, elle demande un moteur de transcription à brancher.
- Les membres d'une file d'attente ne font pas sonner leurs mobiles (seuls les appels directs et les groupes le font), pour éviter les appels fantômes sur les mobiles en file.
