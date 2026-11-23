import { describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLE_PERMISSIONS, rolesWith } from '../../src/domain/permissions/catalog.js';
import { can, scopeFilter, type RoleAssignment } from '../../src/domain/permissions/can.js';

const USER = '0190aaaa-0000-7000-8000-000000000001';
const OTHER = '0190aaaa-0000-7000-8000-000000000002';
const TOURNAMENT_A = '0190bbbb-0000-7000-8000-00000000000a';
const TOURNAMENT_B = '0190bbbb-0000-7000-8000-00000000000b';

const federation = (roleCode: string): RoleAssignment => ({ roleCode, scopeType: 'FEDERATION', scopeId: null });
const inTournament = (roleCode: string, scopeId: string): RoleAssignment => ({
  roleCode,
  scopeType: 'TOURNAMENT',
  scopeId,
});

describe('catálogo de permisos (RF-ROL-02, RF-ROL-04)', () => {
  it('solo contiene permisos conocidos', () => {
    for (const permissions of Object.values(ROLE_PERMISSIONS)) {
      for (const permission of permissions) expect(PERMISSIONS).toContain(permission);
    }
  });

  it('SUPER_ADMIN tiene todos los permisos', () => {
    expect([...ROLE_PERMISSIONS['SUPER_ADMIN']!].sort()).toEqual([...PERMISSIONS].sort());
  });

  it('el rol de jugador no tiene permisos administrativos', () => {
    expect(ROLE_PERMISSIONS['PLAYER']).toEqual([]);
  });

  describe('rolesWith', () => {
    it('devuelve los roles que incluyen el permiso', () => {
      expect(rolesWith('rating:update').sort()).toEqual(['RATING_OFFICER', 'SUPER_ADMIN']);
      expect(rolesWith('payment:confirm').sort()).toEqual([
        'FEDERATION_ADMIN',
        'MUNICIPAL_ADMIN',
        'STATE_ADMIN',
        'SUPER_ADMIN',
        'TREASURER',
      ]);
    });

    it('el catálogo de categorías solo lo administran la federación y el administrador general', () => {
      expect(rolesWith('catalog:manage').sort()).toEqual(['FEDERATION_ADMIN', 'SUPER_ADMIN']);
    });

    it('[RF25] audit:read solo lo tienen SUPER_ADMIN y FEDERATION_ADMIN', () => {
      expect(rolesWith('audit:read').sort()).toEqual(['FEDERATION_ADMIN', 'SUPER_ADMIN']);
    });

    it('[RF27] report:read lo tienen la administración y el organizador, no el tesorero', () => {
      expect(rolesWith('report:read').sort()).toEqual([
        'FEDERATION_ADMIN',
        'MUNICIPAL_ADMIN',
        'ORGANIZER',
        'STATE_ADMIN',
        'SUPER_ADMIN',
      ]);
      expect(rolesWith('report:read')).not.toContain('TREASURER');
    });

    it('[RF29] report:balance suma al tesorero a los roles de report:read', () => {
      expect(rolesWith('report:balance').sort()).toEqual([
        'FEDERATION_ADMIN',
        'MUNICIPAL_ADMIN',
        'ORGANIZER',
        'STATE_ADMIN',
        'SUPER_ADMIN',
        'TREASURER',
      ]);
    });

    it('[RF27] los árbitros, el oficial de rating y el jugador no ven reportes', () => {
      for (const role of ['ARBITER', 'CHIEF_ARBITER', 'RATING_OFFICER', 'PLAYER']) {
        expect(ROLE_PERMISSIONS[role]).not.toContain('report:read');
        expect(ROLE_PERMISSIONS[role]).not.toContain('report:balance');
      }
    });

    it('ningún rol aparece sin el permiso y el jugador nunca aparece', () => {
      for (const permission of PERMISSIONS) {
        const roles = rolesWith(permission);
        expect(roles).toContain('SUPER_ADMIN');
        expect(roles).not.toContain('PLAYER');
        for (const role of roles) expect(ROLE_PERMISSIONS[role]).toContain(permission);
      }
    });
  });
});

