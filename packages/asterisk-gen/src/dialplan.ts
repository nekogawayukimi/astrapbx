import { frenchHolidays, type Destination } from '@astrapbx/shared';
import type { PbxSnapshot, SnapCalendar, SnapExtension, SnapInboundRoute, SnapIvr, SnapQueue, SnapRingGroup, SnapOutboundRoute } from './types.js';

/** Rang des classes d'appel : une extension de classe N peut utiliser les routes de rang <= N. */
export const callClassRank: Record<string, number> = { internal: 0, national: 1, mobile: 2, international: 3, premium: 4 };
export const EMERGENCY_NUMBERS = ['15', '17', '18', '112', '114', '115', '119', '191', '196', '197'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Échappe une valeur insérée dans le plan de numérotation (pas de séparateurs d'arguments ni de retours ligne). */
export function esc(v: string): string {
  return v.replace(/[\r\n]/g, ' ').replace(/[,;|()$\[\]{}\\"]/g, '').trim();
}

export class Dialplan {
  private lines: string[] = [];
  readonly contexts = new Set<string>();
  readonly gotoTargets: { context: string; from: string }[] = [];

  context(name: string, comment?: string) {
    if (this.contexts.has(name)) throw new Error(`Contexte en double : ${name}`);
    this.contexts.add(name);
    this.lines.push('', comment ? `; ${comment}` : '', `[${name}]`);
    return this;
  }
  include(ctx: string) { this.lines.push(`include => ${ctx}`); this.ref(ctx); return this; }
  exten(ext: string, apps: string[]) {
    apps.forEach((a, i) => this.lines.push(i === 0 ? `exten => ${ext},1,${a}` : ` same => ${a.startsWith('n(') ? a.replace(/^n\(([^)]+)\),/, 'n($1),') : 'n,' + a}`));
    return this;
  }
  raw(line: string) { this.lines.push(line); return this; }
  ref(ctx: string) { this.gotoTargets.push({ context: ctx, from: [...this.contexts].pop() ?? '' }); }
  toString() { return this.lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n').trim() + '\n'; }
}

/** Traduit une destination typée en application de plan de numérotation. */
export function destinationApp(snap: PbxSnapshot, d: Destination | null | undefined, dp?: Dialplan, ctxParent?: number | null): string {
  if (!d) return 'Hangup()';
  const goto = (ctx: string, ext = 's') => { dp?.ref(ctx); return `Goto(${ctx},${ext},1)`; };
  switch (d.type) {
    case 'extension': {
      const e = snap.extensions.find((x) => x.id === d.id);
      return e ? goto('astrapbx-local', e.number) : 'Hangup()';
    }
    case 'ring_group': return snap.ringGroups.some((g) => g.id === d.id) ? goto(`astrapbx-rg-${d.id}`) : 'Hangup()';
    case 'queue': return snap.queues.some((q) => q.id === d.id) ? goto(`astrapbx-queue-${d.id}`) : 'Hangup()';
    case 'ivr': return snap.ivrMenus.some((m) => m.id === d.id) ? goto(`astrapbx-ivr-${d.id}`) : 'Hangup()';
    case 'voicemail': {
      const b = snap.voicemailBoxes.find((x) => x.id === d.id);
      return b ? `Gosub(astrapbx-sub-voicemail,s,1(${b.mailbox},u))` : 'Hangup()';
    }
    case 'announcement': {
      const s = snap.sounds.find((x) => x.id === d.id);
      return s ? `Gosub(astrapbx-sub-announce,s,1(${soundPath(s.file)}))` : 'Hangup()';
    }
    case 'external': return goto('astrapbx-out-forward', esc(d.number ?? ''));
    case 'conference': {
      const c = snap.conferenceRooms.find((x) => x.id === d.id);
      return c ? goto('astrapbx-local', c.number) : 'Hangup()';
    }
    case 'ivr_back': return ctxParent ? goto(`astrapbx-ivr-${ctxParent}`) : 'Hangup()';
    case 'hangup':
    default: return 'Hangup()';
  }
}

/** Chemin Asterisk d'un son (sans extension de fichier). */
export function soundPath(file: string) { return `astrapbx/${file.replace(/\.(wav|sln16|sln|gsm|ulaw|alaw|opus|g722)$/, '')}`; }

const fc = (snap: PbxSnapshot, key: string) => snap.featureCodes.find((c) => c.key === key && c.enabled)?.code;
/** Code étoile → motif d'extension (les * et # sont littéraux en dialplan). */
const fcExt = (code: string, suffix = '') => (suffix ? `_${code}${suffix}` : code);

export function rbtClass(soundId: number) { return `astrapbx-rbt-${soundId}`; }
export function mohName(snap: PbxSnapshot, id: number | null | undefined) { return id ? snap.mohClasses.find((m) => m.id === id)?.name ?? null : null; }

function extDialArgs(e: SnapExtension) {
  const mobiles = e.devices.map((d) => d.endpoint).join('&');
  const push = e.devices.some((d) => d.push) ? 1 : 0;
  return `${e.number},${mobiles},${push}`;
}

export function generateDialplan(snap: PbxSnapshot): { text: string; dp: Dialplan } {
  const dp = new Dialplan();
  const tz = snap.settings.timezone;
  dp.raw('; ====================================================================');
  dp.raw('; Fichier généré par AstraPBX — NE PAS MODIFIER À LA MAIN.');
  dp.raw('; Les fichiers écrits à la main hors du dossier astrapbx/ restent intacts.');
  dp.raw('; ====================================================================');
  dp.raw('[globals]').raw(`ASTRAPBX_TZ=${tz}`);
  dp.contexts.add('globals');

  // ---------- Contextes d'entrée des postes, par classe d'appel ----------
  const classes = Object.keys(callClassRank);
  for (const cls of classes) {
    dp.context(`astrapbx-from-ext-${cls}`, `Postes de classe « ${cls} »`);
    dp.include('astrapbx-emergency');
    dp.include('astrapbx-features');
    dp.include('astrapbx-local');
    dp.include('parkedcalls');
    if (cls !== 'internal') dp.include(`astrapbx-out-${cls}`);
  }
  dp.contexts.add('parkedcalls'); // fourni par res_parking

  // ---------- Numéros d'urgence (EF-41), toujours autorisés ----------
  dp.context('astrapbx-emergency', "Numéros d'urgence : toujours autorisés, premier trunk disponible");
  const emergencyTrunks = orderedTrunksForEmergency(snap);
  for (const n of EMERGENCY_NUMBERS) {
    dp.exten(n, [`NoOp(Appel d'urgence ${n})`, `Gosub(astrapbx-sub-out,s,1(${n},${emergencyTrunks.join('&')},urgence,1))`, 'Hangup()']);
  }

  // ---------- Numéros internes ----------
  dp.context('astrapbx-local', 'Postes, groupes, files, SVI et salles de conférence');
  for (const e of [...snap.extensions].sort((a, b) => a.number.localeCompare(b.number))) {
    dp.exten(e.number, [
      `NoOp(Poste ${e.number} - ${esc(e.name)})`,
      `Gosub(astrapbx-sub-dial-ext,s,1(${extDialArgs(e)}))`,
      'Hangup()',
    ]);
  }
  for (const g of snap.ringGroups) dp.exten(g.number, [`Goto(astrapbx-rg-${g.id},s,1)`]);
  for (const q of snap.queues) dp.exten(q.number, [`Goto(astrapbx-queue-${q.id},s,1)`]);
  for (const m of snap.ivrMenus) if (m.number) dp.exten(m.number, [`Goto(astrapbx-ivr-${m.id},s,1)`]);
  for (const c of snap.conferenceRooms) {
    dp.exten(c.number, ['Answer()', `ConfBridge(astrapbx-${c.number},astrapbx_bridge,astrapbx_user,astrapbx_menu)`, 'Hangup()']);
  }

  // ---------- Sous-programme : appel d'un poste (DND, renvois, push, attente d'appel, messagerie) ----------
  dp.context('astrapbx-sub-dial-ext', 'ARG1=poste, ARG2=endpoints supplémentaires (&), ARG3=push mobile');
  dp.exten('s', [
    'Set(EXT=${ARG1})',
    'Set(DB_BASE=ASTRAPBX/ext/${EXT})',
    'Set(__ASTRAPBX_CALLED=${EXT})',
    'GotoIf($["${DB(${DB_BASE}/dnd)}" = "1"]?dnd)',
    'Set(CFIM=${DB(${DB_BASE}/cfim)})',
    'GotoIf($["${CFIM}" != ""]?cfim)',
    'GotoIf($["${DB(${DB_BASE}/cw)}" = "0" & "${DEVICE_STATE(PJSIP/${EXT})}" = "INUSE"]?busy)',
    'GotoIf($["${ARG3}" = "1" & "${PUSHGW_DONE}" = ""]?push)',
    'n(dial),Set(D=${PJSIP_DIAL_CONTACTS(${EXT})})',
    'Set(MOBS=${ARG2})',
    'While($["${MOBS}" != ""])',
    'Set(M=${SHIFT(MOBS,&)})',
    'Set(MC=${PJSIP_DIAL_CONTACTS(${M})})',
    'ExecIf($["${MC}" != ""]?Set(D=${IF($["${D}" = ""]?${MC}:${D}&${MC})}))',
    'EndWhile()',
    'GotoIf($["${D}" = ""]?unreach)',
    'Set(DELAY=${IF($["${DB(${DB_BASE}/cfna)}" = ""]?30:${DB(${DB_BASE}/cfna_delay)})})',
    'Set(DELAY=${IF($["${DELAY}" = ""]?30:${DELAY})})',
    'ExecIf($["${DB(${DB_BASE}/rec)}" = "always"]?MixMonitor(${UNIQUEID}.wav,b))',
    'Set(DOPTS=tTkKxXhHb(astrapbx-sub-headers^s^1))',
    'ExecIf($["${ASTRAPBX_RBT}" != ""]?Set(DOPTS=${DOPTS}m(${ASTRAPBX_RBT})))',
    'Dial(${D},${DELAY},${DOPTS})',
    'GotoIf($["${DIALSTATUS}" = "BUSY"]?busy)',
    'GotoIf($["${DIALSTATUS}" = "CHANUNAVAIL"]?unreach)',
    'Set(CF=${DB(${DB_BASE}/cfna)})',
    'GotoIf($["${CF}" != ""]?fwd)',
    'Gosub(astrapbx-sub-voicemail,s,1(${EXT},u))',
    'Return()',
    'n(busy),Set(CF=${DB(${DB_BASE}/cfb)})',
    'GotoIf($["${CF}" != ""]?fwd)',
    'Gosub(astrapbx-sub-voicemail,s,1(${EXT},b))',
    'Return()',
    'n(unreach),Set(CF=${DB(${DB_BASE}/cfu)})',
    'GotoIf($["${CF}" != ""]?fwd)',
    'Gosub(astrapbx-sub-voicemail,s,1(${EXT},u))',
    'Return()',
    'n(dnd),Gosub(astrapbx-sub-voicemail,s,1(${EXT},b))',
    'Return()',
    'n(cfim),Set(CF=${CFIM})',
    'n(fwd),GotoIf($["${CF}" = "vm"]?vmfwd)',
    'Set(CALLERID(name)=Renvoi ${EXT}: ${CALLERID(name)})',
    'Gosub(astrapbx-sub-forward,s,1(${CF},${EXT}))',
    'Return()',
    'n(vmfwd),Gosub(astrapbx-sub-voicemail,s,1(${EXT},u))',
    'Return()',
    // Passerelle push ARI (EF-134) : réveille les mobiles, attend ContactStatus, puis continue ici
    'n(push),Set(PUSHGW_DONE=1)',
    'Stasis(pushgw,${EXT},${CALLERID(num)},${CALLERID(name)})',
    'Set(__ASTRAPBX_PUSH_CALLID=${UNIQUEID})',
    'GotoIf($["${PUSHGW_DECLINED}" = "1"]?dnd:dial)',
  ]);

  dp.context('astrapbx-sub-voicemail', 'ARG1=boîte, ARG2=u (indisponible) ou b (occupé)');
  const boxes = new Set(snap.voicemailBoxes.map((b) => b.mailbox));
  dp.exten('s', [
    `GotoIf($["\${VM_INFO(\${ARG1}@default,exists)}" = "1"]?vm)`,
    'Playback(vm-nobodyavail)',
    'Hangup()',
    'n(vm),Answer()',
    'VoiceMail(${ARG1}@default,${ARG2})',
    'Hangup()',
  ]);
  void boxes;

  dp.context('astrapbx-sub-headers', "Gestionnaire pré-composition : en-têtes lus par AsterPhone pour relier l'INVITE au push");
  dp.exten('s', [
    'ExecIf($["${ASTRAPBX_PUSH_CALLID}" != ""]?Set(PJSIP_HEADER(add,X-Asterphone-Call-Id)=${ASTRAPBX_PUSH_CALLID}))',
    'ExecIf($["${ASTRAPBX_QUEUE}" != ""]?Set(PJSIP_HEADER(add,X-Asterphone-Queue)=${ASTRAPBX_QUEUE}))',
    'Return()',
  ]);

  dp.context('astrapbx-sub-announce', 'ARG1=son');
  dp.exten('s', ['Answer()', 'Playback(${ARG1})', 'Hangup()']);

  dp.context('astrapbx-sub-forward', 'Renvoi vers un numéro interne ou externe, ARG1=numéro, ARG2=poste renvoyé');
  dp.exten('s', [
    'Set(__ASTRAPBX_FWD_FROM=${ARG2})',
    'GotoIf($[${LEN(${ARG1})} <= 6]?internal)',
    'Goto(astrapbx-out-forward,${ARG1},1)',
    'n(internal),Goto(astrapbx-local,${ARG1},1)',
  ]);
  dp.ref('astrapbx-out-forward'); dp.ref('astrapbx-local');

  // ---------- Codes étoile (EF-114) ----------
  generateFeatureCodes(snap, dp);

  // ---------- Entrée trunks : SDA → routes entrantes ----------
  dp.context('astrapbx-from-trunk', 'Appels entrants des trunks : SDA vers routes entrantes');
  for (const did of snap.dids) {
    const route = snap.inboundRoutes.find((r) => r.id === did.inboundRouteId);
    const target = route ? `Goto(astrapbx-inroute-${route.id},s,1)` : 'Playback(ss-noservice)';
    if (route) dp.ref(`astrapbx-inroute-${route.id}`);
    for (const variant of didVariants(did.number)) {
      dp.exten(variant, [`Set(__ASTRAPBX_DID=${did.number})`, `Set(CDR(userfield)=did:${did.number})`, target, 'Hangup()']);
    }
  }
  dp.exten('_[+0-9].', ['NoOp(SDA inconnue ${EXTEN})', 'Playback(ss-noservice)', 'Hangup()']);

  for (const r of [...snap.inboundRoutes].sort((a, b) => a.priority - b.priority)) generateInboundRoute(snap, dp, r);
  for (const c of snap.calendars) generateCalendar(dp, c, tz);
  for (const m of snap.ivrMenus) generateIvr(snap, dp, m);
  for (const q of snap.queues) generateQueue(snap, dp, q);
  for (const g of snap.ringGroups) generateRingGroup(snap, dp, g);
  generateOutbound(snap, dp);

  // Membres externes des groupes : confirmation « tapez 1 pour accepter » (EF-81)
  dp.context('astrapbx-rg-external', 'Membre externe de groupe, avec confirmation');
  dp.exten('_X.', ['Dial(Local/${EXTEN}@astrapbx-out-forward/n,,U(astrapbx-sub-confirm))', 'Hangup()']);
  dp.ref('astrapbx-out-forward');
  dp.context('astrapbx-rg-external-noconfirm', 'Membre externe de groupe, sans confirmation');
  dp.exten('_X.', ['Goto(astrapbx-out-forward,${EXTEN},1)']);
  dp.context('astrapbx-sub-confirm', 'Confirmation de prise d\'appel par le membre externe');
  dp.exten('s', [
    'Read(OK,followme/options&silence/1,1,,2,5)',
    'ExecIf($["${OK}" != "1"]?Set(GOSUB_RESULT=CONTINUE))',
    'Return()',
  ]);

  return { text: dp.toString(), dp };
}

function didVariants(n: string): string[] {
  const out = new Set<string>([n]);
  if (n.startsWith('+33')) { out.add('0' + n.slice(3)); out.add('33' + n.slice(3)); }
  else if (n.startsWith('0') && n.length === 10) { out.add('+33' + n.slice(1)); out.add('33' + n.slice(1)); }
  return [...out].map((v) => (v.startsWith('+') ? v : v));
}

function generateFeatureCodes(snap: PbxSnapshot, dp: Dialplan) {
  dp.context('astrapbx-features', 'Codes étoile, éditables dans la console');
  const userEvent = (type: string, val: string) => `UserEvent(AstraPBX,type: ${type},ext: \${ASTRAPBX_EXT},value: ${val})`;
  const c = (k: string) => fc(snap, k);
  if (c('voicemail')) dp.exten(fcExt(c('voicemail')!), ['Answer()', 'VoiceMailMain(${ASTRAPBX_EXT}@default,s)', 'Hangup()']);
  if (c('voicemail_other')) dp.exten(fcExt(c('voicemail_other')!), ['Answer()', 'VoiceMailMain(@default)', 'Hangup()']);
  if (c('forward_immediate_on')) {
    const code = c('forward_immediate_on')!;
    dp.exten(fcExt(code), ['Answer()', 'Playback(call-fwd-unconditional)', 'Read(NUM,vm-enter-num-to-call,20)', `Goto(${fcExt(code, '.')},1)`]);
    dp.exten(fcExt(code, '.'), [
      'Answer()',
      `Set(NUM=\${IF($["\${NUM}" = ""]?\${EXTEN:${code.length}}:\${NUM})})`,
      'GotoIf($["${NUM}" = ""]?end)',
      'Set(DB(ASTRAPBX/ext/${ASTRAPBX_EXT}/cfim)=${NUM})',
      userEvent('cfim', '${NUM}'),
      'Playback(call-fwd-unconditional&for&extension&is-set-to)',
      'SayDigits(${NUM})',
      'n(end),Hangup()',
    ]);
  }
  if (c('forward_immediate_off')) {
    dp.exten(fcExt(c('forward_immediate_off')!), ['Answer()', 'Set(DB_RESULT=${DB_DELETE(ASTRAPBX/ext/${ASTRAPBX_EXT}/cfim)})', userEvent('cfim', ''), 'Playback(call-fwd-unconditional&de-activated)', 'Hangup()']);
  }
  if (c('dnd_toggle')) {
    dp.exten(fcExt(c('dnd_toggle')!), [
      'Answer()',
      'Set(NEW=${IF($["${DB(ASTRAPBX/ext/${ASTRAPBX_EXT}/dnd)}" = "1"]?0:1)})',
      'Set(DB(ASTRAPBX/ext/${ASTRAPBX_EXT}/dnd)=${NEW})',
      userEvent('dnd', '${NEW}'),
      'Playback(do-not-disturb&${IF($["${NEW}" = "1"]?activated:de-activated)})',
      'Hangup()',
    ]);
  }
  if (c('group_pickup')) dp.exten(fcExt(c('group_pickup')!), ['Pickup()', 'Hangup()']);
  if (c('directed_pickup_prefix')) {
    const p = c('directed_pickup_prefix')!;
    dp.exten(fcExt(p, 'X.'), [`Pickup(\${EXTEN:${p.length}}@PJSIP)`, `PickupChan(PJSIP/\${EXTEN:${p.length}})`, 'Hangup()']);
  }
  if (c('queue_login')) {
    dp.exten(fcExt(c('queue_login')!), [
      'Answer()',
      'Set(Q=${DB(ASTRAPBX/ext/${ASTRAPBX_EXT}/queues)})',
      'GotoIf($["${Q}" = ""]?none)',
      'Set(STATE=${IF($["${DB(ASTRAPBX/ext/${ASTRAPBX_EXT}/qlogged)}" = "1"]?0:1)})',
      'While($["${Q}" != ""])',
      'Set(QN=${SHIFT(Q,&)})',
      'ExecIf($["${STATE}" = "1"]?AddQueueMember(${QN},PJSIP/${ASTRAPBX_EXT}):RemoveQueueMember(${QN},PJSIP/${ASTRAPBX_EXT}))',
      'EndWhile()',
      'Set(DB(ASTRAPBX/ext/${ASTRAPBX_EXT}/qlogged)=${STATE})',
      userEvent('queue_login', '${STATE}'),
      'Playback(${IF($["${STATE}" = "1"]?agent-loginok:agent-loggedoff)})',
      'n(none),Hangup()',
    ]);
  }
  if (c('calendar_toggle')) {
    const code = c('calendar_toggle')!;
    dp.exten(fcExt(code, 'X.'), [
      'Answer()',
      'Set(DB(ASTRAPBX/perm/calendar)=${DB(ASTRAPBX/ext/${ASTRAPBX_EXT}/perm_calendar)})',
      'GotoIf($["${DB(ASTRAPBX/ext/${ASTRAPBX_EXT}/perm_calendar)}" != "1"]?denied)',
      `Set(CAL=\${EXTEN:${code.length}})`,
      'Set(CUR=${DB(ASTRAPBX/calendar/${CAL}/force)})',
      'Set(NEW=${IF($["${CUR}" = "closed"]?none:closed)})',
      'Set(DB(ASTRAPBX/calendar/${CAL}/force)=${NEW})',
      'UserEvent(AstraPBX,type: calendar_force,calendar: ${CAL},value: ${NEW})',
      'Playback(beep)',
      'Hangup()',
      'n(denied),Playback(access-denied)',
      'Hangup()',
    ]);
  }
  if (c('record_announcement')) {
    dp.exten(fcExt(c('record_announcement')!), [
      'Answer()',
      'Playback(vm-rec-name)',
      'Set(F=astrapbx/recorded/${ASTRAPBX_EXT}-${EPOCH})',
      'Record(${F}.wav,3,120,k)',
      'Playback(${F})',
      'UserEvent(AstraPBX,type: announcement_recorded,ext: ${ASTRAPBX_EXT},file: ${F}.wav)',
      'Hangup()',
    ]);
  }
  if (c('echo_test')) dp.exten(fcExt(c('echo_test')!), ['Answer()', 'Playback(demo-echotest)', 'Echo()', 'Hangup()']);
  if (c('intercom_prefix')) {
    const p = c('intercom_prefix')!;
    dp.exten(fcExt(p, 'X.'), [
      `Set(PJSIP_HEADER(add,Alert-Info)=<http://localhost>\\;info=alert-autoanswer\\;delay=0)`,
      `Set(PJSIP_HEADER(add,Call-Info)=<sip:localhost>\\;answer-after=0)`,
      `Page(PJSIP/\${EXTEN:${p.length}},i,10)`,
      'Hangup()',
    ]);
  }
  const vmPrefix = c('voicemail_transfer_prefix');
  if (vmPrefix) dp.exten(fcExt(vmPrefix, 'XXX'), [`Gosub(astrapbx-sub-voicemail,s,1(\${EXTEN:${vmPrefix.length}},u))`, 'Hangup()']);
}

function generateInboundRoute(snap: PbxSnapshot, dp: Dialplan, r: SnapInboundRoute) {
  const ctx = `astrapbx-inroute-${r.id}`;
  dp.context(ctx, `Route entrante « ${esc(r.name)} »`);
  const apps: string[] = [`NoOp(Route entrante ${esc(r.name)})`, `Set(CDR(userfield)=\${CDR(userfield)}\\;route:${r.id})`];
  if (r.whitelist.length) {
    for (const n of r.whitelist) apps.push(`GotoIf($["\${CALLERID(num)}" = "${esc(n)}"]?allowed)`);
  }
  if (r.rejectAnonymous) apps.push('GotoIf($["${CALLERID(num)}" = "" | "${CALLERID(num)}" = "anonymous" | "${CALLERID(pres):0:6}" = "prohib"]?reject)');
  for (const n of r.blacklist) apps.push(`GotoIf($["\${CALLERID(num)}" = "${esc(n)}"]?reject)`);
  if (r.callerPattern) apps.push(`GotoIf($[\${REGEX("^${esc(r.callerPattern).replace(/X/g, '[0-9]')}" \${CALLERID(num)})} = 0]?nomatch)`);
  apps.push('n(allowed),NoOp()');
  if (r.callerNamePrefix) apps.push(`Set(CALLERID(name)=${esc(r.callerNamePrefix)} \${CALLERID(name)})`);
  const moh = mohName(snap, r.mohClassId);
  if (moh) apps.push(`Set(CHANNEL(musicclass)=${moh})`);
  if (r.rbtSoundId) apps.push(`Set(__ASTRAPBX_RBT=${rbtClass(r.rbtSoundId)})`);
  const notice = r.recordingNoticeSoundId ? snap.sounds.find((s) => s.id === r.recordingNoticeSoundId) : null;
  if (notice) apps.push('Answer()', `Playback(${soundPath(notice.file)})`);
  if (r.calendarId && snap.calendars.some((c) => c.id === r.calendarId)) {
    dp.ref(`astrapbx-cal-${r.calendarId}`);
    apps.push(`Gosub(astrapbx-cal-${r.calendarId},s,1)`);
    apps.push('GotoIf($["${GOSUB_RETVAL}" = "holiday"]?holiday)');
    apps.push('GotoIf($["${GOSUB_RETVAL}" = "closed"]?closed)');
  }
  apps.push(destinationApp(snap, r.destOpen, dp), 'Hangup()');
  apps.push(`n(closed),${destinationApp(snap, r.destClosed ?? r.destOpen, dp)}`, 'Hangup()');
  apps.push(`n(holiday),${destinationApp(snap, r.destHoliday ?? r.destClosed ?? r.destOpen, dp)}`, 'Hangup()');
  apps.push('n(reject),Answer()', 'Playback(ss-noservice)', 'Hangup(21)');
  apps.push('n(nomatch),Return()');
  dp.exten('s', apps);
}

function slotEnd(end: string) { return end === '24:00' ? '23:59' : end; }

export function generateCalendar(dp: Dialplan, c: SnapCalendar, tz: string, years = [0, 1, 2, 3].map((n) => new Date().getFullYear() + n)) {
  dp.context(`astrapbx-cal-${c.id}`, `Calendrier « ${esc(c.name)} » : renvoie open, closed ou holiday`);
  const apps: string[] = [
    `Set(F=\${DB(ASTRAPBX/calendar/${c.id}/force)})`,
    `Set(F=\${IF($["\${F}" = ""]?${c.force}:\${F})})`,
    'GotoIf($["${F}" = "open"]?open)',
    'GotoIf($["${F}" = "closed"]?closed)',
    `Set(TODAY=\${STRFTIME(\${EPOCH},${tz},%Y-%m-%d)})`,
  ];
  const dates = [
    ...(c.useFrenchHolidays ? years.flatMap((y) => frenchHolidays(y)) : []),
    ...c.closures,
  ];
  for (const h of dates) apps.push(`GotoIf($["\${TODAY}" = "${h.date}"]?holiday)`);
  for (const s of c.slots) apps.push(`GotoIfTime(${s.start}-${slotEnd(s.end)},${DAYS[s.day]},*,*,${tz}?open)`);
  apps.push('n(closed),Return(closed)', 'n(open),Return(open)', 'n(holiday),Return(holiday)');
  dp.exten('s', apps);
}

function generateIvr(snap: PbxSnapshot, dp: Dialplan, m: SnapIvr) {
  dp.context(`astrapbx-ivr-${m.id}`, `SVI « ${esc(m.name)} »`);
  const sound = m.announcementSoundId ? snap.sounds.find((s) => s.id === m.announcementSoundId) : null;
  if (m.directDial) dp.include('astrapbx-local');
  dp.exten('s', [
    'Answer()',
    'Set(TRIES=0)',
    `Set(CDR(userfield)=\${CDR(userfield)}\\;ivr:${m.id})`,
    `n(loop),Background(${sound ? soundPath(sound.file) : 'silence/1'})`,
    `WaitExten(${m.timeoutSec})`,
  ]);
  for (const o of m.options.filter((x) => /^[0-9*#]$/.test(x.key))) {
    dp.exten(o.key, [`Set(CDR(userfield)=\${CDR(userfield)}\\;ivr:${m.id}:${o.key})`, destinationApp(snap, o.destination, dp, m.parentId)]);
  }
  const timeout = m.options.find((o) => o.key === 'timeout');
  const invalid = m.options.find((o) => o.key === 'invalid');
  dp.exten('t', ['Set(TRIES=$[${TRIES} + 1])', `GotoIf($[\${TRIES} <= ${m.repeats}]?s,loop)`, destinationApp(snap, timeout?.destination ?? { type: 'hangup' }, dp, m.parentId)]);
  dp.exten('i', ['Playback(option-is-invalid)', 'Set(TRIES=$[${TRIES} + 1])', `GotoIf($[\${TRIES} <= ${m.repeats}]?s,loop)`, destinationApp(snap, invalid?.destination ?? { type: 'hangup' }, dp, m.parentId)]);
}

export function queueName(q: { id: number; name: string }) {
  return `astrapbx-q${q.id}-${q.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
}

function generateQueue(snap: PbxSnapshot, dp: Dialplan, q: SnapQueue) {
  dp.context(`astrapbx-queue-${q.id}`, `File « ${esc(q.name)} »`);
  const moh = mohName(snap, q.mohClassId);
  dp.exten('s', [
    'Answer()',
    `Set(CDR(userfield)=\${CDR(userfield)}\\;queue:${q.id})`,
    ...(moh ? [`Set(CHANNEL(musicclass)=${moh})`] : []),
    `Set(__ASTRAPBX_QUEUE=${esc(q.name)})`,
    `Queue(${queueName(q)},tTkKxXb(astrapbx-sub-headers^s^1),,,${q.maxWaitSec || ''})`,
    `NoOp(Sortie de file : \${QUEUESTATUS})`,
    destinationApp(snap, q.overflow, dp),
    'Hangup()',
  ]);
}

function generateRingGroup(snap: PbxSnapshot, dp: Dialplan, g: SnapRingGroup) {
  dp.context(`astrapbx-rg-${g.id}`, `Groupe d'appel « ${esc(g.name)} » (${g.mode})`);
  const legs = g.members.map((m) => {
    if (m.extensionId) { const e = snap.extensions.find((x) => x.id === m.extensionId); return e ? `PJSIP/${e.number}` : null; }
    if (m.external) return `Local/${esc(m.external)}@astrapbx-rg-external${g.confirmExternal ? '' : '-noconfirm'}`;
    return null;
  }).filter(Boolean) as string[];
  const rbt = g.rbtSoundId ? `m(${rbtClass(g.rbtSoundId)})` : '';
  const opts = `tTkK${rbt}`;
  const apps: string[] = [`Set(CDR(userfield)=\${CDR(userfield)}\\;rg:${g.id})`];
  if (legs.length === 0) apps.push('NoOp(Groupe vide)');
  else if (g.mode === 'simultaneous') apps.push(`Dial(${legs.join('&')},${g.totalRingSec},${opts})`);
  else if (g.mode === 'cascade') {
    for (const l of legs) apps.push(`Dial(${l},${g.memberRingSec},${opts})`, 'GotoIf($["${DIALSTATUS}" = "ANSWER"]?done)');
  } else {
    // Séquence circulaire : départ mémorisé dans AstDB, tour complet limité par la durée totale
    apps.push(`Set(LEGS=${legs.join('^')})`, `Set(N=${legs.length})`, `Set(START=\${DB(ASTRAPBX/rg/${g.id}/next)})`,
      'Set(START=${IF($["${START}" = ""]?0:${START})})', 'Set(I=0)',
      `Set(DEADLINE=$[\${EPOCH} + ${g.totalRingSec}])`,
      'While($[${I} < ${N} & ${EPOCH} < ${DEADLINE}])',
      'Set(IDX=$[(${START} + ${I}) % ${N}])',
      `Set(DB(ASTRAPBX/rg/${g.id}/next)=$[(\${IDX} + 1) % \${N}])`,
      `Dial(\${CUT(LEGS,^,$[\${IDX} + 1])},${g.memberRingSec},${opts})`,
      'ExecIf($["${DIALSTATUS}" = "ANSWER"]?ExitWhile())',
      'Set(I=$[${I} + 1])',
      'EndWhile()');
  }
  apps.push('GotoIf($["${DIALSTATUS}" = "ANSWER"]?done)', destinationApp(snap, g.noAnswer, dp), 'n(done),Hangup()');
  dp.exten('s', apps);
}

function orderedTrunksForEmergency(snap: PbxSnapshot): string[] {
  const enabled = snap.trunks.filter((t) => t.enabled);
  const em = snap.outboundRoutes.filter((r) => r.emergency).sort((a, b) => a.priority - b.priority).flatMap((r) => r.trunkIds);
  const ordered = [...new Set([...em, ...enabled.map((t) => t.id)])];
  return ordered.map((id) => snap.trunks.find((t) => t.id === id && t.enabled)?.endpoint).filter(Boolean) as string[];
}

function trunkChain(snap: PbxSnapshot, ids: number[]): string[] {
  const out: string[] = [];
  const add = (id: number | null, depth = 0) => {
    if (!id || depth > 3) return;
    const t = snap.trunks.find((x) => x.id === id);
    if (!t || !t.enabled) return;
    if (!out.includes(t.endpoint)) out.push(t.endpoint);
    add(t.backupTrunkId, depth + 1); // EF-24 : trunk de secours juste après le principal
  };
  ids.forEach((id) => add(id));
  return out;
}

function generateOutbound(snap: PbxSnapshot, dp: Dialplan) {
  const routes = [...snap.outboundRoutes].filter((r) => !r.emergency).sort((a, b) => a.priority - b.priority || a.id - b.id);
  for (const r of routes) {
    dp.context(`astrapbx-route-${r.id}`, `Route sortante « ${esc(r.name)} » (classe ${r.callClass}, priorité ${r.priority})`);
    const chain = trunkChain(snap, r.trunkIds);
    for (const p of r.patterns) {
      const num = `${p.prepend}\${EXTEN${p.strip ? `:${p.strip}` : ''}}`;
      const pin = callClassRank[r.callClass] > 0 ? ['ExecIf($["${ASTRAPBX_PIN}" != ""]?Authenticate(${ASTRAPBX_PIN}))'] : [];
      dp.exten(p.match.startsWith('_') ? p.match : p.match, [...pin, `Gosub(astrapbx-sub-out,s,1(${num},${chain.join('&')},${r.id},0))`, 'Hangup()']);
    }
  }
  for (const cls of Object.keys(callClassRank)) {
    if (cls === 'internal') continue;
    dp.context(`astrapbx-out-${cls}`, `Routes autorisées pour la classe ${cls}`);
    for (const r of routes.filter((x) => callClassRank[x.callClass] <= callClassRank[cls])) dp.include(`astrapbx-route-${r.id}`);
  }
  dp.context('astrapbx-out-forward', 'Renvois et destinations externes (routage complet)');
  for (const r of routes) dp.include(`astrapbx-route-${r.id}`);

  // Sous-programme sortant : CLI, masquage, format de numéro, trunks dans l'ordre, limite d'appels, bascule sur 5xx
  dp.context('astrapbx-sub-out', 'ARG1=numéro, ARG2=endpoints trunks (&), ARG3=route, ARG4=urgence');
  dp.exten('s', [
    'Set(NUM=${ARG1})',
    'Set(TRUNKS=${ARG2})',
    'ExecIf($["${ASTRAPBX_CLI}" != ""]?Set(CALLERID(num)=${ASTRAPBX_CLI}))',
    'ExecIf($["${ASTRAPBX_CLIR}" = "1" & "${ARG4}" != "1"]?Set(CALLERID(pres)=prohib))',
    'ExecIf($["${DB(ASTRAPBX/ext/${ASTRAPBX_EXT}/rec)}" = "always"]?MixMonitor(${UNIQUEID}.wav,b))',
    'Set(CDR(userfield)=${CDR(userfield)}\\;outroute:${ARG3})',
    'While($["${TRUNKS}" != ""])',
    'Set(T=${SHIFT(TRUNKS,&)})',
    'Gosub(astrapbx-trunk-info,${T},1)',
    'Set(LIMIT=${CUT(GOSUB_RETVAL,|,1)})',
    'Set(FMT=${CUT(GOSUB_RETVAL,|,2)})',
    'ExecIf($[${GROUP_COUNT(${T}@trunks)} >= ${LIMIT}]?ContinueWhile())',
    'Set(GROUP(trunks)=${T})',
    'Set(DN=${NUM})',
    'ExecIf($["${FMT}" = "e164" & "${NUM:0:1}" = "0" & "${NUM:1:1}" != "0"]?Set(DN=+33${NUM:1}))',
    'ExecIf($["${FMT}" = "e164" & "${NUM:0:2}" = "00"]?Set(DN=+${NUM:2}))',
    'Dial(PJSIP/${DN}@${T},,tTkKxX)',
    'GotoIf($["${DIALSTATUS}" = "ANSWER" | "${DIALSTATUS}" = "BUSY" | "${DIALSTATUS}" = "NOANSWER" | "${DIALSTATUS}" = "CANCEL"]?done)',
    'NoOp(Trunk ${T} en échec (${DIALSTATUS} / ${HANGUPCAUSE}), essai du suivant)',
    'EndWhile()',
    'Playback(all-circuits-busy-now)',
    'n(done),Return()',
  ]);
  dp.context('astrapbx-trunk-info', 'Limite d\'appels simultanés et format de numéro par trunk');
  for (const t of snap.trunks) dp.exten(t.endpoint, [`Return(${t.maxCalls}|${t.numberFormat})`]);
  dp.exten('_[a-zA-Z0-9].', ['Return(9999|national)']);
}
