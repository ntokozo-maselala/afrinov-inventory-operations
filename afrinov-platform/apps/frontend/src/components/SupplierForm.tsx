// The form for adding a supplier (POST /suppliers) or, given `initial`,
// editing one (PATCH /suppliers/:id). Used in a drawer on the Suppliers page,
// on Supplier detail and on Receive stock, where a delivery from a new
// supplier can be booked without leaving the page (ADR-018). The purchasing
// fields follow the vendor list in the AFRI-0000_x purchase order template.
import { useState } from 'react';
import { Button } from './Button';
import { Field, Input, Select, Textarea } from './Field';
import { Alert } from './Alert';
import { api, type ApiError } from '../api/client';
import { useIdempotencyKey } from '../lib/idempotency';
import { fieldErrorsFrom } from '../lib/errorPresentation';
import type { Supplier } from '../api/types';

export interface CreatedSupplier { id: string; name: string }

export const SUPPLIER_CURRENCIES = ['ZAR', 'USD', 'EUR', 'GBP'] as const;
/** Suggested in the Payment terms box; anything else can be typed. */
export const PAYMENT_TERM_SUGGESTIONS = ['C.O.D', '30 DAYS NETT', '60 DAYS NETT', '100% ON ORDER PLACEMENT'] as const;

/**
 * The server's rule for an email (Zod's `z.email()`), so the form refuses
 * what the server would, naming the field, instead of sending it (F21-7).
 */
export const SUPPLIER_EMAIL = /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;
const EMAIL = SUPPLIER_EMAIL;
const NAME_REQUIRED = 'Name is required.';

/** The form's fields, as the server names them in a refusal. */
const FIELD_LABELS: Record<string, string> = {
  name: 'Name', vendorCode: 'Vendor code', contactName: 'Contact name', contactEmail: 'Email', contactPhone: 'Phone',
  address: 'Address', currency: 'Currency', paymentTerms: 'Payment terms', services: 'Services and supplies', website: 'Website', notes: 'Notes',
};

