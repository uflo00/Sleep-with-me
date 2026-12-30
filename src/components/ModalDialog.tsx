import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';

export interface ModalDialogDragHandle {
  /** Begin a live upward drag from closed state (e.g. mini-player bar -> full sheet). */
  beginOpenDrag: () => void;
  /** Update the live upward drag delta (`dy <= 0` moves sheet up from bottom toward 0). */
  updateOpenDrag: (dy: number) => void;
  /** Finish the drag and snap smoothly to whichever state is closer (open or closed). */
  endOpenDrag: (velocityY: number) => void;
}

interface ModalDialogProps {
  isOpen: boolean;
  onClose?: () => void;
  /** Called when an external upward drag (via `dragHandleRef`) snaps into the open state. */
  onDragOpen?: () => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  containerClassName?: string;
  /** Optional animation style: bottom sheet glide vs centered scale dialog (defaults to 'modal'). */
  variant?: 'sheet' | 'modal';
  /** Allow dragging bottom sheets bidirectionally to dismiss/snap (defaults to true for sheet variant when onClose is provided). */
  draggable?: boolean;
  /** Keep the closed `<dialog>` mounted (`display: none`) so external gestures can open it synchronously on frame 1. */
  keepMounted?: boolean;
  /** Optional imperative handle allowing an external element (like the mini-player bar) to drag the sheet open 1:1. */
  dragHandleRef?: RefObject<ModalDialogDragHandle | null>;
  children: ReactNode;
}

type DialogPhase = 'closed' | 'opening-drag' | 'open' | 'closing';

const DRAG_IGNORE_SELECTOR = 'input, textarea, select, [data-no-drag]';
const FLICK_VELOCITY_PX_PER_MS = 0.55;

let bodyScrollLockCount = 0;
let savedBodyOverflow: string | null = null;

