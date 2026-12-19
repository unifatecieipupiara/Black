// Página de cancelamentos — acesso só da gestora.
// Acompanha os pedidos de cancelamento em três etapas: "Aguardando deferimento",
// "Aguardando estorno de boletos" (deferido, mas ainda com boletos em aberto) e "Cancelado".
// Os pedidos ficam no Firestore na coleção "cobrancas" (nome antigo, mantido para não
// precisar mudar as regras); as regras liberam leitura e escrita apenas para o e-mail da gestora.

import { FIREBASE_CONFIG } from './config.js?v=202612191443';
import Sortable from './vendor/sortable.esm.js?v=202612191443';
import {
  $,
  esc,
  normalizar,
  toast,
  digitos,
  formatarTelefone,
  numeroWhats,
  NO_ANDROID,
  linkWhats,
  primeiroNome,
  POLOS,
} from './util.js?v=202612191443';

const GESTORA = 'agaleriacampos@gmail.com';
// Polos (POLOS, em util.js). Registros sem o campo "polo" contam como o primeiro (Ipupiara).
const poloPorId = Object.fromEntries(POLOS.map((p) => [p.id, p]));
const poloDe = (aluno) => poloPorId[aluno?.polo] || POLOS[0];
const CHAVE_ULTIMO_POLO = 'cob-ultimo-polo';

// Tipo de curso: define a mensagem. Registros sem o campo contam como Graduação.
const TIPOS = [
  { id: 'graduacao', curto: 'Graduação', nome: 'Graduação / 2ª Graduação' },
  { id: 'pos', curto: 'Pós-Graduação', nome: 'Pós-Graduação' },
];
const tipoPorId = Object.fromEntries(TIPOS.map((t) => [t.id, t]));
const tipoDe = (aluno) => tipoPorId[aluno?.tipo] || TIPOS[0];
function ultimoPolo() {
  try {
    return poloPorId[localStorage.getItem(CHAVE_ULTIMO_POLO)] ? localStorage.getItem(CHAVE_ULTIMO_POLO) : POLOS[0].id;
  } catch {
    return POLOS[0].id;
  }
}
const VERSAO_FIREBASE = '13.1.0';

// Etapas na ordem do menu (uma aberta por vez). Os ids são os gravados no Firestore
// ("cancelado" e "deferido" vêm da versão antiga; "estorno" precisa estar nas regras).
const ETAPAS = [
  { id: 'cancelado', nome: 'Aguardando deferimento', icone: '📅' },
  { id: 'estorno', nome: 'Aguardando estorno de boletos', icone: '🧾' },
  { id: 'deferido', nome: 'Cancelado', icone: '✖️' },
];
// Pedido aguardando deferimento: a partir da data de previsão, o card pede para conferir o deferimento.
const ETAPA_PEDIDO = 'cancelado';
// Previsão do deferimento: 40 dias depois da data da solicitação do cancelamento.
const DIAS_DEFERIMENTO = 40;
const CHAVE_ULTIMA_ETAPA = 'cob-ultima-etapa';
const etapaPorId = Object.fromEntries(ETAPAS.map((e) => [e.id, e]));

// ---------------------------------------------------------------- mensagens
//  {nome}  primeiro nome do aluno
//  {polo}  polo do aluno (Ipupiara ou Barra do Mendes)

const MENSAGENS = {
  graduacao: {
    cancelado: `Oi, {nome}! Tudo bem? 😊

Conforme conversamos, o cancelamento da sua matrícula foi encaminhado. ✅

Se em algum momento quiser voltar a estudar, as portas estão abertas. Conte sempre com a gente aqui no *{polo}*! 💛`,

    estorno: `Oi, {nome}! Tudo bem? 😊

Passando para avisar que o seu pedido de cancelamento da matrícula foi *deferido*. ✅

Ainda constam boletos em aberto no sistema, e o *estorno* deles já está em andamento. Assim que for concluído, eu te aviso por aqui.

Qualquer dúvida, é só me chamar. Conte sempre com a gente aqui no *{polo}*! 💛`,

    deferido: `Oi, {nome}! Tudo bem? 😊

Passando para avisar que o seu pedido de cancelamento foi *deferido* e o cancelamento da sua matrícula está concluído. ✅

Se em algum momento quiser voltar a estudar, as portas estão abertas. Conte sempre com a gente aqui no *{polo}*! 💛`,
  },

  pos: {
    cancelado: `Oi, {nome}! Tudo bem? 😊

Conforme conversamos, o cancelamento da sua *pós-graduação* foi encaminhado. ✅

Se em algum momento quiser retomar os estudos, as portas estão abertas. Conte sempre com a gente aqui no *{polo}*! 💛`,

    estorno: `Oi, {nome}! Tudo bem? 😊

Passando para avisar que o seu pedido de cancelamento da *pós-graduação* foi *deferido*. ✅

Ainda constam boletos em aberto no sistema, e o *estorno* deles já está em andamento. Assim que for concluído, eu te aviso por aqui.

Qualquer dúvida, é só me chamar. Conte sempre com a gente aqui no *{polo}*! 💛`,

    deferido: `Oi, {nome}! Tudo bem? 😊

Passando para avisar que o seu pedido de cancelamento foi *deferido* e o cancelamento da sua *pós-graduação* está concluído. ✅

Se em algum momento quiser retomar os estudos, as portas estão abertas. Conte sempre com a gente aqui no *{polo}*! 💛`,
  },
};

