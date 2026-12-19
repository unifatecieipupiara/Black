import { FIREBASE_CONFIG } from './config.js?v=202612191443';
import { criarArmazenamento } from './armazenamento.js?v=202612191443';
import { abrirDados, ChaveIncorreta, formatoDeChaveValido } from './cofre.js?v=202612191443';
import Sortable from './vendor/sortable.esm.js?v=202612191443';
import {
  $,
  esc,
  normalizar,
  slug,
  toast,
  copiar,
  digitos,
  formatarTelefone,
  numeroWhats,
  NO_ANDROID,
  linkWhats,
  alvoWhats,
  dataHora,
  primeiroNome,
  POLOS,
} from './util.js?v=202612191443';

// Dados da campanha: só existem depois do login (vêm criptografados — ver cofre.js).
let POLO = {};
let GRUPOS = []; // grupos de valor da Graduação (mensalidade de cada grupo)
let TIPOS_COM_GRUPOS = [];
let OBSERVACOES = {};
let CAMPANHA = null;
const ID_CAMPANHA = '__campanha';
let TIPOS = [];
let tipoPorId = {};
let cursos = [];
let cursoPorId = {};
let LINKS_UTEIS = [];
// Matrizes curriculares (PDFs em matrizes/, lista em matrizes/indice.json): só cursos de Graduação.
let matrizesDisponiveis = new Set();
let matrizAberta = null; // { curso, url, nomeArquivo }
let VALOR_MATRICULA = null; // { graduacao: 50, pos: 30 }: valor pago ao colaborador por matrícula
let METAS_INICIAIS = null; // metas dos dados da campanha (valem até a gestora salvar outras no painel)

// ---------------------------------------------------------------- base

// Etapas do funil de leads. "Sem retorno" saiu do funil: esses leads aparecem em "Entrar em contato".
const STATUS = [
  { id: 'contatar', nome: 'Entrar em contato' },
  { id: 'andamento', nome: 'Em andamento' },
  { id: 'matriculado', nome: 'Matriculado' },
  { id: 'perdido', nome: 'Perdido' },
];
const statusPorId = Object.fromEntries(STATUS.map((s) => [s.id, s]));
const statusDe = (lead) => (statusPorId[lead?.status] ? lead.status : 'contatar');
const indiceStatus = (id) => STATUS.findIndex((s) => s.id === id);
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const dataCurta = (ms) => (ms ? new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '');


