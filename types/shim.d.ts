// Minimal declarations so core and engine type-check without @types/react installed.
declare module 'react' { const React: any; export default React; export const useState: any, useEffect: any, useRef: any, useMemo: any, useReducer: any; export function useSyncExternalStore<T>(s: (f: () => void) => () => void, g: () => T): T; }
declare module 'react/jsx-runtime';
declare module 'react-dom/client';
declare module 'react-icons/lu';
