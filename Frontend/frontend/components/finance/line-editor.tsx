'use client';

import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/form';
import type { LineInput } from '@/lib/finance';

export interface ChargeTypeOption {
  id: number;
  code: string;
  name: string;
  defaultTaxRate: string;
  isDisbursement: boolean;
}

let nextKey = 0;
export const newLineKey = () => `line-${(nextKey += 1)}`;

export const emptyLine = (): LineInput => ({
  key: newLineKey(),
  chargeTypeId: '',
  description: '',
  quantity: '1',
  unitPrice: '',
  taxRate: '16',
});

/**
 * Editable invoice or credit note lines. Choosing a charge type fills in its name and default VAT
 * rate, which can still be changed. Totals are calculated by the backend when the lines are saved.
 */
export function LineEditor({
  idPrefix,
  lines,
  onChange,
  errors,
  chargeTypes,
}: {
  idPrefix: string;
  lines: LineInput[];
  onChange: (lines: LineInput[]) => void;
  errors: Record<string, string>;
  /** Omitted for credit notes, whose lines have no charge type. */
  chargeTypes?: ChargeTypeOption[];
}) {
  const update = (index: number, patch: Partial<LineInput>) =>
    onChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));

  return (
    <div className="flex flex-col gap-3">
      {lines.length === 0 && <p className="text-sm text-slate-600">No lines yet.</p>}
      <ol className="flex flex-col gap-3">
        {lines.map((line, index) => {
          const id = (field: string) => `${idPrefix}-${index}-${field}`;
          const error = (field: string) => errors[`lines.${index}.${field}`];
          return (
            <li key={line.key} className="rounded-lg border border-slate-200 p-3">
              {/* Two rows on wider screens: what is charged, then the amounts. */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-12">
                {chargeTypes && (
                  <SelectField
                    id={id('chargeTypeId')}
                    label="Charge type"
                    className="col-span-2 sm:col-span-5"
                    value={line.chargeTypeId}
                    placeholder="None"
                    options={chargeTypes.map((c) => ({ value: String(c.id), label: c.name }))}
                    error={error('chargeTypeId')}
                    onChange={(value) => {
                      const type = chargeTypes.find((c) => String(c.id) === value);
                      update(index, {
                        chargeTypeId: value,
                        ...(type
                          ? {
                              description: line.description || type.name,
                              taxRate: type.defaultTaxRate.replace(/\.?0+$/, ''),
                            }
                          : {}),
                      });
                    }}
                  />
                )}
                <TextField
                  id={id('description')}
                  label="Description"
                  required
                  className={`col-span-2 ${chargeTypes ? 'sm:col-span-7' : 'sm:col-span-12'}`}
                  value={line.description}
                  maxLength={200}
                  error={error('description')}
                  onChange={(value) => update(index, { description: value })}
                />
                <TextField
                  id={id('quantity')}
                  label="Quantity"
                  required
                  inputMode="decimal"
                  className="sm:col-span-3"
                  value={line.quantity}
                  error={error('quantity')}
                  onChange={(value) => update(index, { quantity: value })}
                />
                <TextField
                  id={id('unitPrice')}
                  label="Unit price (KES)"
                  required
                  inputMode="decimal"
                  className="sm:col-span-4"
                  value={line.unitPrice}
                  error={error('unitPrice')}
                  onChange={(value) => update(index, { unitPrice: value })}
                />
                <TextField
                  id={id('taxRate')}
                  label="VAT %"
                  required
                  inputMode="decimal"
                  className="sm:col-span-3"
                  value={line.taxRate}
                  error={error('taxRate')}
                  onChange={(value) => update(index, { taxRate: value })}
                />
                <div className="flex items-end sm:col-span-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onChange(lines.filter((_, i) => i !== index))}
                    aria-label={`Remove line ${index + 1}`}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <div>
        <Button variant="secondary" size="sm" onClick={() => onChange([...lines, emptyLine()])}>
          Add a line
        </Button>
      </div>
    </div>
  );
}

/** The request body lines (exact decimal text). */
export const lineBody = (lines: LineInput[], withChargeType: boolean) =>
  lines.map((line) => ({
    ...(withChargeType ? { chargeTypeId: line.chargeTypeId ? Number(line.chargeTypeId) : null } : {}),
    description: line.description.trim(),
    quantity: line.quantity.trim(),
    unitPrice: line.unitPrice.trim(),
    taxRate: line.taxRate.trim(),
  }));