export function SupplierForm({ initial, onCancel, onSaved, onError, onSuccess }: {
  /** The supplier to edit. Without it the form adds a new one. */
  initial?: Supplier;
  onCancel: () => void;
  /** Called with the saved supplier. */
  onSaved: (supplier: CreatedSupplier) => void;
  onError: (e: ApiError) => void;
  onSuccess: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [vendorCode, setVendorCode] = useState(initial?.vendorCode ?? '');
  const [contactName, setContact] = useState(initial?.contactName ?? '');
  const [contactEmail, setEmail] = useState(initial?.contactEmail ?? '');
  const [contactPhone, setPhone] = useState(initial?.contactPhone ?? '');
  const [address, setAddress] = useState(initial?.address ?? '');
  const [currency, setCurrency] = useState(initial?.currency ?? 'ZAR');
  const [paymentTerms, setPaymentTerms] = useState(initial?.paymentTerms ?? '');
  const [website, setWebsite] = useState(initial?.website ?? '');
  const [services, setServices] = useState(initial?.services ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [busy, setBusy] = useState(false);
  // A retry after a dropped connection returns the first supplier, not a second (system audit D5).
  const idem = useIdempotencyKey('create-supplier');
  const [validation, setValidation] = useState<string | null>(null);
  // The server's own word on a field it refused, shown under that field (F21-7).
  const [serverFields, setServerFields] = useState<Record<string, string>>({});

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setValidation(null);
    setServerFields({});
    if (!name.trim()) { setValidation(NAME_REQUIRED); return; }
    if (vendorCode.trim() && !/^[A-Za-z0-9-]+$/.test(vendorCode.trim())) { setValidation('A vendor code has letters, digits and dashes only, e.g. V001.'); return; }
    if (contactEmail.trim() && !EMAIL.test(contactEmail.trim())) { setValidation('Enter a valid email address.'); return; }
    // Adding leaves blank fields out; editing sends them as null, which clears them.
    const blank = initial ? null : undefined;
    const opt = (v: string) => v.trim() || blank;
    const body = {
      name: name.trim(),
      vendorCode: opt(vendorCode),
      contactName: opt(contactName),
      contactEmail: opt(contactEmail),
      contactPhone: opt(contactPhone),
      address: opt(address),
      currency,
      paymentTerms: opt(paymentTerms),
      website: opt(website),
      services: opt(services),
      notes: opt(notes),
    };
    setBusy(true);
    try {
      const saved = initial
        ? await api.patch<CreatedSupplier>(`/suppliers/${initial.id}`, body)
        : await api.post<CreatedSupplier>('/suppliers', body, { idempotencyKey: idem.keyFor(body) });
      if (!initial) idem.confirm();
      onSuccess();
      onSaved(saved);
    } catch (err) {
      if (!initial) idem.resolve(err);
      const fields = Object.fromEntries(Object.entries(fieldErrorsFrom(err)).filter(([k]) => k in FIELD_LABELS));
      if (Object.keys(fields).length) {
        // Said under each field, and in one line here, instead of a payload error.
        setServerFields(fields);
        setValidation(`Check ${Object.keys(fields).map((k) => FIELD_LABELS[k]).join(', ')}.`);
      } else {
        onError(err as ApiError);
      }
    }
    finally { setBusy(false); }
  }

  // Only the form's own name check speaks under Name; any other summary stays in the alert.
  const nameMissing = validation === NAME_REQUIRED && !name.trim();
  const fe = (k: string) => serverFields[k] ?? null;
  // Typing in a field the server refused clears its word there: the new value hasn't been judged (F21-7).
  const edit = (k: string, set: (v: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    if (serverFields[k]) setServerFields((was) => { const next = { ...was }; delete next[k]; return next; });
  };
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Name" htmlFor="sup-name" required className="sm:col-span-2" error={nameMissing ? NAME_REQUIRED : fe('name')}>
          <Input id="sup-name" value={name} onChange={edit('name', setName)} required invalid={nameMissing || !!fe('name')} />
        </Field>
        <Field label="Vendor code" htmlFor="sup-code" help="e.g. V001" error={fe('vendorCode')}>
          <Input id="sup-code" value={vendorCode} onChange={edit('vendorCode', setVendorCode)} className="text-mono" invalid={!!fe('vendorCode')} />
        </Field>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Contact name" htmlFor="sup-contact" error={fe('contactName')}>
          <Input id="sup-contact" value={contactName} onChange={edit('contactName', setContact)} invalid={!!fe('contactName')} />
        </Field>
        <Field label="Phone" htmlFor="sup-phone" error={fe('contactPhone')}>
          <Input id="sup-phone" value={contactPhone} onChange={edit('contactPhone', setPhone)} invalid={!!fe('contactPhone')} />
        </Field>
      </div>
      <Field label="Email" htmlFor="sup-email" error={fe('contactEmail')}>
        <Input id="sup-email" type="email" value={contactEmail} onChange={edit('contactEmail', setEmail)} invalid={!!fe('contactEmail') || (!!validation && !!contactEmail.trim() && !EMAIL.test(contactEmail.trim()))} />
      </Field>
      <Field label="Address" htmlFor="sup-address" error={fe('address')}>
        <Textarea id="sup-address" rows={2} value={address} onChange={edit('address', setAddress)} invalid={!!fe('address')} />
      </Field>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Currency" htmlFor="sup-currency" error={fe('currency')}>
          <Select id="sup-currency" value={currency} onChange={edit('currency', setCurrency)} invalid={!!fe('currency')}>
            {SUPPLIER_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </Field>
        <Field label="Payment terms" htmlFor="sup-terms" className="sm:col-span-2" help="Copied onto new purchase orders." error={fe('paymentTerms')}>
          <Input id="sup-terms" list="sup-terms-list" value={paymentTerms} onChange={edit('paymentTerms', setPaymentTerms)} invalid={!!fe('paymentTerms')} />
          <datalist id="sup-terms-list">{PAYMENT_TERM_SUGGESTIONS.map((t) => <option key={t} value={t} />)}</datalist>
        </Field>
      </div>
      <Field label="Services and supplies" htmlFor="sup-services" help="What they provide, e.g. Compressor hire, Fasteners." error={fe('services')}>
        <Input id="sup-services" value={services} onChange={edit('services', setServices)} invalid={!!fe('services')} />
      </Field>
      <Field label="Website" htmlFor="sup-website" error={fe('website')}>
        <Input id="sup-website" value={website} onChange={edit('website', setWebsite)} invalid={!!fe('website')} />
      </Field>
      <Field label="Notes" htmlFor="sup-notes" error={fe('notes')}>
        <Textarea id="sup-notes" rows={2} value={notes} onChange={edit('notes', setNotes)} invalid={!!fe('notes')} />
      </Field>
      {validation && !nameMissing && <Alert tone="danger" title="Cannot save">{validation}</Alert>}
      <div className="flex justify-end gap-2 pt-2 border-t border-surface-200 -mx-5 px-5">
        <Button variant="ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" loading={busy}>{initial ? 'Save changes' : 'Save supplier'}</Button>
      </div>
    </form>
  );
}
