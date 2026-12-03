"""Gera os dados da página "Cursos de 2ª Graduação" a partir do regulamento (PDF).

Lê o ANEXO II (tabela "Curso 1ª Graduação → Nome do Curso 2ª Graduação → Tempo de Duração")
e grava js/segunda.js (texto puro, NÃO vai para o GitHub). Depois, criptografe com:

    CHAVE_DADOS='<chave>' node ferramentas/dados.mjs fechar segunda

Uso:
    python3 -I ferramentas/segunda_graduacao.py <regulamento.pdf> [js/segunda.js] [--oferta <planilha.csv>]

--oferta: planilha "Regulamento de oferta" (CSV separado por ";") com Duração, Ficha Financeira,
CH do curso e CH do estágio de cada curso. Quando informada, a página usa esses dados.

Precisa do pdfplumber (pip install pdfplumber). Valores não entram na página.
"""
import collections
import csv
import io
import json
import re
import sys
import unicodedata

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


def sem_acento(texto):
    return "".join(c for c in unicodedata.normalize("NFD", texto) if unicodedata.category(c) != "Mn").lower()


# Nomes diferentes para o mesmo curso (regulamento → planilha de oferta).
APELIDOS = {
    "letras – lingua portuguesa e libras": "letras (portugues/libras)",
    "letras – portugues e ingles": "letras (portugues/ingles)",
    "engenharia de computacao": "engenharia da computacao",
    "gestao da producao industrial": "gestao de producao industrial",
    "seguranca no trabalho": "seguranca do trabalho",
    "gestao de negocios imobiliarios": "negocios imobiliarios",
}


def assunto_oferta(curso):
    """'Artes para licenciados VIII - XI' → 'artes'; 'Engenharia Agronômica (Agronomia) IV' → 'engenharia agronomica'."""
    t = re.sub(r"\s+", " ", curso).strip()
    for _ in range(3):  # códigos do regulamento no fim: IV, III - IV, (III - IV), VIII - XI…
        t = re.sub(r"\s*\(?\b[IVX]+(\s*-\s*[IVX]+)?\)?\s*$", "", t).strip()
    t = re.sub(r"\((Semi-presencial|Agronomia)\)", "", t, flags=re.I)
    t = re.sub(r"\s+para licenciados\b", "", t, flags=re.I)
    return re.sub(r"\s+", " ", sem_acento(t)).strip()


def meses(duracao):
    """'6 meses' → 6; 'Mínimo de 1 ano' → 12; '2,5 Anos' → 30."""
    m = re.search(r"([\d,]+)\s*(mes|meses|ano|anos)", sem_acento(duracao))
    if not m:
        return None
    n = float(m.group(1).replace(",", "."))
    return round(n if m.group(2).startswith("mes") else n * 12)


def ler_oferta(csv_path):
    bruto = open(csv_path, "rb").read()
    try:
        texto = bruto.decode("utf-8")
    except UnicodeDecodeError:
        texto = bruto.decode("cp1252")  # planilha salva pelo Excel no Windows
    ofertas = []
    grupo = None
    global TITULO_OFERTA
    TITULO_OFERTA = next((c.strip() for l in csv.reader(io.StringIO(texto), delimiter=";") for c in l[:1] if c.strip()), "")
    for l in csv.reader(io.StringIO(texto), delimiter=";"):
        l = [re.sub(r"\s+", " ", c).strip() for c in l]
        if not any(l):
            continue
        if re.match(r"^Grupo ", l[0]) and not any(l[1:]):
            grupo = l[0]
            continue
        if l[0] == "Curso" or len(l) < 12 or not grupo or not l[1]:
            continue
        grau = sem_acento(l[1]).split(" ")[0]
        ofertas.append({
            "curso": l[0],
            "assunto": assunto_oferta(l[0]),
            "grau": {"tecnologo": "Tecnólogo", "bacharelado": "Bacharelado", "licenciatura": "Licenciatura"}.get(grau, ""),
            "paraLicenciados": "para licenciados" in sem_acento(l[1]),
            "duracao": l[2],
            "ficha": l[7],
            "ch": int(re.sub(r"\D", "", l[8]) or 0),
            "chEstagio": int(re.sub(r"\D", "", l[9]) or 0),
            "semipresencial": "semi" in sem_acento(l[11]),
        })
    return ofertas


TITULO_OFERTA = ""