function montarMensagem(aluno, etapa) {
  const nome = primeiroNome(aluno?.nome);
  const valores = {
    nome: nome ? nome.charAt(0).toUpperCase() + nome.slice(1).toLowerCase() : '',
    polo: poloDe(aluno).nome,
  };
  const modelo = MENSAGENS[tipoDe(aluno).id]?.[etapa] ?? '';
  return modelo.replace(/\{(\w+)\}/g, (m, k) => (k in valores ? valores[k] : m));
}

// ---------------------------------------------------------------- dados antigos de cobrança
// A página já foi um funil de cobrança. Os registros das etapas de cobrança não aparecem mais;
// enquanto existirem, um aviso no topo permite baixar uma cópia e apagá-los. Nos pedidos de
// cancelamento, os dados de mensalidades em atraso (qtd, vencimentos e a linha "Planilha: …"
// da observação) também saem. Depois da limpeza, o aviso some sozinho.
const ETAPAS_ANTIGAS = {
  contatar: 'Entrar em contato',
  bloqueado: 'Bloqueados',
  negociacao: 'Em negociação',
  aguardando: 'Aguardando pagamento',
  finalizado: 'Finalizado',
};
const linhasSemPlanilha = (obs) =>
  String(obs || '')
    .split('\n')
    .filter((l) => l.trim() && !l.startsWith('Planilha:'))
    .join('\n');
const temDadosDeCobranca = (a) => (Number(a.qtd) || 0) > 0 || 'vencimentos' in a || String(a.obs || '').split('\n').some((l) => l.startsWith('Planilha:'));

// ---------------------------------------------------------------- estado

// Etapa aberta: a do endereço (#deferido…), senão a última usada, senão "Aguardando deferimento".
function etapaInicial() {
  const doEndereco = decodeURIComponent(location.hash.slice(1));
  if (etapaPorId[doEndereco]) return doEndereco;
  try {
    const salva = localStorage.getItem(CHAVE_ULTIMA_ETAPA);
    if (etapaPorId[salva]) return salva;
  } catch {
    /* sem armazenamento local: tudo bem */
  }
  return ETAPAS[0].id;
}

// Datas da previsão ficam como "AAAA-MM-DD".
const hojeISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dataBR = (iso) => String(iso || '').split('-').reverse().join('/');
const ehDataISO = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
// Pedido cuja previsão já chegou: conferir se foi deferido.
const paraConferir = (a) => a.etapa === ETAPA_PEDIDO && ehDataISO(a.previsaoCancelamento) && a.previsaoCancelamento <= hojeISO();

const estado = {
  usuario: null,
  alunos: [], // pedidos de cancelamento (etapas acima)
  antigos: [], // registros das etapas antigas de cobrança (só para a limpeza)
  busca: '',
  filtroPolo: 'todos',
  filtroTipo: 'todos',
  etapaAtual: etapaInicial(),
  editandoId: null,
  limpando: false,
};
let F = null; // módulo do Firestore
let A = null; // módulo de autenticação
let auth = null;
let colecao = null;
let pararDeOuvir = null;

// ---------------------------------------------------------------- tela de acesso

function mostrarAcesso(tipo, detalhe = '') {
  $('#app').hidden = true;
  $('#telaAcesso').hidden = false;
  const email = estado.usuario?.email ? `<strong>${esc(estado.usuario.email)}</strong>` : 'Esta conta';
  const telas = {
    carregando: '<p>Carregando…</p>',
    login: `
      <div class="acesso-icone">🔒</div>
      <h2>Cancelamentos</h2>
      <p>Área restrita à gestora. Entre com a sua conta Google.</p>
      <button type="button" class="btn btn-primario" data-acao="entrar">Entrar com Google</button>`,
    negado: `
      <div class="acesso-icone">⛔</div>
      <h2>Sem permissão</h2>
      <p>${email} não tem acesso à área de cancelamentos.</p>
      <p class="pequeno">${esc(detalhe || 'Esta página é exclusiva da gestora.')}</p>
      <a class="btn" href="./">← Voltar ao painel</a>
      <button type="button" class="btn" data-acao="sair">Entrar com outra conta</button>`,
    erro: `
      <div class="acesso-icone">⚠️</div>
      <h2>Não foi possível abrir</h2>
      ${detalhe ? `<p class="acesso-erro" role="alert">${esc(detalhe)}</p>` : ''}
      <button type="button" class="btn btn-primario" onclick="location.reload()">Tentar de novo</button>`,
  };
  $('#acessoConteudo').innerHTML = telas[tipo] || telas.carregando;
}

function renderUsuario() {
  const u = estado.usuario;
  $('#usuario').innerHTML = u
    ? `<a class="btn btn-topo" href="./">← Painel</a>
       <a class="btn btn-topo" href="depoimentos.html">💬 Depoimentos</a>
       <span class="usuario-nome" title="${esc(u.email)}">${esc(primeiroNome(u.nome))}</span>
       <button type="button" class="btn btn-topo" data-acao="sair">Sair</button>`
    : '';
}

