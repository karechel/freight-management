import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.decorators.js';
import type { Page } from '../common/pagination.dto.js';
import { validationFailed } from '../common/validation-exception.js';
import { db } from '../prisma/db.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { SHIPMENTS_VIEW } from '../shipments/shipments.service.js';
import {
  DISPUTES_INVOICE_OPEN,
  DISPUTES_SHIPMENT_OPEN,
  INVOICES_VIEW,
} from './finance-permissions.js';
import { DISPUTE_CATEGORY_LABELS } from './finance-rules.js';
import type {
  ListDisputesQueryDto,
  OpenDisputeDto,
  ResolveDisputeDto,
} from './disputes.dto.js';

type DisputeRow = NonNullable<
  Awaited<ReturnType<typeof db.orm.public.Dispute.first>>
>;

/**
 * Disputes on invoices and shipments (Phase 4B, repository owner, 2026-12-03). Finance opens
 * invoice disputes, operations opens shipment disputes, and finance, management and administrators
 * resolve them. Anyone who can view the invoice or shipment sees its disputes. While a dispute is
 * open, the party it is with cannot be archived (PartiesService.setArchived).
 */
@Injectable()
export class DisputesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListDisputesQueryDto, user: Principal) {
    const visible = this.visibleSubjects(user);
    if (!visible.invoice && !visible.shipment) {
      throw new ForbiddenException(
        'You do not have permission to view disputes.',
      );
    }
    const { client } = this.prisma;
    // Raw parameters cannot be null: an empty string or 0 means "no filter".
    const status = query.status ?? '';
    const subject = query.subject ?? '';
    const partyId = query.partyId ?? 0;
    const invoiceId = query.invoiceId ?? 0;
    const shipment = query.shipment ?? '';
    const canInvoice = visible.invoice ? 'yes' : '';
    const canShipment = visible.shipment ? 'yes' : '';
    const plan = client.raw.sql`
      WITH matching AS (
        SELECT d.id, d.status, d."openedAt"
        FROM "Dispute" d
        LEFT JOIN "Shipment" s ON s.id = d."shipmentId"
        WHERE ((d."invoiceId" IS NOT NULL AND ${canInvoice}::text <> '')
               OR (d."shipmentId" IS NOT NULL AND ${canShipment}::text <> ''))
          AND (${status}::text = '' OR d.status = ${status}::text)
          AND (${subject}::text = ''
               OR (${subject}::text = 'invoice' AND d."invoiceId" IS NOT NULL)
               OR (${subject}::text = 'shipment' AND d."shipmentId" IS NOT NULL))
          AND (${partyId}::int = 0 OR d."partyId" = ${partyId}::int)
          AND (${invoiceId}::int = 0 OR d."invoiceId" = ${invoiceId}::int)
          AND (${shipment}::text = '' OR s.reference = ${shipment}::text)
      )
      SELECT
        (SELECT COUNT(*)::int FROM matching) AS "total",
        COALESCE((
          SELECT json_agg(page.id)::text FROM (
            SELECT id FROM matching
            -- Open disputes first, oldest first: they have waited longest.
            ORDER BY (status = 'open') DESC,
                     CASE WHEN status = 'open' THEN "openedAt" END ASC,
                     "openedAt" DESC, id DESC
            LIMIT ${query.limit}::int OFFSET ${query.offset}::int
          ) page
        ), '[]') AS "ids"
    `
      .returnsRow({ total: 'pg/int4@1', ids: 'pg/text@1' })
      .build();
    const [{ total, ids: idsJson }] = await client.runtime().query(plan);
    const items = await this.views(JSON.parse(idsJson) as number[]);
    return { items, total } satisfies Page<unknown>;
  }

  async getOne(id: number, user: Principal) {
    const dispute = await this.prisma.client.orm.public.Dispute.first({ id });
    if (!dispute || !this.canView(dispute, user)) {
      throw new NotFoundException('Record not found.');
    }
    const [view] = await this.views([id]);
    return view;
  }

  /** The disputes on one invoice or shipment, oldest first (for its detail view). */
  async forSubject(subject: { invoiceId: number } | { shipmentId: number }) {
    const rows = await this.prisma.client.orm.public.Dispute.where(subject)
      .orderBy((d) => d.id.asc())
      .all();
    return this.views(rows.map((d) => d.id));
  }

  async open(dto: OpenDisputeDto, user: Principal) {
    const onInvoice = dto.invoiceId !== undefined;
    const onShipment = Boolean(dto.shipmentReference);
    if (onInvoice === onShipment) {
      throw validationFailed([
        {
          field: onInvoice ? 'shipmentReference' : 'invoiceId',
          messages: ['Choose either an invoice or a shipment.'],
        },
      ]);
    }
    const permission = onInvoice
      ? DISPUTES_INVOICE_OPEN
      : DISPUTES_SHIPMENT_OPEN;
    if (!user.permissions.includes(permission)) {
      throw new ForbiddenException(
        onInvoice
          ? 'Only finance and administrators can open disputes on invoices.'
          : 'Only operations and administrators can open disputes on shipments.',
      );
    }

    const id = await this.prisma.client.transaction(async (tx) => {
      const subject = onInvoice
        ? await this.invoiceSubject(tx, dto)
        : await this.shipmentSubject(tx, dto);
      await this.requireOpenParty(tx, subject.partyId);
      const now = new Date();
      const dispute = await tx.orm.public.Dispute.create({
        partyId: subject.partyId,
        invoiceId: subject.invoiceId,
        shipmentId: subject.shipmentId,
        expenseId: null,
        category: subject.category,
        reason: dto.reason,
        status: 'open',
        openedById: user.id,
        openedAt: now,
        resolvedAt: null,
        resolvedById: null,
        resolution: null,
        createdAt: now,
        updatedAt: now,
      });
      const summary = `${DISPUTE_CATEGORY_LABELS[subject.category]} dispute opened on ${subject.label}: ${dto.reason}`;
      const after = {
        disputeId: dispute.id,
        partyId: subject.partyId,
        category: subject.category,
        reason: dto.reason,
      };
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Dispute',
        entityId: dispute.id,
        action: 'open',
        summary,
        changes: { after },
      });
      // Also on the invoice or shipment, so it shows in that record's history.
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: subject.entityType,
        entityId: subject.entityId,
        action: 'dispute_open',
        summary,
        changes: { after },
      });
      return dispute.id;
    });
    return this.getOne(id, user);
  }

  async resolve(id: number, dto: ResolveDisputeDto, user: Principal) {
    await this.prisma.client.transaction(async (tx) => {
      const [row] = await tx.query(
        this.prisma.client.raw.sql`
          SELECT id FROM "Dispute" WHERE id = ${id}::int FOR UPDATE
        `
          .returnsRow({ id: 'pg/int4@1' })
          .build(),
      );
      const dispute = row
        ? await tx.orm.public.Dispute.first({ id: row.id })
        : null;
      if (!dispute || !this.canView(dispute, user)) {
        throw new NotFoundException('Record not found.');
      }
      if (dispute.status !== 'open') {
        throw new ConflictException('This dispute is already resolved.');
      }
      const now = new Date();
      await tx.orm.public.Dispute.where({ id }).update({
        status: 'resolved',
        resolvedAt: now,
        resolvedById: user.id,
        resolution: dto.resolution,
        updatedAt: now,
      });
      const subject = await this.subjectOf(tx, dispute);
      const summary = `Dispute on ${subject.label} resolved: ${dto.resolution}`;
      const changes = {
        before: { status: 'open' },
        after: { status: 'resolved', resolution: dto.resolution },
      };
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: 'Dispute',
        entityId: id,
        action: 'resolve',
        summary,
        changes,
      });
      await this.audit.record(tx, {
        actorUserId: user.id,
        entityType: subject.entityType,
        entityId: subject.entityId,
        action: 'dispute_resolve',
        summary,
        changes: { ...changes, after: { ...changes.after, disputeId: id } },
      });
    });
    return this.getOne(id, user);
  }

  private visibleSubjects(user: Principal) {
    return {
      invoice: user.permissions.includes(INVOICES_VIEW),
      shipment: user.permissions.includes(SHIPMENTS_VIEW),
    };
  }

  private canView(dispute: DisputeRow, user: Principal) {
    const visible = this.visibleSubjects(user);
    return dispute.invoiceId !== null ? visible.invoice : visible.shipment;
  }

  private async invoiceSubject(tx: Tx, dto: OpenDisputeDto) {
    const invoice = await tx.orm.public.Invoice.first({ id: dto.invoiceId! });
    if (!invoice) {
      throw validationFailed([
        { field: 'invoiceId', messages: ['Select an existing invoice.'] },
      ]);
    }
    if (invoice.status !== 'issued') {
      throw new ConflictException(
        'Only issued invoices can be disputed. Change the draft instead.',
      );
    }
    if (dto.partyId !== undefined && dto.partyId !== invoice.customerId) {
      throw validationFailed([
        {
          field: 'partyId',
          messages: ["An invoice dispute is with the invoice's customer."],
        },
      ]);
    }
    return {
      partyId: invoice.customerId,
      invoiceId: invoice.id,
      shipmentId: null,
      category: dto.category ?? 'billing',
      label: invoice.number!,
      entityType: 'Invoice',
      entityId: invoice.id,
    };
  }

  private async shipmentSubject(tx: Tx, dto: OpenDisputeDto) {
    const shipment = await tx.orm.public.Shipment.where({
      reference: dto.shipmentReference!,
    }).first();
    if (!shipment) {
      throw validationFailed([
        {
          field: 'shipmentReference',
          messages: ['No shipment has this reference.'],
        },
      ]);
    }
    if (!dto.category) {
      throw validationFailed([
        {
          field: 'category',
          messages: [
            'Choose billing, cargo claim, customs query, service or other.',
          ],
        },
      ]);
    }
    const parties = [
      shipment.customerId,
      shipment.carrierId,
      shipment.agentId,
    ].filter((id): id is number => id !== null);
    const partyId = dto.partyId ?? shipment.customerId;
    if (!parties.includes(partyId)) {
      throw validationFailed([
        {
          field: 'partyId',
          messages: ["Choose the shipment's customer, carrier or agent."],
        },
      ]);
    }
    return {
      partyId,
      invoiceId: null,
      shipmentId: shipment.id,
      category: dto.category,
      label: shipment.reference,
      entityType: 'Shipment',
      entityId: shipment.id,
    };
  }

  /**
   * Locks the party FOR KEY SHARE until the transaction ends, so a concurrent archive (FOR UPDATE)
   * either sees this dispute or finishes first and is refused here.
   */
  private async requireOpenParty(tx: Tx, partyId: number) {
    await tx.query(
      this.prisma.client.raw.sql`
        SELECT id FROM "Party" WHERE id = ${partyId}::int FOR KEY SHARE
      `
        .returnsRow({ id: 'pg/int4@1' })
        .build(),
    );
    const party = (await tx.orm.public.Party.first({ id: partyId }))!;
    if (party.archivedAt !== null) {
      throw new ConflictException({
        message: `${party.name} is archived, so a dispute cannot be opened with them. Restore the record first.`,
        details: [{ field: 'partyId', messages: ['This party is archived.'] }],
      });
    }
  }

  private async subjectOf(tx: Tx, dispute: DisputeRow) {
    if (dispute.invoiceId !== null) {
      const invoice = (await tx.orm.public.Invoice.first({
        id: dispute.invoiceId,
      }))!;
      return {
        label: invoice.number ?? `draft invoice ${invoice.id}`,
        entityType: 'Invoice',
        entityId: invoice.id,
      };
    }
    if (dispute.shipmentId !== null) {
      const shipment = (await tx.orm.public.Shipment.first({
        id: dispute.shipmentId,
      }))!;
      return {
        label: shipment.reference,
        entityType: 'Shipment',
        entityId: shipment.id,
      };
    }
    return {
      label: `expense ${dispute.expenseId}`,
      entityType: 'Expense',
      entityId: dispute.expenseId!,
    };
  }

  private async views(ids: number[]) {
    if (ids.length === 0) return [];
    const { orm } = this.prisma.client;
    const disputes = await orm.public.Dispute.where((d) => d.id.in(ids)).all();
    const ofKind = (pick: (d: DisputeRow) => number | null) => [
      ...new Set(disputes.flatMap((d) => (pick(d) === null ? [] : [pick(d)!]))),
    ];
    const invoiceIds = ofKind((d) => d.invoiceId);
    const shipmentIds = ofKind((d) => d.shipmentId);
    const userIds = [
      ...new Set([
        ...ofKind((d) => d.openedById),
        ...ofKind((d) => d.resolvedById),
      ]),
    ];
    const [parties, invoices, shipments, users] = await Promise.all([
      orm.public.Party.where((p) => p.id.in(ofKind((d) => d.partyId))).all(),
      invoiceIds.length
        ? orm.public.Invoice.where((i) => i.id.in(invoiceIds)).all()
        : Promise.resolve([]),
      shipmentIds.length
        ? orm.public.Shipment.where((s) => s.id.in(shipmentIds)).all()
        : Promise.resolve([]),
      userIds.length
        ? orm.public.User.where((u) => u.id.in(userIds)).all()
        : Promise.resolve([]),
    ]);
    const person = (id: number | null) => {
      const found = id === null ? undefined : users.find((u) => u.id === id);
      return found ? { id: found.id, name: found.name ?? found.email } : null;
    };
    const byId = new Map(disputes.map((d) => [d.id, d]));
    return ids.map((id) => {
      const d = byId.get(id)!;
      const party = parties.find((p) => p.id === d.partyId)!;
      const invoice = invoices.find((i) => i.id === d.invoiceId);
      const shipment = shipments.find((s) => s.id === d.shipmentId);
      return {
        id: d.id,
        status: d.status,
        category: d.category,
        reason: d.reason,
        subject: invoice
          ? { type: 'invoice' as const, id: invoice.id, number: invoice.number }
          : shipment
            ? { type: 'shipment' as const, reference: shipment.reference }
            : { type: 'expense' as const, id: d.expenseId },
        party: { id: party.id, name: party.name },
        openedBy: person(d.openedById),
        openedAt: d.openedAt,
        resolvedBy: person(d.resolvedById),
        resolvedAt: d.resolvedAt,
        resolution: d.resolution,
      };
    });
  }
}
