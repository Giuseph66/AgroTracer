#!/usr/bin/env python3
"""Monta as páginas do Novo Design a partir de fragmentos em _src/.

Cada fragmento (_src/<direção>/<NN-nome>.html) começa com um cabeçalho simples:

    title: Entrar
    group: Entrada
    desc: uma frase
    before: ../../design-review/arquivo.png   (opcional — captura do app atual)
    ---
    <main class="screen"> ... </main>
    <template id="notes"> ... </template>

O script gera <direção>/<NN-nome>.html (com <head>, CSS e scripts) e assets/manifest.js
(lista usada pela galeria, pelos botões Anterior/Próxima e pela moldura).

Uso: python3 novo-design/build.py
"""
import json
import pathlib
import re
import shutil

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "_src"

PAGE = """<!doctype html>
<html lang="pt-BR" data-theme="auto" data-scale="md" data-glove="0">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>{title} · {dir_title}</title>
<link rel="stylesheet" href="../assets/ds.css">
<link rel="stylesheet" href="../assets/stage.css">
{extra_css}</head>
<body data-id="{id}"{before_attr}>
{body}
<script src="../assets/icons.js"></script>
<script src="../assets/manifest.js"></script>
<script src="../assets/stage.js"></script>
</body>
</html>
"""


NAV_ITEMS = [
    ("home", "home", "Início", "04-inicio-operador.html"),
    ("animais", "cow", "Animais", "18-animais-lista.html"),
    ("pend", "queue", "Pendências", "56-pendencias-enviado.html"),
    ("ajustes", "sliders", "Ajustes", "63-ajustes.html"),
]

NET_ON = '<span class="net on"><i class="ic" data-i="wifi"></i>Conectado</span>'


def nav(active, badge=None):
    out = ['<nav class="nav" aria-label="Menu principal">']
    for key, icon, label, href in NAV_ITEMS:
        on = ' class="on"' if key == active else ""
        b = f'<span class="badge" aria-label="{badge} pendentes">{badge}</span>' if (key == "pend" and badge) else ""
        cur = ' aria-current="page"' if key == active else ""
        out.append(f'  <a{on}{cur} href="{href}"><i class="ic" data-i="{icon}"></i>{label}{b}</a>')
    out.append("</nav>")
    return "\n".join(out)


def net(kind, n=None):
    if kind == "on":
        return NET_ON
    txt = "Sem internet · salvando no aparelho" if not n else f"Sem internet · {n} salvos no aparelho"
    return f'<span class="net"><i class="ic" data-i="cloudoff"></i>{txt}</span>'


def expand(body):
    def _nav(m):
        parts = m.group(1).split(":")
        return nav(parts[0], parts[1] if len(parts) > 1 else None)

    def _net(m):
        parts = m.group(1).split(":")
        return net(parts[0], parts[1] if len(parts) > 1 else None)

    body = re.sub(r"\{\{NAV:([^}]+)\}\}", _nav, body)
    body = re.sub(r"\{\{NET:([^}]+)\}\}", _net, body)
    return body


def parse(path):
    text = path.read_text(encoding="utf-8")
    head, _, body = text.partition("\n---\n")
    meta = {}
    for line in head.strip().splitlines():
        k, _, v = line.partition(":")
        meta[k.strip()] = v.strip()
    return meta, body.strip()


def main():
    dirs = json.loads((SRC / "dirs.json").read_text(encoding="utf-8"))
    manifest = []
    for d, info in dirs.items():
        out_dir = ROOT / d
        out_dir.mkdir(exist_ok=True)
        extra = ""
        if (ROOT / "assets" / f"{d}.css").exists():
            extra = f'<link rel="stylesheet" href="../assets/{d}.css">\n'
        for f in sorted((SRC / d).glob("*.html")):
            meta, body = parse(f)
            sid = f"{d}/{f.stem}"
            before = meta.get("before")
            if before:
                # copia a captura do app atual para dentro da pasta (a pasta fica autocontida)
                src_img = (ROOT / d / before).resolve()
                if src_img.exists():
                    dst = ROOT / "assets" / "before" / src_img.name
                    dst.parent.mkdir(exist_ok=True)
                    shutil.copy(src_img, dst)
                    before = "../assets/before/" + src_img.name
                else:
                    before = None
            page = PAGE.format(
                title=meta["title"],
                dir_title=info["title"],
                id=sid,
                before_attr=f' data-before="{before}"' if before else "",
                body=expand(body),
                extra_css=extra,
            )
            (out_dir / f.name).write_text(page, encoding="utf-8")
            manifest.append(
                {
                    "id": sid,
                    "dir": d,
                    "file": f.name,
                    "title": meta["title"],
                    "group": meta.get("group", ""),
                    "desc": meta.get("desc", ""),
                    "dirTitle": info["title"],
                }
            )
    js = "window.TA_DIRS = " + json.dumps(dirs, ensure_ascii=False, indent=1) + ";\n"
    js += "window.TA_SCREENS = " + json.dumps(manifest, ensure_ascii=False, indent=1) + ";\n"
    (ROOT / "assets" / "manifest.js").write_text(js, encoding="utf-8")
    print(f"{len(manifest)} telas geradas")


if __name__ == "__main__":
    main()