// ---------------------------------------------------------------- quadro

const doPolo = () =>
  estado.alunos.filter(
    (a) =>
      (estado.filtroPolo === 'todos' || poloDe(a).id === estado.filtroPolo) &&
      (estado.filtroTipo === 'todos' || tipoDe(a).id === estado.filtroTipo),
  );

function filtrados() {
  const q = normalizar(estado.busca.trim());
  const qDig = digitos(estado.busca);
  return doPolo().filter((a) => {
    if (!q) return true;
    return normalizar(`${a.nome} ${a.telefone} ${a.obs || ''}`).includes(q) || (qDig.length >= 3 && digitos(a.telefone).includes(qDig));
  });
}

// Card compacto: nome, data, polo, curso e ações.
function cardPedido(a) {
  const alerta = paraConferir(a);
  const pedido = a.etapa === ETAPA_PEDIDO;
  const destinos = ETAPAS.filter((e) => e.id !== a.etapa)
    .map((e) => `<option value="${e.id}">${e.icone} ${esc(e.nome)}</option>`)
    .join('');
  // Estorno e Cancelado: mostra só a data em que o pedido foi feito (neutra); sem data, não pede nada.
  const data = !pedido
    ? ehDataISO(a.previsaoCancelamento)
      ? `<span class="cob-mini-data neutra" title="Data do pedido de cancelamento">📝 ${esc(dataBR(somarDias(a.previsaoCancelamento, -DIAS_DEFERIMENTO)))}</span>`
      : ''
    : !ehDataISO(a.previsaoCancelamento)
    ? `<button type="button" class="cob-mini-data sem-data" data-acao="editar" data-id="${esc(a.id)}" title="Informar a data da solicitação">📅 Informar data</button>`
    : `<span class="cob-mini-data${alerta ? ' vencida' : ''}" title="${alerta ? 'Previsão vencida: conferir o deferimento' : 'Previsão do deferimento'}">${alerta ? '⚠️' : '📅'} ${esc(dataBR(a.previsaoCancelamento))}</span>`;
  return `
    <article class="cob-card cob-mini${alerta ? ' cob-card-alerta' : ''}" data-id="${esc(a.id)}">
      <div class="cob-mini-linha">
        <h4>${esc(a.nome)}</h4>
        ${data}
      </div>
      <div class="cob-mini-linha">
        <span class="cob-mini-tags">
          <span class="cob-polo polo-${esc(poloDe(a).id)}">${esc(poloDe(a).curto)}</span>
          <span class="cob-tipo tipo-${esc(tipoDe(a).id)}">${tipoDe(a).id === 'pos' ? 'Pós' : 'Grad.'}</span>
        </span>
        <span class="cob-mini-acoes">
          <button type="button" class="btn btn-mini btn-primario" data-acao="msg" data-id="${esc(a.id)}" title="Mensagem no WhatsApp" aria-label="Mensagem para ${esc(a.nome)} no WhatsApp">💬</button>
          <button type="button" class="btn btn-mini" data-acao="editar" data-id="${esc(a.id)}" title="Editar" aria-label="Editar ${esc(a.nome)}">✏️</button>
          <select class="btn btn-mini cob-mover cob-mover-mini" data-mover="${esc(a.id)}" title="Mover para outra etapa" aria-label="Mover ${esc(a.nome)} para outra etapa">
            <option value="">➜</option>
            ${destinos}
          </select>
        </span>
      </div>
    </article>`;
}

function renderPolos() {
  const chip = (acao, chave, id, rotulo, n, ativo) =>
    `<button type="button" class="chip ${ativo ? 'ativo' : ''}" data-acao="${acao}" data-${chave}="${id}" aria-pressed="${ativo}">${esc(rotulo)} (${n})</button>`;
  const polos = [{ id: 'todos', curto: 'Todos os polos' }, ...POLOS]
    .map((p) => chip('filtro-polo', 'polo', p.id, p.curto, p.id === 'todos' ? estado.alunos.length : estado.alunos.filter((a) => poloDe(a).id === p.id).length, estado.filtroPolo === p.id))
    .join('');
  const tipos = [{ id: 'todos', curto: 'Todos os cursos' }, ...TIPOS]
    .map((t) => chip('filtro-tipo', 'tipo', t.id, t.curto, t.id === 'todos' ? estado.alunos.length : estado.alunos.filter((a) => tipoDe(a).id === t.id).length, estado.filtroTipo === t.id))
    .join('');
  $('#cobPolos').innerHTML = `${polos}<span class="cob-sep" aria-hidden="true"></span>${tipos}`;
}

// O menu é montado uma vez (as áreas de soltar o card ficam fixas) e só os números mudam.
function montarMenu() {
  $('#cobMenu').innerHTML = `
    <p class="cob-menu-titulo">Etapas</p>
    ${ETAPAS.map(
      (e) => `
      <div class="cob-menu-item et-${e.id}" data-etapa="${e.id}">
        <button type="button" class="cob-menu-btn" data-acao="ver-etapa" data-etapa="${e.id}">
          <span class="cob-menu-nome"><span aria-hidden="true">${e.icone}</span> ${esc(e.nome)}</span>
          <span class="cob-menu-alerta" hidden></span>
          <span class="cob-menu-n">0</span>
        </button>
        <div class="cob-menu-alvo" data-etapa="${e.id}" aria-hidden="true"></div>
      </div>`,
    ).join('')}`;
}

