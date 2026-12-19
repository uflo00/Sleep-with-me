import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';

interface ModalDialogProps {
  isOpen: boolean;
  onClose?: () => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  backdropClassName?: string;
  containerClassName?: string;
  /** Optional animation style: bottom sheet glide vs centered scale dialog (auto-inferred if omitted). */
  variant?: 'sheet' | 'modal';
  children: ReactNode;
}

/**
 * Modern native HTML `<dialog>` modal / bottom sheet using `showModal()` (Top Layer,
 * native `::backdrop`, native focus trapping, and Escape dismissal) paired with CSS
 * `@starting-style` and `transition-behavior: allow-discrete` for smooth enter & exit
 * animations without external animation libraries.
 */
export function ModalDialog({
  isOpen,
  onClose,
  ariaLabel,
  ariaLabelledBy,
  backdropClassName = 'fixed inset-0 z-50 flex items-center justify-center bg-[#07060D]/80 p-4 backdrop-blur-md',
  containerClassName = '',
  variant,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [rendered, setRendered] = useState(isOpen);

  // Infer bottom-sheet vs centered-modal motion when not explicitly specified
  const resolvedVariant: 'sheet' | 'modal' =
    variant ?? (backdropClassName.includes('items-end') ? 'sheet' : 'modal');

  // Keep dialog mounted during exit transition so CSS `@starting-style` + `allow-discrete` can play
  useEffect(() => {
    if (isOpen) {
      setRendered(true);
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !rendered) return;

    if (isOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
      return;
    }

    if (dialog.open) {
      dialog.close();
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      setRendered(false);
      return;
    }

    let finished = false;
    const finishUnmount = () => {
      if (finished) return;
      finished = true;
      setRendered(false);
    };

    const onTransitionEnd = (e: TransitionEvent) => {
      if (e.target === dialog) {
        finishUnmount();
      }
    };

    dialog.addEventListener('transitionend', onTransitionEnd);
    const fallbackTimer = window.setTimeout(finishUnmount, 280);

    return () => {
      dialog.removeEventListener('transitionend', onTransitionEnd);
      window.clearTimeout(fallbackTimer);
    };
  }, [isOpen, rendered]);

  // Lock background body scroll while open
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  if (!rendered) return null;

  const isSheet = resolvedVariant === 'sheet';

  const handleBackdropClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (!onClose) return;
    // Clicking directly on the <dialog> top-layer canvas outside the inner panel closes it
    if (e.target === dialogRef.current) {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      data-dialog-variant={resolvedVariant}
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
      onClick={handleBackdropClick}
      className={`swm-dialog m-0 h-dvh w-dvw max-h-none max-w-none overflow-hidden bg-transparent p-0 text-inherit ${
        isSheet
          ? 'swm-dialog-sheet items-end justify-center pt-[max(0.75rem,env(safe-area-inset-top))] sm:items-center sm:p-4'
          : 'swm-dialog-modal items-center justify-center px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4'
      }`}
    >
      <div
        className={`swm-dialog-panel ${containerClassName}`}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </dialog>
  );
}
