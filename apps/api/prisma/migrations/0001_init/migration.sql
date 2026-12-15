-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "roles" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "permissions" JSONB NOT NULL,
    "builtin" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hash_mdp" TEXT NOT NULL,
    "totp_secret" TEXT,
    "totp_enabled" BOOLEAN NOT NULL DEFAULT false,
    "role_id" INTEGER NOT NULL,
    "actif" BOOLEAN NOT NULL DEFAULT true,
    "extension_id" INTEGER,
    "last_login_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_departments" (
    "user_id" INTEGER NOT NULL,
    "department_id" INTEGER NOT NULL,

    CONSTRAINT "user_departments_pkey" PRIMARY KEY ("user_id","department_id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "user_id" INTEGER NOT NULL,
    "totp_ok" BOOLEAN NOT NULL DEFAULT false,
    "ip" TEXT,
    "user_agent" TEXT,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "departments" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extensions" (
    "id" SERIAL NOT NULL,
    "numero" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "email" TEXT,
    "department_id" INTEGER,
    "cli" TEXT,
    "cli_masque" BOOLEAN NOT NULL DEFAULT false,
    "classe_appel" TEXT NOT NULL DEFAULT 'national',
    "pin_appel" TEXT,
    "codecs" TEXT[] DEFAULT ARRAY['opus', 'g722', 'alaw']::TEXT[],
    "transport" TEXT NOT NULL DEFAULT 'tls',
    "srtp" BOOLEAN NOT NULL DEFAULT true,
    "max_contacts" INTEGER NOT NULL DEFAULT 5,
    "secret_sip_chiffre" TEXT NOT NULL,
    "dnd" BOOLEAN NOT NULL DEFAULT false,
    "attente_appel" BOOLEAN NOT NULL DEFAULT true,
    "sonner_tous" BOOLEAN NOT NULL DEFAULT true,
    "enregistrement" TEXT NOT NULL DEFAULT 'on_demand',
    "renvois" JSONB NOT NULL DEFAULT '{}',
    "messagerie_active" BOOLEAN NOT NULL DEFAULT true,
    "moh_id" INTEGER,
    "rbt_id" INTEGER,
    "groupe_interception" INTEGER,
    "connecte_files" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "extensions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "devices" (
    "id" SERIAL NOT NULL,
    "public_id" TEXT NOT NULL,
    "extension_id" INTEGER NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'mobile',
    "label" TEXT,
    "endpoint_id" TEXT NOT NULL,
    "secret_sip_chiffre" TEXT NOT NULL,
    "jeton_hash" TEXT,
    "fcm_token" TEXT,
    "platform" TEXT,
    "modele" TEXT,
    "os_version" TEXT,
    "app_version" TEXT,
    "last_seen" TIMESTAMP(3),
    "revoque_le" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provisioning_tokens" (
    "id" SERIAL NOT NULL,
    "device_id" INTEGER NOT NULL,
    "jeton_hash" TEXT NOT NULL,
    "expire_le" TIMESTAMP(3) NOT NULL,
    "utilise_le" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provisioning_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_calls" (
    "id" TEXT NOT NULL,
    "extension_id" INTEGER NOT NULL,
    "caller" TEXT,
    "caller_name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ringing',
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trunks" (
    "id" SERIAL NOT NULL,
    "nom" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "provider" TEXT,
    "type" TEXT NOT NULL,
    "hote" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 5060,
    "transport" TEXT NOT NULL DEFAULT 'udp',
    "username" TEXT,
    "mdp_chiffre" TEXT,
    "from_user" TEXT,
    "from_domain" TEXT,
    "codecs" TEXT[] DEFAULT ARRAY['alaw', 'ulaw']::TEXT[],
    "max_appels" INTEGER NOT NULL DEFAULT 30,
    "format_numero" TEXT NOT NULL DEFAULT 'national',
    "dtmf" TEXT NOT NULL DEFAULT 'rfc4733',
    "backup_trunk_id" INTEGER,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trunks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dids" (
    "id" SERIAL NOT NULL,
    "numero_e164" TEXT NOT NULL,
    "label" TEXT,
    "trunk_id" INTEGER NOT NULL,
    "inbound_route_id" INTEGER,

    CONSTRAINT "dids_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbound_routes" (
    "id" SERIAL NOT NULL,
    "nom" TEXT NOT NULL,
    "motif_appelant" TEXT,
    "calendrier_id" INTEGER,
    "dest_ouvert" JSONB NOT NULL,
    "dest_ferme" JSONB,
    "dest_ferie" JSONB,
    "prefixe_nom" TEXT,
    "rbt_id" INTEGER,
    "moh_id" INTEGER,
    "rejet_masques" BOOLEAN NOT NULL DEFAULT false,
    "blacklist" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "whitelist" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "annonce_enregistrement_id" INTEGER,
    "priority" INTEGER NOT NULL DEFAULT 100,

    CONSTRAINT "inbound_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbound_routes" (
    "id" SERIAL NOT NULL,
    "nom" TEXT NOT NULL,
    "motifs" JSONB NOT NULL,
    "classe_appel" TEXT NOT NULL DEFAULT 'national',
    "priorite" INTEGER NOT NULL DEFAULT 100,
    "trunks" INTEGER[],
    "urgence" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "outbound_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_calendars" (
    "id" SERIAL NOT NULL,
    "nom" TEXT NOT NULL,
    "creneaux" JSONB NOT NULL DEFAULT '[]',
    "feries_fr" BOOLEAN NOT NULL DEFAULT true,
    "fermetures" JSONB NOT NULL DEFAULT '[]',
    "forcage" TEXT NOT NULL DEFAULT 'none',

    CONSTRAINT "time_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ivr_menus" (
    "id" SERIAL NOT NULL,
    "nom" TEXT NOT NULL,
    "numero" TEXT,
    "annonce_id" INTEGER,
    "annonce_texte" TEXT,
    "timeout" INTEGER NOT NULL DEFAULT 5,
    "repetitions" INTEGER NOT NULL DEFAULT 2,
    "saisie_directe" BOOLEAN NOT NULL DEFAULT false,
    "parent_id" INTEGER,

    CONSTRAINT "ivr_menus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ivr_options" (
    "id" SERIAL NOT NULL,
    "menu_id" INTEGER NOT NULL,
    "touche" TEXT NOT NULL,
    "destination" JSONB NOT NULL,

    CONSTRAINT "ivr_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "queues" (
    "id" SERIAL NOT NULL,
    "nom" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "strategie" TEXT NOT NULL DEFAULT 'rrmemory',
    "attente_max" INTEGER NOT NULL DEFAULT 300,
    "debordement" JSONB,
    "annonce_position" BOOLEAN NOT NULL DEFAULT true,
    "annonce_attente" BOOLEAN NOT NULL DEFAULT true,
    "rappel_propose" BOOLEAN NOT NULL DEFAULT false,
    "moh_id" INTEGER,
    "wrapup" INTEGER NOT NULL DEFAULT 10,
    "niveau_service_s" INTEGER NOT NULL DEFAULT 20,
    "niveau_service_cible" INTEGER NOT NULL DEFAULT 80,
    "department_id" INTEGER,

    CONSTRAINT "queues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "queue_members" (
    "queue_id" INTEGER NOT NULL,
    "extension_id" INTEGER NOT NULL,
    "penalite" INTEGER NOT NULL DEFAULT 0,
    "dynamique" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "queue_members_pkey" PRIMARY KEY ("queue_id","extension_id")
);

-- CreateTable
CREATE TABLE "ring_groups" (
    "id" SERIAL NOT NULL,
    "nom" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'simultaneous',
    "duree_membre" INTEGER NOT NULL DEFAULT 20,
    "duree" INTEGER NOT NULL DEFAULT 60,
    "dest_non_reponse" JSONB,
    "groupe_interception" INTEGER,
    "confirmation_externe" BOOLEAN NOT NULL DEFAULT true,
    "rbt_id" INTEGER,

    CONSTRAINT "ring_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ring_group_members" (
    "id" SERIAL NOT NULL,
    "ring_group_id" INTEGER NOT NULL,
    "extension_id" INTEGER,
    "externe" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ring_group_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "voicemail_boxes" (
    "id" SERIAL NOT NULL,
    "boite" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "extension_id" INTEGER,
    "pin_chiffre" TEXT NOT NULL,
    "email" TEXT,
    "piece_jointe" BOOLEAN NOT NULL DEFAULT true,
    "suppr_apres_envoi" BOOLEAN NOT NULL DEFAULT false,
    "transcription" BOOLEAN NOT NULL DEFAULT false,
    "quota_messages" INTEGER NOT NULL DEFAULT 100,
    "duree_max" INTEGER NOT NULL DEFAULT 180,
    "purge_jours" INTEGER NOT NULL DEFAULT 90,
    "partagee" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "voicemail_boxes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sounds" (
    "id" SERIAL NOT NULL,
    "nom" TEXT NOT NULL,
    "fichier" TEXT NOT NULL,
    "langue" TEXT NOT NULL DEFAULT 'fr',
    "type" TEXT NOT NULL DEFAULT 'announcement',
    "duree" DOUBLE PRECISION,
    "source" TEXT NOT NULL DEFAULT 'upload',
    "texte_tts" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sounds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moh_classes" (
    "id" SERIAL NOT NULL,
    "nom" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'files',
    "ordre" TEXT NOT NULL DEFAULT 'alpha',
    "url_flux" TEXT,
    "sons" INTEGER[],
    "usage" TEXT NOT NULL DEFAULT 'hold',

    CONSTRAINT "moh_classes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conference_rooms" (
    "id" SERIAL NOT NULL,
    "numero" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "pin" TEXT,
    "pin_admin" TEXT,
    "max_participants" INTEGER NOT NULL DEFAULT 20,

    CONSTRAINT "conference_rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature_codes" (
    "fonction" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "actif" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "feature_codes_pkey" PRIMARY KEY ("fonction")
);

-- CreateTable
CREATE TABLE "settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "config_versions" (
    "id" SERIAL NOT NULL,
    "auteur_id" INTEGER,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snapshot" JSONB NOT NULL,
    "files" JSONB NOT NULL,
    "diff" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'applied',
    "comment" TEXT,
    "applied_at" TIMESTAMP(3),

    CONSTRAINT "config_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER,
    "user_name" TEXT,
    "action" TEXT NOT NULL,
    "objet" TEXT NOT NULL,
    "objet_id" TEXT,
    "avant" JSONB,
    "apres" JSONB,
    "ip" TEXT,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "firewall_bans" (
    "ip" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "banned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3),

    CONSTRAINT "firewall_bans_pkey" PRIMARY KEY ("ip")
);

-- CreateTable
CREATE TABLE "ps_endpoints" (
    "id" VARCHAR(255) NOT NULL,
    "transport" VARCHAR(40),
    "aors" VARCHAR(2048),
    "auth" VARCHAR(255),
    "context" VARCHAR(40),
    "disallow" VARCHAR(200),
    "allow" VARCHAR(200),
    "direct_media" VARCHAR(10),
    "outbound_auth" VARCHAR(255),
    "rtp_symmetric" VARCHAR(10),
    "force_rport" VARCHAR(10),
    "rewrite_contact" VARCHAR(10),
    "ice_support" VARCHAR(10),
    "media_encryption" VARCHAR(10),
    "media_encryption_optimistic" VARCHAR(10),
    "dtmf_mode" VARCHAR(20),
    "callerid" VARCHAR(40),
    "mailboxes" VARCHAR(40),
    "set_var" TEXT,
    "moh_suggest" VARCHAR(40),
    "named_call_group" VARCHAR(40),
    "named_pickup_group" VARCHAR(40),
    "device_state_busy_at" INTEGER,
    "allow_transfer" VARCHAR(10),
    "from_user" VARCHAR(40),
    "from_domain" VARCHAR(40),
    "send_pai" VARCHAR(10),
    "trust_id_inbound" VARCHAR(10),
    "language" VARCHAR(40),
    "webrtc" VARCHAR(10),
    "timers" VARCHAR(10),
    "100rel" VARCHAR(10),

    CONSTRAINT "ps_endpoints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ps_auths" (
    "id" VARCHAR(255) NOT NULL,
    "auth_type" VARCHAR(20),
    "password" VARCHAR(80),
    "username" VARCHAR(255),
    "realm" VARCHAR(255),
    "md5_cred" VARCHAR(40),

    CONSTRAINT "ps_auths_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ps_aors" (
    "id" VARCHAR(255) NOT NULL,
    "contact" VARCHAR(255),
    "max_contacts" INTEGER,
    "remove_existing" VARCHAR(10),
    "remove_unavailable" VARCHAR(10),
    "qualify_frequency" INTEGER,
    "minimum_expiration" INTEGER,
    "default_expiration" INTEGER,
    "maximum_expiration" INTEGER,
    "mailboxes" VARCHAR(80),
    "support_path" VARCHAR(10),

    CONSTRAINT "ps_aors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ps_registrations" (
    "id" VARCHAR(255) NOT NULL,
    "transport" VARCHAR(40),
    "outbound_auth" VARCHAR(255),
    "server_uri" VARCHAR(255),
    "client_uri" VARCHAR(255),
    "contact_user" VARCHAR(40),
    "retry_interval" INTEGER,
    "forbidden_retry_interval" INTEGER,
    "fatal_retry_interval" INTEGER,
    "expiration" INTEGER,
    "line" VARCHAR(10),
    "endpoint" VARCHAR(255),

    CONSTRAINT "ps_registrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ps_endpoint_id_ips" (
    "id" VARCHAR(255) NOT NULL,
    "endpoint" VARCHAR(255),
    "match" VARCHAR(80),

    CONSTRAINT "ps_endpoint_id_ips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ps_contacts" (
    "id" VARCHAR(255) NOT NULL,
    "uri" VARCHAR(511),
    "expiration_time" BIGINT,
    "qualify_frequency" INTEGER,
    "outbound_proxy" VARCHAR(40),
    "path" TEXT,
    "user_agent" VARCHAR(255),
    "qualify_timeout" DOUBLE PRECISION,
    "reg_server" VARCHAR(255),
    "authenticate_qualify" VARCHAR(10),
    "via_addr" VARCHAR(40),
    "via_port" INTEGER,
    "call_id" VARCHAR(255),
    "endpoint" VARCHAR(255),
    "prune_on_boot" VARCHAR(10),

    CONSTRAINT "ps_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cdr" (
    "id" BIGSERIAL NOT NULL,
    "calldate" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clid" VARCHAR(80) NOT NULL DEFAULT '',
    "src" VARCHAR(80) NOT NULL DEFAULT '',
    "dst" VARCHAR(80) NOT NULL DEFAULT '',
    "dcontext" VARCHAR(80) NOT NULL DEFAULT '',
    "channel" VARCHAR(80) NOT NULL DEFAULT '',
    "dstchannel" VARCHAR(80) NOT NULL DEFAULT '',
    "lastapp" VARCHAR(80) NOT NULL DEFAULT '',
    "lastdata" VARCHAR(80) NOT NULL DEFAULT '',
    "duration" INTEGER NOT NULL DEFAULT 0,
    "billsec" INTEGER NOT NULL DEFAULT 0,
    "disposition" VARCHAR(45) NOT NULL DEFAULT '',
    "amaflags" INTEGER NOT NULL DEFAULT 0,
    "accountcode" VARCHAR(20) NOT NULL DEFAULT '',
    "uniqueid" VARCHAR(150) NOT NULL DEFAULT '',
    "linkedid" VARCHAR(150) NOT NULL DEFAULT '',
    "userfield" VARCHAR(255) NOT NULL DEFAULT '',
    "peeraccount" VARCHAR(20) NOT NULL DEFAULT '',
    "sequence" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "cdr_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cel" (
    "id" BIGSERIAL NOT NULL,
    "eventtype" VARCHAR(30) NOT NULL,
    "eventtime" TIMESTAMPTZ(6) NOT NULL,
    "cid_name" VARCHAR(80) NOT NULL DEFAULT '',
    "cid_num" VARCHAR(80) NOT NULL DEFAULT '',
    "cid_ani" VARCHAR(80) NOT NULL DEFAULT '',
    "cid_rdnis" VARCHAR(80) NOT NULL DEFAULT '',
    "cid_dnid" VARCHAR(80) NOT NULL DEFAULT '',
    "exten" VARCHAR(80) NOT NULL DEFAULT '',
    "context" VARCHAR(80) NOT NULL DEFAULT '',
    "channame" VARCHAR(80) NOT NULL DEFAULT '',
    "appname" VARCHAR(80) NOT NULL DEFAULT '',
    "appdata" VARCHAR(512) NOT NULL DEFAULT '',
    "amaflags" INTEGER NOT NULL DEFAULT 0,
    "accountcode" VARCHAR(20) NOT NULL DEFAULT '',
    "uniqueid" VARCHAR(150) NOT NULL DEFAULT '',
    "linkedid" VARCHAR(150) NOT NULL DEFAULT '',
    "peer" VARCHAR(80) NOT NULL DEFAULT '',
    "userdeftype" VARCHAR(255) NOT NULL DEFAULT '',
    "extra" VARCHAR(512) NOT NULL DEFAULT '',

    CONSTRAINT "cel_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "roles_key_key" ON "roles"("key");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_extension_id_key" ON "users"("extension_id");

-- CreateIndex
CREATE UNIQUE INDEX "departments_name_key" ON "departments"("name");

-- CreateIndex
CREATE UNIQUE INDEX "extensions_numero_key" ON "extensions"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "devices_public_id_key" ON "devices"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "devices_endpoint_id_key" ON "devices"("endpoint_id");

-- CreateIndex
CREATE UNIQUE INDEX "devices_jeton_hash_key" ON "devices"("jeton_hash");

-- CreateIndex
CREATE UNIQUE INDEX "provisioning_tokens_jeton_hash_key" ON "provisioning_tokens"("jeton_hash");

-- CreateIndex
CREATE UNIQUE INDEX "trunks_nom_key" ON "trunks"("nom");

-- CreateIndex
CREATE UNIQUE INDEX "trunks_endpoint_key" ON "trunks"("endpoint");

-- CreateIndex
CREATE UNIQUE INDEX "dids_numero_e164_key" ON "dids"("numero_e164");

-- CreateIndex
CREATE UNIQUE INDEX "time_calendars_nom_key" ON "time_calendars"("nom");

-- CreateIndex
CREATE UNIQUE INDEX "ivr_menus_numero_key" ON "ivr_menus"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "ivr_options_menu_id_touche_key" ON "ivr_options"("menu_id", "touche");

-- CreateIndex
CREATE UNIQUE INDEX "queues_nom_key" ON "queues"("nom");

-- CreateIndex
CREATE UNIQUE INDEX "queues_numero_key" ON "queues"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "ring_groups_nom_key" ON "ring_groups"("nom");

-- CreateIndex
CREATE UNIQUE INDEX "ring_groups_numero_key" ON "ring_groups"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "voicemail_boxes_boite_key" ON "voicemail_boxes"("boite");

-- CreateIndex
CREATE UNIQUE INDEX "voicemail_boxes_extension_id_key" ON "voicemail_boxes"("extension_id");

-- CreateIndex
CREATE UNIQUE INDEX "sounds_fichier_key" ON "sounds"("fichier");

-- CreateIndex
CREATE UNIQUE INDEX "moh_classes_nom_key" ON "moh_classes"("nom");

-- CreateIndex
CREATE UNIQUE INDEX "conference_rooms_numero_key" ON "conference_rooms"("numero");

-- CreateIndex
CREATE INDEX "audit_log_objet_objet_id_idx" ON "audit_log"("objet", "objet_id");

-- CreateIndex
CREATE INDEX "audit_log_date_idx" ON "audit_log"("date");

-- CreateIndex
CREATE INDEX "cdr_calldate_idx" ON "cdr"("calldate");

-- CreateIndex
CREATE INDEX "cdr_src_idx" ON "cdr"("src");

-- CreateIndex
CREATE INDEX "cdr_dst_idx" ON "cdr"("dst");

-- CreateIndex
CREATE INDEX "cdr_linkedid_idx" ON "cdr"("linkedid");

-- CreateIndex
CREATE INDEX "cel_linkedid_idx" ON "cel"("linkedid");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_extension_id_fkey" FOREIGN KEY ("extension_id") REFERENCES "extensions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_departments" ADD CONSTRAINT "user_departments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_departments" ADD CONSTRAINT "user_departments_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extensions" ADD CONSTRAINT "extensions_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_extension_id_fkey" FOREIGN KEY ("extension_id") REFERENCES "extensions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provisioning_tokens" ADD CONSTRAINT "provisioning_tokens_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dids" ADD CONSTRAINT "dids_trunk_id_fkey" FOREIGN KEY ("trunk_id") REFERENCES "trunks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dids" ADD CONSTRAINT "dids_inbound_route_id_fkey" FOREIGN KEY ("inbound_route_id") REFERENCES "inbound_routes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbound_routes" ADD CONSTRAINT "inbound_routes_calendrier_id_fkey" FOREIGN KEY ("calendrier_id") REFERENCES "time_calendars"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ivr_options" ADD CONSTRAINT "ivr_options_menu_id_fkey" FOREIGN KEY ("menu_id") REFERENCES "ivr_menus"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "queues" ADD CONSTRAINT "queues_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "queue_members" ADD CONSTRAINT "queue_members_queue_id_fkey" FOREIGN KEY ("queue_id") REFERENCES "queues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "queue_members" ADD CONSTRAINT "queue_members_extension_id_fkey" FOREIGN KEY ("extension_id") REFERENCES "extensions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ring_group_members" ADD CONSTRAINT "ring_group_members_ring_group_id_fkey" FOREIGN KEY ("ring_group_id") REFERENCES "ring_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ring_group_members" ADD CONSTRAINT "ring_group_members_extension_id_fkey" FOREIGN KEY ("extension_id") REFERENCES "extensions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voicemail_boxes" ADD CONSTRAINT "voicemail_boxes_extension_id_fkey" FOREIGN KEY ("extension_id") REFERENCES "extensions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

