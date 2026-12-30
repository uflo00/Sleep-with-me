import type { ReactNode } from 'react';

interface CollapsibleProps {
  isOpen: boolean;
  id?: string;
  className?: string;
  children: ReactNode;
}

/**
 * Smooth height + opacity disclosure container powered by CSS grid-row interpolation
 * (works universally across Chromium, Safari, and Firefox without layout measuring)
 * and native HTML `inert` when collapsed so hidden controls cannot trap keyboard focus.
 */
export function Collapsible({ isOpen, id, className = '', children }: CollapsibleProps) {
  return (
    <div
      id={id}
      inert={!isOpen}
      aria-hidden={!isOpen}
      className={`collapsible-grid ${isOpen ? 'is-open' : ''} ${className}`}
    >
      <div className="collapsible-inner">{children}</div>
    </div>
  );
}
