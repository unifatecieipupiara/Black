# Campanha 70% OFF · UniFatecie – Polo Ipupiara

Painel simples para as campanhas do polo (atual: **70% OFF**, de 14/12/2026 a 28/02/2027;
antes, Black Friday):

- **Links de matrícula e vouchers** no topo (uso interno): Graduação, 2ª Graduação, Pós-Graduação e Transferência.
- **Lista de cursos** com valores e **mensagem pronta** para copiar ou abrir direto no WhatsApp
  (a mensagem não inclui link nem voucher).
- **Leads** compartilhados entre a equipe, em um funil arrastável (*Entrar em contato* → *Em andamento* →
  *Matriculado* / *Perdido*): WhatsApp, nome (opcional), observação e quantidade de matrículas.
  Ao levar um lead para *Matriculado*, o painel registra quem matriculou e quando. A coluna *Matriculado*
  mostra só o mês escolhido no placar (na busca, todos os meses); editar uma matrícula não muda o mês dela.
- **Placar de matrículas do mês** por usuário (nome editável tocando no próprio nome no topo), com o
  tipo de cada matrícula (Graduação ou Pós) e o valor a receber pelo colaborador (`VALOR_MATRICULA`
  nos dados criptografados). A gestora vê o valor de todos; cada colaborador vê o seu.
- **Links úteis** no topo, depois de entrar (ex.: Central de Polos), definidos em `LINKS_UTEIS`.
- **Depoimentos do site**: aprovação dos depoimentos que os alunos enviam pela página inicial do site
  dos polos (ver abaixo).
- Exportação dos leads para planilha (CSV, abre no Excel / Google Planilhas).

Não precisa instalar nada: é um site estático (HTML, CSS e JavaScript).

## Acesso

Tudo fica atrás do login com Google: sem entrar com um e-mail autorizado (lista em
[`firestore.rules`](firestore.rules)), a página mostra só a tela "Acesso restrito".

Cursos, valores, links, vouchers e mensagens ficam **criptografados** no repositório
([`js/dados.enc.json`](js/dados.enc.json), AES-GCM 256). A chave que abre esse arquivo fica no
Firestore, em `config/acesso` (campo `chave`), e só os e-mails autorizados conseguem lê-la.
No primeiro acesso o painel pede a chave uma vez e a salva lá; depois ela não é mais pedida.
Para consultar a chave: Firebase → Firestore Database → coleção `config` → documento `acesso`.

## Cobranças (só a gestora)

A página [`cobrancas.html`](cobrancas.html) é um funil de cobrança com um **menu lateral de etapas**
(no celular, uma faixa no topo), mostrando uma etapa por vez: Entrar em contato, Bloqueados, Em negociação,
Aguardando pagamento, Finalizado e, no cancelamento, Aguardando deferimento e Cancelado. No pedido de
cancelamento, informa-se a **data da solicitação** (dd/mm/aaaa) e a página calcula a **previsão do deferimento**
(40 dias depois); a partir dela, o card e o menu mostram um alerta para conferir se o pedido foi deferido.
"Mensalidades em atraso" é opcional. O cadastro do aluno tem nome, WhatsApp, mensalidades em atraso, polo,
tipo de curso e observação, e há mensagem pronta para cada etapa: Graduação/2ª Graduação usam o **Feirão da Negociação**; Pós-Graduação tem mensagens próprias. Para Graduação/2ª Graduação, em "Outras
situações" há a mensagem **Evasão**, para quem matriculou e não acessou (retornar ao curso ou cancelar sem pagar nada,
pois os boletos de quem não acessou são estornados). Os cards podem
mudar de etapa pelo botão "Mover", pelo ✏️ ou arrastando até a etapa no menu (no celular, segure um instante antes de arrastar).

Os alunos ficam no Firestore (coleção `cobrancas`), e as regras liberam acesso **somente** ao
e-mail da gestora. O atalho "💰 Cobranças" aparece no topo do painel só para ela.

## Depoimentos do site