def escolher_oferta(destino, duracao_anexo, ofertas):
    """Linha da planilha que vale para esse curso, para quem vem com essa duração no ANEXO II."""
    grau = next((g for g in ("Bacharelado", "Licenciatura", "Tecnólogo") if destino.startswith(g + " ")), "")
    assunto = sem_acento(re.sub(r"^(Bacharelado|Licenciatura|Tecnólogo)\s+em\s+", "", destino))
    assunto = APELIDOS.get(assunto, assunto)
    candidatas = [o for o in ofertas if o["assunto"] == assunto]
    mesmo_grau = [o for o in candidatas if o["grau"] == grau]
    candidatas = mesmo_grau or candidatas
    if grau == "Licenciatura":
        # Primeiro, a versão com a mesma duração do ANEXO II (ex.: "para licenciados", 1 ano).
        iguais = [o for o in candidatas if meses(o["duracao"]) == meses(duracao_anexo)]
        if len(iguais) == 1:
            return iguais[0]
        # Regulamentos com duas versões (versão 1 de 2027-1): "para licenciados" é a de 2,5 anos;
        # a de bacharéis/tecnólogos, a de 3 anos.
        para_licenciados = meses(duracao_anexo) == 30
        candidatas = [o for o in candidatas if o["paraLicenciados"] == para_licenciados]
    if len(candidatas) == 1:
        return candidatas[0]
    # Curso com mais de um período de ingresso (6 meses / 1 ano…): o de mesma duração.
    iguais = [o for o in candidatas if meses(o["duracao"]) == meses(duracao_anexo)]
    return iguais[0] if len(iguais) == 1 else None


def main():
    args = sys.argv[1:]
    oferta_csv = None
    if "--oferta" in args:
        i = args.index("--oferta")
        oferta_csv = args[i + 1]
        del args[i:i + 2]
    if not args:
        raise SystemExit(__doc__)
    pdf_path = args[0]
    saida = args[1] if len(args) > 1 else "js/segunda.js"
    linhas = ler_anexo_ii(pdf_path)
    ofertas = ler_oferta(oferta_csv) if oferta_csv else []
    with pdfplumber.open(pdf_path) as pdf:
        titulo = (pdf.metadata or {}).get("Title", "") or "Regulamento Portador de Diploma"

    destinos = sorted({nome_bonito(d) for _, d, _ in linhas}, key=str.casefold)
    indice = {d: i for i, d in enumerate(destinos)}
    duracoes = sorted({t for _, _, t in linhas}, key=lambda t: float(t.split()[0].replace(",", ".")))
    por_origem = collections.defaultdict(dict)
    usadas = set()
    sem_oferta = collections.Counter()
    for o, d, t in linhas:
        oferta = escolher_oferta(nome_bonito(d), t, ofertas) if ofertas else None
        if oferta is not None:
            usadas.add(id(oferta))
        elif ofertas:
            sem_oferta[f"{nome_bonito(d)} ({t})"] += 1
        por_origem[nome_bonito(o)][indice[nome_bonito(d)]] = [duracoes.index(t), ofertas.index(oferta) if oferta is not None else -1]
    origens = [
        [o, [[i, *v] for i, v in sorted(ds.items(), key=lambda x: destinos[x[0]].casefold())]]
        for o, ds in sorted(por_origem.items(), key=lambda x: x[0].casefold())
    ]
    oferta_js = [
        {k: o[k] for k in ("curso", "duracao", "ficha", "ch", "chEstagio", "semipresencial")} for o in ofertas
    ]

    js = (
        "// Gerado por ferramentas/segunda_graduacao.py a partir do ANEXO II do regulamento.\n"
        "// Texto puro: NÃO enviar ao GitHub (criptografe com: node ferramentas/dados.mjs fechar segunda).\n"
        f"export const FONTE = {json.dumps(titulo, ensure_ascii=False)};\n"
        f"export const DURACOES = {json.dumps(duracoes, ensure_ascii=False)};\n"
        f"export const DESTINOS = {json.dumps(destinos, ensure_ascii=False)};\n"
        "// Planilha de oferta: duração, ficha financeira, CH do curso e CH do estágio (vazia se não informada).\n"
        f"export const FONTE_OFERTA = {json.dumps(TITULO_OFERTA, ensure_ascii=False)};\n"
        f"export const OFERTA = {json.dumps(oferta_js, ensure_ascii=False)};\n"
        "// [graduação que a pessoa tem, [[índice em DESTINOS, índice em DURACOES (ANEXO II), índice em OFERTA ou -1], ...]]\n"
        f"export const ORIGENS = {json.dumps(origens, ensure_ascii=False, separators=(',', ':'))};\n"
    )
    with open(saida, "w", encoding="utf-8") as f:
        f.write(js)
    print(f"OK: {len(linhas)} linhas · {len(origens)} graduações de origem · {len(destinos)} cursos de 2ª graduação → {saida}")
    if ofertas:
        print(f"Planilha: {len(ofertas)} linhas, {len(usadas)} usadas.")
        nao_usadas = [o["curso"] for o in ofertas if id(o) not in usadas]
        if nao_usadas:
            print("  Linhas da planilha sem curso correspondente no regulamento:", "; ".join(nao_usadas))
        if sem_oferta:
            print(f"  Combinações sem linha na planilha ({sum(sem_oferta.values())}), por curso:")
            for k, v in sorted(sem_oferta.items()):
                print(f"    {k}: {v}")


if __name__ == "__main__":
    main()
