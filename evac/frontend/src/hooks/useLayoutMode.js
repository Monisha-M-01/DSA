import { useEffect, useState } from 'react';

function computeLayout() {
  if (typeof window === 'undefined') {
    return { layoutMode: 'desktop', isTouch: false };
  }

  const w = window.innerWidth;
  const h = window.innerHeight;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const isTouch = coarse || 'ontouchstart' in window;

  let layoutMode = 'desktop';
  if (h < 500 && (w < 1024 || coarse)) {
    layoutMode = 'phone-landscape';
  } else if ((coarse && w < 900) || w < 768) {
    layoutMode = 'phone';
  } else if (w >= 768 && w < 1024) {
    layoutMode = 'tablet';
  }

  return { layoutMode, isTouch };
}

export function useLayoutMode() {
  const [info, setInfo] = useState(computeLayout);

  useEffect(() => {
    const queries = [
      window.matchMedia('(max-width: 767px)'),
      window.matchMedia('(min-width: 768px) and (max-width: 1023px)'),
      window.matchMedia('(min-width: 1024px)'),
      window.matchMedia('(max-height: 499px)'),
      window.matchMedia('(pointer: coarse)'),
    ];

    const update = () => {
      const next = computeLayout();
      setInfo((prev) =>
        prev.layoutMode === next.layoutMode && prev.isTouch === next.isTouch ? prev : next
      );
    };

    queries.forEach((mq) => mq.addEventListener('change', update));
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);

    return () => {
      queries.forEach((mq) => mq.removeEventListener('change', update));
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  return info;
}
