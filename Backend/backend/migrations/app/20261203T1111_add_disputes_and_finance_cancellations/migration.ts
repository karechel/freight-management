#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/3c262799e0cd8edd47c98e63d65546855cb1404513705cb126035b637110f0b6/contract';
import endContract from '../../snapshots/3c262799e0cd8edd47c98e63d65546855cb1404513705cb126035b637110f0b6/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d184b94013fff1ee795b06e515fa3ea5e57737131e01e97112b1f792cb7ad82f/contract';
import startContract from '../../snapshots/d184b94013fff1ee795b06e515fa3ea5e57737131e01e97112b1f792cb7ad82f/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'Dispute',
        columns: [
          col('category', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('expenseId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('invoiceId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('openedAt', 'timestamptz(3)', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('openedById', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('partyId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('reason', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('resolution', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('resolvedAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('resolvedById', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('shipmentId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('open'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'Dispute_category_check_b14f8161',
            "\"category\" IN ('billing', 'cargo_claim', 'customs_query', 'service', 'other')",
          ),
          checkExpression('Dispute_status_check_f6551863', "\"status\" IN ('open', 'resolved')"),
          checkExpression(
            'dispute_open_unresolved_7967961f',
            'status <> \'open\' OR ("resolvedAt" IS NULL AND resolution IS NULL)',
          ),
          checkExpression('dispute_reason_required_cf4bb0de', 'length(btrim(reason)) > 0'),
          checkExpression(
            'dispute_resolved_fields_11e667d3',
            'status <> \'resolved\' OR ("resolvedAt" IS NOT NULL AND resolution IS NOT NULL)',
          ),
          checkExpression(
            'dispute_single_subject_0ea3a7ee',
            'num_nonnulls("invoiceId", "shipmentId", "expenseId") = 1',
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Invoice',
        column: col('cancellationReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Invoice',
        column: col('cancelledAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Payment',
        column: col('cancellationReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'Payment',
        column: col('cancelledAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.dropNotNull({ schema: 'public', table: 'Invoice', column: 'number' }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Invoice',
        constraint: 'invoice_cancelled_fields_cd0f026f',
        expression:
          'status <> \'cancelled\' OR ("cancelledAt" IS NOT NULL AND "cancellationReason" IS NOT NULL)',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Invoice',
        constraint: 'invoice_issued_has_number_f39475b8',
        expression: "status <> 'issued' OR number IS NOT NULL",
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Payment',
        constraint: 'payment_cancelled_fields_cd0f026f',
        expression:
          'status <> \'cancelled\' OR ("cancelledAt" IS NOT NULL AND "cancellationReason" IS NOT NULL)',
      }),
      this.createIndex({
        schema: 'public',
        table: 'Dispute',
        index: 'Dispute_expenseId_idx_69d413fa',
        columns: ['expenseId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Dispute',
        index: 'Dispute_invoiceId_idx_d5c4f70e',
        columns: ['invoiceId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Dispute',
        index: 'Dispute_openedById_idx_40bfe2c9',
        columns: ['openedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Dispute',
        index: 'Dispute_partyId_idx_e302b09d',
        columns: ['partyId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Dispute',
        index: 'Dispute_partyId_status_idx_c5b9e51f',
        columns: ['partyId', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Dispute',
        index: 'Dispute_resolvedById_idx_fc75edc7',
        columns: ['resolvedById'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Dispute',
        index: 'Dispute_shipmentId_idx_e3606ec1',
        columns: ['shipmentId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Dispute',
        foreignKey: {
          name: 'Dispute_partyId_fkey',
          columns: ['partyId'],
          references: { schema: 'public', table: 'Party', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Dispute',
        foreignKey: {
          name: 'Dispute_invoiceId_fkey',
          columns: ['invoiceId'],
          references: { schema: 'public', table: 'Invoice', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Dispute',
        foreignKey: {
          name: 'Dispute_shipmentId_fkey',
          columns: ['shipmentId'],
          references: { schema: 'public', table: 'Shipment', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Dispute',
        foreignKey: {
          name: 'Dispute_expenseId_fkey',
          columns: ['expenseId'],
          references: { schema: 'public', table: 'Expense', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Dispute',
        foreignKey: {
          name: 'Dispute_openedById_fkey',
          columns: ['openedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Dispute',
        foreignKey: {
          name: 'Dispute_resolvedById_fkey',
          columns: ['resolvedById'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
