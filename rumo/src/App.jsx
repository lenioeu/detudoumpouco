import { lazy, Suspense } from 'preact/compat';
import { useRoute } from './router.js';
import { Painel } from './views/Painel.jsx';
import { NovaPasta } from './views/NovaPasta.jsx';
import { Pasta } from './views/Pasta.jsx';
import { Ajustes } from './views/Ajustes.jsx';
import { Biblioteca } from './views/Biblioteca.jsx';
import { Sessao } from './views/Sessao.jsx';
import { FimSessao } from './views/FimSessao.jsx';
import { Revisoes } from './views/Revisoes.jsx';
import { Questoes, Praticar } from './views/Questoes.jsx';
import { Erros } from './views/Erros.jsx';

// O leitor (PDF.js) só é baixado quando aberto.
const Leitor = lazy(() => import('./views/Leitor.jsx').then((m) => ({ default: m.Leitor })));

function View({ path, query }) {
  if (path === '/') return <Painel />;
  if (path === '/pastas/nova') return <NovaPasta />;
  let m = path.match(/^\/pastas\/([\w-]+)$/);
  if (m) return <Pasta id={m[1]} />;
  if (path === '/pdfs') return <Biblioteca />;
  m = path.match(/^\/pdfs\/([\w-]+)$/);
  if (m) {
    return (
      <Suspense fallback={<p class="muted">Abrindo leitor…</p>}>
        <Leitor id={m[1]} query={query} />
      </Suspense>
    );
  }
  if (path === '/ajustes') return <Ajustes />;
  if (path === '/revisoes') return <Revisoes />;
  if (path === '/questoes') return <Questoes query={query} />;
  if (path === '/questoes/erros') return <Erros query={query} />;
  if (path === '/questoes/praticar') return <Praticar query={query} />;
  m = path.match(/^\/sessao\/([\w-]+)\/fim$/);
  if (m) return <FimSessao id={m[1]} />;
  return (
    <section class="card">
      <h1>Página não encontrada</h1>
      <a class="btn" href="#/">Voltar ao painel</a>
    </section>
  );
}

const TABS = [
  ['painel', '#/', 'Painel'],
  ['revisoes', '#/revisoes', 'Revisões'],
  ['questoes', '#/questoes', 'Questões'],
  ['pdfs', '#/pdfs', 'PDFs'],
  ['ajustes', '#/ajustes', 'Ajustes'],
];

export function App() {
  const { path, query } = useRoute();
  const tab = path.startsWith('/pdfs') ? 'pdfs' : path === '/ajustes' ? 'ajustes' : path === '/revisoes' ? 'revisoes' : path.startsWith('/questoes') ? 'questoes' : 'painel';
  const reader = /^\/pdfs\/[\w-]+$/.test(path);
  // Modo foco: tela cheia, sem a navegação do app.
  if (path === '/sessao') {
    return (
      <main id="conteudo" tabIndex={-1} class="focus-main">
        <Sessao />
      </main>
    );
  }
  return (
    <>
      <a class="skip" href="#conteudo" onClick={(e) => { e.preventDefault(); document.getElementById('conteudo')?.focus(); }}>
        Pular para o conteúdo
      </a>
      <header class="topbar">
        <a class="brand" href="#/">Rumo</a>
        <nav aria-label="Principal">
          {TABS.map(([k, href, label]) => (
            <a href={href} aria-current={tab === k ? 'page' : undefined}>{label}</a>
          ))}
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1} class={reader ? 'reader-main' : ''}>
        <View path={path} query={query} key={path} />
      </main>
    </>
  );
}
