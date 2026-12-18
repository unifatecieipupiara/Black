// Atualiza o número de versão (?v=…) do código e do estilo nas páginas e nos imports.
// Assim o navegador baixa a versão nova a cada publicação, em vez de misturar código antigo
// (guardado no cache) com os dados novos (que são sempre baixados de novo).
//
//   node ferramentas/versao.mjs          → usa a data e hora atuais (ex.: 202612021530)
//   node ferramentas/versao.mjs 2026a    → usa a versão informada
import { readFile, writeFile } from 'node:fs/promises';

const agora = new Date();
const doisDigitos = (n) => String(n).padStart(2, '0');
const versao =
  process.argv[2] ||
  `${agora.getFullYear()}${doisDigitos(agora.getMonth() + 1)}${doisDigitos(agora.getDate())}${doisDigitos(agora.getHours())}${doisDigitos(agora.getMinutes())}`;
if (!/^[\w-]+$/.test(versao)) throw new Error(`Versão inválida: ${versao}`);

const PAGINAS = ['index.html', 'cancelamentos.html', 'depoimentos.html', 'segunda-graduacao.html'];
const MODULOS = ['js/app.js', 'js/cancelamentos.js', 'js/depoimentos.js', 'js/segunda-graduacao.js'];

let trocas = 0;
async function atualizar(arquivo, regras) {
  let texto;
  try {
    texto = await readFile(arquivo, 'utf8');
  } catch {
    return; // página que não existe neste projeto
  }
  let novo = texto;
  for (const [padrao, troca] of regras) {
    novo = novo.replace(padrao, (...m) => {
      trocas += 1;
      return troca(...m);
    });
  }
  if (novo !== texto) await writeFile(arquivo, novo);
}

for (const pagina of PAGINAS) {
  await atualizar(pagina, [
    [/(href="css\/estilo\.css)(\?v=[\w-]+)?"/g, (_, a) => `${a}?v=${versao}"`],
    [/(src="js\/[\w-]+\.js)(\?v=[\w-]+)?"/g, (_, a) => `${a}?v=${versao}"`],
  ]);
}
for (const modulo of MODULOS) {
  // Só os imports locais ("from './…js'"); os dados (cofre.js) já são baixados sempre de novo.
  await atualizar(modulo, [[/(from '\.\/[\w/.-]+?\.js)(\?v=[\w-]+)?'/g, (_, a) => `${a}?v=${versao}'`]]);
}
console.log(`Versão ${versao}: ${trocas} endereço(s) atualizado(s).`);