export function acquireBodyScrollLock(): void {
  if (typeof document === 'undefined' || !document.body) return;
  if (bodyScrollLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  bodyScrollLockCount += 1;
}

export function releaseBodyScrollLock(): void {
  if (bodyScrollLockCount <= 0) return;
  bodyScrollLockCount -= 1;
  if (bodyScrollLockCount === 0) {
    if (typeof document !== 'undefined' && document.body) {
      document.body.style.overflow = savedBodyOverflow ?? '';
    }
    savedBodyOverflow = null;
  }
}

export function getBodyScrollLockCount(): number {
  return bodyScrollLockCount;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function getCurrentTranslateY(el: HTMLElement): number {
  if (typeof window === 'undefined') return 0;
  const transform = window.getComputedStyle(el).transform;
  if (!transform || transform === 'none') return 0;
  try {
    if (typeof DOMMatrixReadOnly !== 'undefined') {
      return new DOMMatrixReadOnly(transform).m42;
    }
  } catch {
    // fallback below
  }
  const match = transform.match(/matrix\([^,]+,[^,]+,[^,]+,[^,]+,[^,]+,\s*([^)]+)\)/);
  return match ? Number.parseFloat(match[1]) || 0 : 0;
}

/**
 * Modern native HTML `<dialog>` modal / bidirectionally draggable bottom sheet using
 * `showModal()` (Top Layer, native `::backdrop`, native Escape dismissal) with
 * overflow-clip focus safety (preventing autofocus scroll overshoot/rebound) and
 * imperative 60/120fps 1:1 drag tracking immune to React re-renders.
 */
export function ModalDialog({
  isOpen,
  onClose,
  onDragOpen,
  ariaLabel,
  ariaLabelledBy,
  containerClassName = '',
  variant,
  draggable,
  keepMounted = false,
  dragHandleRef,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const onDragOpenRef = useRef(onDragOpen);
  onCloseRef.current = onClose;
  onDragOpenRef.current = onDragOpen;

  const [rendered, setRendered] = useState(isOpen || keepMounted);

  const phaseRef = useRef<DialogPhase>('closed');
  const openRaf1Ref = useRef<number>(0);
  const openRaf2Ref = useRef<number>(0);
  const closeCleanupRef = useRef<(() => void) | null>(null);
  const hasScrollLockRef = useRef(false);

  // External open-drag session state
  const openDragHeightRef = useRef<number>(0);
  const openDragStartOffsetRef = useRef<number>(0);
  const openDragCurrentOffsetRef = useRef<number>(0);

  const resolvedVariant: 'sheet' | 'modal' = variant ?? 'modal';
  const isSheet = resolvedVariant === 'sheet';
  const canDrag = (draggable ?? isSheet) && Boolean(onClose);

  const lockBodyScroll = useCallback(() => {
    if (!hasScrollLockRef.current) {
      hasScrollLockRef.current = true;
      acquireBodyScrollLock();
    }
  }, []);

  const unlockBodyScroll = useCallback(() => {
    if (hasScrollLockRef.current) {
      hasScrollLockRef.current = false;
      releaseBodyScrollLock();
    }
  }, []);

  const cancelPendingAnimations = useCallback(() => {
    if (openRaf1Ref.current) {
      window.cancelAnimationFrame(openRaf1Ref.current);
      openRaf1Ref.current = 0;
    }
    if (openRaf2Ref.current) {
      window.cancelAnimationFrame(openRaf2Ref.current);
      openRaf2Ref.current = 0;
    }
    if (closeCleanupRef.current) {
      closeCleanupRef.current();
      closeCleanupRef.current = null;
    }
  }, []);

  const ensureDialogOpen = useCallback((dialog: HTMLDialogElement) => {
    if (!dialog.open) {
      // Focus the <dialog> itself (at 0,0) instead of a child inside the off-screen
      // translateY(100%) panel, preventing browsers from scrolling dialog.scrollTop
      // down and causing an overshoot/rebound jump during the slide-up animation.
      dialog.setAttribute('autofocus', '');
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
      dialog.scrollTop = 0;
    }
  }, []);

  const finalizeClose = useCallback(() => {
    const dialog = dialogRef.current;
    const panel = panelRef.current;
    if (closeCleanupRef.current) {
      closeCleanupRef.current();
      closeCleanupRef.current = null;
    }
    if (dialog) {
      dialog.dataset.open = 'false';
      dialog.dataset.dragging = 'false';
      dialog.dataset.dragDismiss = 'false';
      dialog.style.setProperty('--drag-progress', '0');
      if (dialog.open) {
        dialog.close();
      }
    }
    if (panel) {
      panel.style.transform = '';
    }
    phaseRef.current = 'closed';
    unlockBodyScroll();
    if (!keepMounted) {
      setRendered(false);
    }
  }, [keepMounted, unlockBodyScroll]);

  const scheduleFinalizeClose = useCallback(() => {
    const panel = panelRef.current;
    if (closeCleanupRef.current) {
      closeCleanupRef.current();
      closeCleanupRef.current = null;
    }

    if (prefersReducedMotion() || !panel) {
      finalizeClose();
      return;
    }

    let finished = false;
    const finishOnce = () => {
      if (finished) return;
      finished = true;
      finalizeClose();
    };

    const onTransitionEnd = (e: TransitionEvent) => {
      if (e.target === panel && e.propertyName === 'transform') {
        finishOnce();
      }
    };

    panel.addEventListener('transitionend', onTransitionEnd);
    const fallbackTimer = window.setTimeout(finishOnce, 340);

    closeCleanupRef.current = () => {
      panel.removeEventListener('transitionend', onTransitionEnd);
      window.clearTimeout(fallbackTimer);
    };
  }, [finalizeClose]);

  // Imperative bidirectional open-drag API for mini-player -> full-screen sheet
  useImperativeHandle(
    dragHandleRef,
    () => ({
      beginOpenDrag: () => {
        const dialog = dialogRef.current;
        const panel = panelRef.current;
        if (!dialog || !panel) return;

        cancelPendingAnimations();
        const wasOpen = dialog.open;
        const prevY = wasOpen ? Math.max(0, getCurrentTranslateY(panel)) : 0;

        ensureDialogOpen(dialog);
        lockBodyScroll();

        const panelHeight = Math.max(panel.offsetHeight, Math.round(window.innerHeight * 0.65), 320);
        const startOffset = wasOpen && prevY > 0 ? Math.min(panelHeight, prevY) : panelHeight;

        openDragHeightRef.current = panelHeight;
        openDragStartOffsetRef.current = startOffset;
        openDragCurrentOffsetRef.current = startOffset;
        phaseRef.current = 'opening-drag';

        dialog.dataset.dragging = 'true';
        dialog.dataset.dragDismiss = 'false';
        dialog.dataset.open = 'true';
        panel.style.transform = `translateY(${startOffset}px)`;
        dialog.style.setProperty(
          '--drag-progress',
          String(Math.max(0, Math.min(1, startOffset / panelHeight)))
        );
      },

      updateOpenDrag: (dy: number) => {
        if (phaseRef.current !== 'opening-drag') return;
        const dialog = dialogRef.current;
        const panel = panelRef.current;
        if (!dialog || !panel) return;

        const panelHeight = openDragHeightRef.current || Math.max(panel.offsetHeight, 320);
        const nextOffset = Math.max(
          0,
          Math.min(panelHeight, openDragStartOffsetRef.current + dy)
        );
        openDragCurrentOffsetRef.current = nextOffset;

        panel.style.transform = `translateY(${nextOffset}px)`;
        dialog.style.setProperty('--drag-progress', String(nextOffset / panelHeight));
      },

      endOpenDrag: (velocityY: number) => {
        if (phaseRef.current !== 'opening-drag') return;
        const dialog = dialogRef.current;
        const panel = panelRef.current;
        if (!dialog || !panel) return;

        const panelHeight = openDragHeightRef.current || Math.max(panel.offsetHeight, 320);
        const offsetY = openDragCurrentOffsetRef.current;
        const midpoint = panelHeight * 0.5;

        // Snap to whichever state is closer, respecting clear flick momentum
        const shouldOpen =
          velocityY < -FLICK_VELOCITY_PX_PER_MS
            ? true
            : velocityY > FLICK_VELOCITY_PX_PER_MS
              ? false
              : offsetY < midpoint;

        // Flush the final dragged transform before re-enabling CSS transitions
        void panel.offsetHeight;
        dialog.dataset.dragging = 'false';

        if (shouldOpen) {
          phaseRef.current = 'open';
          dialog.dataset.dragDismiss = 'false';
          dialog.dataset.open = 'true';
          panel.style.transform = '';
          dialog.style.setProperty('--drag-progress', '0');
          onDragOpenRef.current?.();
        } else if (offsetY >= panelHeight - 2) {
          finalizeClose();
        } else {
          phaseRef.current = 'closing';
          dialog.dataset.dragDismiss = 'true';
          dialog.dataset.open = 'false';
          panel.style.transform = '';
          dialog.style.setProperty('--drag-progress', '1');
          scheduleFinalizeClose();
        }
      },
    }),
    [cancelPendingAnimations, ensureDialogOpen, finalizeClose, lockBodyScroll, scheduleFinalizeClose]
  );

  // Mount when opening or when keepMounted is enabled
  useEffect(() => {
    if (isOpen || keepMounted) {
      setRendered(true);
    }
  }, [isOpen, keepMounted]);

  // Orchestrate declarative open/close transitions
  useEffect(() => {
    const dialog = dialogRef.current;
    const panel = panelRef.current;
    if (!dialog || !panel || !rendered) return;

    if (isOpen) {
      // Already opened via live upward drag — don't restart the slide-up animation
      if (phaseRef.current === 'open' && dialog.open) {
        lockBodyScroll();
        return;
      }

      cancelPendingAnimations();
      phaseRef.current = 'open';
      lockBodyScroll();

      dialog.dataset.dragging = 'false';
      dialog.dataset.dragDismiss = 'false';
      dialog.dataset.open = 'false';
      panel.style.transform = '';
      dialog.style.setProperty('--drag-progress', '0');

      ensureDialogOpen(dialog);

      if (prefersReducedMotion()) {
        dialog.dataset.open = 'true';
        return;
      }

      // Two animation frames guarantee the browser paints the initial off-screen transform
      // before transitioning to data-open="true" (works reliably across Chrome, Safari, Firefox)
      openRaf1Ref.current = window.requestAnimationFrame(() => {
        openRaf1Ref.current = 0;
        openRaf2Ref.current = window.requestAnimationFrame(() => {
          openRaf2Ref.current = 0;
          if (phaseRef.current === 'open') {
            dialog.dataset.open = 'true';
          }
        });
      });

      return;
    }

    // Ignore while an external upward drag is actively controlling the sheet or already closed
    if (phaseRef.current === 'closed' || phaseRef.current === 'opening-drag') {
      return;
    }

    // Closing: animate out cleanly from current position, then close()
    cancelPendingAnimations();
    phaseRef.current = 'closing';
    dialog.dataset.dragging = 'false';
    dialog.dataset.open = 'false';
    panel.style.transform = '';
    dialog.style.setProperty('--drag-progress', '0');

    scheduleFinalizeClose();
  }, [
    isOpen,
    rendered,
    cancelPendingAnimations,
    ensureDialogOpen,
    lockBodyScroll,
    scheduleFinalizeClose,
  ]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cancelPendingAnimations();
      phaseRef.current = 'closed';
      unlockBodyScroll();
    };
  }, [cancelPendingAnimations, unlockBodyScroll]);

  // Native touch + mouse bidirectional drag on open bottom sheets
  useEffect(() => {
    const dialog = dialogRef.current;
    const panel = panelRef.current;
    if (!rendered || !isOpen || !canDrag || !dialog || !panel) return;

    let tracking = false;
    let engaged = false;
    let pointerMode: 'touch' | 'mouse' | null = null;
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocityY = 0;
    let currentOffset = 0;
    let dragPanelHeight = 320;

    const resolveTargetElement = (target: EventTarget | null): Element | null => {
      if (!target || typeof target !== 'object') return null;
      if (typeof (target as { closest?: unknown }).closest === 'function') {
        return target as Element;
      }
      const parent =
        (target as { parentElement?: Element | null; parentNode?: Element | null }).parentElement ??
        (target as { parentNode?: Element | null }).parentNode ??
        null;
      return parent && typeof parent.closest === 'function' ? parent : null;
    };

    const shouldIgnoreTarget = (target: EventTarget | null): boolean => {
      const el = resolveTargetElement(target);
      return Boolean(el && el.closest(DRAG_IGNORE_SELECTOR));
    };

    const begin = (x: number, y: number, mode: 'touch' | 'mouse', target: EventTarget | null) => {
      if (phaseRef.current !== 'open') return;
      if (shouldIgnoreTarget(target)) return;
      const targetEl = resolveTargetElement(target);
      if (mode === 'mouse' && targetEl?.closest('button, a')) return;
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
      dragPanelHeight = Math.max(panel.offsetHeight, 320);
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
          dialog.dataset.dragging = 'true';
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

      // Full-range 1:1 tracking from 0 (fully open) down to panelHeight (closed) with no upward rebound gap
      currentOffset = Math.max(0, Math.min(dragPanelHeight, dy));
      panel.style.transform = `translateY(${currentOffset}px)`;
      dialog.style.setProperty('--drag-progress', String(currentOffset / dragPanelHeight));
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

      const midpoint = dragPanelHeight * 0.5;
      // Snap to whichever state is closer, respecting clear flick momentum
      const shouldDismiss =
        finalVelocity > FLICK_VELOCITY_PX_PER_MS
          ? true
          : finalVelocity < -FLICK_VELOCITY_PX_PER_MS
            ? false
            : finalOffset > midpoint;

      // Commit the dragged position before turning CSS transition back on
      void panel.offsetHeight;
      dialog.dataset.dragging = 'false';

      if (shouldDismiss) {
        if (finalOffset >= dragPanelHeight - 2) {
          finalizeClose();
          onCloseRef.current?.();
          return;
        }
        phaseRef.current = 'closing';
        dialog.dataset.dragDismiss = 'true';
        dialog.dataset.open = 'false';
        panel.style.transform = '';
        dialog.style.setProperty('--drag-progress', '1');
        onCloseRef.current?.();
      } else {
        dialog.dataset.dragDismiss = 'false';
        dialog.dataset.open = 'true';
        panel.style.transform = '';
        dialog.style.setProperty('--drag-progress', '0');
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
      if (engaged) {
        dialog.dataset.dragging = 'false';
        panel.style.transform = '';
        dialog.style.setProperty('--drag-progress', '0');
      }
      panel.removeEventListener('touchstart', onTouchStart);
      panel.removeEventListener('touchmove', onTouchMove);
      panel.removeEventListener('touchend', onTouchEnd);
      panel.removeEventListener('touchcancel', onTouchEnd);
      panel.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [rendered, isOpen, canDrag, finalizeClose]);

  if (!rendered) return null;

  const handleBackdropClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (!onClose) return;
    if (e.target === dialogRef.current) {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      data-dialog-variant={resolvedVariant}
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
      onClick={handleBackdropClick}
      className={`swm-dialog m-0 h-dvh w-dvw max-h-none max-w-none overflow-clip bg-transparent p-0 text-inherit outline-none ${
        isSheet
          ? 'swm-dialog-sheet items-end justify-center pt-[max(0.75rem,env(safe-area-inset-top))] sm:items-center sm:p-4'
          : 'swm-dialog-modal items-center justify-center px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4'
      }`}
    >
      <div
        ref={panelRef}
        className={`swm-dialog-panel overscroll-contain ${containerClassName}`}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </dialog>
  );
}
