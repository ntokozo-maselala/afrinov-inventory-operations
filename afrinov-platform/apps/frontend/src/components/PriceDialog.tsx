// Setting or changing an item's unit cost, for whoever prices items but doesn't
// edit them: Procurement (ADR-039, F18-1). The server takes a body of the cost
// and its reason alone from edit:unit_cost, so this sends nothing else. Every
// change needs a reason and is kept in the item's cost history. A blank cost
// takes the price off.
import { useState } from 'react';
import { Modal } from './Modal';
import { Button } from './Button';
import { Field, Input } from './Field';
import { useToast } from './Toast';
import { api, type ApiError } from '../api/client';
import type { Material } from '../api/types';

interface PriceDialogProps {
  material: Pick<Material, 'id' | 'sku' | 'unitCost'>;
  onClose: () => void;
  /** Called once the new price is saved. */
  onSaved: () => void;
}

const hasPrice = (cost: Material['unitCost']) => cost !== null && cost !== undefined && cost !== '';

export function PriceDialog({ material, onClose, onSaved }: PriceDialogProps) {
  const [cost, setCost] = useState(hasPrice(material.unitCost) ? String(Number(material.unitCost)) : '');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<{ field: 'cost' | 'reason'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  async function save() {
    const text = cost.trim().replace(',', '.');
    const value = text === '' ? null : Number(text);
    if (value !== null && !(Number.isFinite(value) && value >= 0)) return setProblem({ field: 'cost', text: 'Unit cost must be 0 or more, in rand.' });
    // The price is kept to 4 decimal places, so one with more would be saved as something else.
    if (value !== null && !/^\d*(\.\d{0,4})?$/.test(text)) return setProblem({ field: 'cost', text: 'Unit cost takes up to 4 decimal places.' });
    const before = hasPrice(material.unitCost) ? Number(material.unitCost) : null;
    if (value === before) return setProblem({ field: 'cost', text: 'That is the price already.' });
    if (!reason.trim()) return setProblem({ field: 'reason', text: 'Say why the unit cost changed.' });
    setSaving(true);
    try {
      await api.patch(`/materials/${material.id}`, { unitCost: value, unitCostReason: reason.trim() });
      onSaved();
    } catch (err) {
      toast.error('Could not save the price', (err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={hasPrice(material.unitCost) ? `Change the price of ${material.sku}` : `Price ${material.sku}`}
      size="sm"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" onClick={() => void save()} loading={saving}>Save price</Button>
        </>
      )}
    >
      <div className="space-y-3">
        <p className="text-sm text-surface-600">Write-offs and stock are valued at it from now on. The change is kept in the item&rsquo;s cost history.</p>
        <Field label="Unit cost" htmlFor="price-cost" help="In ZAR excl. VAT. Leave it blank to take the price off." error={problem?.field === 'cost' ? problem.text : undefined}>
          <Input id="price-cost" inputMode="decimal" value={cost} onChange={(e) => { setCost(e.target.value); setProblem(null); }} placeholder="0.00" invalid={problem?.field === 'cost'} />
        </Field>
        <Field label="Why the unit cost changed" htmlFor="price-reason" required error={problem?.field === 'reason' ? problem.text : undefined}>
          <Input id="price-reason" value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); setProblem(null); }} placeholder="e.g. New price from the supplier's quote" invalid={problem?.field === 'reason'} />
        </Field>
      </div>
    </Modal>
  );
}