function aplicarDados(d) {
  POLO = d.POLO || {};
  GRUPOS = d.GRUPOS || d.GRUPOS_BLACK || [];
  TIPOS_COM_GRUPOS = d.TIPOS_COM_GRUPOS || [];
  OBSERVACOES = d.OBSERVACOES || {};
  CAMPANHA = d.CAMPANHA || null;
  TIPOS = d.TIPOS || [];
  tipoPorId = Object.fromEntries(TIPOS.map((t) => [t.id, t]));
  cursos = (d.CURSOS || [])
    .map((c) => ({ ...c, id: c.id || slug(`${c.tipo}-${c.nome}-${c.grau || ''}`) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  cursoPorId = Object.fromEntries(cursos.map((c) => [c.id, c]));
  LINKS_UTEIS = Array.isArray(d.LINKS_UTEIS) ? d.LINKS_UTEIS.filter((l) => l && l.url) : [];
  VALOR_MATRICULA = d.VALOR_MATRICULA || null;
  METAS_INICIAIS = d.METAS || null;
}

// ---------------------------------------------------------------- valores

const reais = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');

// Grupo: "valor" é a mensalidade (com pontualidade); "promo" (opcional) é um preço de campanha
// mostrado como "de valor por promo". Os nomes antigos "de"/"por" continuam valendo.
const valorGrupo = (g) => g.valor ?? g.de;
const promoGrupo = (g) => (typeof (g.promo ?? g.por) === 'number' ? g.promo ?? g.por : null);
const promoDoCurso = (c) => (typeof (c.valorPromo ?? c.valorBlack) === 'number' ? c.valorPromo ?? c.valorBlack : null);

function grupoCurso(c) {
  if (!TIPOS_COM_GRUPOS.includes(c.tipo) || typeof c.valorNormal !== 'number') return null;
  return GRUPOS.find((g) => Math.abs(valorGrupo(g) - c.valorNormal) < 0.005) || null;
}

// A campanha tem preço promocional ("de/por")? Se não, o valor do curso já é o da campanha.
const campanhaComPromo = () => GRUPOS.some((g) => promoGrupo(g) !== null) || cursos.some((c) => promoDoCurso(c) !== null);

function precoCurso(c) {
  const normal = typeof c.valorNormal === 'number' ? c.valorNormal : null;
  if (normal === null) return { normal: null, promo: null };
  const promo = promoDoCurso(c) ?? (grupoCurso(c) ? promoGrupo(grupoCurso(c)) : null);
  return { normal, promo: promo !== null && promo < normal ? promo : null };
}

// 1ª mensalidade: texto fixo ("Janeiro") ou lista por data da matrícula:
// [{ ate: 'AAAA-MM-DD', mes: 'Janeiro' }, { mes: 'Fevereiro' }] → vale a 1ª faixa cuja data ainda não passou.
const hojeISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
function primeiraMensalidade(tipo, hoje = hojeISO()) {
  const pm = tipo?.primeiraMensalidade;
  if (!Array.isArray(pm)) return pm || '';
  return (pm.find((f) => !f.ate || hoje <= f.ate) || pm[pm.length - 1] || {}).mes || '';
}
const dataBR = (iso) => iso.split('-').reverse().join('/');
// Ex.: "Janeiro para matrículas até 10/01/2027 · Fevereiro a partir de 11/01/2027" (para o card do tipo).
function textoPrimeiraMensalidade(tipo) {
  const pm = tipo?.primeiraMensalidade;
  if (!Array.isArray(pm)) return pm || '';
  return pm
    .map((f, i) => {
      const antes = pm[i - 1]?.ate;
      if (f.ate) return `${f.mes} para matrículas ${antes ? `de ${dataBR(proximoDia(antes))} ` : ''}até ${dataBR(f.ate)}`;
      return antes ? `${f.mes} a partir de ${dataBR(proximoDia(antes))}` : f.mes;
    })
    .join(' · ');
}
function proximoDia(iso) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Transferência: só cursos de Graduação de grupos que aceitam transferência.
function aceitaTransferencia(c) {
  return c.tipo === 'graduacao' && Boolean(grupoCurso(c)?.transferencia);
}

function detalhesCurso(c) {
  return ['provaPolo', 'estagio', 'tcc', 'megaPolo']
    .filter((campo) => typeof c[campo] === 'boolean')
    .map((campo) => {
      const chave = c[campo] ? 'sim' : 'nao';
      // Texto próprio do curso (ex.: estágio flexível na 2ª Licenciatura) ou o padrão.
      return c.observacoes?.[campo]?.[chave] ?? OBSERVACOES[campo]?.[chave] ?? '';
    })
    .filter(Boolean);
}

// "Grátis" → "grátis" no meio da frase; valores em R$ ficam como estão.
const textoMatricula = (m) => (/^R\$/.test(m) ? m : String(m).toLowerCase());

const rotuloCurso = (c) => (c.grau ? `${c.nome} – ${c.grau}` : c.nome);

const estado = {
  aba: 'cursos',
  filtroTipo: 'todos',
  filtroArea: 'todas',
  buscaCurso: '',
  store: null,
  erroStore: null,
  usuario: null,
  carregandoLeads: true,
  semPermissao: false,
  leads: [],
  perfis: {},
  perfisCarregados: false,
  mesPlacar: { ano: new Date().getFullYear(), mes: new Date().getMonth() },
  metasSalvas: null, // metas salvas pela gestora (config/metas); sem elas, valem as METAS dos dados
  buscaLead: '',
  editandoId: null,
  registrandoMatricula: false,
  depoimentosPendentes: 0,
};


// ---------------------------------------------------------------- mensagens

// Mensagem geral da campanha (vai com a imagem e o link de todos os cursos).
function mensagemCampanha() {
  if (!CAMPANHA) return '';
  const valores = {
    polo: POLO.nome || '',
    campanha: POLO.campanha || '',
    periodo: POLO.periodo || '',
    link: CAMPANHA.link || '',
    primeiraMensalidade: primeiraMensalidade(tipoPorId.graduacao).toLowerCase(),
  };
  return CAMPANHA.mensagem.replace(/\{(\w+)\}/g, (m, k) => (k in valores ? valores[k] : m)).trim();
}

function montarMensagem({ cursoId, ingresso }) {
  if (cursoId === ID_CAMPANHA) return mensagemCampanha();
  const curso = cursoPorId[cursoId];
  if (!curso) return '';
  const tipo = tipoPorId[ingresso] || tipoPorId[curso.tipo];
  const modelo = curso.mensagem || tipo?.mensagem || '';
  const { normal, promo } = precoCurso(curso);
  const parcelado = typeof curso.valorParcela === 'number';
  const valor = parcelado ? curso.valorParcela : (promo ?? normal);
  let oferta = '';
  if (parcelado) oferta = `*${curso.parcelas}× de ${reais(curso.valorParcela)}*`;
  else if (valor !== null) oferta = promo !== null ? `~${reais(normal)}~ por *${reais(promo)}*` : `*${reais(normal)}*`;
  const valores = {
    curso: curso.nome || '',
    grau: curso.grau || '',
    duracao: curso.duracao || '',
    modalidade: curso.modalidade || 'EAD',
    cargaHoraria: curso.cargaHoraria || '',
    area: curso.area || '',
    lancamento: curso.lancamento || '',
    valor: valor !== null ? reais(valor) : '',
    valorDe: !parcelado && promo !== null ? reais(normal) : '',
    oferta,
    matricula: curso.matricula || tipo?.matricula || '',
    primeiraMensalidade: primeiraMensalidade(tipo),
    detalhes: detalhesCurso(curso).join('\n'),
    polo: POLO.nome,
    campanha: POLO.campanha,
    periodo: POLO.periodo || '',
  };

  const linhas = modelo.split('\n').flatMap((linhaOriginal) => {
    const linha = linhaOriginal;
    const chaves = [...linha.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => k in valores);
    if (chaves.length && chaves.every((k) => !valores[k])) return [];
    return [linha.replace(/\{(\w+)\}/g, (m, k) => (k in valores ? valores[k] : m))];
  });
  return linhas.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------------------------------------------------------------- topo e avisos

// Topo: "titulo"/"subtitulo" dos dados, se houver (o nome do polo segue nas mensagens).
function renderTopo() {
  const titulo = POLO.titulo || POLO.nome;
  const subtitulo = POLO.subtitulo ?? [POLO.campanha, POLO.periodo].filter(Boolean).join(' · ');
  $('#tituloPolo').textContent = titulo;
  $('#subtitulo').textContent = subtitulo;
  $('#subtitulo').hidden = !subtitulo;
  document.title = [POLO.campanha, titulo].filter(Boolean).join(' · ');
  $('#rodape').textContent = [titulo, POLO.campanha].filter(Boolean).join(' · ');
}

function renderAvisos() {
  const avisos = [];
  const pendencias = [];
  const semLink = TIPOS.filter((t) => {
    const links = linksDoTipo(t);
    return !links.length || links.some((l) => !l.url);
  }).map((t) => t.nome);
  const semCupom = TIPOS.filter((t) => !(t.cupons || []).some((c) => c.codigo)).map((t) => t.nome);
  const semCursos = TIPOS.filter((t) => ['graduacao', 'segunda', 'pos'].includes(t.id) && !cursos.some((c) => c.tipo === t.id)).map(
    (t) => t.nome,
  );
  // Só cobra preço promocional quando a campanha usa "de/por".
  const semPromo = campanhaComPromo() ? cursos.filter((c) => precoCurso(c).normal !== null && precoCurso(c).promo === null) : [];
  if (semLink.length) pendencias.push(`link de matrícula (${semLink.join(', ')})`);
  if (semCupom.length) pendencias.push(`cupom (${semCupom.join(', ')})`);
  if (semPromo.length) {
    const nomes = semPromo.map((c) => `${c.nome} (${tipoPorId[c.tipo]?.nome || c.tipo})`);
    pendencias.push(
      `valor da campanha de ${nomes.length > 6 ? `${nomes.length} cursos` : nomes.join(', ')} — aparece o valor normal`,
    );
  }
  if (semCursos.length) pendencias.push(`cursos de ${semCursos.join(', ')}`);
  if (pendencias.length) {
    avisos.push(
      `<div class="aviso aviso-alerta">⚠️ <strong>Ainda falta cadastrar:</strong><ul>${pendencias.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>`,
    );
  }
  if (estado.depoimentosPendentes > 0) {
    const n = estado.depoimentosPendentes;
    avisos.push(
      `<div class="aviso">💬 <strong>${n} ${n > 1 ? 'depoimentos novos esperando' : 'depoimento novo esperando'} aprovação</strong> para aparecer no site. <a href="depoimentos.html">Ver depoimentos</a></div>`,
    );
  }
  if (estado.store?.modo === 'demo') {
    avisos.push(
      '<div class="aviso">ℹ️ <strong>Modo demonstração:</strong> os leads ficam salvos só neste navegador. Depois de configurar o Firebase, eles passam a ser compartilhados entre vocês.</div>',
    );
  }
  $('#avisos').innerHTML = avisos.join('');
}

const ehGestora = () => String(estado.usuario?.email || '').toLowerCase() === 'agaleriacampos@gmail.com';

// Links úteis (ex.: Central de Polos): vêm dos dados da campanha, então só aparecem depois de entrar.
const linksUteisHtml = () =>
  LINKS_UTEIS.map(
    (l) => `<a class="btn btn-topo" href="${esc(l.url)}" target="_blank" rel="noopener">${l.icone ? `${esc(l.icone)} ` : ''}${esc(l.rotulo || 'Abrir')} ↗</a>`,
  ).join('');

function renderUsuario() {
  const el = $('#usuario');
  const { store, usuario } = estado;
  if (!store) {
    el.innerHTML = '';
  } else if (store.modo === 'demo') {
    el.innerHTML = `${linksUteisHtml()}<span class="usuario-nome">Modo demonstração</span>`;
  } else if (usuario) {
    // Atalho para a página de cancelamentos: só para a gestora (as regras do Firestore também garantem isso).
    const n = estado.depoimentosPendentes;
    const depoimentos = `<a class="btn btn-topo" href="depoimentos.html" title="Depoimentos enviados pelo site">💬 Depoimentos${n > 0 ? ` <span class="contador contador-alerta">${n}</span>` : ''}</a>`;
    el.innerHTML = `${linksUteisHtml()}${depoimentos}${ehGestora() ? '<a class="btn btn-topo" href="cancelamentos.html">✖️ Cancelamentos</a>' : ''}
      <button type="button" class="usuario-nome usuario-editar" data-acao="editar-nome" title="${esc(usuario.email)} · toque para editar seu nome">${esc(usuario.nome)} ✏️</button>
      <button type="button" class="btn btn-topo" data-acao="sair">Sair</button>`;
  } else {
    el.innerHTML = '';
  }
}

// ---------------------------------------------------------------- cards de matrícula

// Links de matrícula do tipo: um por polo ("links": LINK IPUPIARA, LINK BARRA DO MENDES).
// Dados antigos, com um link só ("link"), continuam funcionando.
const linksDoTipo = (t) => (Array.isArray(t.links) && t.links.length ? t.links : t.link ? [{ rotulo: 'Acessar link', url: t.link }] : []);

// Cards de matrícula em abas: uma aba por tipo; aparece só o card do tipo escolhido.
const CHAVE_TIPO_MATRICULA = 'bf-tipo-matricula';
let tipoMatriculaAtual = null;
function tipoMatriculaInicial() {
  try {
    const salvo = localStorage.getItem(CHAVE_TIPO_MATRICULA);
    if (tipoPorId[salvo]) return salvo;
  } catch {
    /* sem armazenamento local: tudo bem */
  }
  return TIPOS[0]?.id || null;
}

// Matrícula e 1ª mensalidade do tipo (o que vale hoje fica em destaque).
function resumoTipo(t) {
  const itens = [];
  if (t.matricula) itens.push(`✨ Matrícula: <strong>${esc(t.matricula)}</strong>`);
  if (t.primeiraMensalidade) {
    const porData = Array.isArray(t.primeiraMensalidade);
    const regra = porData ? ` <span class="card-obs-regra">(${esc(textoPrimeiraMensalidade(t))})</span>` : '';
    itens.push(`🗓️ 1ª mensalidade${porData ? ' hoje' : ''}: <strong>${esc(primeiraMensalidade(t))}</strong>${regra}`);
  }
  return itens.length ? `<p class="card-resumo">${itens.join('<br>')}</p>` : '';
}

function cardMatricula(t) {
  const links = linksDoTipo(t);
  const cupons = (t.cupons || []).filter((c) => c.codigo);
  return `
      <article class="card-matricula tipo-${esc(t.id)}" role="tabpanel" aria-label="${esc(t.nome)}">
        <h3 class="card-matr-titulo">${esc(t.nome)}</h3>
        <div class="card-matr-coluna">
          ${t.subtitulo ? `<p class="card-subtitulo">${esc(t.subtitulo)}</p>` : ''}
          ${
            cupons.length
              ? cupons
                  .map(
                    (c) => `
          <div class="cupom">
            <span class="cupom-rotulo">Voucher</span>
            <span class="cupom-codigo">${esc(c.codigo)}</span>
            <button type="button" class="btn btn-mini" data-acao="copiar-cupom" data-codigo="${esc(c.codigo)}" aria-label="Copiar voucher ${esc(c.codigo)}">Copiar</button>
            ${c.descricao ? `<span class="cupom-desc">${esc(c.descricao)}</span>` : ''}
          </div>`,
                  )
                  .join('')
              : '<div class="cupom"><span class="cupom-rotulo">Voucher</span><span class="cupom-codigo">—</span></div>'
          }
        </div>
        <div class="card-matr-coluna">
          <div class="card-links">
            ${
              links.length
                ? links
                    .map((l) =>
                      l.url
                        ? `<a class="btn btn-primario" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.rotulo || 'Acessar link')} ↗</a>`
                        : `<span class="sem-link">${esc(l.rotulo || 'Link')}: ainda não cadastrado</span>`,
                    )
                    .join('')
                : '<span class="sem-link">Link ainda não cadastrado</span>'
            }
          </div>
          ${
            (t.extras || []).some((x) => x.url)
              ? `<div class="card-acoes">${t.extras
                  .filter((x) => x.url)
                  .map((x) => `<a class="btn" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.rotulo || 'Abrir')} ↗</a>`)
                  .join('')}</div>`
              : ''
          }
          ${resumoTipo(t)}
          ${t.obs ? `<p class="card-obs">${esc(t.obs)}</p>` : ''}
        </div>
      </article>`;
}

function renderMatriculas() {
  if (!tipoPorId[tipoMatriculaAtual]) tipoMatriculaAtual = tipoMatriculaInicial();
  $('#abasMatricula').innerHTML = TIPOS.map((t) => {
    const ativa = t.id === tipoMatriculaAtual;
    return `<button type="button" role="tab" class="tipo-${esc(t.id)}${ativa ? ' ativo' : ''}" aria-selected="${ativa}" aria-controls="cardsMatricula" data-acao="ver-tipo-matricula" data-tipo="${esc(t.id)}">${ativa ? '✔ ' : ''}${esc(t.nome)}</button>`;
  }).join('');
  const t = tipoPorId[tipoMatriculaAtual];
  $('#cardsMatricula').innerHTML = t ? cardMatricula(t) : '';
}

function verTipoMatricula(id) {
  if (!tipoPorId[id]) return;
  tipoMatriculaAtual = id;
  try {
    localStorage.setItem(CHAVE_TIPO_MATRICULA, id);
  } catch {
    /* sem armazenamento local: tudo bem */
  }
  renderMatriculas();
}

// ---------------------------------------------------------------- cursos

function renderFiltrosTipo() {
  const usados = TIPOS.filter((t) => cursos.some((c) => c.tipo === t.id));
  const opcoes = [{ id: 'todos', nome: 'Todos' }, ...usados];
  $('#filtrosTipo').innerHTML = opcoes
    .map(
      (t) =>
        `<button type="button" class="chip ${estado.filtroTipo === t.id ? 'ativo' : ''}" data-acao="filtro-tipo" data-tipo="${esc(t.id)}" aria-pressed="${estado.filtroTipo === t.id}">${esc(t.nome)}</button>`,
    )
    .join('');
}

function renderFiltrosArea() {
  const el = $('#filtrosArea');
  const areas = [...new Set(cursos.filter((c) => c.tipo === estado.filtroTipo && c.area).map((c) => c.area))].sort((a, b) =>
    a.localeCompare(b, 'pt-BR'),
  );
  el.hidden = areas.length < 2;
  if (el.hidden) {
    estado.filtroArea = 'todas';
    el.innerHTML = '';
    return;
  }
  if (estado.filtroArea !== 'todas' && !areas.includes(estado.filtroArea)) estado.filtroArea = 'todas';
  el.innerHTML = ['todas', ...areas]
    .map(
      (a) =>
        `<button type="button" class="chip chip-area ${estado.filtroArea === a ? 'ativo' : ''}" data-acao="filtro-area" data-area="${esc(a)}" aria-pressed="${estado.filtroArea === a}">${esc(a === 'todas' ? 'Todas as áreas' : a)}</button>`,
    )
    .join('');
}

// Nº de mensalidades: parcelas (Pós) ou duração × 12 ("3 anos e meio" → 42).
function totalMensalidades(c) {
  if (typeof c.parcelas === 'number') return c.parcelas;
  const m = /^(\d+)\s+anos?(\s+e\s+meio)?/.exec(c.duracao || '');
  return m ? Number(m[1]) * 12 + (m[2] ? 6 : 0) : null;
}

// Só o que o curso tem.
function etiquetasCurso(c) {
  return [
    c.destaque && '★ Destaque',
    c.lancamento && `Lançamento ${c.lancamento}`,
    c.emBreve && 'Em breve',
    c.tcc && 'TCC',
    c.estagio && (c.estagioFlexivel ? 'Estágio flexível' : 'Estágio obrigatório'),
    // Todo curso de graduação tem ao menos uma prova presencial no polo;
    // "Prova Polo: SIM" no Notion = provas frequentes, a cada 3 meses.
    typeof c.provaPolo === 'boolean' && (c.provaPolo ? 'Provas no polo a cada 3 meses' : 'Prova presencial no polo'),
    c.megaPolo && 'Aula presencial no MegaPolo',
    aceitaTransferencia(c) && 'Aceita transferência',
  ].filter(Boolean);
}

// ---------- matriz curricular

// Arquivo da matriz do curso: "<curso>-<grau>.pdf" (ex.: pedagogia-licenciatura.pdf), se existir.
function arquivoMatriz(c) {
  if (c.tipo !== 'graduacao') return null;
  const arquivo = `${slug(c.nome)}-${slug(c.grau || '')}.pdf`;
  return matrizesDisponiveis.has(arquivo) ? arquivo : null;
}

async function carregarMatrizes() {
  try {
    const resposta = await fetch(new URL('matrizes/indice.json', location.href), { cache: 'no-store' });
    if (!resposta.ok) return;
    const { matrizes = [] } = await resposta.json();
    matrizesDisponiveis = new Set(matrizes.map((m) => m.arquivo));
    if (matrizesDisponiveis.size) renderCursos();
  } catch (err) {
    console.warn('Matrizes:', err.message || err);
  }
}

const nomeCursoMatriz = (c) => `${c.nome}${c.grau ? ` (${c.grau})` : ''}`;
const podeEnviarArquivo = () => typeof navigator.canShare === 'function' && typeof File === 'function';

function abrirMatriz(id) {
  const c = cursoPorId[id];
  const arquivo = c && arquivoMatriz(c);
  if (!arquivo) return;
  const url = new URL(`matrizes/${arquivo}`, location.href).href;
  matrizAberta = { curso: c, url, nomeArquivo: `Matriz curricular - ${nomeCursoMatriz(c)}.pdf` };
  $('#dlgMatrizCurso').innerHTML = `<strong>${esc(c.grau ? `${c.grau} em ${c.nome}` : c.nome)}</strong>`;
  $('#matrizAbrir').href = url;
  $('#matrizBaixar').href = url;
  $('#matrizBaixar').setAttribute('download', matrizAberta.nomeArquivo);
  $('#btnMatrizEnviar').hidden = !podeEnviarArquivo();
  $('#dlgMatrizDica').textContent = podeEnviarArquivo()
    ? 'Em "Enviar PDF", escolha o WhatsApp (Business) e a conversa do lead: o PDF vai como arquivo. Ou copie o link com a mensagem e cole na conversa.'
    : 'No computador: baixe o PDF e arraste para a conversa do WhatsApp, ou copie o link com a mensagem e cole na conversa.';
  $('#dlgMatriz').showModal();
}

const textoMatriz = (m) => `📄 Confira a matriz curricular do curso de *${nomeCursoMatriz(m.curso)}* no link abaixo:\n${m.url}`;

// Envia o próprio PDF pelo compartilhamento do celular (WhatsApp recebe como documento).
async function enviarMatriz() {
  const m = matrizAberta;
  if (!m) return;
  try {
    const blob = await (await fetch(m.url)).blob();
    const arquivo = new File([blob], m.nomeArquivo, { type: 'application/pdf' });
    const dados = { files: [arquivo], title: m.nomeArquivo, text: `📄 Matriz curricular do curso de *${nomeCursoMatriz(m.curso)}*` };
    if (!navigator.canShare(dados)) {
      await copiar(textoMatriz(m), 'Este aparelho não envia arquivos por aqui: o link com a mensagem foi copiado.');
      return;
    }
    await navigator.share(dados);
  } catch (err) {
    if (err?.name === 'AbortError') return; // fechou o compartilhamento
    console.error(err);
    await copiar(textoMatriz(m), 'Não foi possível enviar o PDF: o link com a mensagem foi copiado.');
  }
}

function cardCurso(c) {
  const tipo = tipoPorId[c.tipo];
  const parcelado = typeof c.valorParcela === 'number';
  const mensalidades = totalMensalidades(c);
  const sub = parcelado
    ? [c.duracao, c.cargaHoraria].filter(Boolean).join(' · ')
    : [c.duracao, mensalidades ? `${mensalidades} mensalidades` : ''].filter(Boolean).join(' · ');
  const etiquetas = etiquetasCurso(c);
  const { normal, promo } = precoCurso(c);
  const notaValor = promo !== null ? '' : campanhaComPromo() ? 'valor normal' : 'com pontualidade';
  return `
    <article class="card-curso">
      <h4 class="curso-titulo">${c.grau ? `<span class="curso-grau">${esc(c.grau)} em</span> ` : ''}${esc(c.nome)}</h4>
      ${etiquetas.length ? `<ul class="pills">${etiquetas.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
      ${sub ? `<p class="curso-sub">${esc(sub)}</p>` : ''}
      ${
        parcelado
          ? `<p class="preco"><span class="preco-por"><strong>${c.parcelas}× ${reais(c.valorParcela)}</strong></span>${
              c.matricula || tipo?.matricula ? `<span class="preco-nota">+ matrícula ${esc(textoMatricula(c.matricula || tipo.matricula))}</span>` : ''
            }</p>`
          : ''
      }
      ${
        normal !== null
          ? `<p class="preco">${promo !== null ? `<span class="preco-de">de <s>${reais(normal)}</s></span>` : ''}<span class="preco-por">${promo !== null ? 'por ' : ''}<strong>${reais(promo ?? normal)}</strong><span class="preco-mes">/mês</span></span>${notaValor ? `<span class="preco-nota">${notaValor}</span>` : ''}</p>`
          : ''
      }
      <div class="card-acoes">
        <button type="button" class="btn btn-primario" data-acao="copiar-msg" data-curso="${esc(c.id)}">📋 Copiar mensagem</button>
        <button type="button" class="btn" data-acao="abrir-msg" data-curso="${esc(c.id)}">💬 Personalizar</button>
        ${arquivoMatriz(c) ? `<button type="button" class="btn" data-acao="matriz" data-curso="${esc(c.id)}">📄 Matriz</button>` : ''}
      </div>
    </article>`;
}

function renderCursos() {
  renderFiltrosTipo();
  renderFiltrosArea();
  const q = normalizar(estado.buscaCurso.trim());
  const visiveis = cursos.filter(
    (c) =>
      (estado.filtroTipo === 'todos' || c.tipo === estado.filtroTipo) &&
      (estado.filtroArea === 'todas' || c.area === estado.filtroArea) &&
      (!q || normalizar(`${c.nome} ${c.grau || ''} ${c.area || ''} ${tipoPorId[c.tipo]?.nome || ''}`).includes(q)),
  );
  if (!visiveis.length) {
    $('#listaCursos').innerHTML = '<p class="vazio">Nenhum curso encontrado.</p>';
    return;
  }
  $('#listaCursos').innerHTML = TIPOS.map((t) => {
    const doTipo = visiveis.filter((c) => c.tipo === t.id);
    if (!doTipo.length) return '';
    return `<h3 class="grupo-titulo">${esc(t.nome)} <span>(${doTipo.length})</span></h3>
      <div class="grade-cursos">${doTipo.map(cardCurso).join('')}</div>`;
  }).join('');
}

// ---------------------------------------------------------------- campanha (imagem + texto)

// A imagem é baixada uma vez ao abrir o painel, para o compartilhamento ser imediato.
async function prepararImagemCampanha() {
  if (!CAMPANHA?.imagem) return;
  try {
    const resposta = await fetch(CAMPANHA.imagem);
    if (!resposta.ok) throw new Error(`erro ${resposta.status}`);
    const blob = await resposta.blob();
    const nome = CAMPANHA.imagem.split('/').pop() || 'campanha.jpg';
    estado.arquivoCampanha = new File([blob], nome, { type: blob.type || 'image/jpeg' });
  } catch (err) {
    console.error('Imagem da campanha:', err);
  }
  renderCampanha();
}

function podeCompartilharImagem() {
  const arq = estado.arquivoCampanha;
  try {
    return Boolean(arq && navigator.canShare && navigator.canShare({ files: [arq], text: 'x' }));
  } catch {
    return false;
  }
}

const podeCopiarImagem = () => typeof ClipboardItem !== 'undefined' && Boolean(navigator.clipboard?.write);

// comTexto = false: só a imagem (o texto já foi enviado no passo 1 da tela de mensagem).
async function compartilharCampanha(comTexto = true) {
  const texto = mensagemCampanha();
  if (!podeCompartilharImagem()) {
    await copiar(texto, 'Texto copiado! Copie também a imagem e cole os dois no WhatsApp.');
    return;
  }
  try {
    await navigator.share(comTexto ? { files: [estado.arquivoCampanha], text: texto } : { files: [estado.arquivoCampanha] });
  } catch (err) {
    if (err.name !== 'AbortError') toast(`Não foi possível compartilhar: ${err.message || err}`, 'erro');
  }
}

// A área de transferência só aceita PNG: converte a imagem antes de copiar.
async function pngDaCampanha() {
  const arq = estado.arquivoCampanha || (await (await fetch(CAMPANHA.imagem)).blob());
  const bmp = await createImageBitmap(arq);
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  canvas.getContext('2d').drawImage(bmp, 0, 0);
  return new Promise((ok, erro) => canvas.toBlob((b) => (b ? ok(b) : erro(new Error('falha ao gerar PNG'))), 'image/png'));
}

async function copiarImagemCampanha() {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngDaCampanha() })]);
    toast('Imagem copiada! Cole na conversa do WhatsApp (Ctrl+V).');
  } catch (err) {
    console.error(err);
    toast('Não foi possível copiar a imagem. Use "Baixar imagem".', 'erro');
  }
}

function renderCampanha() {
  const el = $('#campanha');
  if (!el) return;
  if (!CAMPANHA) {
    el.innerHTML = '';
    return;
  }
  // Campanha só com texto (sem "imagem" nos dados): sem foto, sem botões de imagem.
  if (!CAMPANHA.imagem) {
    el.innerHTML = `
    <article class="card-campanha sem-imagem">
      <div class="campanha-corpo">
        <h3 class="curso-titulo">📣 ${esc(CAMPANHA.titulo)}</h3>
        <p class="curso-sub">Texto da campanha. Ideal para o primeiro contato.</p>
        <div class="card-acoes">
          <button type="button" class="btn btn-primario" data-acao="campanha-copiar-texto">📋 Copiar texto</button>
          <button type="button" class="btn" data-acao="campanha-personalizar">💬 Personalizar</button>
        </div>
        <p class="campanha-dica">Copie o texto e cole na conversa do WhatsApp, ou toque em “Personalizar” para informar o número do lead e abrir a conversa direto.</p>
      </div>
    </article>`;
    return;
  }
  const compartilhar = podeCompartilharImagem();
  el.innerHTML = `
    <article class="card-campanha">
      <img class="campanha-img" src="${esc(CAMPANHA.imagem)}" alt="Arte da campanha ${esc(POLO.campanha || '')}" loading="lazy">
      <div class="campanha-corpo">
        <h3 class="curso-titulo">📣 ${esc(CAMPANHA.titulo)}</h3>
        <p class="curso-sub">Imagem + texto da campanha. Ideal para o primeiro contato.</p>
        <div class="card-acoes">
          ${compartilhar ? '<button type="button" class="btn btn-primario" data-acao="campanha-enviar">📤 Enviar com imagem</button>' : ''}
          <button type="button" class="btn ${compartilhar ? '' : 'btn-primario'}" data-acao="campanha-copiar-texto">📋 Copiar texto</button>
          ${podeCopiarImagem() ? '<button type="button" class="btn" data-acao="campanha-copiar-imagem">🖼️ Copiar imagem</button>' : ''}
          <button type="button" class="btn" data-acao="campanha-personalizar">💬 Personalizar</button>
          <a class="btn" href="${esc(CAMPANHA.imagem)}" download>⬇ Baixar imagem</a>
        </div>
        <p class="campanha-dica">${
          compartilhar
            ? 'Em “Enviar com imagem”, escolha o WhatsApp Business e a conversa (busque pelo nome ou número): a imagem vai com o texto na legenda. Para um lead novo, use “Personalizar”.'
            : 'No computador: copie a imagem e cole na conversa do WhatsApp (Ctrl+V); depois copie o texto e cole na legenda.'
        }</p>
      </div>
    </article>`;
}

// ---------------------------------------------------------------- leads

function renderContador() {
  const el = $('#contLeads');
  const n = estado.leads.length;
  el.hidden = !n;
  el.textContent = n;
}

function renderLeads() {
  renderContador();
  const elEstado = $('#leadsEstado');
  const elConteudo = $('#leadsConteudo');
  const mostrarEstado = (html) => {
    $('#quadroMatriculas').hidden = true;
    elEstado.innerHTML = html;
    elEstado.hidden = false;
    elConteudo.hidden = true;
  };

  if (estado.erroStore) {
    return mostrarEstado(
      `<p>Não foi possível conectar ao banco de dados.</p><p class="pequeno">${esc(estado.erroStore)}</p><button type="button" class="btn" onclick="location.reload()">Tentar de novo</button>`,
    );
  }
  if (!estado.store) return mostrarEstado('<p>Carregando…</p>');
  if (!estado.usuario) {
    return mostrarEstado(
      '<p>Entre com a sua conta Google para ver e cadastrar os leads.</p><button type="button" class="btn btn-primario" data-acao="entrar">Entrar com Google</button>',
    );
  }
  if (estado.semPermissao) {
    return mostrarEstado(
      `<p><strong>${esc(estado.usuario.email)}</strong> ainda não tem permissão para ver os leads.</p>
       <p class="pequeno">Peça para a gestora incluir este e-mail nas regras do Firestore, ou entre com outra conta.</p>
       <button type="button" class="btn" data-acao="sair">Entrar com outra conta</button>`,
    );
  }
  if (estado.carregandoLeads) return mostrarEstado('<p>Carregando leads…</p>');

  elEstado.hidden = true;
  elConteudo.hidden = false;
  $('#quadroMatriculas').hidden = false;
  $('#btnPolosLote').hidden = !ehGestora();
  renderPlacar();
  renderQuadroLeads();
}

// ---------- placar de matrículas do mês (por usuário)

const qtdMatriculas = (l) => Math.max(1, Math.round(Number(l.matriculas) || 1));

// Tipo de cada matrícula (valor pago ao colaborador: ver VALOR_MATRICULA nos dados da campanha).
// 2ª Graduação e Transferência contam como Graduação.
const TIPOS_MATRICULA = [
  { id: 'graduacao', nome: 'Graduação', icone: '🎓' },
  { id: 'pos', nome: 'Pós-graduação', icone: '📚' },
];
const tipoMatriculaValido = (t) => TIPOS_MATRICULA.some((x) => x.id === t);

// Cada matrícula do lead, com tipo, quem matriculou e quando ("matriculasInfo": [{ tipo, por, porNome, em }]).
// "por" é o uid de quem matriculou; "porNome" só nas antigas sem uid; "em" em milissegundos.
// Assim o mesmo aluno pode ter a 2ª matrícula feita por outra pessoa, em outro dia (e até outro mês).
// Leads de antes desse registro: todas as matrículas com a data e o autor gravados no lead.
function matriculasDoLead(l) {
  if (statusDe(l) !== 'matriculado') return [];
  if (Array.isArray(l.matriculasInfo) && l.matriculasInfo.length) {
    return l.matriculasInfo.slice(0, 20).map((m) => ({
      tipo: tipoMatriculaValido(m?.tipo) ? m.tipo : '',
      por: typeof m?.por === 'string' ? m.por : '',
      porNome: typeof m?.porNome === 'string' ? m.porNome : '',
      em: Number(m?.em) || null,
    }));
  }
  const tipos = Array.isArray(l.matriculasTipos) ? l.matriculasTipos : [];
  const por = l.matriculadoPor || '';
  return Array.from({ length: qtdMatriculas(l) }, (_, i) => ({
    tipo: tipoMatriculaValido(tipos[i]) ? tipos[i] : '',
    por,
    porNome: por ? '' : l.atualizadoPor || '',
    em: quandoMatricula(l),
  }));
}
const autorMatricula = (m) =>
  m.por ? estado.perfis[m.por] || (m.por === estado.usuario?.uid ? estado.usuario.nome : '') || 'Usuário sem nome' : m.porNome || 'Sem registro';
const ultimaMatricula = (l) => Math.max(0, ...matriculasDoLead(l).map((m) => m.em || 0));
const chaveTipo = (t) => (t === 'graduacao' ? 'grad' : t === 'pos' ? 'pos' : 'semTipo');

// Quantas matrículas de cada tipo o lead tem (as antigas, sem tipo, ficam em "semTipo").
function tiposDoLead(l) {
  const c = { n: 0, grad: 0, pos: 0, semTipo: 0 };
  for (const m of matriculasDoLead(l)) {
    c.n += 1;
    c[chaveTipo(m.tipo)] += 1;
  }
  return c;
}

// Polo em que o aluno foi matriculado (campo "polo" do lead; obrigatório ao registrar a matrícula).
const poloPorId = Object.fromEntries(POLOS.map((p) => [p.id, p]));
const poloDoLead = (l) => poloPorId[l?.polo] || null;

// Metas por polo, separadas em Graduação e Pós:
// { padrao: { polo: { graduacao, pos } }, meses: { 'AAAA-MM': { polo: { graduacao, pos } } } }.
// "padrao" vale para todos os meses; um mês em "meses" tem meta própria.
const chaveMes = (ano, mes) => `${ano}-${String(mes + 1).padStart(2, '0')}`;
const qtdMeta = (v) => Math.min(9999, Math.max(0, Math.round(Number(v) || 0)));
const metaPolos = (m) => Object.fromEntries(POLOS.map((p) => [p.id, { graduacao: qtdMeta(m?.[p.id]?.graduacao), pos: qtdMeta(m?.[p.id]?.pos) }]));
function metasAtuais() {
  const base = estado.metasSalvas?.padrao ? estado.metasSalvas : METAS_INICIAIS || {};
  const meses = Object.fromEntries(Object.entries(base.meses || {}).filter(([k]) => /^\d{4}-\d{2}$/.test(k)).map(([k, v]) => [k, metaPolos(v)]));
  return { padrao: metaPolos(base.padrao), meses };
}
function metaDoMes(ano, mes) {
  const { padrao, meses } = metasAtuais();
  const propria = meses[chaveMes(ano, mes)];
  return { valores: propria || padrao, propria: Boolean(propria) };
}

const valorMatriculas = (c) => (VALOR_MATRICULA ? c.grad * (Number(VALOR_MATRICULA.graduacao) || 0) + c.pos * (Number(VALOR_MATRICULA.pos) || 0) : null);

const resumoTipos = (c) =>
  [c.grad && `🎓 ${c.grad} Grad.`, c.pos && `📚 ${c.pos} Pós`, c.semTipo && `⚠️ ${c.semTipo} sem tipo`].filter(Boolean).join(' · ');

// Data e autor da matrícula. Matrículas antigas (antes do registro de data e autor)
// usam a última atualização e quem atualizou o lead.
const quandoMatricula = (l) => l.matriculadoEm || l.atualizadoEm || null;
function noMes(ms, ano, mes) {
  if (!ms) return false;
  const d = new Date(ms);
  return d.getFullYear() === ano && d.getMonth() === mes;
}
// O lead aparece no mês de cada uma das suas matrículas.
const matriculadoNoMes = (l, ano, mes) => matriculasDoLead(l).some((m) => noMes(m.em, ano, mes));

function matriculasDoMes(ano, mes) {
  const porUsuario = new Map();
  const total = { n: 0, grad: 0, pos: 0, semTipo: 0 };
  const vazio = () => ({ n: 0, grad: 0, pos: 0, semTipo: 0 });
  const porPolo = Object.fromEntries(POLOS.map((p) => [p.id, vazio()]));
  const semPolo = vazio();
  // Cada matrícula conta para quem a fez, no mês em que foi feita.
  for (const l of estado.leads) {
    const doPolo = porPolo[poloDoLead(l)?.id] || semPolo;
    for (const m of matriculasDoLead(l)) {
      if (!noMes(m.em, ano, mes)) continue;
      const nome = autorMatricula(m);
      const chave = m.por || `nome:${nome}`;
      if (!porUsuario.has(chave)) porUsuario.set(chave, { nome, uid: m.por || null, n: 0, grad: 0, pos: 0, semTipo: 0 });
      for (const alvo of [porUsuario.get(chave), total, doPolo]) {
        alvo.n += 1;
        alvo[chaveTipo(m.tipo)] += 1;
      }
    }
  }
  return { ranking: [...porUsuario.values()].sort((a, b) => b.n - a.n || a.nome.localeCompare(b.nome, 'pt-BR')), total, porPolo, semPolo };
}

// Quadro "Matrículas e metas" (abaixo dos links de matrícula): matrículas de cada
// colaborador no mês e o andamento da meta de cada polo. ◀ ▶ trocam o mês (e a coluna Matriculado dos leads).
function renderPlacar() {
  const { ano, mes } = estado.mesPlacar;
  const hoje = new Date();
  const ehMesAtual = ano === hoje.getFullYear() && mes === hoje.getMonth();
  const { ranking, total, porPolo, semPolo } = matriculasDoMes(ano, mes);
  // Valor a receber: a gestora vê o de todos; cada colaborador vê só o seu.
  // As matrículas da própria gestora não geram valor (é ela quem paga os colaboradores).
  const u = estado.usuario;
  const meusNomes = new Set([u?.nome, ...(u?.apelidos || [])].filter(Boolean));
  const daGestora = (item) => ehGestora() && (item.uid ? item.uid === u?.uid : meusNomes.has(item.nome));
  const veValor = (item) => VALOR_MATRICULA && !daGestora(item) && (ehGestora() || (item.uid && item.uid === u?.uid));
  // Total a pagar: soma só os colaboradores (sem as matrículas da gestora).
  const aPagar = VALOR_MATRICULA ? ranking.filter((item) => !daGestora(item)).reduce((soma, item) => soma + valorMatriculas(item), 0) : 0;
  const barra = (pct, rotulo, extra = '') =>
    `<div class="meta-barra${extra}" role="progressbar" aria-label="${esc(rotulo)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, pct)}"><span style="width:${Math.min(100, pct)}%"></span></div>`;

  // Colaboradores: mesmo cartão dos polos; a barra é a parte de cada um nas matrículas do mês.
  const blocoColab = (item, i) => {
    const pct = total.n ? Math.round((item.n / total.n) * 100) : 0;
    const info = [veValor(item) && `💰 <strong>${reais(valorMatriculas(item))}</strong> a receber`, `${pct}% das matrículas do mês`].filter(Boolean).join(' · ');
    return `
      <div class="meta-polo colab-item${i === 0 ? ' colab-primeiro' : ''}">
        <div class="meta-linha">
          <span class="meta-nome">${i === 0 ? '🥇 ' : ''}${esc(item.nome)}<span class="placar-tipos">${esc(resumoTipos(item))}</span></span>
          <span class="meta-num">${item.n}</span>
        </div>
        ${barra(pct, `Parte de ${item.nome} nas matrículas do mês`, ' colab-barra')}
        <p class="meta-info">${info}</p>
      </div>`;
  };
  const blocoTotal = () => `
      <div class="meta-polo colab-total">
        <div class="meta-linha">
          <span class="meta-nome">Total do mês<span class="placar-tipos">${esc(resumoTipos(total))}</span></span>
          <span class="meta-num">${total.n}</span>
        </div>
        ${VALOR_MATRICULA && ehGestora() ? `<p class="meta-info">💰 A pagar <strong>${reais(aPagar)}</strong> (soma dos colaboradores; suas matrículas não entram)</p>` : ''}
      </div>`;
  const colaboradores = ranking.length
    ? `<div class="metas-lista">${ranking.map(blocoColab).join('')}${blocoTotal()}</div>`
    : '<p class="pequeno">Nenhuma matrícula registrada neste mês ainda.</p>';

  // Polos: meta de Graduação e de Pós, cada uma com a sua barra.
  const meta = metaDoMes(ano, mes);
  const linhaMeta = (rotulo, feito, alvo, polo) => {
    if (!alvo) return `<div class="meta-tipo"><div class="meta-tipo-linha"><span>${rotulo}</span><span class="meta-tipo-num">${feito}<small> · sem meta</small></span></div></div>`;
    const pct = Math.round((feito / alvo) * 100);
    return `
        <div class="meta-tipo">
          <div class="meta-tipo-linha"><span>${rotulo}</span><span class="meta-tipo-num">${feito}<small> / ${alvo}</small></span></div>
          ${barra(pct, `${rotulo} – meta do polo ${polo}`, feito >= alvo ? ' meta-batida' : '')}
          <p class="meta-info">${feito >= alvo ? `🎉 Meta batida! (${pct}%)` : `${pct}% · faltam <strong>${alvo - feito}</strong>`}</p>
        </div>`;
  };
  const blocoPolo = (p) => {
    const c = porPolo[p.id];
    const m = meta.valores[p.id];
    // Sem total do polo: só a meta de cada tipo de curso.
    return `
      <div class="meta-polo polo-${esc(p.id)}">
        <div class="meta-linha">
          <span class="meta-nome">📍 ${esc(p.curto)}${c.semTipo ? `<span class="placar-tipos">⚠️ ${c.semTipo} sem tipo</span>` : ''}</span>
        </div>
        ${linhaMeta('🎓 Graduação', c.grad, m.graduacao, p.curto)}
        ${linhaMeta('📚 Pós', c.pos, m.pos, p.curto)}
      </div>`;
  };
  const avisos = [
    semPolo.n &&
      `⚠️ ${semPolo.n} ${semPolo.n === 1 ? 'matrícula sem polo (não entra' : 'matrículas sem polo (não entram'} na meta): edite o lead em Matriculado e informe o polo.${
        ehGestora() ? ' <button type="button" class="btn btn-mini" data-acao="polos-lote">📍 Informar polos em lote</button>' : ''
      }`,
    total.semTipo && '⚠️ Matrículas sem tipo não entram no valor: edite o lead em Matriculado e marque Graduação ou Pós.',
  ].filter(Boolean);

  $('#placar').innerHTML = `
    <div class="placar-topo">
      <button type="button" class="btn btn-mini" data-acao="mes-anterior" aria-label="Mês anterior">◀</button>
      <strong>🏆 ${MESES[mes]}/${ano}</strong>
      <button type="button" class="btn btn-mini" data-acao="mes-seguinte" aria-label="Próximo mês" ${ehMesAtual ? 'disabled' : ''}>▶</button>
    </div>
    <div class="placar-grade">
      <div class="placar-bloco">
        <h3 class="placar-subtitulo">👥 Matrículas por colaborador</h3>
        ${colaboradores}
      </div>
      <div class="placar-bloco">
        <h3 class="placar-subtitulo">🎯 Meta de cada polo
          ${ehGestora() ? '<button type="button" class="btn btn-mini" data-acao="editar-metas">✏️ Metas</button>' : ''}
        </h3>
        <div class="metas-lista">${POLOS.map(blocoPolo).join('')}</div>
        <p class="pequeno meta-origem">${meta.propria ? `Meta própria de ${MESES[mes]}/${ano}.` : 'Meta padrão (vale para todos os meses).'}</p>
      </div>
    </div>
    ${avisos.map((a) => `<p class="pequeno placar-aviso">${a}</p>`).join('')}`;
}

// Metas (só a gestora edita): a padrão, de todos os meses, e a do mês escolhido no quadro, se for diferente.
function tabelaMetas(prefixo, valores) {
  return `
    <div class="metas-tabela">
      <span></span><span class="metas-col">🎓 Graduação</span><span class="metas-col">📚 Pós</span>
      ${POLOS.map(
        (p) => `
        <span class="metas-polo">📍 ${esc(p.curto)}</span>
        <input name="${prefixo}-${esc(p.id)}-graduacao" type="number" inputmode="numeric" min="0" max="9999" step="1" value="${valores[p.id].graduacao}" aria-label="${esc(p.curto)}: meta de Graduação">
        <input name="${prefixo}-${esc(p.id)}-pos" type="number" inputmode="numeric" min="0" max="9999" step="1" value="${valores[p.id].pos}" aria-label="${esc(p.curto)}: meta de Pós">`,
      ).join('')}
    </div>`;
}

function abrirMetas() {
  const { ano, mes } = estado.mesPlacar;
  const { padrao, meses } = metasAtuais();
  const propria = meses[chaveMes(ano, mes)];
  $('#listaMetas').innerHTML = `
    <fieldset class="tipos-matricula">
      <legend>Meta padrão (todos os meses)</legend>
      ${tabelaMetas('padrao', padrao)}
    </fieldset>
    <label class="metas-check"><input type="checkbox" id="metaPropria" ${propria ? 'checked' : ''}> ${MESES[mes]}/${ano} tem meta diferente</label>
    <fieldset class="tipos-matricula" id="campoMetaMes" ${propria ? '' : 'hidden'}>
      <legend>Meta só de ${MESES[mes]}/${ano}</legend>
      ${tabelaMetas('mes', propria || padrao)}
    </fieldset>`;
  $('#dlgMetas').showModal();
  $('#listaMetas input[type=number]')?.focus();
}

async function salvarMetas(e) {
  e.preventDefault();
  const { ano, mes } = estado.mesPlacar;
  const f = $('#formMetas');
  const ler = (prefixo) => Object.fromEntries(POLOS.map((p) => [p.id, { graduacao: qtdMeta(f[`${prefixo}-${p.id}-graduacao`].value), pos: qtdMeta(f[`${prefixo}-${p.id}-pos`].value) }]));
  const { meses } = metasAtuais();
  const chave = chaveMes(ano, mes);
  if ($('#metaPropria').checked) meses[chave] = ler('mes');
  else delete meses[chave];
  $('#dlgMetas').close();
  try {
    await estado.store.salvarMetas({ padrao: ler('padrao'), meses });
    toast('Metas salvas');
  } catch (err) {
    console.error(err);
    toast(`Erro ao salvar as metas: ${err.message || err}`, 'erro');
  }
}

// ---------- polos em lote (só a gestora): cola uma lista e informa o polo dos matriculados

const PALAVRAS_FRACAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
const tokensNome = (t) => normalizar(t).split(/[^a-z]+/).filter((x) => x.length > 1 && !PALAVRAS_FRACAS.has(x));
const RE_TELEFONE = /(?:\+?55[\s.-]*)?\(?\d{2}\)?[\s.-]*9?[\s.-]*\d{4}[\s.-]*\d{4}/;
const fimTelefone = (t) => digitos(t).slice(-8);

// Polo citado no texto (ou null).
function poloNoTexto(t) {
  const n = normalizar(t);
  if (/\bipupiara\b/.test(n)) return 'ipupiara';
  if (/\bbarra\b/.test(n)) return 'barra-do-mendes'; // "Mendes" sozinho pode ser sobrenome
  return null;
}
// Tira do texto o polo e palavras que não são do nome do aluno.
const limparPolo = (t) =>
  normalizar(t)
    .replace(/\bbarra\s+do\s+mendes\b|\bbarra\b|\bipupiara\b|\bpolo\b|\bunifatecie\b|\bbahia\b|\bba\b/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .trim();

// Uma linha da lista → itens { texto, polo }. Linha só com o polo vale para as linhas de baixo.
function lerListaPolos(texto) {
  const itens = [];
  let poloAtual = null;
  for (const bruta of String(texto).split(/\r?\n/)) {
    const linha = bruta.trim();
    if (!linha) continue;
    let partes = [linha];
    let poloDaLinha = poloNoTexto(linha);
    // "Ipupiara: Ana, Bia e Caio"
    const doisPontos = linha.indexOf(':');
    if (doisPontos > 0 && poloNoTexto(linha.slice(0, doisPontos)) && !limparPolo(linha.slice(0, doisPontos))) {
      poloDaLinha = poloNoTexto(linha.slice(0, doisPontos));
      partes = linha.slice(doisPontos + 1).split(/[,;]|\s+e\s+/);
      if (!partes.some((x) => x.trim())) {
        poloAtual = poloDaLinha;
        continue;
      }
    }
    for (const parte of partes.map((x) => x.trim()).filter(Boolean)) {
      const telefone = parte.match(RE_TELEFONE)?.[0] || '';
      const nome = limparPolo(parte.replace(RE_TELEFONE, ' '));
      if (!nome && !telefone) {
        if (poloDaLinha) poloAtual = poloDaLinha; // cabeçalho: "Polo Ipupiara"
        continue;
      }
      itens.push({ texto: parte, telefone, nome, polo: poloNoTexto(parte) || poloDaLinha || poloAtual });
    }
  }
  return itens;
}

// Acha o lead matriculado de cada item: pelo WhatsApp, senão pelo nome.
function acharLeadDaLista(item, matriculados) {
  if (item.telefone) {
    const achados = matriculados.filter((l) => fimTelefone(l.telefone) === fimTelefone(item.telefone));
    if (achados.length) return achados;
  }
  const doItem = tokensNome(item.nome);
  if (!doItem.length) return [];
  const exatos = matriculados.filter((l) => l.nome && normalizar(l.nome).trim() === doItem.join(' '));
  if (exatos.length) return exatos;
  const contem = (a, b) => a.length && a.every((t) => b.includes(t));
  const candidatos = matriculados.filter((l) => {
    const doLead = tokensNome(l.nome);
    return contem(doLead, doItem) || contem(doItem, doLead);
  });
  if (candidatos.length < 2) return candidatos;
  // Mais de um: fica com o nome mais completo, se só um for o mais completo.
  const maior = Math.max(...candidatos.map((l) => tokensNome(l.nome).filter((t) => doItem.includes(t)).length));
  return candidatos.filter((l) => tokensNome(l.nome).filter((t) => doItem.includes(t)).length === maior);
}

let previaPolos = [];
function conferirPolos() {
  const matriculados = estado.leads.filter((l) => statusDe(l) === 'matriculado');
  const itens = lerListaPolos($('#polosTexto').value);
  const porLead = new Map();
  const linhas = itens.map((item) => {
    if (!item.polo) return { item, situacao: 'sem-polo' };
    const achados = acharLeadDaLista(item, matriculados);
    if (!achados.length) return { item, situacao: 'nao-achado' };
    if (achados.length > 1) return { item, situacao: 'varios', achados };
    const lead = achados[0];
    if (porLead.has(lead.id) && porLead.get(lead.id) !== item.polo) return { item, lead, situacao: 'conflito' };
    porLead.set(lead.id, item.polo);
    return { item, lead, situacao: lead.polo === item.polo ? 'ja-certo' : 'salvar' };
  });
  // Mesmo aluno em duas linhas com polos diferentes: não salva nenhuma das duas.
  for (const l of linhas) if (l.situacao === 'conflito') for (const o of linhas) if (o.lead?.id === l.lead.id) o.situacao = 'conflito';
  previaPolos = linhas.filter((l) => l.situacao === 'salvar');

  const nomePolo = (id) => poloPorId[id]?.curto || '—';
  const quem = (l) => `${esc(l.nome || l.telefone)}${l.nome ? ` <span class="polos-tel">${esc(l.telefone)}</span>` : ''}`;
  const grupo = (titulo, lista, linha) =>
    lista.length ? `<details class="polos-grupo" ${titulo.startsWith('✅') || titulo.startsWith('⚠️') ? 'open' : ''}><summary>${titulo} (${lista.length})</summary><ul>${lista.map(linha).join('')}</ul></details>` : '';
  const por = (sit) => linhas.filter((l) => l.situacao === sit);
  const naLista = new Set(linhas.map((l) => l.lead?.id).filter(Boolean));
  const faltando = matriculados.filter((l) => !poloDoLead(l) && !naLista.has(l.id));
  $('#polosPrevia').innerHTML =
    (linhas.length ? '' : '<p class="pequeno">Nenhum aluno encontrado no texto.</p>') +
    grupo('✅ Vai salvar', por('salvar'), (l) => `<li>${quem(l.lead)} → <strong>📍 ${esc(nomePolo(l.item.polo))}</strong>${l.lead.polo ? ` <span class="pequeno">(estava ${esc(nomePolo(l.lead.polo))})</span>` : ''}</li>`) +
    grupo('⚠️ Não encontrado entre os matriculados', por('nao-achado'), (l) => `<li>${esc(l.item.texto)}</li>`) +
    grupo('⚠️ Mais de um lead parecido (edite um por um)', por('varios'), (l) => `<li>${esc(l.item.texto)} → ${l.achados.map(quem).join(' · ')}</li>`) +
    grupo('⚠️ Linha sem polo', por('sem-polo'), (l) => `<li>${esc(l.item.texto)}</li>`) +
    grupo('⚠️ Mesmo aluno com polos diferentes', por('conflito'), (l) => `<li>${esc(l.item.texto)}</li>`) +
    grupo('✔️ Já estava com esse polo', por('ja-certo'), (l) => `<li>${quem(l.lead)} → 📍 ${esc(nomePolo(l.item.polo))}</li>`) +
    grupo('ℹ️ Matriculados ainda sem polo (não estão na lista)', faltando, (l) => `<li>${quem(l)} <span class="pequeno">· ${esc(dataCurta(ultimaMatricula(l)))}</span></li>`);
  $('#polosPrevia').hidden = false;
  const botao = $('#polosAplicar');
  botao.disabled = !previaPolos.length;
  botao.textContent = previaPolos.length ? `Salvar ${previaPolos.length} ${previaPolos.length === 1 ? 'polo' : 'polos'}` : 'Salvar polos';
}

function abrirPolos() {
  previaPolos = [];
  $('#polosTexto').value = '';
  $('#polosPrevia').hidden = true;
  $('#polosAplicar').disabled = true;
  $('#polosAplicar').textContent = 'Salvar polos';
  $('#dlgPolos').showModal();
  $('#polosTexto').focus();
}

// Campos e valores que as regras do Firestore aceitam num lead (firestore.rules → leadValido).
// Serve para explicar por que o Firebase recusou salvar um lead.
const CAMPOS_LEAD = ['nome', 'telefone', 'status', 'obs', 'matriculas', 'matriculasTipos', 'matriculasInfo', 'matriculadoEm', 'matriculadoPor', 'polo', 'criadoEm', 'criadoPor', 'atualizadoEm', 'atualizadoPor'];
const STATUS_REGRAS = ['contatar', 'andamento', 'sem_retorno', 'matriculado', 'perdido'];
function problemasDoLead(l) {
  const p = [];
  const extras = Object.keys(l).filter((k) => k !== 'id' && !CAMPOS_LEAD.includes(k));
  if (extras.length) p.push(`campo que as regras não aceitam: ${extras.join(', ')}`);
  if (typeof l.telefone !== 'string' || !l.telefone.length || l.telefone.length > 40) p.push('WhatsApp vazio ou inválido');
  if (!STATUS_REGRAS.includes(l.status)) p.push(`status "${l.status ?? 'vazio'}"`);
  if ('nome' in l && (typeof l.nome !== 'string' || l.nome.length > 200)) p.push('nome inválido');
  if ('matriculas' in l && !(Number.isInteger(l.matriculas) && l.matriculas >= 0 && l.matriculas <= 20)) p.push(`quantidade de matrículas "${l.matriculas}"`);
  if ('matriculasTipos' in l && !(Array.isArray(l.matriculasTipos) && l.matriculasTipos.length <= 20)) p.push('tipos de matrícula inválidos');
  if ('matriculadoPor' in l && !(typeof l.matriculadoPor === 'string' && l.matriculadoPor.length <= 128)) p.push('autor da matrícula inválido');
  if ('obs' in l && !(typeof l.obs === 'string' && l.obs.length <= 2000)) p.push('observação inválida');
  return p;
}

async function aplicarPolos() {
  const lista = previaPolos;
  if (!lista.length) return;
  const botao = $('#polosAplicar');
  botao.disabled = true;
  let feitos = 0;
  const falhas = [];
  // Grava só o polo: a data e o autor da matrícula (e a última atualização) não mudam.
  // Um lead que falha não impede os outros.
  for (const [i, l] of lista.entries()) {
    botao.textContent = `Salvando ${i + 1} de ${lista.length}…`;
    try {
      await estado.store.definirPolo(l.lead.id, l.item.polo);
      feitos += 1;
    } catch (err) {
      console.error('Polo de', l.lead.nome || l.lead.telefone, err);
      falhas.push({ ...l, err });
    }
  }
  if (!falhas.length) {
    $('#dlgPolos').close();
    toast(`Polo informado em ${feitos} ${feitos === 1 ? 'matrícula' : 'matrículas'}`);
    return;
  }
  // Mostra o motivo de cada falha e deixa tentar de novo só as que falharam.
  previaPolos = falhas.map(({ err, ...l }) => l);
  const motivo = (f) => {
    if (f.err.code !== 'permission-denied') return esc(f.err.message || String(f.err));
    const problemas = problemasDoLead(f.lead);
    return problemas.length ? `o lead tem dado fora das regras: ${esc(problemas.join('; '))}` : 'o Firebase recusou o polo (regras)';
  };
  const peloPolo = falhas.filter((f) => f.err.code === 'permission-denied' && !problemasDoLead(f.lead).length);
  $('#polosPrevia').innerHTML = `
    <p class="polos-resultado">${feitos ? `✅ Polo salvo em ${feitos} ${feitos === 1 ? 'matrícula' : 'matrículas'}. ` : ''}❌ ${falhas.length} não ${falhas.length === 1 ? 'foi salva' : 'foram salvas'}:</p>
    <ul class="polos-falhas">${falhas.map((f) => `<li><strong>${esc(f.lead.nome || f.lead.telefone)}</strong> → ${motivo(f)}</li>`).join('')}</ul>
    ${
      peloPolo.length
        ? `<div class="polos-regras">
            <p><strong>O Firebase não aceitou o campo "polo".</strong> As regras publicadas ainda não têm o polo nos leads. Em Firebase → Firestore Database → <strong>Regras</strong>, dentro de <code>function leadValido()</code>:</p>
            <p>1. A lista de campos precisa terminar a primeira linha com <code>'matriculadoPor', 'polo',</code></p>
            <pre>          'nome', 'telefone', 'status', 'obs', 'matriculas', 'matriculasTipos', 'matriculadoEm', 'matriculadoPor', 'polo',</pre>
            <p>2. E, logo abaixo da linha do <code>matriculadoPor</code>, esta linha:</p>
            <pre>        && (!('polo' in d) || d.polo in ['ipupiara', 'barra-do-mendes'])</pre>
            <p>Depois de publicar, espere 1 minuto e clique em “Tentar de novo”.</p>
          </div>`
        : ''
    }`;
  $('#polosPrevia').hidden = false;
  botao.disabled = false;
  botao.textContent = `Tentar de novo (${falhas.length})`;
}

// ---------- funil

function linhaTiposLead(l) {
  const c = tiposDoLead(l);
  const polo = poloDoLead(l);
  const linhaPolo = polo
    ? `<span class="cob-polo polo-${esc(polo.id)}">📍 ${esc(polo.curto)}</span>`
    : `<button type="button" class="cob-sem-data lead-sem-tipo" data-acao="editar-lead" data-id="${esc(l.id)}">⚠️ Informar o polo da matrícula</button>`;
  const rotulo = { graduacao: '🎓 Grad.', pos: '📚 Pós' };
  const linhas = matriculasDoLead(l)
    .map((m) => `<li>${rotulo[m.tipo] || '⚠️ sem tipo'} · ${esc(primeiroNome(autorMatricula(m)))}${m.em ? ` · ${esc(dataCurta(m.em))}` : ''}</li>`)
    .join('');
  const semTipo = c.semTipo
    ? `<button type="button" class="cob-sem-data lead-sem-tipo" data-acao="editar-lead" data-id="${esc(l.id)}">⚠️ Informar o tipo da matrícula</button>`
    : '';
  return `${linhaPolo}<ul class="lead-matrs" title="Tipo · quem matriculou · data">${linhas}</ul>${semTipo}`;
}

function cardLead(l) {
  const st = statusDe(l);
  const i = indiceStatus(st);
  const tel = l.telefone
    ? `<a class="cob-tel" href="${esc(linkWhats(l.telefone))}"${alvoWhats} title="Abrir conversa no WhatsApp">📱 ${esc(l.telefone)}</a>`
    : '';
  const titulo = l.nome ? esc(l.nome) : l.telefone ? esc(l.telefone) : 'Sem número';
  const n = matriculasDoLead(l).length;
  // Matriculado: data e autor de cada matrícula ficam na lista do card.
  const meta =
    st === 'matriculado'
      ? ''
      : l.atualizadoEm
        ? `Atualizado em ${dataCurta(l.atualizadoEm)}${l.atualizadoPor ? ` por ${esc(primeiroNome(l.atualizadoPor))}` : ''}`
        : '';
  return `
    <article class="cob-card" data-id="${esc(l.id)}">
      <div class="cob-topo">
        <h4>${titulo}</h4>
        ${st === 'matriculado' ? `<span class="cob-qtd lead-matr">${n} ${n === 1 ? 'matrícula' : 'matrículas'}</span>` : ''}
      </div>
      ${st === 'matriculado' ? linhaTiposLead(l) : ''}
      ${tel}
      ${l.obs ? `<p class="cob-obs">${esc(l.obs)}</p>` : ''}
      ${meta ? `<p class="cob-meta" title="Criado em ${esc(dataHora(l.criadoEm))}${l.criadoPor ? ` por ${esc(l.criadoPor)}` : ''}">${meta}</p>` : ''}
      <div class="cob-acoes">
        <a class="btn btn-mini btn-primario" href="${esc(linkWhats(l.telefone))}"${alvoWhats} title="Abrir a conversa no WhatsApp">💬 Mensagem</a>
        <button type="button" class="btn btn-mini" data-acao="editar-lead" data-id="${esc(l.id)}" aria-label="Editar lead">✏️</button>
        ${i > 0 ? `<button type="button" class="btn btn-mini" data-acao="lead-voltar" data-id="${esc(l.id)}" title="Etapa anterior" aria-label="Voltar etapa">◀</button>` : ''}
        ${i < STATUS.length - 1 ? `<button type="button" class="btn btn-mini" data-acao="lead-avancar" data-id="${esc(l.id)}" title="Próxima etapa" aria-label="Avançar etapa">▶</button>` : ''}
      </div>
    </article>`;
}

function renderQuadroLeads() {
  const q = normalizar(estado.buscaLead.trim());
  const qDig = digitos(estado.buscaLead);
  const lista = estado.leads.filter((l) => {
    if (!q) return true;
    return normalizar(`${l.nome || ''} ${l.telefone} ${l.obs || ''}`).includes(q) || (qDig.length >= 3 && digitos(l.telefone).includes(qDig));
  });
  // Matriculado mostra só o mês escolhido no placar (◀ ▶). Na busca, aparecem todos os meses.
  const { ano, mes } = estado.mesPlacar;
  const todosOsMeses = Boolean(q || qDig.length >= 3);
  for (const s of STATUS) {
    const ehMatr = s.id === 'matriculado';
    const daEtapa = lista
      .filter((l) => statusDe(l) === s.id && (!ehMatr || todosOsMeses || matriculadoNoMes(l, ano, mes)))
      .sort((a, b) => (ehMatr ? ultimaMatricula(b) - ultimaMatricula(a) : (b.atualizadoEm || 0) - (a.atualizadoEm || 0)));
    const col = document.querySelector(`#quadroLeads .coluna[data-etapa="${s.id}"]`);
    col.querySelector('.coluna-n').textContent = daEtapa.length;
    if (ehMatr) col.querySelector('.coluna-mes').textContent = todosOsMeses ? '· todos os meses' : `· ${MESES[mes]}/${ano}`;
    const vazio = !estado.leads.length
      ? 'Clique em + Novo lead para começar.'
      : ehMatr && !todosOsMeses
        ? `Nenhuma matrícula em ${MESES[mes]}/${ano}. Use ◀ ▶ em "Matrículas e metas" (acima) para ver outros meses.`
        : 'Nenhum lead aqui.';
    col.querySelector('.coluna-lista').innerHTML = daEtapa.length ? daEtapa.map(cardLead).join('') : `<p class="coluna-vazia">${vazio}</p>`;
  }
}

let arrastarPronto = false;
function prepararArrastarLeads() {
  if (arrastarPronto) return;
  arrastarPronto = true;
  for (const lista of document.querySelectorAll('#quadroLeads .coluna-lista')) {
    Sortable.create(lista, {
      group: 'leads',
      sort: false,
      animation: 150,
      draggable: '.cob-card',
      delay: 200, // no celular, segure um instante antes de arrastar
      delayOnTouchOnly: true,
      filter: 'button, a',
      preventOnFilter: false,
      ghostClass: 'cob-fantasma',
      chosenClass: 'cob-escolhido',
      onEnd: (evt) => {
        if (evt.from !== evt.to) moverLead(evt.item.dataset.id, evt.to.dataset.etapa);
      },
    });
  }
}

async function moverLead(id, status) {
  const lead = estado.leads.find((l) => l.id === id);
  if (!lead || !statusPorId[status] || statusDe(lead) === status) return renderQuadroLeads();
  // Matrícula: abre o cadastro para informar o nome do aluno e a quantidade de matrículas.
  if (status === 'matriculado') return abrirFormLead(lead, { status: 'matriculado' });
  try {
    await estado.store.atualizar(id, { status });
    toast(`${lead.nome ? primeiroNome(lead.nome) : lead.telefone} → ${statusPorId[status].nome}`);
  } catch (err) {
    console.error(err);
    toast(`Erro ao mover: ${err.message || err}`, 'erro');
    renderQuadroLeads();
  }
}

// Leads guardam o nome de quem criou/atualizou como texto. Quando esse texto é
// um nome antigo do usuário (nome do Google, e-mail ou nome anterior do perfil),
// troca pelo nome atual. Cada usuário corrige os próprios nomes ao abrir o painel.
const autorCorrigido = new Set();
function corrigirMeuNomeNosLeads() {
  const u = estado.usuario;
  if (!u?.nome || !estado.store?.corrigirAutor || !estado.perfisCarregados || estado.carregandoLeads) return;
  // Não mexe em nomes que hoje pertencem a outra pessoa da equipe.
  const deOutros = new Set(Object.entries(estado.perfis).filter(([uid]) => uid !== u.uid).map(([, nome]) => nome));
  const antigos = new Set((u.apelidos || []).filter((n) => n && n !== u.nome && !deOutros.has(n)));
  if (!antigos.size) return;
  for (const l of estado.leads) {
    if (autorCorrigido.has(l.id)) continue;
    const campos = {};
    if (antigos.has(l.criadoPor)) campos.criadoPor = u.nome;
    if (antigos.has(l.atualizadoPor)) campos.atualizadoPor = u.nome;
    if (!Object.keys(campos).length) continue;
    autorCorrigido.add(l.id); // uma tentativa por lead (evita repetir se a gravação falhar)
    estado.store.corrigirAutor(l.id, campos).catch((err) => console.warn('Nome no lead:', err.code || err.message));
  }
}

async function editarMeuNome() {
  const atual = estado.usuario?.nome || '';
  const nome = (prompt('Como você quer aparecer no painel? (ex.: "Atualizado por …" e placar de matrículas)', atual) || '').trim().slice(0, 60);
  if (!nome || nome === atual) return;
  try {
    estado.usuario = await estado.store.salvarNome(nome);
    renderUsuario();
    renderPlacar();
    autorCorrigido.clear();
    corrigirMeuNomeNosLeads();
    toast('Nome atualizado');
  } catch (err) {
    console.error(err);
    toast(
      err.code === 'permission-denied' ? 'Sem permissão para salvar o nome: publique as regras mais recentes do Firestore.' : `Erro ao salvar o nome: ${err.message || err}`,
      'erro',
    );
  }
}

// ---------------------------------------------------------------- formulários

function opcoesCursos(selecionado, rotuloVazio) {
  const grupos = TIPOS.map((t) => {
    const doTipo = cursos.filter((c) => c.tipo === t.id);
    if (!doTipo.length) return '';
    return `<optgroup label="${esc(t.nome)}">${doTipo
      .map((c) => `<option value="${esc(c.id)}" ${c.id === selecionado ? 'selected' : ''}>${esc(rotuloCurso(c))}</option>`)
      .join('')}</optgroup>`;
  }).join('');
  const campanha = CAMPANHA
    ? `<option value="${ID_CAMPANHA}" ${selecionado === ID_CAMPANHA ? 'selected' : ''}>📣 ${esc(CAMPANHA.titulo)} (com imagem)</option>`
    : '';
  return `<option value="">${esc(rotuloVazio)}</option>${campanha}${grupos}`;
}

// Tipos de ingresso para as mensagens dos cursos. "somenteCard" (ex.: Bolsa Maturidade) aparece só nos cards do topo.
function opcoesTipos(selecionado, rotuloVazio) {
  return (
    (rotuloVazio !== undefined ? `<option value="">${esc(rotuloVazio)}</option>` : '') +
    TIPOS.filter((t) => !t.somenteCard)
      .map((t) => `<option value="${esc(t.id)}" ${t.id === selecionado ? 'selected' : ''}>${esc(t.nome)}</option>`)
      .join('')
  );
}

function abrirFormLead(lead, opcoes = {}) {
  estado.editandoId = lead?.id || null;
  estado.registrandoMatricula = opcoes.status === 'matriculado';
  const f = $('#formLead');
  $('#dlgLeadTitulo').textContent = estado.registrandoMatricula ? 'Registrar matrícula' : lead ? 'Editar lead' : 'Novo lead';
  f.telefone.value = lead?.telefone || '';
  f.nome.value = lead?.nome || '';
  const st = opcoes.status || (lead ? statusDe(lead) : 'andamento');
  f.status.innerHTML = STATUS.map((s) => `<option value="${s.id}" ${s.id === st ? 'selected' : ''}>${s.nome}</option>`).join('');
  f.matriculas.value = lead?.matriculas || 1;
  f.obs.value = lead?.obs || '';
  $('#campoMatriculas').hidden = st !== 'matriculado';
  // Matrículas já registradas (cada uma mantém quem fez e quando); as novas ficam com quem está salvando.
  matriculasNoForm = lead ? matriculasDoLead(lead) : [];
  $('#listaTiposMatricula').innerHTML = ''; // não aproveita escolhas do lead aberto antes
  renderTiposMatricula();
  renderPoloMatricula(lead?.polo);
  $('#leadDicaMatricula').hidden = !estado.registrandoMatricula;
  $('#btnExcluirLead').hidden = !lead;
  $('#dlgLead').showModal();
  (estado.registrandoMatricula ? f.nome : f.telefone).focus();
}

// Uma linha por matrícula: Graduação ou Pós (obrigatório no status Matriculado) e quem matriculou.
// Só existe no formulário quando o status é Matriculado (assim não trava o "Salvar" nos outros status).
// As já registradas mantêm autor e data; as novas são de quem está salvando (a gestora pode escolher outra pessoa).
let matriculasNoForm = [];
const valorAutor = (m) => (m.por ? `uid:${m.por}` : m.porNome ? `nome:${m.porNome}` : '');

// O que está marcado agora no formulário (mantém as escolhas ao mudar a quantidade).
const linhasMatriculaForm = () =>
  Array.from($('#listaTiposMatricula').querySelectorAll('.tipo-matr-linha'), (linha) => ({
    tipo: linha.querySelector('input:checked')?.value || '',
    autor: linha.querySelector('select.matr-por')?.value ?? null,
  }));
const tiposMarcados = () => linhasMatriculaForm().map((x) => x.tipo);

function opcoesAutor(selecionado) {
  const pessoas = new Map(Object.entries(estado.perfis).filter(([, nome]) => nome).map(([uid, nome]) => [`uid:${uid}`, nome]));
  const u = estado.usuario;
  if (u?.uid && !pessoas.has(`uid:${u.uid}`)) pessoas.set(`uid:${u.uid}`, u.nome || 'Você');
  if (selecionado && !pessoas.has(selecionado)) pessoas.set(selecionado, selecionado.startsWith('nome:') ? selecionado.slice(5) : 'Usuário sem nome');
  return [...pessoas]
    .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
    .map(([v, nome]) => `<option value="${esc(v)}" ${v === selecionado ? 'selected' : ''}>${esc(nome)}</option>`)
    .join('');
}

function renderTiposMatricula() {
  const f = $('#formLead');
  const matriculado = f.status.value === 'matriculado';
  const atuais = linhasMatriculaForm();
  $('#campoTiposMatricula').hidden = !matriculado;
  if (!matriculado) {
    $('#listaTiposMatricula').innerHTML = '';
    return;
  }
  const n = Math.min(20, Math.max(1, Math.round(Number(f.matriculas.value) || 1)));
  $('#campoTiposMatricula legend').textContent = n === 1 ? 'Tipo da matrícula *' : 'Tipo de cada matrícula *';
  const eu = estado.usuario?.uid ? `uid:${estado.usuario.uid}` : '';
  $('#listaTiposMatricula').innerHTML = Array.from({ length: n }, (_, i) => {
    const base = matriculasNoForm[i];
    const tipo = atuais[i]?.tipo || base?.tipo || '';
    const autor = atuais[i]?.autor ?? (base ? valorAutor(base) : eu);
    const quem = ehGestora()
      ? `<label class="matr-autor">por <select class="matr-por" aria-label="Quem fez a ${i + 1}ª matrícula">${opcoesAutor(autor)}</select></label>`
      : `<span class="matr-autor">${base ? `por ${esc(primeiroNome(autorMatricula(base)))}${base.em ? ` · ${esc(dataCurta(base.em))}` : ''}` : 'por você · nova'}</span>`;
    return `
    <div class="tipo-matr-linha" role="group" aria-label="Matrícula ${i + 1}">
      ${n > 1 ? `<span class="tipo-matr-n">${i + 1}ª</span>` : ''}
      ${TIPOS_MATRICULA.map(
        (t) => `<label class="opcao-tipo"><input type="radio" name="tipoMatricula${i}" value="${t.id}" required ${tipo === t.id ? 'checked' : ''}> ${t.icone} ${esc(t.nome)}</label>`,
      ).join('')}
      ${quem}
    </div>`;
  }).join('');
}

// Polo da matrícula (obrigatório no status Matriculado). Fora dele o campo some e não trava o "Salvar".
function renderPoloMatricula(valor) {
  const matriculado = $('#formLead').status.value === 'matriculado';
  $('#campoPoloMatricula').hidden = !matriculado;
  $('#listaPoloMatricula').innerHTML = matriculado
    ? POLOS.map(
        (p) => `<label class="opcao-tipo"><input type="radio" name="poloMatricula" value="${esc(p.id)}" required ${valor === p.id ? 'checked' : ''}> 📍 ${esc(p.curto)}</label>`,
      ).join('')
    : '';
}


// Usuário (uid) com esse nome no perfil — para dar o crédito certo a matrículas antigas.
function uidPorNome(nome) {
  const alvo = normalizar(String(nome || '').trim());
  if (!alvo) return null;
  const u = estado.usuario;
  if (u?.uid && [u.nome, ...(u.apelidos || [])].some((n) => n && normalizar(n) === alvo)) return u.uid;
  const achados = Object.entries(estado.perfis).filter(([, n]) => n && normalizar(n) === alvo);
  return achados.length === 1 ? achados[0][0] : null;
}

async function salvarLead(e) {
  e.preventDefault();
  const f = $('#formLead');
  const telefone = formatarTelefone(f.telefone.value);
  if (digitos(telefone).length < 10) {
    toast('Informe o WhatsApp com DDD', 'erro');
    f.telefone.focus();
    return;
  }
  const id = estado.editandoId;
  const repetido = estado.leads.find((l) => l.id !== id && numeroWhats(l.telefone) === numeroWhats(telefone));
  if (repetido && !confirm(`Este WhatsApp já está cadastrado (${statusPorId[statusDe(repetido)].nome}). Salvar mesmo assim?`)) {
    return;
  }
  const status = f.status.value;
  const dados = { telefone, status, nome: f.nome.value.trim(), obs: f.obs.value.trim() };
  if (status === 'matriculado') {
    dados.matriculas = Math.min(20, Math.max(1, Math.round(Number(f.matriculas.value) || 1)));
    const tipos = tiposMarcados().slice(0, dados.matriculas);
    if (tipos.length < dados.matriculas || !tipos.every(tipoMatriculaValido)) {
      toast(dados.matriculas === 1 ? 'Marque se a matrícula é de Graduação ou Pós' : 'Marque Graduação ou Pós em cada matrícula', 'erro');
      $('#listaTiposMatricula input:not(:checked)')?.focus();
      return;
    }
    dados.matriculasTipos = tipos;
    // Quem fez cada matrícula e quando: as já registradas mantêm; as novas são de agora.
    const agora = Date.now();
    const eu = estado.usuario?.uid || '';
    dados.matriculasInfo = linhasMatriculaForm()
      .slice(0, dados.matriculas)
      .map((linha, i) => {
        const base = matriculasNoForm[i];
        let por = base ? base.por : eu;
        let porNome = base ? base.porNome : '';
        if (linha.autor?.startsWith('uid:')) [por, porNome] = [linha.autor.slice(4), ''];
        else if (linha.autor?.startsWith('nome:')) [por, porNome] = ['', linha.autor.slice(5)];
        return { tipo: linha.tipo, por, ...(por || !porNome ? {} : { porNome }), em: base?.em || agora };
      });
    const polo = $('#listaPoloMatricula input:checked')?.value;
    if (!poloPorId[polo]) {
      toast('Informe o polo em que o aluno foi matriculado', 'erro');
      $('#listaPoloMatricula input')?.focus();
      return;
    }
    dados.polo = polo;
  }
  const anterior = estado.leads.find((l) => l.id === id);
  const jaMatriculado = Boolean(anterior) && statusDe(anterior) === 'matriculado';
  // Nova matrícula: quando o lead entra em "Matriculado" (registra data e quem matriculou, para o placar).
  const novaMatricula = status === 'matriculado' && !jaMatriculado;
  // Matrícula antiga, sem data gravada: ao editar, grava a data e o autor que o placar já usava,
  // para continuar no mesmo mês e com o mesmo crédito.
  const opcoes = { matricula: novaMatricula };
  if (status === 'matriculado' && jaMatriculado && !anterior.matriculadoEm) {
    const por = uidPorNome(anterior.atualizadoPor);
    opcoes.fixarMatricula = { em: anterior.atualizadoEm || null, por };
    if (!por) opcoes.manterAutor = true;
  }
  // Matrícula nova (ou mais uma no mesmo aluno): o quadro vai para o mês atual.
  if (novaMatricula || (status === 'matriculado' && dados.matriculas > matriculasNoForm.length)) {
    const agora = new Date();
    estado.mesPlacar = { ano: agora.getFullYear(), mes: agora.getMonth() };
  }
  estado.registrandoMatricula = false;
  $('#dlgLead').close();
  const gravar = (d) => (id ? estado.store.atualizar(id, d, opcoes) : estado.store.criar(d, opcoes));
  try {
    // Regras do Firestore ainda sem um campo novo (polo, tipo): salva a matrícula sem ele, para não travar o colaborador.
    const opcionais = [
      ['matriculasInfo', 'quem fez cada matrícula'],
      ['polo', 'o polo'],
      ['matriculasTipos', 'o tipo'],
    ];
    let tentativa = dados;
    const semCampos = [];
    for (;;) {
      try {
        await gravar(tentativa);
        break;
      } catch (err) {
        const campo = opcionais.find(([k]) => k in tentativa);
        if (err.code !== 'permission-denied' || !campo) throw err;
        const { [campo[0]]: _, ...resto } = tentativa;
        tentativa = resto;
        semCampos.push(campo[1]);
      }
    }
    if (semCampos.length) {
      toast(`Matrícula salva, mas sem ${semCampos.join(' e ')}: a gestora precisa publicar as regras novas do Firestore.`, 'erro');
      return;
    }
    toast(novaMatricula ? '🎉 Matrícula registrada!' : id ? 'Lead atualizado' : 'Lead cadastrado');
  } catch (err) {
    console.error(err);
    toast(`Erro ao salvar: ${err.message || err}`, 'erro');
    renderQuadroLeads();
  }
}

async function excluirLead() {
  const lead = estado.leads.find((l) => l.id === estado.editandoId);
  if (!lead || !confirm(`Excluir o lead ${lead.nome || lead.telefone}? Essa ação não pode ser desfeita.`)) return;
  $('#dlgLead').close();
  try {
    await estado.store.excluir(lead.id);
    toast('Lead excluído');
  } catch (err) {
    toast(`Erro ao excluir: ${err.message || err}`, 'erro');
  }
}

// ---------------------------------------------------------------- mensagem (diálogo)

function abrirMensagem({ cursoId = '', ingresso = '', telefone = '' } = {}) {
  $('#msgCurso').innerHTML = opcoesCursos(cursoId, 'Escolha o curso');
  $('#msgIngresso').innerHTML = opcoesTipos(ingresso || cursoPorId[cursoId]?.tipo || TIPOS[0]?.id);
  $('#msgTelefone').value = telefone;
  atualizarMensagem();
  $('#dlgMensagem').showModal();
}

function atualizarMensagem() {
  const texto = montarMensagem({
    cursoId: $('#msgCurso').value,
    ingresso: $('#msgIngresso').value,
  });
  $('#msgTexto').value = texto;
  const curso = cursoPorId[$('#msgCurso').value];
  const aviso = $('#msgAviso');
  let textoAviso = '';
  if (curso && $('#msgIngresso').value === 'transferencia' && !aceitaTransferencia(curso)) {
    const grupo = grupoCurso(curso);
    textoAviso =
      curso.tipo !== 'graduacao'
        ? 'Transferência vale só para cursos de Graduação.'
        : `Este curso não aceita transferência${grupo ? ` (${grupo.nome})` : ''}. Transferência só para os grupos Base, 1, 2 e 3.`;
  }
  aviso.textContent = textoAviso ? `⚠️ ${textoAviso}` : '';
  aviso.hidden = !textoAviso;
  const ehCampanha = $('#msgCurso').value === ID_CAMPANHA;
  const doisPassos = ehCampanha && podeCompartilharImagem();
  const compartilhar = $('#msgCompartilhar');
  compartilhar.hidden = !doisPassos;
  compartilhar.textContent = '2️⃣ Enviar imagem';
  $('#msgIngresso').disabled = ehCampanha;
  $('#msgIngresso').closest('label').hidden = ehCampanha;
  $('#msgTexto').rows = ehCampanha ? 4 : 14;
  // O WhatsApp não aceita, vindo de um site, imagem + número ao mesmo tempo.
  const dica = $('#msgDica');
  dica.hidden = !ehCampanha || !CAMPANHA?.imagem; // a dica é sobre enviar a imagem
  dica.textContent = doisPassos
    ? 'O WhatsApp não deixa um site mandar imagem direto para um número. Faça em 2 passos: 1️⃣ toque em "Enviar texto", envie e volte aqui; 2️⃣ toque em "Enviar imagem" e escolha a conversa do lead, que vai estar em primeiro na lista.'
    : 'O WhatsApp não deixa um site mandar imagem direto para um número. Abra a conversa pelo botão do WhatsApp e depois cole a imagem (botão "Copiar imagem" no card da campanha).';
  atualizarLinkWhats();
}

function atualizarLinkWhats() {
  const botao = $('#msgWhats');
  botao.href = linkWhats($('#msgTelefone').value, $('#msgTexto').value);
  if (NO_ANDROID) botao.removeAttribute('target');
  const app = NO_ANDROID ? 'WhatsApp Business' : 'WhatsApp';
  const doisPassos = $('#msgCurso').value === ID_CAMPANHA && podeCompartilharImagem();
  botao.textContent = doisPassos ? `1️⃣ Enviar texto (${app})` : `💬 Abrir no ${app}`;
}

// ---------------------------------------------------------------- exportar

function exportarCsv() {
  if (!estado.leads.length) {
    toast('Não há leads para exportar', 'erro');
    return;
  }
  const seguro = (v) => {
    const s = String(v ?? '');
    return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  const cabecalho = ['Nome', 'WhatsApp', 'Status', 'Polo', 'Matrículas', 'Graduação', 'Pós-graduação', 'Sem tipo', 'Matriculado em', 'Matriculado por', 'Observação', 'Criado em', 'Criado por', 'Atualizado em', 'Atualizado por'];
  const linhas = [...estado.leads]
    .sort((a, b) => (a.criadoEm || 0) - (b.criadoEm || 0))
    .map((l) => [
      l.nome || '',
      l.telefone,
      statusPorId[statusDe(l)].nome,
      poloDoLead(l)?.curto || '',
      statusDe(l) === 'matriculado' ? matriculasDoLead(l).length : '',
      statusDe(l) === 'matriculado' ? tiposDoLead(l).grad : '',
      statusDe(l) === 'matriculado' ? tiposDoLead(l).pos : '',
      statusDe(l) === 'matriculado' ? tiposDoLead(l).semTipo || '' : '',
      matriculasDoLead(l).map((m) => dataHora(m.em)).join(' | '),
      matriculasDoLead(l).map((m) => autorMatricula(m)).join(' | '),
      l.obs,
      dataHora(l.criadoEm),
      l.criadoPor,
      dataHora(l.atualizadoEm),
      l.atualizadoPor,
    ]);
  const csv = '﻿' + [cabecalho, ...linhas].map((r) => r.map(seguro).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `leads-${slug(POLO.campanha || 'campanha')}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------- abas

function mudarAba(aba) {
  estado.aba = aba === 'leads' ? 'leads' : 'cursos';
  for (const btn of document.querySelectorAll('[data-aba]')) {
    const ativa = btn.dataset.aba === estado.aba;
    btn.classList.toggle('ativo', ativa);
    btn.setAttribute('aria-selected', String(ativa));
  }
  $('#abaCursos').hidden = estado.aba !== 'cursos';
  $('#abaLeads').hidden = estado.aba !== 'leads';
  if (location.hash !== `#${estado.aba}`) history.replaceState(null, '', `#${estado.aba}`);
}

// ---------------------------------------------------------------- eventos

async function executarAcao(acao, el) {
  const { store } = estado;
  switch (acao) {
    case 'ver-tipo-matricula':
      return verTipoMatricula(el.dataset.tipo);
    case 'copiar-cupom':
      return copiar(el.dataset.codigo, 'Voucher copiado!');
    case 'filtro-tipo':
      estado.filtroTipo = el.dataset.tipo;
      estado.filtroArea = 'todas';
      return renderCursos();
    case 'filtro-area':
      estado.filtroArea = el.dataset.area;
      return renderCursos();
    case 'copiar-msg':
      return copiar(montarMensagem({ cursoId: el.dataset.curso }), 'Mensagem copiada!');
    case 'matriz':
      return abrirMatriz(el.dataset.curso);
    case 'matriz-enviar':
      return enviarMatriz();
    case 'matriz-copiar-link':
      return matrizAberta && copiar(textoMatriz(matrizAberta), 'Link da matriz copiado! Cole na conversa.');
    case 'campanha-enviar':
      return compartilharCampanha();
    case 'campanha-copiar-texto':
      return copiar(mensagemCampanha(), 'Texto da campanha copiado!');
    case 'campanha-copiar-imagem':
      return copiarImagemCampanha();
    case 'campanha-personalizar':
      return abrirMensagem({ cursoId: ID_CAMPANHA });
    case 'msg-compartilhar':
      return compartilharCampanha(false);
    case 'abrir-msg':
      return abrirMensagem({ cursoId: el.dataset.curso });
    case 'msg-copiar':
      return copiar($('#msgTexto').value, 'Mensagem copiada!');
    case 'fechar-dialogo':
      return el.closest('dialog').close();
    case 'entrar':
      try {
        await store?.entrar();
      } catch (err) {
        console.error(err);
        toast(`Não foi possível entrar: ${err.code || err.message}`, 'erro');
      }
      return;
    case 'sair':
      return store?.sair();
    case 'novo-lead':
      return abrirFormLead(null);
    case 'editar-lead':
      return abrirFormLead(estado.leads.find((l) => l.id === el.dataset.id));
    case 'excluir-lead':
      return excluirLead();
    case 'lead-avancar':
    case 'lead-voltar': {
      const lead = estado.leads.find((l) => l.id === el.dataset.id);
      const destino = lead && STATUS[indiceStatus(statusDe(lead)) + (acao === 'lead-avancar' ? 1 : -1)];
      return destino && moverLead(lead.id, destino.id);
    }
    case 'editar-nome':
      return editarMeuNome();
    case 'polos-lote':
      return ehGestora() && abrirPolos();
    case 'polos-conferir':
      return conferirPolos();
    case 'polos-aplicar':
      return aplicarPolos();
    case 'editar-metas':
      return ehGestora() && abrirMetas();
    case 'mes-anterior':
    case 'mes-seguinte': {
      const d = new Date(estado.mesPlacar.ano, estado.mesPlacar.mes + (acao === 'mes-anterior' ? -1 : 1), 1);
      estado.mesPlacar = { ano: d.getFullYear(), mes: d.getMonth() };
      renderPlacar();
      return renderQuadroLeads();
    }
    case 'exportar':
      return exportarCsv();
  }
}

document.addEventListener('click', (e) => {
  const aba = e.target.closest('[data-aba]');
  if (aba) return mudarAba(aba.dataset.aba);
  const el = e.target.closest('[data-acao]');
  if (el && el.tagName !== 'SELECT') executarAcao(el.dataset.acao, el);
});

$('#formLead').status.addEventListener('change', (e) => {
  $('#campoMatriculas').hidden = e.target.value !== 'matriculado';
  const lead = estado.leads.find((l) => l.id === estado.editandoId);
  renderTiposMatricula();
  renderPoloMatricula($('#listaPoloMatricula input:checked')?.value || lead?.polo);
});
$('#formLead').matriculas.addEventListener('input', () => renderTiposMatricula());
// Fechou o cadastro sem salvar (ex.: arrastou para "Matriculado" e cancelou): o card volta para onde estava.
$('#dlgLead').addEventListener('close', () => {
  estado.registrandoMatricula = false;
  if (!$('#leadsConteudo').hidden) renderQuadroLeads();
});

$('#buscaCurso').addEventListener('input', (e) => {
  estado.buscaCurso = e.target.value;
  renderCursos();
});
$('#buscaLead').addEventListener('input', (e) => {
  estado.buscaLead = e.target.value;
  renderQuadroLeads();
});

$('#formLead').addEventListener('submit', salvarLead);
$('#formMetas').addEventListener('submit', salvarMetas);
// Mudou a lista de polos: precisa conferir de novo antes de salvar.
$('#polosTexto').addEventListener('input', () => {
  previaPolos = [];
  $('#polosAplicar').disabled = true;
});
$('#formMetas').addEventListener('change', (e) => {
  if (e.target.id === 'metaPropria') $('#campoMetaMes').hidden = !e.target.checked;
});

$('#msgCurso').addEventListener('change', (e) => {
  const tipo = cursoPorId[e.target.value]?.tipo;
  if (tipo) $('#msgIngresso').value = tipo;
  atualizarMensagem();
});
$('#msgIngresso').addEventListener('input', atualizarMensagem);
$('#msgTelefone').addEventListener('input', atualizarLinkWhats);
$('#msgTexto').addEventListener('input', atualizarLinkWhats);

// fecha o diálogo ao clicar fora dele
for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });
}

