// Atualiza matrizes/indice.json com os PDFs de matriz curricular que estão na pasta matrizes/.
// O painel mostra o botão "📄 Matriz" só nos cursos de Graduação que têm o PDF.
//
// Nome de cada arquivo: <curso>-<grau>.pdf, sem acentos, em minúsculas e com hífens. Exemplos:
//   pedagogia-licenciatura.pdf · administracao-bacharelado.pdf · gestao-comercial-tecnologo.pdf
//
//   node ferramentas/matrizes.mjs
import { readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pasta = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'matrizes');
const arquivos = (await readdir(pasta)).filter((a) => /^[a-z0-9-]+\.pdf$/.test(a)).sort();
const estranhos = (await readdir(pasta)).filter((a) => a.toLowerCase().endsWith('.pdf') && !arquivos.includes(a));
const lista = [];
for (const a of arquivos) lista.push({ arquivo: a, kb: Math.round((await stat(path.join(pasta, a))).size / 1024) });
await writeFile(path.join(pasta, 'indice.json'), JSON.stringify({ atualizado: new Date().toISOString().slice(0, 10), matrizes: lista }, null, 1) + '\n');
console.log(`OK: ${lista.length} matriz(es) em matrizes/indice.json`);
if (estranhos.length) console.log('Fora do padrão de nome (não entram):', estranhos.join(', '));
