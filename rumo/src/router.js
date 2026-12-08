import { useEffect, useState } from 'preact/hooks';

// Roteamento por hash: #/ , #/pastas/nova , #/pastas/:id , #/ajustes
export function useRoute() {
  const read = () => (location.hash.replace(/^#/, '') || '/');
  const [path, setPath] = useState(read);
  useEffect(() => {
    const on = () => { setPath(read()); window.scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return path;
}

export const go = (path) => { location.hash = path; };