describe('can (RN-08)', () => {
  it('niega a quien no tiene roles', () => {
    expect(can([], 'tournament:create', { userId: USER })).toBe(false);
  });

  it('niega si el rol no incluye el permiso', () => {
    expect(can([federation('ARBITER')], 'tournament:create', { userId: USER })).toBe(false);
    expect(can([federation('PLAYER')], 'game:manage', { userId: USER })).toBe(false);
  });

  it('concede una operación sin recurso con cualquier ámbito', () => {
    const stateAdmin: RoleAssignment = { roleCode: 'STATE_ADMIN', scopeType: 'STATE', scopeId: TOURNAMENT_A };
    expect(can([stateAdmin], 'tournament:create', { userId: USER })).toBe(true);
  });

  it('concede sobre un recurso con rol de federación', () => {
    expect(can([federation('FEDERATION_ADMIN')], 'tournament:update', { userId: USER, tournamentId: TOURNAMENT_A })).toBe(
      true,
    );
  });

  it('concede con ámbito del mismo torneo y niega en otro torneo', () => {
    const organizer = inTournament('ORGANIZER', TOURNAMENT_A);
    expect(can([organizer], 'tournament:update', { userId: USER, tournamentId: TOURNAMENT_A })).toBe(true);
    expect(can([organizer], 'tournament:update', { userId: USER, tournamentId: TOURNAMENT_B })).toBe(false);
  });

  it('el creador conserva el control de su recurso mientras tenga un rol con el permiso', () => {
    const stateAdmin: RoleAssignment = { roleCode: 'STATE_ADMIN', scopeType: 'STATE', scopeId: TOURNAMENT_A };
    expect(can([stateAdmin], 'tournament:update', { userId: USER, ownerId: USER })).toBe(true);
    expect(can([stateAdmin], 'tournament:update', { userId: USER, ownerId: OTHER })).toBe(false);
  });

  it('un recurso sin creador (ownerId nulo) solo se concede por ámbito', () => {
    const organizer = inTournament('ORGANIZER', TOURNAMENT_A);
    expect(can([organizer], 'tournament:update', { userId: USER, ownerId: null })).toBe(false);
    expect(can([federation('FEDERATION_ADMIN')], 'tournament:update', { userId: USER, ownerId: null })).toBe(true);
    expect(
      can([organizer], 'tournament:update', { userId: USER, tournamentId: TOURNAMENT_A, ownerId: null }),
    ).toBe(true);
  });

  it('un rol de ámbito de torneo no alcanza un recurso sin torneo', () => {
    expect(can([inTournament('ORGANIZER', TOURNAMENT_A)], 'game:manage', { userId: USER, ownerId: OTHER })).toBe(false);
  });

  it('ser el creador no basta sin un rol con el permiso', () => {
    expect(can([federation('PLAYER')], 'tournament:update', { userId: USER, ownerId: USER })).toBe(false);
  });

  it('RN-11: solo administración y tesorería confirman pagos; el organizador y el árbitro no', () => {
    const ctx = { userId: USER, tournamentId: TOURNAMENT_A };
    expect(can([federation('TREASURER')], 'payment:confirm', ctx)).toBe(true);
    expect(can([federation('FEDERATION_ADMIN')], 'payment:confirm', ctx)).toBe(true);
    expect(can([federation('ORGANIZER')], 'payment:confirm', ctx)).toBe(false);
    expect(can([federation('CHIEF_ARBITER')], 'payment:confirm', ctx)).toBe(false);
    expect(can([federation('PLAYER')], 'payment:confirm', ctx)).toBe(false);
  });

  it('RF15: inscribir lo hacen organización, administración y árbitro en jefe; el tesorero no', () => {
    const ctx = { userId: USER, tournamentId: TOURNAMENT_A };
    expect(can([federation('ORGANIZER')], 'registration:manage', ctx)).toBe(true);
    expect(can([federation('CHIEF_ARBITER')], 'registration:manage', ctx)).toBe(true);
    expect(can([federation('TREASURER')], 'registration:manage', ctx)).toBe(false);
    expect(can([federation('ARBITER')], 'registration:manage', ctx)).toBe(false);
  });

  it('el ámbito de torneo limita la inscripción a ese torneo', () => {
    const organizer = inTournament('ORGANIZER', TOURNAMENT_A);
    expect(can([organizer], 'registration:manage', { userId: USER, tournamentId: TOURNAMENT_A })).toBe(true);
    expect(can([organizer], 'registration:manage', { userId: USER, tournamentId: TOURNAMENT_B })).toBe(false);
  });

  it('solo RATING_OFFICER y SUPER_ADMIN actualizan el rating', () => {
    expect(can([federation('RATING_OFFICER')], 'rating:update', { userId: USER })).toBe(true);
    expect(can([federation('FEDERATION_ADMIN')], 'rating:update', { userId: USER })).toBe(false);
  });

  it('[RF27] los reportes respetan el ámbito: el tesorero ve el balance de su torneo y no el de otro, ni la analítica', () => {
    const treasurer = [inTournament('TREASURER', TOURNAMENT_A)];
    expect(can(treasurer, 'report:balance', { userId: USER, tournamentId: TOURNAMENT_A })).toBe(true);
    expect(can(treasurer, 'report:balance', { userId: USER, tournamentId: TOURNAMENT_B })).toBe(false);
    expect(can(treasurer, 'report:read', { userId: USER })).toBe(false);
    expect(can([federation('FEDERATION_ADMIN')], 'report:read', { userId: USER, tournamentId: TOURNAMENT_B })).toBe(true);
    expect(can([federation('ORGANIZER')], 'report:read', { userId: USER, ownerId: USER, tournamentId: TOURNAMENT_B })).toBe(true);
  });

  it('[RF25] audit:read con ámbito de torneo no alcanza un recurso federativo', () => {
    expect(can([inTournament('FEDERATION_ADMIN', TOURNAMENT_A)], 'audit:read', { userId: USER, ownerId: null })).toBe(false);
    expect(can([federation('FEDERATION_ADMIN')], 'audit:read', { userId: USER, ownerId: null })).toBe(true);
    expect(can([federation('ORGANIZER')], 'audit:read', { userId: USER, ownerId: null })).toBe(false);
  });
});