function renderMenu(lista) {
  const base = doPolo();
  for (const e of ETAPAS) {
    const item = document.querySelector(`.cob-menu-item[data-etapa="${e.id}"]`);
    const ativo = e.id === estado.etapaAtual;
    item.classList.toggle('ativo', ativo);
    const btn = item.querySelector('.cob-menu-btn');
    if (ativo) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
    item.querySelector('.cob-menu-n').textContent = lista.filter((a) => a.etapa === e.id).length;
    const alerta = item.querySelector('.cob-menu-alerta');
    const conferir = e.id === ETAPA_PEDIDO ? base.filter(paraConferir).length : 0;
    alerta.hidden = !conferir;
    alerta.textContent = conferir ? `⚠️ ${conferir}` : '';
    alerta.title = conferir ? `${conferir} pedido(s) para conferir o deferimento` : '';
  }
}

function renderConferir() {
  const n = doPolo().filter(paraConferir).length;
  const el = $('#cobConferir');
  el.hidden = !n || estado.etapaAtual === ETAPA_PEDIDO;
  if (el.hidden) return;
  el.innerHTML = `⚠️ <strong>${n} ${n === 1 ? 'pedido de cancelamento chegou' : 'pedidos de cancelamento chegaram'} à data de previsão.</strong> Confira se ${n === 1 ? 'foi deferido' : 'foram deferidos'}.
    <button type="button" class="btn btn-mini" data-acao="ver-etapa" data-etapa="${ETAPA_PEDIDO}">Ver pedidos</button>`;
}

function renderLimpeza() {
  const el = $('#cobLimpeza');
  const n = estado.antigos.length;
  const comDados = estado.alunos.filter(temDadosDeCobranca).length;
  el.hidden = !n && !comDados;
  if (el.hidden) return;
  const partes = [
    n ? `<strong>${n} ${n === 1 ? 'registro antigo de cobrança' : 'registros antigos de cobrança'}</strong> ${n === 1 ? 'ainda está salvo' : 'ainda estão salvos'} (não ${n === 1 ? 'aparece' : 'aparecem'} mais aqui)` : '',
    comDados ? `${comDados} ${comDados === 1 ? 'pedido de cancelamento ainda tem' : 'pedidos de cancelamento ainda têm'} dados de mensalidades em atraso` : '',
  ].filter(Boolean);
  el.innerHTML = `<span>🧹 ${partes.join(' e ')}.</span>
    <button type="button" class="btn btn-mini" data-acao="baixar-copia">⬇️ Baixar cópia</button>
    <button type="button" class="btn btn-mini btn-perigo" data-acao="apagar-cobrancas" ${estado.limpando ? 'disabled' : ''}>🗑️ Apagar dados de cobrança</button>`;
}

function renderQuadro() {
  renderPolos();
  renderLimpeza();
  renderConferir();
  const lista = filtrados();
  renderMenu(lista);
  const etapa = etapaPorId[estado.etapaAtual];
  const doEtapa = lista.filter((a) => a.etapa === etapa.id);
  $('#cobTitulo').innerHTML = `<span aria-hidden="true">${etapa.icone}</span> ${esc(etapa.nome)} <span class="coluna-n">${doEtapa.length}</span>`;
  $('.cob-etapa').className = `cob-etapa et-${etapa.id}`;
  const listaEl = $('#cobLista');
  listaEl.dataset.etapa = etapa.id;
  const porNome = (x, y) => String(x.nome || '').localeCompare(String(y.nome || ''), 'pt-BR', { sensitivity: 'base' });
  // Aguardando estorno e Cancelado: de A a Z.
  if (doEtapa.length && etapa.id !== ETAPA_PEDIDO) {
    listaEl.innerHTML = [...doEtapa].sort(porNome).map(cardPedido).join('');
    return;
  }
  if (doEtapa.length) {
    // Aguardando deferimento: os vencidos (conferir deferimento) primeiro, do mais antigo;
    // depois todos em ordem alfabética.
    const vencidos = doEtapa.filter(paraConferir).sort((x, y) => x.previsaoCancelamento.localeCompare(y.previsaoCancelamento) || porNome(x, y));
    const demais = doEtapa.filter((a) => !paraConferir(a)).sort(porNome);
    const titulo = (texto, n, classe = '') => `<h3 class="cob-sublista ${classe}">${texto} <span>${n}</span></h3>`;
    listaEl.innerHTML = vencidos.length
      ? titulo('⚠️ Previsão vencida: conferir o deferimento', vencidos.length, 'vencidos') +
        vencidos.map(cardPedido).join('') +
        (demais.length ? titulo('📅 Aguardando (A a Z)', demais.length) + demais.map(cardPedido).join('') : '')
      : demais.map(cardPedido).join('');
    return;
  }
  // Busca sem resultado nesta etapa: mostra em qual etapa o aluno está.
  const outras = estado.busca.trim()
    ? ETAPAS.map((e) => ({ e, n: lista.filter((a) => a.etapa === e.id).length })).filter((x) => x.n)
    : [];
  listaEl.innerHTML = `<p class="coluna-vazia">${
    outras.length
      ? `Nenhum aluno com essa busca aqui. Encontrado em: ${outras
          .map((x) => `<button type="button" class="btn btn-mini" data-acao="ver-etapa" data-etapa="${x.e.id}">${x.e.icone} ${esc(x.e.nome)} (${x.n})</button>`)
          .join(' ')}`
      : 'Nenhum pedido nesta etapa.'
  }</p>`;
}

