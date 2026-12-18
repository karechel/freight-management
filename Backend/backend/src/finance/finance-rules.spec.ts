import { archiveBlockers } from '../parties/party-rules.js';
import {
  addDays,
  allocationProblems,
  cents,
  creditNoteProblem,
  dueDateFor,
  invoiceState,
  issueDateProblems,
  kes,
  money,
  paymentActionProblem,
  paymentCounts,
  type AllocatableInvoice,
} from './finance-rules.js';

// Phase 4B (repository owner, 2026-12-03): receivables and disputes.

describe('money arithmetic', () => {
  it('converts between decimal strings and whole cents exactly', () => {
    expect(cents('0.1')).toBe(10n);
    expect(cents('1250.05')).toBe(125005n);
    expect(cents('-3.5')).toBe(-350n);
    expect(money(5n)).toBe('0.05');
    expect(money(125005n)).toBe('1250.05');
    expect(money(-350n)).toBe('-3.50');
    // 0.1 + 0.2 is exactly 0.30, unlike floating point.
    expect(money(cents('0.1') + cents('0.2'))).toBe('0.30');
  });

  it('formats KES amounts with thousands separators', () => {
    expect(kes('1234567.5')).toBe('KES 1,234,567.50');
    expect(kes('0')).toBe('KES 0.00');
    expect(kes('-1000')).toBe('KES -1,000.00');
  });
});

describe('invoiceState', () => {
  const issued = (balance: string, dueDate = '2026-12-31') => ({
    status: 'issued' as const,
    total: '1000.00',
    balance,
    dueDate,
  });
  const today = '2026-12-03';

  it('keeps draft and cancelled as stored', () => {
    for (const status of ['draft', 'cancelled'] as const) {
      expect(
        invoiceState(
          { status, total: null, balance: '0.00', dueDate: null },
          today,
        ),
      ).toBe(status);
    }
  });

  it('derives paid, part paid, unpaid and overdue', () => {
    expect(invoiceState(issued('0.00'), today)).toBe('paid');
    expect(invoiceState(issued('400.00'), today)).toBe('part_paid');
    expect(invoiceState(issued('1000.00'), today)).toBe('unpaid');
    // Overdue wins over part paid; still due on the due date itself.
    expect(invoiceState(issued('400.00', '2026-12-02'), today)).toBe('overdue');
    expect(invoiceState(issued('1000.00', today), today)).toBe('unpaid');
    // A paid invoice is never overdue.
    expect(invoiceState(issued('0.00', '2020-01-01'), today)).toBe('paid');
  });
});

