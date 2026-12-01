/** Explicit capabilities; extending this set is a policy review, not discovery. */
export const PERMISSIONS = [
  'config:read', 'config:write', 'auth:login', 'auth:status', 'auth:cancel',
  'session:read',
  'devices:read',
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

// All reviewed capabilities are granted equally to CLI and MCP by default.
// Unknown or missing permissions fail closed even if a custom policy allows them.
export const defaultPolicy: AuthorizationPolicy = {
  allows: (permission) => knownPermissions.has(permission),
};

export function isKnownPermission(permission: Permission): boolean {
  return knownPermissions.has(permission);
}