window.addEventListener('hashchange', () => mudarAba(location.hash.slice(1)));
setInterval(() => {
  if (estado.aba === 'leads' && !document.hidden && !$('#leadsConteudo').hidden) renderQuadroLeads();
}, 60_000);

// ---------------------------------------------------------------- início

let pararDeOuvir = null;
let appAberto = false;

// ---------------------------------------------------------------- tela de acesso

function mostrarAcesso(tipo, detalhe = '') {
  $('#app').hidden = true;
  $('#telaAcesso').hidden = false;
  const el = $('#acessoConteudo');
  const email = estado.usuario?.email ? `<strong>${esc(estado.usuario.email)}</strong>` : 'Esta conta';
  const telas = {
    carregando: '<p>Carregando…</p>',
    login: `
      <div class="acesso-icone">🔒</div>
      <h2>Acesso restrito</h2>
      <p>Entre com a sua conta Google autorizada para ver cursos, valores, vouchers e leads.</p>
      <button type="button" class="btn btn-primario" data-acao="entrar">Entrar com Google</button>`,
    'sem-permissao': `
      <div class="acesso-icone">⛔</div>
      <h2>Sem permissão</h2>
      <p>${email} não está autorizada a acessar este painel.</p>
      <p class="pequeno">Se o e-mail já está na lista, confira se a versão mais recente das regras foi publicada no Firestore. Se não está, peça para a gestora incluir, ou entre com outra conta.</p>
      <button type="button" class="btn" data-acao="sair">Entrar com outra conta</button>`,
    chave: `
      <div class="acesso-icone">🔑</div>
      <h2>Chave de acesso</h2>
      <p>No primeiro acesso, cole a chave que abre os dados da campanha. Ela fica salva e não será pedida de novo.</p>
      ${detalhe ? `<p class="acesso-erro" role="alert">${esc(detalhe)}</p>` : ''}
      <form id="formChave" autocomplete="off">
        <label>Chave
          <input name="chave" required spellcheck="false" autocapitalize="off" placeholder="Cole a chave aqui">
        </label>
        <button type="submit" class="btn btn-primario">Abrir painel</button>
      </form>
      <button type="button" class="btn" data-acao="sair">Sair</button>`,
    erro: `
      <div class="acesso-icone">⚠️</div>
      <h2>Não foi possível abrir o painel</h2>
      ${detalhe ? `<p class="acesso-erro" role="alert">${esc(detalhe)}</p>` : ''}
      <button type="button" class="btn btn-primario" onclick="location.reload()">Tentar de novo</button>`,
  };
  el.innerHTML = telas[tipo] || telas.carregando;
  el.querySelector('input')?.focus();
}

