// Página "Cursos de 2ª Graduação": a pessoa já tem uma graduação → quais cursos de 2ª Graduação pode fazer.
// Os dados vêm do ANEXO II do regulamento (quem pode fazer o quê) e da planilha de oferta (duração,
// ficha financeira, CH do curso e CH do estágio), em js/segunda.enc.json, criptografados com a mesma
// chave do painel (lida no Firestore, só para os e-mails autorizados). Sem valores em reais.
// Para atualizar com um regulamento novo, veja ferramentas/segunda_graduacao.py.

import { FIREBASE_CONFIG } from './config.js?v=202612111725';
import { criarArmazenamento } from './armazenamento.js?v=202612111725';
import { abrirDados, ChaveIncorreta } from './cofre.js?v=202612111725';
import { $, esc, normalizar, copiar, primeiroNome } from './util.js?v=202612111725';

const ARQUIVO = new URL('./segunda.enc.json', import.meta.url);
const GRAUS = [
  { id: 'Bacharelado', nome: 'Bacharelados', icone: '🎓' },
  { id: 'Licenciatura', nome: 'Licenciaturas', icone: '📘' },
  { id: 'Tecnólogo', nome: 'Tecnólogos', icone: '🛠️' },
];
const TEXTO_DURACAO = {
  '0,5 Ano': '6 meses',
  '1 Ano': '1 ano',
  '1,5 Anos': '1 ano e meio',
  '2 Anos': '2 anos',
  '2,5 Anos': '2 anos e meio',
  '3 Anos': '3 anos',
};
const MAX_SUGESTOES = 40;

let store = null;
let usuario = null;
let origens = []; // [{ nome, busca, cursos: [{ grau, curso, duracao, oferta }] }]
let escolhida = null;

// ---------------------------------------------------------------- dados

function prepararDados(d) {
  const destinos = d.DESTINOS.map((nome) => {
    const grau = GRAUS.find((g) => nome.startsWith(`${g.id} `))?.id || 'Outros';
    // Dentro do grupo, o grau sai do nome: "Bacharelado em Administração" → "Administração".
    const curso = grau === 'Outros' ? nome : nome.replace(new RegExp(`^${grau}\\s+em\\s+`, 'i'), '');
    return { nome, grau, curso };
  });
  const oferta = (d.OFERTA || []).map((o) => ({
    duracao: o.duracao,
    ficha: String(o.ficha || '').replace(/Mensalidades?/i, (m) => m.toLowerCase()),
    ch: Number(o.ch) || 0,
    chEstagio: Number(o.chEstagio) || 0,
    semipresencial: Boolean(o.semipresencial),
  }));
  origens = d.ORIGENS.map(([nome, lista]) => ({
    nome,
    busca: normalizar(nome),
    cursos: lista.map(([i, t, k]) => ({
      ...destinos[i],
      // Com a planilha de oferta, a duração é a dela; sem ela, a do regulamento.
      oferta: oferta[k] || null,
      duracao: oferta[k]?.duracao || TEXTO_DURACAO[d.DURACOES[t]] || d.DURACOES[t],
    })),
  }));
  $('#segFonte').textContent = [
    `Quem pode fazer cada curso: ${d.FONTE} (Anexo II – pré-requisitos).`,
    d.FONTE_OFERTA ? `Duração, ficha financeira e carga horária: ${d.FONTE_OFERTA}.` : '',
    `${origens.length} graduações de origem · ${d.DESTINOS.length} cursos de 2ª Graduação.`,
  ]
    .filter(Boolean)
    .join(' ');
}

// Busca sem acento e sem diferenciar maiúsculas; todas as palavras digitadas precisam aparecer.
function buscar(texto) {
  const q = normalizar(texto.trim());
  const palavras = q.split(/\s+/).filter(Boolean);
  if (!palavras.length) return [];
  return origens
    .filter((o) => palavras.every((p) => o.busca.includes(p)))
    .sort((a, b) => peso(a, q) - peso(b, q) || a.nome.localeCompare(b.nome, 'pt-BR'));
}
// Ordem: nome igual ao digitado; última palavra começando com o texto (ex.: "Licenciatura em Pedagogia");
// alguma palavra começando com o texto; o resto.
function peso(o, q) {
  if (o.busca === q) return 0;
  const ultima = o.busca.split(/\s+/).pop();
  if (o.busca.endsWith(` ${q}`) || ultima.startsWith(q.split(/\s+/).pop())) return 1;
  if (` ${o.busca}`.includes(` ${q}`)) return 2;
  return 3;
}

// ---------------------------------------------------------------- tela

