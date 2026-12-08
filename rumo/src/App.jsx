import { useRoute } from './router.js';
import { Painel } from './views/Painel.jsx';
import { NovaPasta } from './views/NovaPasta.jsx';
import { Pasta } from './views/Pasta.jsx';
import { Ajustes } from './views/Ajustes.jsx';

function View({ path }) {
  if (path === '/') return <Painel />;
  if (path === '/pastas/nova') return <NovaPasta />;
  const m = path.match(/^\/pastas\/([\w-]+)$/);
  if (m) return <Pasta id={m[1]} />;
  if (path === '/ajustes') return <Ajustes />;
  return (
    <section class="card">
      <h1>Página não encontrada</h1>
      <a class="btn" href="#/">Voltar ao painel</a>
    </section>
  );
}

export function App() {
  const path = useRoute();
  const tab = path === '/ajustes' ? 'ajustes' : 'painel';
  return (
    <>
      <a class="skip" href="#conteudo" onClick={(e) => { e.preventDefault(); document.getElementById('conteudo')?.focus(); }}>
        Pular para o conteúdo
      </a>
      <header class="topbar">
        <a class="brand" href="#/">Rumo</a>
        <nav aria-label="Principal">
          <a href="#/" aria-current={tab === 'painel' ? 'page' : undefined}>Painel</a>
          <a href="#/ajustes" aria-current={tab === 'ajustes' ? 'page' : undefined}>Ajustes</a>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <View path={path} key={path} />
      </main>
    </>
  );
}