// Lê a chave (ou usa a digitada), abre os dados e mostra o painel.
async function desbloquear(chaveDigitada) {
  mostrarAcesso('carregando');
  let chave = chaveDigitada;
  if (!chave) {
    try {
      chave = await estado.store.lerChave();
    } catch (err) {
      console.error(err);
      if (err.code === 'permission-denied') return mostrarAcesso('sem-permissao');
      return mostrarAcesso('erro', err.message || String(err));
    }
    if (!chave) return mostrarAcesso('chave');
  }

  let dados;
  try {
    dados = await abrirDados(chave);
  } catch (err) {
    console.error(err);
    if (err instanceof ChaveIncorreta) {
      return mostrarAcesso('chave', chaveDigitada ? 'Essa chave não abre os dados. Confira e cole de novo.' : 'A chave salva não abre os dados. Cole a chave atual.');
    }
    return mostrarAcesso('erro', err.message || String(err));
  }

  if (chaveDigitada) {
    try {
      await estado.store.salvarChave(chave);
    } catch (err) {
      console.error(err);
      if (err.code === 'permission-denied') return mostrarAcesso('sem-permissao');
      return mostrarAcesso('erro', `A chave está certa, mas não foi possível salvá-la: ${err.message || err}`);
    }
  }

  aplicarDados(dados);
  abrirApp();
}