describe('scopeFilter (RF-RES-08, RF25)', () => {
  it('devuelve vacío sin el permiso en ningún ámbito', () => {
    expect(scopeFilter([], 'game:manage', USER)).toEqual({ all: false, tournamentIds: [], ownerId: null });
    expect(scopeFilter([federation('PLAYER')], 'game:manage', USER)).toEqual({
      all: false,
      tournamentIds: [],
      ownerId: null,
    });
    expect(scopeFilter([federation('FEDERATION_ADMIN')], 'rating:update', USER)).toEqual({
      all: false,
      tournamentIds: [],
      ownerId: null,
    });
  });

  it('devuelve todo con el permiso en ámbito federativo, aunque tenga también roles de torneo', () => {
    expect(scopeFilter([federation('FEDERATION_ADMIN')], 'game:manage', USER)).toEqual({ all: true });
    expect(scopeFilter([inTournament('ARBITER', TOURNAMENT_A), federation('SUPER_ADMIN')], 'game:manage', USER)).toEqual({
      all: true,
    });
  });

  it('devuelve los torneos de sus roles de torneo, sin repetir, y al propietario', () => {
    const assignments = [
      inTournament('ARBITER', TOURNAMENT_A),
      inTournament('CHIEF_ARBITER', TOURNAMENT_A),
      inTournament('ARBITER', TOURNAMENT_B),
    ];

    const filter = scopeFilter(assignments, 'game:manage', USER);

    expect(filter).toEqual({ all: false, tournamentIds: [TOURNAMENT_A, TOURNAMENT_B], ownerId: USER });
  });

  it('ignora los roles de torneo que no tienen el permiso', () => {
    const assignments = [inTournament('TREASURER', TOURNAMENT_A), inTournament('ARBITER', TOURNAMENT_B)];

    expect(scopeFilter(assignments, 'game:manage', USER)).toEqual({
      all: false,
      tournamentIds: [TOURNAMENT_B],
      ownerId: USER,
    });
  });

  it('un rol estatal con el permiso conserva solo lo que el usuario creó', () => {
    const stateAdmin: RoleAssignment = { roleCode: 'STATE_ADMIN', scopeType: 'STATE', scopeId: TOURNAMENT_A };

    expect(scopeFilter([stateAdmin], 'game:manage', USER)).toEqual({ all: false, tournamentIds: [], ownerId: USER });
  });

  it('un rol de torneo sin identificador de ámbito no suma torneos', () => {
    const broken: RoleAssignment = { roleCode: 'ARBITER', scopeType: 'TOURNAMENT', scopeId: null };

    expect(scopeFilter([broken], 'game:manage', USER)).toEqual({ all: false, tournamentIds: [], ownerId: USER });
  });
});