function verEtapa(id) {
  if (!etapaPorId[id]) return;
  estado.etapaAtual = id;
  history.replaceState(null, '', `#${id}`);
  try {
    localStorage.setItem(CHAVE_ULTIMA_ETAPA, id);
  } catch {
    /* sem armazenamento local: tudo bem */
  }
  renderQuadro();
  centralizarEtapaNoMenu();
}

// No celular, o menu é uma faixa rolável: deixa a etapa aberta à vista (sem rolar a página).
function centralizarEtapaNoMenu() {
  const menu = $('#cobMenu');
  const item = menu.querySelector('.cob-menu-item.ativo');
  if (!item || menu.scrollWidth <= menu.clientWidth) return;
  menu.scrollLeft = item.offsetLeft - (menu.clientWidth - item.offsetWidth) / 2;
}

function prepararArrastar() {
  montarMenu();
  // Arrastar o card até uma etapa do menu muda a etapa do pedido.
  Sortable.create($('#cobLista'), {
    group: { name: 'cancelamentos', pull: true, put: false },
    sort: false, // a ordem é pela data e pelo nome
    animation: 150,
    draggable: '.cob-card',
    delay: 200, // no celular, segure um instante antes de arrastar (para a tela ainda rolar)
    delayOnTouchOnly: true,
    filter: 'button, a, select',
    preventOnFilter: false,
    ghostClass: 'cob-fantasma',
    chosenClass: 'cob-escolhido',
    onStart: () => document.body.classList.add('cob-arrastando'),
    onMove: (evt) => {
      document.querySelectorAll('.cob-menu-item.alvo').forEach((el) => el.classList.remove('alvo'));
      evt.to.closest?.('.cob-menu-item')?.classList.add('alvo');
    },
    onEnd: () => {
      document.body.classList.remove('cob-arrastando');
      document.querySelectorAll('.cob-menu-item.alvo').forEach((el) => el.classList.remove('alvo'));
    },
  });
  for (const alvo of document.querySelectorAll('.cob-menu-alvo')) {
    Sortable.create(alvo, {
      group: { name: 'cancelamentos', pull: false, put: true },
      sort: false,
      onAdd: (evt) => {
        const id = evt.item.dataset.id;
        evt.item.remove();
        moverPara(id, alvo.dataset.etapa);
      },
    });
  }
}

// ---------------------------------------------------------------- gravação

const erroAoSalvar = (err, acao) =>
  toast(err.code === 'permission-denied' ? 'Sem permissão para salvar: publique as regras mais recentes do Firestore.' : `Erro ao ${acao}: ${err.message || err}`, 'erro');

async function moverPara(id, etapa) {
  const aluno = estado.alunos.find((a) => a.id === id);
  if (!aluno || !etapaPorId[etapa] || aluno.etapa === etapa) return renderQuadro();
  // Aguardando deferimento sem data: abre o cadastro para informar a solicitação.
  if (etapa === ETAPA_PEDIDO && !ehDataISO(aluno.previsaoCancelamento)) {
    renderQuadro();
    return abrirFormAluno(aluno, { etapa });
  }
  try {
    await F.updateDoc(F.doc(colecao, id), { etapa, atualizadoEm: F.serverTimestamp() });
    toast(`${primeiroNome(aluno.nome)} → ${etapaPorId[etapa].nome}`);
  } catch (err) {
    console.error(err);
    erroAoSalvar(err, 'mover');
    renderQuadro();
  }
}

