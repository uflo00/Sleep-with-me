import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from 'react';

interface ModalDialogProps {
  isOpen: boolean;
  onClose?: () => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  backdropClassName?: string;
  containerClassName?: string;
  /** Optional animation style: bottom sheet glide vs centered scale dialog (auto-inferred if omitted). */
  variant?: 'sheet' | 'modal';
  /** Allow dragging bottom sheets downward to dismiss (defaults to true for sheet variant when onClose is provided). */
  draggable?: boolean;
  children: ReactNode;
}

const DRAG_IGNORE_SELECTOR = 'input, textarea, select, [data-no-drag]';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Modern native HTML `<dialog>` modal / draggable bottom sheet using `showModal()`
 * (Top Layer, native `::backdrop`, native focus trapping, and Escape dismissal)
 * with frame-synced enter/exit transitions and 1:1 touch/pointer drag-to-dismiss.
 */
export function ModalDialog({
  isOpen,
  onClose,
  ariaLabel,
  ariaLabelledBy,
  backdropClassName = 'fixed inset-0 z-50 flex items-center justify-center bg-[#07060D]/80 p-4 backdrop-blur-md',
  containerClassName = '',
  variant,
  draggable,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [rendered, setRendered] = useState(isOpen);
  const [visible, setVisible] = useState(false);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  // Infer bottom-sheet vs centered-modal motion when not explicitly specified
  const resolvedVariant: 'sheet' | 'modal' =
    variant ?? (backdropClassName.includes('items-end') ? 'sheet' : 'modal');
  const isSheet = resolvedVariant === 'sheet';
  const canDrag = (draggable ?? isSheet) && Boolean(onClose);

  // Mount when opening
  useEffect(() => {
    if (isOpen) {
      setRendered(true);
    }
  }, [isOpen]);

  // Orchestrate native showModal(), enter transition frame, and exit transition before close()
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !rendered) return;

    if (isOpen) {
      setDragOffsetY(0);
      setIsDragging(false);

      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }

      if (prefersReducedMotion()) {
        setVisible(true);
        return;
      }

      // Two animation frames guarantee the browser paints the initial off-screen transform
      // before transitioning to data-open="true" (works reliably across Chrome, Safari, Firefox)
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setVisible(true);
        });
      });

      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
      };
    }

    // Closing: animate out first while dialog stays in Top Layer, then call close() + unmount
    setIsDragging(false);
    setDragOffsetY(0);
    setVisible(false);

    const finalizeClose = () => {
      if (dialog.open) {
        dialog.close();
      }
      setRendered(false);
    };

    if (prefersReducedMotion()) {
      finalizeClose();
      return;
    }

    let finished = false;
    const finishOnce = () => {
      if (finished) return;
      finished = true;
      finalizeClose();
    };

    const panel = panelRef.current;
    const onTransitionEnd = (e: TransitionEvent) => {
      if (e.target === panel && e.propertyName === 'transform') {
        finishOnce();
      }
    };

    panel?.addEventListener('transitionend', onTransitionEnd);
    const fallbackTimer = window.setTimeout(finishOnce, 340);

    return () => {
      panel?.removeEventListener('transitionend', onTransitionEnd);
      window.clearTimeout(fallbackTimer);
    };
  }, [isOpen, rendered]);

  // Native touch + mouse drag-to-dismiss on bottom sheets (non-passive touchmove prevents pull-to-refresh)
  useEffect(() => {
    const panel = panelRef.current;
    if (!rendered || !isOpen || !canDrag || !panel) return;

    let tracking = false;
    let engaged = false;
    let pointerMode: 'touch' | 'mouse' | null = null;
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocityY = 0;
    let currentOffset = 0;

    const shouldIgnoreTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof Element)) return false;
      return Boolean(target.closest(DRAG_IGNORE_SELECTOR));
    };

    const begin = (x: number, y: number, mode: 'touch' | 'mouse', target: EventTarget | null) => {
      if (shouldIgnoreTarget(target)) return;
      // Only start dragging from mouse on explicit drag handle / non-interactive header area
      if (mode === 'mouse' && target instanceof Element && target.closest('button, a')) return;
      if (panel.scrollTop > 2) return;
      tracking = true;
      engaged = false;
      pointerMode = mode;
      startX = x;
      startY = y;
      lastY = y;
      lastTime = performance.now();
      velocityY = 0;
      currentOffset = 0;
    };

    const move = (x: number, y: number, preventDefault?: () => void) => {
      if (!tracking) return;
      const dx = x - startX;
      const dy = y - startY;

      if (!engaged) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
          tracking = false;
          return;
        }
        if (dy > 8 && panel.scrollTop <= 0) {
          engaged = true;
          setIsDragging(true);
        } else {
          return;
        }
      }

      preventDefault?.();
      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      velocityY = (y - lastY) / dt;
      lastY = y;
      lastTime = now;

      // Rubber-band slightly if pulled above origin; 1:1 tracking downward
      currentOffset = dy < 0 ? Math.max(-18, dy * 0.15) : dy;
      setDragOffsetY(currentOffset);
    };

    const end = () => {
      if (!tracking) return;
      const wasEngaged = engaged;
      const finalOffset = currentOffset;
      const finalVelocity = velocityY;
      tracking = false;
      engaged = false;
      pointerMode = null;

      if (!wasEngaged) return;

      const dismissThreshold = Math.min(130, panel.offsetHeight * 0.26);
      const shouldDismiss =
        finalOffset > dismissThreshold || (finalVelocity > 0.45 && finalOffset > 36);

      if (shouldDismiss) {
        setIsDragging(false);
        setVisible(false);
        setDragOffsetY(0);
        onCloseRef.current?.();
      } else {
        setIsDragging(false);
        setDragOffsetY(0);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      begin(t.clientX, t.clientY, 'touch', e.target);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (pointerMode !== 'touch' || e.touches.length !== 1) return;
      const t = e.touches[0];
      move(t.clientX, t.clientY, () => e.preventDefault());
    };

    const onTouchEnd = () => {
      if (pointerMode !== 'touch') return;
      end();
    };

    const onMouseDown = (e: globalThis.MouseEvent) => {
      if (e.button !== 0) return;
      begin(e.clientX, e.clientY, 'mouse', e.target);
    };

    const onMouseMove = (e: globalThis.MouseEvent) => {
      if (pointerMode !== 'mouse') return;
      move(e.clientX, e.clientY);
    };

    const onMouseUp = () => {
      if (pointerMode !== 'mouse') return;
      end();
    };

    panel.addEventListener('touchstart', onTouchStart, { passive: true });
    panel.addEventListener('touchmove', onTouchMove, { passive: false });
    panel.addEventListener('touchend', onTouchEnd, { passive: true });
    panel.addEventListener('touchcancel', onTouchEnd, { passive: true });
    panel.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    return () => {
      panel.removeEventListener('touchstart', onTouchStart);
      panel.removeEventListener('touchmove', onTouchMove);
      panel.removeEventListener('touchend', onTouchEnd);
      panel.removeEventListener('touchcancel', onTouchEnd);
      panel.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [rendered, isOpen, canDrag]);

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

  const handleBackdropClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (!onClose) return;
    if (e.target === dialogRef.current) {
      onClose();
    }
  };

  const dragProgress = isDragging ? Math.max(0, Math.min(1, dragOffsetY / 320)) : 0;
  const dialogStyle = {
    '--drag-progress': String(dragProgress),
  } as CSSProperties;

  const panelStyle: CSSProperties | undefined = isDragging
    ? { transform: `translateY(${dragOffsetY}px)` }
    : undefined;

  return (
    <dialog
      ref={dialogRef}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      data-dialog-variant={resolvedVariant}
      data-open={visible ? 'true' : 'false'}
      data-dragging={isDragging ? 'true' : 'false'}
      style={dialogStyle}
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
        ref={panelRef}
        style={panelStyle}
        className={`swm-dialog-panel overscroll-contain ${containerClassName}`}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </dialog>
  );
}