function renderSugestoes() {
  const texto = $('#segBusca').value;
  const el = $('#segSugestoes');
  if (escolhida) {
    el.innerHTML = '';
    return;
  }
  if (normalizar(texto.trim()).length < 2) {
    el.innerHTML = '';
    $('#segDica').hidden = false;
    return;
  }
  $('#segDica').hidden = true;
  const achadas = buscar(texto);
  if (!achadas.length) {
    el.innerHTML = `<p class="coluna-vazia">Não encontrei "${esc(texto.trim())}" na lista do regulamento. Tente só uma parte do nome (ex.: <strong>Administração</strong>) ou outro jeito de escrever.</p>`;
    return;
  }
  el.innerHTML = `
    <p class="seg-contagem">${achadas.length === 1 ? '1 graduação encontrada' : `${achadas.length} graduações encontradas`}${achadas.length > MAX_SUGESTOES ? ` (mostrando ${MAX_SUGESTOES}; digite mais para filtrar)` : ''}:</p>
    <div class="seg-lista">
      ${achadas
        .slice(0, MAX_SUGESTOES)
        .map(
          (o) => `
        <button type="button" class="seg-sugestao" data-acao="escolher" data-nome="${esc(o.nome)}">
          <span>${esc(o.nome)}</span>
          <span class="seg-n">${o.cursos.length} ${o.cursos.length === 1 ? 'curso' : 'cursos'}</span>
        </button>`,
        )
        .join('')}
    </div>`;
}

const horas = (n) => `${n.toLocaleString('pt-BR')}h`;

// Etiquetas do curso: duração, ficha financeira, CH do curso, CH do estágio e semipresencial.
function etiquetas(c) {
  if (!c.oferta) {
    return `<span class="seg-chip">⏱ ${esc(c.duracao)}</span><span class="seg-chip seg-chip-falta" title="Este curso/período não está na planilha de oferta: a duração é a do regulamento.">CH não informada</span>`;
  }
  const o = c.oferta;
  return [
    `<span class="seg-chip">⏱ ${esc(o.duracao)}</span>`,
    o.ficha ? `<span class="seg-chip">🧾 ${esc(o.ficha)}</span>` : '',
    o.ch ? `<span class="seg-chip">📚 CH ${horas(o.ch)}</span>` : '',
    o.chEstagio ? `<span class="seg-chip">🏫 Estágio ${horas(o.chEstagio)}</span>` : '',
    o.semipresencial ? '<span class="seg-chip seg-chip-semi">Semipresencial</span>' : '',
  ].join('');
}

// Resumo do curso no texto do WhatsApp.
function resumoCurso(c) {
  if (!c.oferta) return c.duracao;
  const o = c.oferta;
  const duracao = o.duracao.charAt(0).toLowerCase() + o.duracao.slice(1);
  return [duracao, o.ficha, o.ch ? `${horas(o.ch)}${o.chEstagio ? ` (estágio ${horas(o.chEstagio)})` : ''}` : '', o.semipresencial ? 'semipresencial' : '']
    .filter(Boolean)
    .join(' · ');
}

function grupos(o) {
  return [...GRAUS, { id: 'Outros', nome: 'Outros', icone: '📚' }]
    .map((g) => ({ ...g, cursos: o.cursos.filter((c) => c.grau === g.id).sort((a, b) => a.curso.localeCompare(b.curso, 'pt-BR')) }))
    .filter((g) => g.cursos.length);
}

function renderResultado() {
  const el = $('#segResultado');
  el.hidden = !escolhida;
  if (!escolhida) {
    el.innerHTML = '';
    return;
  }
  const o = escolhida;
  el.innerHTML = `
    <div class="seg-cabecalho">
      <div>
        <p class="seg-rotulo">Graduação que a pessoa tem</p>
        <h2 class="seg-origem">${esc(o.nome)}</h2>
        <p class="seg-total">Pode fazer <strong>${o.cursos.length} ${o.cursos.length === 1 ? 'curso' : 'cursos'}</strong> de 2ª Graduação:</p>
      </div>
      <div class="seg-botoes">
        <button type="button" class="btn btn-primario" data-acao="copiar-lista">📋 Copiar lista</button>
        <button type="button" class="btn" data-acao="trocar">🔎 Buscar outra graduação</button>
      </div>
    </div>
    ${grupos(o)
      .map(
        (g) => `
      <section class="seg-grupo">
        <h3>${g.icone} ${esc(g.nome)} <span class="contador">${g.cursos.length}</span></h3>
        <ul class="seg-cursos">
          ${g.cursos.map((c) => `<li><span class="seg-curso-nome">${esc(c.curso)}</span><span class="seg-chips">${etiquetas(c)}</span></li>`).join('')}
        </ul>
      </section>`,
      )
      .join('')}
    <p class="cob-dica">Duração, ficha financeira, carga horária e estágio conforme a planilha de oferta. "CH não informada": o curso (ou esse período) não está na planilha, e a duração mostrada é a do regulamento. Para a matrícula, o aluno apresenta o diploma e o histórico da 1ª graduação.</p>`;
}