// Datas digitadas como dd/mm/aaaa (ou só os números: ddmmaaaa) ⇄ "AAAA-MM-DD".
function dataDigitadaISO(texto) {
  const m = String(texto || '').match(/^(\d{2})\/?(\d{2})\/?(\d{4})$/);
  if (!m) return '';
  const [, d, mes, a] = m.map(Number);
  const data = new Date(a, mes - 1, d);
  if (data.getFullYear() !== a || data.getMonth() !== mes - 1 || data.getDate() !== d) return '';
  return `${a}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
function somarDias(iso, dias) {
  const [a, m, d] = iso.split('-').map(Number);
  const data = new Date(a, m - 1, d + dias);
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
}
// Vai pondo as barras enquanto digita: "04122026" → "04/12/2026".
function mascaraData(texto) {
  const n = String(texto || '').replace(/\D/g, '').slice(0, 8);
  return [n.slice(0, 2), n.slice(2, 4), n.slice(4)].filter(Boolean).join('/');
}

// Mostra a previsão do deferimento calculada a partir da data da solicitação.
function atualizarPrevisao() {
  const f = $('#formAluno');
  const solicitacao = dataDigitadaISO(f.solicitacao.value);
  $('#dicaPrevisao').innerHTML = solicitacao
    ? `📅 Previsão do deferimento: <strong>${esc(dataBR(somarDias(solicitacao, DIAS_DEFERIMENTO)))}</strong> (${DIAS_DEFERIMENTO} dias após a solicitação). A partir dessa data, o card mostra o alerta para conferir se foi deferido.`
    : f.solicitacao.value
      ? 'Digite a data completa: dd/mm/aaaa.'
      : `Digite a data da solicitação (dd/mm/aaaa). A previsão do deferimento é calculada sozinha: ${DIAS_DEFERIMENTO} dias depois.`;
}

// A data da solicitação é obrigatória enquanto o pedido aguarda o deferimento.
function ajustarFormPorEtapa() {
  const f = $('#formAluno');
  f.solicitacao.required = f.etapa.value === ETAPA_PEDIDO;
  atualizarPrevisao();
}

function abrirFormAluno(aluno, opcoes = {}) {
  estado.editandoId = aluno?.id || null;
  const f = $('#formAluno');
  $('#dlgAlunoTitulo').textContent = aluno ? 'Editar pedido de cancelamento' : 'Novo pedido de cancelamento';
  f.nome.value = aluno?.nome || '';
  f.telefone.value = aluno?.telefone || '';
  const tipoAtual = aluno ? tipoDe(aluno).id : estado.filtroTipo !== 'todos' ? estado.filtroTipo : TIPOS[0].id;
  f.tipo.innerHTML = TIPOS.map((t) => `<option value="${t.id}" ${t.id === tipoAtual ? 'selected' : ''}>${esc(t.nome)}</option>`).join('');
  const poloAtual = aluno ? poloDe(aluno).id : estado.filtroPolo !== 'todos' ? estado.filtroPolo : ultimoPolo();
  f.polo.innerHTML = POLOS.map((p) => `<option value="${p.id}" ${p.id === poloAtual ? 'selected' : ''}>${esc(p.curto.startsWith('Polo') ? p.curto : `Polo ${p.curto}`)}</option>`).join('');
  const etapaAtual = opcoes.etapa || aluno?.etapa || estado.etapaAtual;
  f.etapa.innerHTML = ETAPAS.map((e) => `<option value="${e.id}" ${e.id === etapaAtual ? 'selected' : ''}>${esc(e.nome)}</option>`).join('');
  // Só a previsão fica gravada; a solicitação é ela menos os 40 dias.
  f.solicitacao.value = ehDataISO(aluno?.previsaoCancelamento) ? dataBR(somarDias(aluno.previsaoCancelamento, -DIAS_DEFERIMENTO)) : '';
  ajustarFormPorEtapa();
  f.obs.value = linhasSemPlanilha(aluno?.obs);
  $('#btnExcluir').hidden = !aluno;
  $('#dlgAluno').showModal();
  if (opcoes.etapa === ETAPA_PEDIDO) f.solicitacao.focus();
  else f.nome.focus();
}

async function salvarAluno(e) {
  e.preventDefault();
  const f = $('#formAluno');
  const nome = f.nome.value.trim();
  const telefone = formatarTelefone(f.telefone.value);
  const etapa = etapaPorId[f.etapa.value] ? f.etapa.value : ETAPAS[0].id;
  const solicitacao = dataDigitadaISO(f.solicitacao.value);
  const previsao = solicitacao ? somarDias(solicitacao, DIAS_DEFERIMENTO) : '';
  if (!nome) return f.nome.focus();
  // WhatsApp é opcional, mas, se informado, precisa do DDD.
  if (telefone && digitos(telefone).length < 10) {
    toast('Informe o WhatsApp com DDD', 'erro');
    return f.telefone.focus();
  }
  if (f.solicitacao.value.trim() && !solicitacao) {
    toast('Data da solicitação inválida: use dd/mm/aaaa', 'erro');
    return f.solicitacao.focus();
  }
  if (etapa === ETAPA_PEDIDO && !previsao) {
    toast('Informe a data da solicitação do cancelamento (dd/mm/aaaa)', 'erro');
    return f.solicitacao.focus();
  }
  const id = estado.editandoId;
  const atual = estado.alunos.find((a) => a.id === id);
  const repetido = telefone && estado.alunos.find((a) => a.id !== id && numeroWhats(telefone) && numeroWhats(a.telefone) === numeroWhats(telefone));
  if (repetido && !confirm(`Esse WhatsApp já está cadastrado para ${repetido.nome}. Salvar mesmo assim?`)) return;
  const polo = poloPorId[f.polo.value] ? f.polo.value : POLOS[0].id;
  try {
    localStorage.setItem(CHAVE_ULTIMO_POLO, polo);
  } catch {
    /* sem armazenamento local: tudo bem */
  }
  const tipo = tipoPorId[f.tipo.value] ? f.tipo.value : TIPOS[0].id;
  // "qtd" continua no registro (as regras do Firestore exigem o campo), sempre 0.
  const dados = { nome, telefone, qtd: 0, polo, tipo, etapa, obs: f.obs.value.trim(), previsaoCancelamento: previsao, atualizadoEm: F.serverTimestamp() };
  $('#dlgAluno').close();
  try {
    if (id) await F.updateDoc(F.doc(colecao, id), { ...dados, ...('vencimentos' in (atual || {}) ? { vencimentos: F.deleteField() } : {}) });
    else await F.addDoc(colecao, { ...dados, criadoEm: F.serverTimestamp() });
    toast(id ? (atual && atual.etapa !== etapa ? `${primeiroNome(nome)} → ${etapaPorId[etapa].nome}` : 'Pedido atualizado') : 'Pedido cadastrado');
  } catch (err) {
    console.error(err);
    erroAoSalvar(err, 'salvar');
  }
}

async function excluirAluno() {
  const aluno = estado.alunos.find((a) => a.id === estado.editandoId);
  if (!aluno || !confirm(`Excluir o pedido de ${aluno.nome}? Essa ação não pode ser desfeita.`)) return;
  $('#dlgAluno').close();
  try {
    await F.deleteDoc(F.doc(colecao, aluno.id));
    toast('Pedido excluído');
  } catch (err) {
    toast(`Erro ao excluir: ${err.message || err}`, 'erro');
  }
}

// ---------------------------------------------------------------- limpeza dos dados de cobrança

// Cópia em planilha (CSV, separado por ponto e vírgula, abre no Excel) antes de apagar.
function baixarCopia() {
  const todos = [...estado.antigos, ...estado.alunos.filter(temDadosDeCobranca)];
  if (!todos.length) return;
  const celula = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const cabecalho = ['Nome', 'WhatsApp', 'Polo', 'Curso', 'Etapa', 'Mensalidades em atraso', 'Vencimentos', 'Observação'];
  const linhas = todos.map((a) =>
    [
      a.nome,
      a.telefone,
      poloDe(a).curto,
      tipoDe(a).curto,
      etapaPorId[a.etapa]?.nome || ETAPAS_ANTIGAS[a.etapa] || a.etapa || '',
      Number(a.qtd) || 0,
      (Array.isArray(a.vencimentos) ? a.vencimentos : []).map((v) => `${dataBR(v.split('|')[0])} R$ ${String(v.split('|')[1] || '').replace('.', ',')}`).join(' · '),
      a.obs || '',
    ]
      .map(celula)
      .join(';'),
  );
  const csv = `\uFEFF${[cabecalho.map(celula).join(';'), ...linhas].join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: `copia-cobrancas-${hojeISO()}.csv` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function apagarCobrancas() {
  const antigos = [...estado.antigos];
  const comDados = estado.alunos.filter(temDadosDeCobranca);
  if (!antigos.length && !comDados.length) return;
  const partes = [
    antigos.length ? `apagar ${antigos.length} ${antigos.length === 1 ? 'registro' : 'registros'} das etapas de cobrança` : '',
    comDados.length ? `tirar os dados de mensalidades em atraso de ${comDados.length} ${comDados.length === 1 ? 'pedido' : 'pedidos'} de cancelamento (os pedidos continuam)` : '',
  ].filter(Boolean);
  if (!confirm(`Isso vai ${partes.join(' e ')}.\n\nSe quiser guardar, use antes "Baixar cópia". Essa ação não pode ser desfeita. Continuar?`)) return;
  estado.limpando = true;
  renderLimpeza();
  let feitos = 0;
  try {
    for (const a of antigos) {
      await F.deleteDoc(F.doc(colecao, a.id));
      feitos += 1;
    }
    for (const a of comDados) {
      await F.updateDoc(F.doc(colecao, a.id), {
        qtd: 0,
        obs: linhasSemPlanilha(a.obs),
        ...('vencimentos' in a ? { vencimentos: F.deleteField() } : {}),
        atualizadoEm: F.serverTimestamp(),
      });
      feitos += 1;
    }
    toast('Pronto: os dados de cobrança foram apagados.');
  } catch (err) {
    console.error(err);
    toast(`Feito em ${feitos} de ${antigos.length + comDados.length}. Erro: ${err.message || err}`, 'erro');
  } finally {
    estado.limpando = false;
    renderLimpeza();
  }
}

// ---------------------------------------------------------------- mensagem

// "💬" abre a conversa do aluno no WhatsApp já com o texto da etapa (sem tela de escolha).
// Sem WhatsApp cadastrado, abre o cadastro para incluir o número.
function abrirWhats(aluno) {
  if (digitos(aluno.telefone).length < 10) {
    toast(`${primeiroNome(aluno.nome)} não tem WhatsApp cadastrado: informe o número com DDD e salve.`, 'erro');
    abrirFormAluno(aluno);
    $('#formAluno').telefone.focus();
    return;
  }
  const link = linkWhats(aluno.telefone, montarMensagem(aluno, aluno.etapa));
  // No Android, o link abre o WhatsApp Business no próprio aparelho (intent).
  if (NO_ANDROID) location.href = link;
  else window.open(link, '_blank', 'noopener');
}

// ---------------------------------------------------------------- eventos

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-acao]');
  if (!el) return;
  const aluno = el.dataset.id ? estado.alunos.find((a) => a.id === el.dataset.id) : null;
  switch (el.dataset.acao) {
    case 'entrar': {
      const provedor = new A.GoogleAuthProvider();
      provedor.setCustomParameters({ prompt: 'select_account' });
      try {
        await A.signInWithPopup(auth, provedor);
      } catch (err) {
        if (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment') return A.signInWithRedirect(auth, provedor);
        if (err.code !== 'auth/popup-closed-by-user' && err.code !== 'auth/cancelled-popup-request') toast(`Não foi possível entrar: ${err.code || err.message}`, 'erro');
      }
      return;
    }
    case 'sair':
      return A.signOut(auth);
    case 'novo':
      return abrirFormAluno(null);
    case 'filtro-polo':
      estado.filtroPolo = el.dataset.polo;
      return renderQuadro();
    case 'filtro-tipo':
      estado.filtroTipo = el.dataset.tipo;
      return renderQuadro();
    case 'editar':
      return aluno && abrirFormAluno(aluno);
    case 'excluir':
      return excluirAluno();
    case 'msg':
      return aluno && abrirWhats(aluno);
    case 'ver-etapa':
      return verEtapa(el.dataset.etapa);
    case 'baixar-copia':
      return baixarCopia();
    case 'apagar-cobrancas':
      return apagarCobrancas();
    case 'fechar-dialogo':
      return el.closest('dialog').close();
  }
});

