import {
  IndexTypeBuilder,
  IndexTypeRegistration,
} from '@prisma/orm-family-sql/contract/index-types';

declare const postgres: {
  readonly kind: 'extension';
  readonly id: 'fixture';
  readonly familyId: 'sql';
  readonly targetId: 'postgres';
  readonly version: '0.0.1';
  readonly indexTypes: IndexTypeBuilder<
    Record<never, never> &
      Record<
        'fixture_am',
        {
          readonly options: {
            readonly key_column: string;
          };
        }
      >
  >;
};

declare const mysql: {
  readonly kind: 'extension';
  readonly id: 'fixture';
  readonly familyId: 'sql';
  readonly targetId: 'mysql';
  readonly version: '0.0.1';
  readonly indexTypes: IndexTypeBuilder<
    Record<never, never> &
      Record<
        'fixture_am',
        {
          readonly options: {
            readonly key_column: string;
          };
        }
      >
  >;
};

declare const mariadb: {
  readonly kind: 'extension';
  readonly id: 'fixture';
  readonly familyId: 'sql';
  readonly targetId: 'mariadb';
  readonly version: '0.0.1';
  readonly indexTypes: IndexTypeBuilder<
    Record<never, never> &
      Record<
        'fixture_am',
        {
          readonly options: {
            readonly key_column: string;
          };
        }
      >
  >;
};

declare const sqlite: {
  readonly kind: 'extension';
  readonly id: 'fixture';
  readonly familyId: 'sql';
  readonly targetId: 'sqlite';
  readonly version: '0.0.1';
  readonly indexTypes: IndexTypeBuilder<
    Record<never, never> &
      Record<
        'fixture_am',
        {
          readonly options: {
            readonly key_column: string;
          };
        }
      >
  >;
};
declare const postgresRegistration: {
  readonly kind: 'extension';
  readonly id: 'fixtureRegistration';
  readonly familyId: 'sql';
  readonly targetId: 'postgres';
  readonly version: '0.0.1';
  readonly indexTypes: IndexTypeRegistration<{
    readonly fixture_registered_am: {
      readonly options: {
        readonly key_column: string;
      };
    };
  }>;
};

export { mariadb, mysql, postgres, postgresRegistration, sqlite };
