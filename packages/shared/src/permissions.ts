/** Modules et permissions unitaires (CDC §2). */
export const modules = [
  'dashboard', 'live', 'extensions', 'devices', 'trunks', 'routes', 'calendars', 'ivr', 'queues',
  'ring_groups', 'voicemail', 'sounds', 'moh', 'feature_codes', 'cdr', 'recordings', 'config',
  'system', 'users', 'audit', 'backups',
] as const;
export type Module = (typeof modules)[number];
export const actions = ['read', 'create', 'update', 'delete'] as const;
export type Action = (typeof actions)[number];
export type Permissions = Partial<Record<Module, Action[]>> & { live_spy?: boolean; scoped?: boolean };

const all: Action[] = ['read', 'create', 'update', 'delete'];
const every = (list: readonly Module[], acts: Action[]) => Object.fromEntries(list.map((m) => [m, acts])) as Permissions;

export const builtinRoles: { key: string; name: string; permissions: Permissions }[] = [
  { key: 'superadmin', name: 'Super-administrateur', permissions: { ...every(modules, all), live_spy: true } },
  {
    key: 'admin_telephonie', name: 'Administrateur téléphonie',
    permissions: {
      ...every(modules.filter((m) => !['users', 'backups', 'system'].includes(m)), all),
      system: ['read'], users: [], backups: ['read'], audit: ['read'], live_spy: true,
    },
  },
  {
    key: 'superviseur', name: 'Superviseur',
    permissions: { dashboard: ['read'], live: ['read', 'update'], queues: ['read', 'update'], extensions: ['read'], cdr: ['read'], recordings: ['read'], live_spy: true, scoped: true },
  },
  { key: 'utilisateur', name: 'Utilisateur final (portail)', permissions: {} },
];

export function can(perms: Permissions | undefined, module: Module, action: Action): boolean {
  return !!perms?.[module]?.includes(action);
}
