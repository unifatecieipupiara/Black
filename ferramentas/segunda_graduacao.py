"""Gera os dados da página "Cursos de 2ª Graduação" a partir do regulamento (PDF).

Lê o ANEXO II (tabela "Curso 1ª Graduação → Nome do Curso 2ª Graduação → Tempo de Duração")
e grava js/segunda.js (texto puro, NÃO vai para o GitHub). Depois, criptografe com:

    CHAVE_DADOS='<chave>' node ferramentas/dados.mjs fechar segunda

Uso:
    python3 -I ferramentas/segunda_graduacao.py <regulamento.pdf> [js/segunda.js]

Precisa do pdfplumber (pip install pdfplumber). Valores não entram na página.
"""
import collections
import json
import re
import sys

import pdfplumber

DURACAO = re.compile(r"[\d,]+ (Ano|Anos)")
MINUSCULAS = {"a", "à", "ao", "aos", "as", "com", "da", "das", "de", "do", "dos", "e", "em", "na", "nas", "no", "nos", "o", "os", "ou", "para", "por"}
SIGLAS = {"Cad": "CAD", "Cfa": "CFA", "Esg": "ESG", "Ii": "II", "Lgpd": "LGPD", "Ti": "TI", "Ui": "UI", "Ux": "UX"}


def nome_bonito(texto):
    """'Bacharelado Em Administração' → 'Bacharelado em Administração' (siglas em maiúsculas)."""
    texto = re.sub(r"\s+", " ", texto).strip()
    texto = re.sub(r"\b(E|Arte)- (\w)", r"\1-\2", texto)  # "E- Commerce" → "E-Commerce"
    palavras = texto.split(" ")
    saida = []
    for i, p in enumerate(palavras):
        miolo = re.sub(r"^[(\"']+|[)\"':,.]+$", "", p)
        if miolo in SIGLAS:
            p = p.replace(miolo, SIGLAS[miolo])
        elif i > 0 and miolo.lower() in MINUSCULAS:
            p = p.replace(miolo, miolo.lower())
        p = re.sub(r"\b(Ux|Ui)\b", lambda m: SIGLAS[m.group(1)], p)  # "Ux/Ui"
        saida.append(p)
    return " ".join(saida)


def separadores(valores, folga):
    juntos = []
    for v in sorted(set(valores)):
        if not juntos or v - juntos[-1] > folga:
            juntos.append(v)
    return juntos


def ler_anexo_ii(pdf_path):
    linhas = []
    with pdfplumber.open(pdf_path) as pdf:
        inicio = next(
            (i for i, p in enumerate(pdf.pages) if "TABELA DE CURSOS COM PR" in (p.extract_text() or "")),
            None,
        )
        if inicio is None:
            raise SystemExit("Não encontrei o ANEXO II (TABELA DE CURSOS COM PRÉ-REQUISITOS) no PDF.")
        for n in range(inicio, len(pdf.pages)):
            p = pdf.pages[n]
            # As bordas da tabela são retângulos finos: horizontais separam as linhas, verticais as colunas.
            hs = separadores([round(r["top"], 1) for r in p.rects if r["height"] < 1.2 and r["width"] > 20], 2)
            xs = separadores([round(r["x0"], 1) for r in p.rects if r["width"] < 1.2 and r["height"] > 5], 3)
            if len(xs) < 4:
                continue
            palavras = p.extract_words()
            for a, b in zip(hs, hs[1:]):
                cel = collections.defaultdict(list)
                for w in palavras:
                    if a < (w["top"] + w["bottom"]) / 2 < b:
                        meio = (w["x0"] + w["x1"]) / 2
                        col = next((i for i in range(3) if xs[i] <= meio < xs[i + 1]), None)
                        if col is not None:
                            cel[col].append(w)
                textos = [
                    " ".join(w["text"] for w in sorted(cel.get(c, []), key=lambda w: (round(w["top"]), w["x0"])))
                    for c in range(3)
                ]
                if textos[0] and textos[1] and DURACAO.fullmatch(textos[2].strip()):
                    linhas.append(tuple(t.strip() for t in textos))
    return linhas


def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    pdf_path = sys.argv[1]
    saida = sys.argv[2] if len(sys.argv) > 2 else "js/segunda.js"
    linhas = ler_anexo_ii(pdf_path)
    with pdfplumber.open(pdf_path) as pdf:
        titulo = (pdf.metadata or {}).get("Title", "") or "Regulamento Portador de Diploma"

    destinos = sorted({nome_bonito(d) for _, d, _ in linhas}, key=str.casefold)
    indice = {d: i for i, d in enumerate(destinos)}
    duracoes = sorted({t for _, _, t in linhas}, key=lambda t: float(t.split()[0].replace(",", ".")))
    por_origem = collections.defaultdict(dict)
    for o, d, t in linhas:
        por_origem[nome_bonito(o)][indice[nome_bonito(d)]] = duracoes.index(t)
    origens = [[o, sorted(ds.items(), key=lambda x: destinos[x[0]].casefold())] for o, ds in sorted(por_origem.items(), key=lambda x: x[0].casefold())]

    js = (
        "// Gerado por ferramentas/segunda_graduacao.py a partir do ANEXO II do regulamento.\n"
        "// Texto puro: NÃO enviar ao GitHub (criptografe com: node ferramentas/dados.mjs fechar segunda).\n"
        f"export const FONTE = {json.dumps(titulo, ensure_ascii=False)};\n"
        f"export const DURACOES = {json.dumps(duracoes, ensure_ascii=False)};\n"
        f"export const DESTINOS = {json.dumps(destinos, ensure_ascii=False)};\n"
        "// [graduação que a pessoa tem, [[índice do curso em DESTINOS, índice da duração em DURACOES], ...]]\n"
        f"export const ORIGENS = {json.dumps(origens, ensure_ascii=False, separators=(',', ':'))};\n"
    )
    with open(saida, "w", encoding="utf-8") as f:
        f.write(js)
    print(f"OK: {len(linhas)} linhas · {len(origens)} graduações de origem · {len(destinos)} cursos de 2ª graduação → {saida}")


if __name__ == "__main__":
    main()
