import { useEffect, useState } from 'react';

/** True while the CSS media query matches (e.g. '(max-width: 639px)'); follows resizes and rotation. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** Phone-sized screen (below Tailwind's `sm` breakpoint). */
export const useIsPhone = () => useMediaQuery('(max-width: 639px)');
