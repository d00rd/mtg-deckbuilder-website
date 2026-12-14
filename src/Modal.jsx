import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

// Dialogs can be nested (e.g. a confirmation above a history list); only the
// topmost one reacts to Escape, and the page stays locked until all are closed.
const openModals = [];
let lockedOverflow = '';

export function Modal({ title, subtitle, icon: Icon, onClose, children, size = 'md', closeLabel = 'Close' }) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const token = {};
    if (openModals.length === 0) {
      lockedOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    openModals.push(token);

    const onKey = (event) => {
      if (event.key === 'Escape' && openModals[openModals.length - 1] === token) {
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKey);

    return () => {
      document.removeEventListener('keydown', onKey);
      openModals.splice(openModals.indexOf(token), 1);
      if (openModals.length === 0) document.body.style.overflow = lockedOverflow;
    };
  }, []);

  return (
    <div
      className="cm-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={`cm-modal cm-modal-${size}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="cm-modal-head">
          <div className="cm-modal-title">
            <h2>
              {Icon && <Icon className="cm-modal-icon" aria-hidden="true" />}
              <span>{title}</span>
            </h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="cm-icon-btn" onClick={onClose} aria-label={closeLabel}>
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
