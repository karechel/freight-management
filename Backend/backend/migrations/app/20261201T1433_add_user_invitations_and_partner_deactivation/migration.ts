#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/9e7525994cc714cbd7e14206800c9edfb1fa22728f0ca2b813dd94de450da3db/contract';
import startContract from '../../snapshots/9e7525994cc714cbd7e14206800c9edfb1fa22728f0ca2b813dd94de450da3db/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d184b94013fff1ee795b06e515fa3ea5e57737131e01e97112b1f792cb7ad82f/contract';
import endContract from '../../snapshots/d184b94013fff1ee795b06e515fa3ea5e57737131e01e97112b1f792cb7ad82f/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'UserInvitation',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('createdById', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('expiresAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('purpose', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('revokedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('tokenHash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('usedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'UserInvitation_purpose_check_fc4ff10c',
            "\"purpose\" IN ('setup', 'reset')",
          ),
          checkExpression(
            'user_invitation_expires_after_creation_ba6ba4ee',
            '"expiresAt" > "createdAt"',
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Party',
        column: col('deactivatedAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'UserInvitation',
        constraint: 'UserInvitation_tokenHash_key',
        columns: ['tokenHash'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserInvitation',
        index: 'UserInvitation_createdById_idx_8bf640ed',
        columns: ['createdById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'UserInvitation',
        index: 'UserInvitation_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserInvitation',
        foreignKey: {
          name: 'UserInvitation_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserInvitation',
        foreignKey: {
          name: 'UserInvitation_createdById_fkey',
          columns: ['createdById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
