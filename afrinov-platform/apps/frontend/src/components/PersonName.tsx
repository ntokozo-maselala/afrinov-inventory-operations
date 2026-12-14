/** A person in a list of Job cards: a name that opens their week, or only the name where nothing may be opened. */
export function PersonName({ recipient: { name, trade }, onOpen }: { recipient: { name: string; trade: string | null }; onOpen?: (() => void) | undefined }) {
  return (
    <>
      {onOpen
        ? <button type="button" className="font-medium text-left text-brand-600 hover:underline" onClick={onOpen} aria-label={`Open ${name}'s week`}>{name}</button>
        : <span className="font-medium">{name}</span>}
      {trade && <> <span className="text-xs text-surface-500">{trade}</span></>}
    </>
  );
}