$('#formAluno').addEventListener('submit', salvarAluno);
$('#formAluno').etapa.addEventListener('change', ajustarFormPorEtapa);
$('#formAluno').solicitacao.addEventListener('input', (e) => {
  e.target.value = mascaraData(e.target.value);
  atualizarPrevisao();
});
// Fechou o cadastro sem salvar (ex.: arrastou para "Aguardando deferimento" e desistiu): o card volta ao lugar.
$('#dlgAluno').addEventListener('close', () => renderQuadro());
// "➜" no card.
document.addEventListener('change', (e) => {
  const sel = e.target.closest('select[data-mover]');
  if (!sel || !sel.value) return;
  const destino = sel.value;
  sel.value = '';
  moverPara(sel.dataset.mover, destino);
});
window.addEventListener('hashchange', () => {
  const id = decodeURIComponent(location.hash.slice(1));
  if (etapaPorId[id] && id !== estado.etapaAtual) verEtapa(id);
});
$('#cobBusca').addEventListener('input', (e) => {
  estado.busca = e.target.value;
  renderQuadro();
});
for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });
}
setInterval(() => {
  if (!$('#app').hidden && !document.hidden) renderQuadro();
}, 60_000);

// ---------------------------------------------------------------- início

const paraMs = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : typeof v === 'number' ? v : null);