// Texto para mandar ao lead no WhatsApp (sem valores).
function textoLista(o) {
  return [
    `Com a sua graduação (*${o.nome}*), você pode fazer a 2ª Graduação em:`,
    ...grupos(o).flatMap((g) => ['', `${g.icone} *${g.nome}*`, ...g.cursos.map((c) => `• ${c.curso} — ${resumoCurso(c)}`)]),
    '',
    'Me conta qual desses cursos te interessa! 😊',
  ].join('\n');
}

function escolher(nome) {
  escolhida = origens.find((o) => o.nome === nome) || null;
  if (escolhida) $('#segBusca').value = escolhida.nome;
  renderSugestoes();
  renderResultado();
  if (escolhida) $('#segResultado').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function trocar() {
  escolhida = null;
  $('#segBusca').value = '';
  renderSugestoes();
  renderResultado();
  $('#segBusca').focus();
}

// ---------------------------------------------------------------- acesso

function mostrarAcesso(tipo, detalhe = '') {
  $('#app').hidden = true;
  $('#telaAcesso').hidden = false;
  const email = usuario?.email ? `<strong>${esc(usuario.email)}</strong>` : 'Esta conta';
  const telas = {
    carregando: '<p>Carregando…</p>',
    login: `
      <div class="acesso-icone">🔒</div>
      <h2>Cursos de 2ª Graduação</h2>
      <p>Área da equipe. Entre com a sua conta Google autorizada.</p>
      <button type="button" class="btn btn-primario" data-acao="entrar">Entrar com Google</button>`,
    negado: `
      <div class="acesso-icone">⛔</div>
      <h2>Sem permissão</h2>
      <p>${email} não tem acesso a esta página.</p>
      <a class="btn" href="./">← Voltar ao painel</a>
      <button type="button" class="btn" data-acao="sair">Entrar com outra conta</button>`,
    semChave: `
      <div class="acesso-icone">🔑</div>
      <h2>Falta liberar os dados</h2>
      <p>Abra o painel principal uma vez e cole a chave de acesso. Depois volte para esta página.</p>
      <a class="btn btn-primario" href="./">Abrir o painel</a>`,
    erro: `
      <div class="acesso-icone">⚠️</div>
      <h2>Não foi possível abrir</h2>
      ${detalhe ? `<p class="acesso-erro" role="alert">${esc(detalhe)}</p>` : ''}
      <button type="button" class="btn btn-primario" onclick="location.reload()">Tentar de novo</button>`,
  };
  $('#acessoConteudo').innerHTML = telas[tipo] || telas.carregando;
}

function renderUsuario() {
  $('#usuario').innerHTML = usuario
    ? `<a class="btn btn-topo" href="./">← Painel</a>
       <span class="usuario-nome" title="${esc(usuario.email || '')}">${esc(primeiroNome(usuario.nome))}</span>
       ${store?.modo === 'demo' ? '' : '<button type="button" class="btn btn-topo" data-acao="sair">Sair</button>'}`
    : '';
}

async function abrirPagina() {
  mostrarAcesso('carregando');
  try {
    const chave = await store.lerChave();
    if (!chave) return mostrarAcesso('semChave');
    prepararDados(await abrirDados(chave, ARQUIVO));
  } catch (err) {
    console.error(err);
    if (err?.code === 'permission-denied') return mostrarAcesso('negado');
    if (err instanceof ChaveIncorreta) return mostrarAcesso('erro', 'A chave salva não abre os dados desta página. Avise a gestora.');
    return mostrarAcesso('erro', err.message || String(err));
  }
  $('#telaAcesso').hidden = true;
  $('#app').hidden = false;
  renderSugestoes();
  renderResultado();
  $('#segBusca').focus();
}

// ---------------------------------------------------------------- eventos

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-acao]');
  if (!el) return;
  switch (el.dataset.acao) {
    case 'escolher':
      return escolher(el.dataset.nome);
    case 'trocar':
      return trocar();
    case 'copiar-lista':
      return escolhida && copiar(textoLista(escolhida), 'Lista copiada! Cole no WhatsApp.');
    case 'entrar':
      try {
        await store.entrar();
      } catch (err) {
        mostrarAcesso('erro', err.message || String(err));
      }
      return;
    case 'sair':
      return store.sair();
  }
});

$('#segBusca').addEventListener('input', () => {
  // Digitou de novo depois de escolher: volta para a lista de sugestões.
  if (escolhida && $('#segBusca').value !== escolhida.nome) escolhida = null;
  renderSugestoes();
  renderResultado();
});
$('#segBusca').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || escolhida) return;
  const primeira = buscar($('#segBusca').value)[0];
  if (primeira) escolher(primeira.nome);
});

async function iniciar() {
  mostrarAcesso('carregando');
  try {
    store = await criarArmazenamento(FIREBASE_CONFIG);
  } catch (err) {
    console.error(err);
    return mostrarAcesso('erro', `Não foi possível conectar: ${err.message || err}`);
  }
  store.aoMudarUsuario((u) => {
    usuario = u;
    renderUsuario();
    if (!u) return mostrarAcesso('login');
    abrirPagina();
  });
}

iniciar();