describe('dates', () => {
  it('adds days across months and years', () => {
    expect(addDays('2026-12-25', 10)).toBe('2027-01-04');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('uses the payment terms for the due date, or the issue date without terms', () => {
    expect(dueDateFor('2026-12-03', 30)).toBe('2027-01-02');
    expect(dueDateFor('2026-12-03', null)).toBe('2026-12-03');
  });

  it('refuses a future issue date and a due date before it', () => {
    expect(
      issueDateProblems(
        { issueDate: '2026-12-04', dueDate: '2026-12-01' },
        '2026-12-03',
      ).map((p) => p.field),
    ).toEqual(['issueDate', 'dueDate']);
    expect(
      issueDateProblems(
        { issueDate: '2026-12-03', dueDate: '2026-12-03' },
        '2026-12-03',
      ),
    ).toEqual([]);
  });
});

describe('payments', () => {
  const cheque = { method: 'cheque' as const, reconciled: false };
  const transfer = { method: 'bank_transfer' as const, reconciled: false };

  it('counts only received and cleared payments', () => {
    expect(paymentCounts('received')).toBe(true);
    expect(paymentCounts('cleared')).toBe(true);
    expect(paymentCounts('bounced')).toBe(false);
    expect(paymentCounts('cancelled')).toBe(false);
  });

  it('clears and bounces cheques only', () => {
    expect(
      paymentActionProblem({ ...cheque, status: 'received' }, 'clear'),
    ).toBeNull();
    expect(
      paymentActionProblem({ ...cheque, status: 'cleared' }, 'clear'),
    ).toMatch(/already cleared/);
    expect(
      paymentActionProblem({ ...transfer, status: 'cleared' }, 'clear'),
    ).toMatch(/Only cheques/);
    expect(
      paymentActionProblem({ ...cheque, status: 'cleared' }, 'bounce'),
    ).toBeNull();
    expect(
      paymentActionProblem({ ...transfer, status: 'cleared' }, 'bounce'),
    ).toMatch(/Only a cheque/);
  });

  it('reconciles cleared payments once, and then they cannot bounce or be cancelled', () => {
    expect(
      paymentActionProblem({ ...cheque, status: 'received' }, 'reconcile'),
    ).toMatch(/Only cleared/);
    expect(
      paymentActionProblem({ ...transfer, status: 'cleared' }, 'reconcile'),
    ).toBeNull();
    const reconciled = {
      ...cheque,
      status: 'cleared' as const,
      reconciled: true,
    };
    expect(paymentActionProblem(reconciled, 'reconcile')).toMatch(/already/);
    expect(paymentActionProblem(reconciled, 'bounce')).toMatch(/reconciled/);
    expect(paymentActionProblem(reconciled, 'cancel')).toMatch(/reconciled/);
  });

  it('never changes a bounced or cancelled payment', () => {
    for (const status of ['bounced', 'cancelled'] as const) {
      for (const action of [
        'clear',
        'bounce',
        'cancel',
        'reconcile',
      ] as const) {
        expect(paymentActionProblem({ ...cheque, status }, action)).toMatch(
          /can no longer change/,
        );
      }
    }
  });
});

describe('allocationProblems', () => {
  const invoice = (
    id: number,
    balance: string,
    extra: Partial<AllocatableInvoice> = {},
  ): [number, AllocatableInvoice] => [
    id,
    {
      id,
      number: `INV-${id}`,
      customerId: 1,
      status: 'issued',
      balance,
      ...extra,
    },
  ];
  const invoices = new Map([
    invoice(1, '300.00'),
    invoice(2, '200.00'),
    invoice(3, '0.00'),
    invoice(4, '50.00', { customerId: 2 }),
    invoice(5, '0.00', { status: 'draft', number: null }),
  ]);
  const payment = { customerId: 1, unallocated: '450.00' };
  const fields = (requests: { invoiceId: number; amount: string }[]) =>
    allocationProblems(requests, invoices, payment).map((p) => p.field);

  it('accepts allocations within each balance and the payment', () => {
    expect(
      fields([
        { invoiceId: 1, amount: '300' },
        { invoiceId: 2, amount: '150.00' },
      ]),
    ).toEqual([]);
  });

  it('refuses more than an invoice balance, or than the payment has left', () => {
    expect(fields([{ invoiceId: 1, amount: '300.01' }])).toEqual([
      'allocations.0.amount',
    ]);
    const problems = allocationProblems(
      [
        { invoiceId: 1, amount: '300' },
        { invoiceId: 2, amount: '200' },
      ],
      invoices,
      payment,
    );
    expect(problems).toEqual([
      {
        field: 'allocations',
        messages: [
          'The allocations add up to KES 500.00, more than the KES 450.00 of this payment not yet allocated.',
        ],
      },
    ]);
  });

  it('refuses paid, draft, unknown and other customers’ invoices, zero amounts and repeats', () => {
    expect(
      allocationProblems([{ invoiceId: 3, amount: '1' }], invoices, payment)[0]
        .messages,
    ).toEqual(['INV-3 is already paid.']);
    expect(
      fields([
        { invoiceId: 5, amount: '1' },
        { invoiceId: 9, amount: '1' },
        { invoiceId: 4, amount: '1' },
        { invoiceId: 1, amount: '0' },
        { invoiceId: 1, amount: '1' },
      ]),
    ).toEqual([
      'allocations.0.invoiceId',
      'allocations.1.invoiceId',
      'allocations.2.invoiceId',
      'allocations.3.amount',
      'allocations.4.invoiceId',
    ]);
  });
});

describe('creditNoteProblem', () => {
  it('allows credit up to the balance', () => {
    expect(
      creditNoteProblem('100.00', { number: 'INV-1', balance: '100.00' }),
    ).toBeNull();
  });

  it('refuses more than the balance, zero, and any credit on a paid invoice', () => {
    expect(
      creditNoteProblem('100.01', { number: 'INV-1', balance: '100.00' })
        ?.messages[0],
    ).toBe(
      'The credit note total (KES 100.01) is more than the KES 100.00 still owed on INV-1.',
    );
    expect(
      creditNoteProblem('0.00', { number: 'INV-1', balance: '100.00' }),
    ).not.toBeNull();
    expect(
      creditNoteProblem('1.00', { number: 'INV-1', balance: '0.00' })
        ?.messages[0],
    ).toMatch(/remove its payment allocation first/);
  });
});

describe('archive refusal with open disputes', () => {
  it('names the open disputes', () => {
    const refusal = archiveBlockers({
      shipments: [],
      bookings: [],
      quotations: [],
      acceptedQuotations: [],
      unpaidInvoices: [],
      openDisputes: [
        'INV-2612-0001 (billing)',
        'FMS-SEA-2612-0002 (cargo claim)',
      ],
    });
    expect(refusal?.message).toMatch(/open disputes/);
    expect(refusal?.details).toEqual([
      {
        field: 'openDisputes',
        messages: [
          '2 open disputes: INV-2612-0001 (billing), FMS-SEA-2612-0002 (cargo claim).',
        ],
      },
    ]);
  });
});