function abrirQuadro() {
  $('#telaAcesso').hidden = true;
  $('#app').hidden = false;
  renderQuadro();
  centralizarEtapaNoMenu();
  pararDeOuvir?.();
  pararDeOuvir = F.onSnapshot(
    colecao,
    (snap) => {
      const todos = snap.docs.map((d) => {
        const dados = d.data({ serverTimestamps: 'estimate' });
        return { ...dados, id: d.id, criadoEm: paraMs(dados.criadoEm), atualizadoEm: paraMs(dados.atualizadoEm) };
      });
      estado.alunos = todos.filter((a) => etapaPorId[a.etapa]);
      estado.antigos = todos.filter((a) => !etapaPorId[a.etapa]);
      renderQuadro();
    },
    (err) => {
      console.error(err);
      if (err.code === 'permission-denied') {
        mostrarAcesso('negado', 'O Firebase recusou o acesso. Confira se a versão mais recente das regras (firestore.rules) foi publicada.');
      } else {
        mostrarAcesso('erro', err.message || String(err));
      }
    },
  );
}

async function iniciar() {
  mostrarAcesso('carregando');
  prepararArrastar();
  try {
    const base = `https://www.gstatic.com/firebasejs/${VERSAO_FIREBASE}`;
    const [{ initializeApp }, modAuth, modFs] = await Promise.all([
      import(`${base}/firebase-app.js`),
      import(`${base}/firebase-auth.js`),
      import(`${base}/firebase-firestore.js`),
    ]);
    A = modAuth;
    F = modFs;
    const app = initializeApp(FIREBASE_CONFIG);
    auth = A.getAuth(app);
    colecao = F.collection(F.getFirestore(app), 'cobrancas');
  } catch (err) {
    console.error(err);
    return mostrarAcesso('erro', `Não foi possível conectar: ${err.message || err}`);
  }

  A.onAuthStateChanged(auth, (u) => {
    estado.usuario = u ? { nome: u.displayName || u.email, email: u.email } : null;
    renderUsuario();
    pararDeOuvir?.();
    pararDeOuvir = null;
    estado.alunos = [];
    estado.antigos = [];
    if (!u) return mostrarAcesso('login');
    if (String(u.email || '').toLowerCase() !== GESTORA) return mostrarAcesso('negado');
    abrirQuadro();
  });
}

iniciar();
