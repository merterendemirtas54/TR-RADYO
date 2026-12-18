import { useEffect } from 'react';

let lockCount = 0;
let savedScrollY = 0;
let fixedLockApplied = false;
let lastTouchX = 0;
let lastTouchY = 0;
let listenersAttached = false;

function isInteractiveControl(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input, textarea, select, [role="slider"]'));
}

function findScrollableY(target: EventTarget | null): HTMLElement | null {
  let node = target instanceof Element ? target : null;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node instanceof HTMLElement && node.scrollHeight > node.clientHeight + 1) {
      const style = window.getComputedStyle(node);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
        return node;
      }
    }
    node = node.parentElement;
  }
  return null;
}

function findScrollableX(target: EventTarget | null): HTMLElement | null {
  let node = target instanceof Element ? target : null;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node instanceof HTMLElement && node.scrollWidth > node.clientWidth + 1) {
      const style = window.getComputedStyle(node);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
        return node;
      }
    }
    node = node.parentElement;
  }
  return null;
}

function onTouchStart(e: TouchEvent) {
  if (e.touches.length === 1) {
    lastTouchX = e.touches[0].clientX;
    lastTouchY = e.touches[0].clientY;
  }
}

function onTouchMove(e: TouchEvent) {
  if (lockCount === 0 || e.touches.length !== 1) return;
  if (isInteractiveControl(e.target)) return;

  const curX = e.touches[0].clientX;
  const curY = e.touches[0].clientY;
  const dx = curX - lastTouchX;
  const dy = curY - lastTouchY;
  lastTouchX = curX;
  lastTouchY = curY;

  if (Math.abs(dx) > Math.abs(dy)) {
    const scrollerX = findScrollableX(e.target);
    if (scrollerX) return;
  }

  const scrollerY = findScrollableY(e.target);
  if (!scrollerY) {
    e.preventDefault();
    return;
  }

  const atTop = scrollerY.scrollTop <= 0;
  const atBottom = scrollerY.scrollTop + scrollerY.clientHeight >= scrollerY.scrollHeight - 1;
  if ((dy > 0 && atTop) || (dy < 0 && atBottom)) {
    e.preventDefault();
  }
}

export function acquireScrollLock(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  if (lockCount === 0) {
    const html = document.documentElement;
    const body = document.body;
    savedScrollY = window.scrollY || window.pageYOffset || 0;
    const scrollbarGap = Math.max(0, window.innerWidth - html.clientWidth);
    const isMobileOrTouch =
      window.innerWidth < 1024 || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

    html.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';

    if (isMobileOrTouch) {
      fixedLockApplied = true;
      body.style.position = 'fixed';
      body.style.top = `-${savedScrollY}px`;
      body.style.left = '0';
      body.style.right = '0';
      body.style.width = '100%';
    } else {
      fixedLockApplied = false;
      if (scrollbarGap > 0) {
        body.style.paddingRight = `${scrollbarGap}px`;
      }
    }

    if (!listenersAttached) {
      document.addEventListener('touchstart', onTouchStart, { passive: true });
      document.addEventListener('touchmove', onTouchMove, { passive: false });
      listenersAttached = true;
    }
  }

  lockCount += 1;
  let released = false;

  return () => {
    if (released) return;
    released = true;
    lockCount = Math.max(0, lockCount - 1);

    if (lockCount === 0) {
      const html = document.documentElement;
      const body = document.body;
      html.style.overflow = '';
      html.style.overscrollBehavior = '';
      body.style.overflow = '';
      body.style.overscrollBehavior = '';
      body.style.position = '';
      body.style.top = '';
      body.style.left = '';
      body.style.right = '';
      body.style.width = '';
      body.style.paddingRight = '';

      if (listenersAttached) {
        document.removeEventListener('touchstart', onTouchStart);
        document.removeEventListener('touchmove', onTouchMove);
        listenersAttached = false;
      }

      if (fixedLockApplied) {
        fixedLockApplied = false;
        window.scrollTo(0, savedScrollY);
      }
    }
  };
}

export function useScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    return acquireScrollLock();
  }, [locked]);
}
