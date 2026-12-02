/** Explicit capabilities; extending this set is a policy review, not discovery. */
export const PERMISSIONS = [
  'config:read', 'config:write', 'auth:login', 'auth:status', 'auth:cancel',
  'session:read',
  'devices:read',
  'devices:network-read',
  'devices:write',
  'devices:delete',
  'devices:command',
  'account:read',
  'history:read',
  'media:read',
  'media:write',
  'lists:read',
  'lists:write',
  'lists:delete',
  'notifications:read',
  'notifications:write',
  'notifications:delete',
  'routines:read',
  'routines:execute',
  'communications:read',
  'communications:write',
  'communications:delete',
  'smart-home:read',
  'smart-home:write',
  'smart-home:delete',
  'smart-home:delete-all',
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type Transport = 'cli' | 'mcp';

export interface AuthorizationContext {
  /** Adapter identity only; does not prove the identity of a local principal. */
  readonly transport: Transport;
}

export interface AuthorizationPolicy {
  allows(
    permission: Permission,
    context: AuthorizationContext,
    input: Readonly<Record<string, unknown>>,
  ): boolean;
}

const knownPermissions: ReadonlySet<Permission> = new Set(PERMISSIONS);

const defaultPermissions: readonly Permission[] = ['config:read', 'auth:status'];
function grant(permissions: readonly Permission[]): AuthorizationPolicy {
  const allowed = new Set(permissions);
  return { allows: permission => knownPermissions.has(permission) && allowed.has(permission) };
}

/** Discovery is stable; invocation is denied unless explicitly granted by the local operator. */
export const defaultPolicy: AuthorizationPolicy = grant(defaultPermissions);

/**
 * Launch-time only. No wildcard, transport identity or permission supplied by a tool input.
 * Configuration mode cannot execute credential commands or Alexa operations.
 * Malformed/unknown/mixed configuration grants deny everything.
 */
export function createLaunchPolicy(value: unknown): AuthorizationPolicy {
  if (value === undefined || value === '') return defaultPolicy;
  if (typeof value !== 'string' || value.length > 2048) return grant([]);
  const names = value.split(',');
  if (names.some(name => !knownPermissions.has(name as Permission)) || new Set(names).size !== names.length) return grant([]);
  const permissions = names as Permission[];
  if (permissions.includes('config:write')) {
    return permissions.length === 1 ? grant(['config:read', 'config:write']) : grant([]);
  }
  return grant([...defaultPermissions, ...permissions]);
}

export function isKnownPermission(permission: Permission): boolean {
  return knownPermissions.has(permission);
}
