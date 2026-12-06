import type { ReactNode } from 'react';
import { useEffect, useId } from 'react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** xl: a wide table, such as an inspection report's readings. */
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

const sizes: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-5xl',
};

// The page's scroll, locked while any dialog (a Modal or a Drawer) is open. Counted, not saved per dialog: dialogs close in any order (a
// record and the confirmation over it unmount together, the one beneath first), and the page scrolls again only once
// the last is gone, as it was before the first.
let locks = 0;
let overflowBefore = '';
function lockScroll(): () => void {
  if (locks === 0) { overflowBefore = document.body.style.overflow; document.body.style.overflow = 'hidden'; }
  locks += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    locks -= 1;
    if (locks === 0) document.body.style.overflow = overflowBefore;
  };
}

export function Modal({ open, onClose, title, description, children, footer, size = 'md' }: ModalProps) {
  // Its own id: a dialog opened over another (a confirmation over a record) is named by its own title.
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const unlock = lockScroll();
    return () => { document.removeEventListener('keydown', onKey); unlock(); };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-black/50" aria-hidden="true" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className={`relative w-full ${sizes[size]} surface-card shadow-popover overflow-hidden flex flex-col max-h-[90vh]`}>
        <div className="px-5 py-4 border-b border-surface-200">
          <h2 id={titleId} className="text-h2 text-surface-900">{title}</h2>
          {description && <p className="text-sm text-surface-500 mt-1">{description}</p>}
        </div>
        <div className="px-5 py-4 overflow-y-auto flex-1">{children}</div>
        {footer && <div className="px-5 py-3 bg-surface-50 border-t border-surface-200 flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: 'sm' | 'md' | 'lg';
}

const drawerWidth: Record<NonNullable<DrawerProps['width']>, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
};

export function Drawer({ open, onClose, title, description, children, footer, width = 'md' }: DrawerProps) {
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    // A drawer is a dialog too: the page beneath doesn't scroll, and a dialog closed over it doesn't free it.
    const unlock = lockScroll();
    return () => { document.removeEventListener('keydown', onKey); unlock(); };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/50" aria-hidden="true" onClick={onClose} />
      <aside role="dialog" aria-modal="true" aria-labelledby={titleId} className={`relative w-full ${drawerWidth[width]} bg-surface-0 shadow-popover flex flex-col`}>
        <div className="px-5 py-4 border-b border-surface-200 flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-h2 text-surface-900">{title}</h2>
            {description && <p className="text-sm text-surface-500 mt-1">{description}</p>}
          </div>
          <button onClick={onClose} className="btn-icon" aria-label="Close">×</button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="px-5 py-3 bg-surface-50 border-t border-surface-200 flex flex-wrap justify-end gap-2">{footer}</div>}
      </aside>
    </div>
  );
}