function abrirApp() {
  appAberto = true;
  $('#telaAcesso').hidden = true;
  $('#app').hidden = false;
  renderUsuario(); // agora com os links úteis dos dados da campanha
  carregarMatrizes();
  renderTopo();
  renderAvisos();
  renderMatriculas();
  renderCursos();
  renderCampanha();
  prepararImagemCampanha();
  mudarAba(location.hash.slice(1) || 'cursos');

  prepararArrastarLeads();
  estado.store.ouvirDepoimentosPendentes?.((n) => {
    estado.depoimentosPendentes = n;
    renderUsuario();
    renderAvisos();
  });
  estado.store.ouvirPerfis?.((perfis) => {
    estado.perfis = perfis;
    estado.perfisCarregados = true;
    if (!$('#quadroMatriculas').hidden) renderPlacar();
    corrigirMeuNomeNosLeads();
  });
  estado.store.ouvirMetas?.((metas) => {
    estado.metasSalvas = metas;
    if (!$('#quadroMatriculas').hidden) renderPlacar();
  });

  estado.semPermissao = false;
  estado.leads = [];
  estado.carregandoLeads = true;
  pararDeOuvir?.();
  pararDeOuvir = estado.store.ouvirLeads(
    (leads) => {
      estado.leads = leads;
      estado.carregandoLeads = false;
      renderLeads();
      corrigirMeuNomeNosLeads();
    },
    (err) => {
      console.error(err);
      estado.carregandoLeads = false;
      if (err.code === 'permission-denied') estado.semPermissao = true;
      else estado.erroStore = err.message || String(err);
      renderLeads();
    },
  );
  renderLeads();
}

document.addEventListener('submit', (e) => {
  if (e.target.id !== 'formChave') return;
  e.preventDefault();
  const chave = e.target.chave.value.trim();
  if (!formatoDeChaveValido(chave)) {
    mostrarAcesso('chave', 'Isso não parece a chave de acesso. Copie e cole a chave inteira.');
    return;
  }
  desbloquear(chave);
});

// ---------------------------------------------------------------- início

async function iniciar() {
  mostrarAcesso('carregando');
  try {
    estado.store = await criarArmazenamento(FIREBASE_CONFIG);
  } catch (err) {
    console.error(err);
    mostrarAcesso('erro', `Não foi possível conectar: ${err.message || err}`);
    return;
  }

  estado.store.aoMudarUsuario((usuario) => {
    // Saiu depois de abrir o painel: recarrega para limpar tudo da memória.
    if (!usuario && appAberto) {
      location.reload();
      return;
    }
    estado.usuario = usuario;
    renderUsuario();
    if (!usuario) {
      mostrarAcesso('login');
      return;
    }
    if (!appAberto) desbloquear();
  });
}

iniciar();
