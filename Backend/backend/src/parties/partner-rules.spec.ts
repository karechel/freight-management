import {
  archiveBlockers,
  isPartnerRole,
  partnerBlock,
  requiredManagePermissions,
} from './party-rules.js';

// Phase 4A (repository owner, 2026-12-01): agents, suppliers, carriers and transporters.

const NO_CUSTOMER_WORK = {
  shipments: [],
  bookings: [],
  quotations: [],
  acceptedQuotations: [],
};

const NO_PARTNER_WORK = {
  partnerShipments: [],
  partnerBookings: [],
  partnerQuotations: [],
  transportJobs: [],
  unpaidExpenses: [],
};

describe('partner roles', () => {
  it.each([
    ['agent', true],
    ['supplier', true],
    ['carrier', true],
    ['transporter', true],
    ['customer', false],
  ])('%s is a partner role: %s', (role, expected) => {
    expect(isPartnerRole(role)).toBe(expected);
  });

  const codes = { customer: 'parties.manage', partner: 'partners.manage' };

  it.each([
    [['customer'], ['parties.manage']],
    [['agent'], ['partners.manage']],
    [['supplier', 'carrier'], ['partners.manage']],
    [
      ['customer', 'transporter'],
      ['parties.manage', 'partners.manage'],
    ],
  ])('roles %j need %j', (roles, expected) => {
    expect(requiredManagePermissions(roles, codes)).toEqual(expected);
  });
});

describe('partner block for new work', () => {
  it.each([
    [null, null, null],
    [null, new Date(), 'deactivated'],
    [new Date(), null, 'archived'],
    [new Date(), new Date(), 'archived'],
  ] as const)(
    'archivedAt %s, deactivatedAt %s → %s',
    (archivedAt, deactivatedAt, expected) => {
      expect(partnerBlock({ archivedAt, deactivatedAt })).toBe(expected);
    },
  );
});

describe('archive blockers for partners and money', () => {
  it('allows archiving when nothing is outstanding', () => {
    expect(
      archiveBlockers({
        ...NO_CUSTOMER_WORK,
        unpaidInvoices: [],
        ...NO_PARTNER_WORK,
      }),
    ).toBeNull();
  });

  it('names partner work and unpaid amounts, with a general message', () => {
    const result = archiveBlockers({
      ...NO_CUSTOMER_WORK,
      unpaidInvoices: ['INV-2612-0001'],
      partnerShipments: ['FMS-S-1', 'FMS-A-2'],
      partnerBookings: ['BKG-1'],
      partnerQuotations: ['QT-1'],
      transportJobs: ['FMS-S-1 (Mombasa to Nairobi)'],
      unpaidExpenses: ['Port handling (KES 1500.00, 2026-11-30)'],
    });
    expect(result!.message).toContain('cannot be archived yet');
    expect(result!.message).toContain('deactivate');
    expect(result!.details).toEqual([
      {
        field: 'unpaidInvoices',
        messages: ['1 unpaid invoice: INV-2612-0001.'],
      },
      {
        field: 'partnerShipments',
        messages: [
          '2 undelivered shipments naming it as carrier or agent: FMS-S-1, FMS-A-2.',
        ],
      },
      {
        field: 'partnerBookings',
        messages: [
          '1 pending or confirmed booking naming it as carrier or agent: BKG-1.',
        ],
      },
      {
        field: 'partnerQuotations',
        messages: ['1 open or unbooked quotation naming it as agent: QT-1.'],
      },
      {
        field: 'transportJobs',
        messages: [
          '1 planned or dispatched transport job: FMS-S-1 (Mombasa to Nairobi).',
        ],
      },
      {
        field: 'unpaidExpenses',
        messages: [
          '1 unpaid supplier expense: Port handling (KES 1500.00, 2026-11-30).',
        ],
      },
    ]);
  });

  it('keeps the customer message when only customer work blocks', () => {
    const result = archiveBlockers({
      ...NO_CUSTOMER_WORK,
      shipments: ['FMS-S-9'],
      ...NO_PARTNER_WORK,
    });
    expect(result!.message).toContain('This customer has open work');
  });

  it('blocks a customer with unpaid invoices', () => {
    const result = archiveBlockers({
      ...NO_CUSTOMER_WORK,
      unpaidInvoices: ['INV-1', 'INV-2'],
    });
    expect(result!.details).toEqual([
      {
        field: 'unpaidInvoices',
        messages: ['2 unpaid invoices: INV-1, INV-2.'],
      },
    ]);
  });
});