Na página inicial do site dos polos ([unifatecie-ead](https://unifatecieipupiara.github.io/unifatecie-ead/#depoimentos)),
o botão **Deixe seu depoimento** abre um formulário (nome, curso, polo, depoimento, foto opcional e
autorização de publicação). Cada envio vai para o Firestore (coleção `depoimentos`) como **pendente**;
a foto é cortada e reduzida no celular do aluno (400 × 400, JPEG) e fica guardada no próprio documento.

Na página [`depoimentos.html`](depoimentos.html) (atalho "💬 Depoimentos" no topo do painel, com a
quantidade de pendentes) a equipe **aprova** (o depoimento entra no começo do carrossel do site),
**edita** (corrige texto, nome, curso, polo ou remove a foto), **tira do site** ou **exclui**.
Os 11 depoimentos antigos continuam fixos no HTML do site.

As regras em [`firestore.rules`](firestore.rules) garantem que qualquer visitante só consegue **enviar**
(sempre como pendente) e **ler os aprovados**; aprovar, editar e excluir é só para os e-mails autorizados.

## Arquivos

| Arquivo | Para que serve |
|---|---|
| `js/dados.enc.json` | **Cursos, valores, links, vouchers e mensagens**, criptografados. |
| `ferramentas/dados.mjs` | Abre (`abrir`) e criptografa de novo (`fechar`) os dados com a chave. |
| `js/config.js` | Configuração do Firebase (onde os leads ficam guardados). |
| `firestore.rules` | Regras de segurança: quais e-mails podem acessar o painel, os leads, as cobranças, os depoimentos e a chave. |
| `index.html`, `css/`, `js/app.js`, `js/armazenamento.js`, `js/cofre.js` | O sistema em si. |
| `depoimentos.html`, `js/depoimentos.js` | Aprovação dos depoimentos enviados pelo site. |

Enquanto o Firebase não estiver configurado, o sistema funciona em **modo demonstração**:
os leads ficam salvos só no navegador de quem está usando.

## Configurar o Firebase (uma vez só, ~10 minutos)

1. Acesse <https://console.firebase.google.com> com a sua conta Google e clique em **Criar um projeto**
   (ex.: `black-friday-polo`). O Google Analytics pode ser desativado.
2. **Login com Google**: menu *Criação* (Build) → **Authentication** → *Vamos começar* →
   aba *Método de login* → **Google** → *Ativar* → escolha o e-mail de suporte → *Salvar*.
3. **Domínio do site**: ainda em Authentication → aba **Configurações** → *Domínios autorizados* →
   *Adicionar domínio* → `unifatecieipupiara.github.io`.
4. **Banco de dados**: menu *Criação* → **Firestore Database** → *Criar banco de dados* →
   local `southamerica-east1 (São Paulo)` → **modo de produção** → *Criar*.
5. **Regras de acesso**: no Firestore, aba **Regras** → apague o que estiver lá, cole o conteúdo do
   arquivo [`firestore.rules`](firestore.rules), **troque os dois e-mails** pelos e-mails Google da
   gestora e da colaboradora → *Publicar*.
   (Para incluir mais alguém depois, basta adicionar o e-mail nessa lista e publicar de novo.)
6. **Chaves do app**: ícone de engrenagem → **Configurações do projeto** → em *Seus apps* clique no
   ícone **`</>`** (Web) → dê um apelido → *Registrar app* (não precisa marcar Hosting).
   Copie o bloco `firebaseConfig` que aparece e cole em [`js/config.js`](js/config.js).

> As chaves do `firebaseConfig` não são senha. Quem garante que só vocês acessam os leads são as
> regras do passo 5 — por isso os e-mails ficam só lá, no console do Firebase, e não no código.

## Publicar o site (GitHub Pages)

No GitHub: repositório → **Settings** → **Pages** → em *Build and deployment* escolha
*Deploy from a branch*, branch **`main`**, pasta **`/ (root)`** → *Save*.
Em 1–2 minutos o site fica disponível em <https://unifatecieipupiara.github.io/Black/>.

## Matriz curricular (Graduação)

Os PDFs ficam em `matrizes/`, com o nome `<curso>-<grau>.pdf` sem acentos (ex.: `pedagogia-licenciatura.pdf`,
`administracao-bacharelado.pdf`, `gestao-comercial-tecnologo.pdf`). O card do curso de Graduação mostra
"📄 Matriz" só quando o PDF existe, com: enviar o PDF pelo compartilhamento do celular (vai como arquivo
no WhatsApp), copiar o link com a mensagem, abrir ou baixar. Os PDFs ficam públicos (quem tem o link abre).
Depois de colocar ou trocar PDFs, atualize a lista:

```bash
node ferramentas/matrizes.mjs
```

## Cursos de 2ª Graduação (pré-requisitos)

A página [`segunda-graduacao.html`](segunda-graduacao.html) (botão "🔎 Cursos por graduação" na aba
2ª Graduação do painel) mostra, a partir da graduação que a pessoa já tem, os cursos de 2ª Graduação que
ela pode fazer e a duração, sem valores. Tem botão para copiar a lista e mandar no WhatsApp.

Quem pode fazer cada curso vem do ANEXO II do regulamento "Portador de Diploma"; duração, ficha
financeira, carga horária do curso e do estágio vêm da planilha "Regulamento de oferta" (CSV). Cursos
ou períodos que não estão na planilha aparecem com a duração do regulamento e "CH não informada".
Tudo fica criptografado em `js/segunda.enc.json` (mesma chave do painel). Para atualizar:

```bash
python3 -I ferramentas/segunda_graduacao.py caminho/do/regulamento.pdf js/segunda.js --oferta caminho/da/planilha.csv
CHAVE_DADOS='<chave>' node ferramentas/dados.mjs fechar segunda
```

## Publicar mudanças no código (versão dos arquivos)

Os dados criptografados são sempre baixados de novo, mas o navegador guarda o código (`js/`) e o
estilo (`css/`) em cache. Para ninguém ficar com código antigo misturado com dados novos, as páginas
carregam esses arquivos com um número de versão (`?v=…`). Ao mudar o código ou o estilo, antes de
publicar, rode:

```bash
node ferramentas/versao.mjs
```

## Editar cursos, valores, vouchers e mensagens

Os dados ficam em `js/dados.js`, que **nunca vai para o GitHub** (está no `.gitignore`); no
repositório só existe a versão criptografada. Para editar (precisa do Node.js e da chave):

```bash
CHAVE_DADOS='<chave>' node ferramentas/dados.mjs abrir     # cria js/dados.js
# … edite js/dados.js …
CHAVE_DADOS='<chave>' node ferramentas/dados.mjs fechar    # atualiza js/dados.enc.json
```

Depois faça commit só do `js/dados.enc.json`. O site atualiza sozinho em 1–2 minutos.

- **Valores da campanha:** `GRUPOS` (Grupo Base a Grupo 6, `valor` = mensalidade com pontualidade).
  O grupo de cada curso é encontrado pela mensalidade da tabela de cursos. Para uma campanha com
  "de/por", acrescente `promo` no grupo (ou a última coluna da linha do curso).
- **1ª mensalidade:** texto fixo ou lista por data (`PRIMEIRA_MENSALIDADE`: Janeiro para matrículas
  até 28/12, Fevereiro depois). O painel e as mensagens mostram sozinhos o mês que vale no dia.
- **Cursos:** uma linha por curso (nome, modalidade, duração, mensalidade, estágio, TCC,
  prova no polo, aula no MegaPolo). Os de Graduação e 2ª Graduação vieram do Notion.
- **Pós-Graduação:** uma linha por curso (área, nome, meses, carga horária e, se for o caso,
  lançamento / em breve / destaque / parcela diferente). Condição padrão em `POS_CONDICAO`
  (12× R$ 29,90) e matrícula no tipo "Pós-Graduação".

Enquanto faltar algum link, voucher, desconto ou lista de cursos, o topo da página mostra um aviso
amarelo dizendo o que ainda falta. Ele some sozinho quando tudo estiver preenchido.

> **Atenção:** este repositório é público. O código fica visível, mas os dados da campanha só
> aparecem criptografados e os **leads não ficam aqui**: eles são guardados no Firebase e só
> aparecem para os e-mails autorizados.
