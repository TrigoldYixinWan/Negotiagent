"""Build the English corpus-wide figure from the released Shared v3 records."""

import io
import json
import math
from collections import Counter, defaultdict
from pathlib import Path

import matplotlib as mpl

mpl.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import LinearSegmentedColormap, to_hex
from matplotlib.patches import Circle, FancyArrowPatch, PathPatch, Rectangle
from matplotlib.path import Path as MplPath

from gen_fig_shared_v3_edges import BUNDLE, ROOT, records


OUT = ROOT / "exports/shared_graded_v3_graph_atlas_en"
EXAMPLE = "pair_17f77d9a352c27bdf1f094e4b2441e10605c312f6943c8fb84fa0d03ba93f509"
SHORT_NAMES = [
    "Central City FM call-in", "Referral meeting minutes", "Children and landmines",
    "ANNA state news", "Delta offensive wire report", "Northville council session",
    "Urgent transfers report", "Referral outcomes", "Form SV-3 vetting rules",
    "Get In and Stay group post", "Eastlake road group chat", "Access and referral procedures",
    "RC-B organization profile", "Will They Leave? forum", "Disability prevalence brief",
]
INK, MUTED, RULE = "#142e3b", "#4a606a", "#d2dbda"
TEAL, BLUE, OCHRE = "#007968", "#3568a0", "#9c591e"
PAPER = "#fdfdf9"
WIDTH, HEIGHT = 1680, 1270
DIRECTIONS = ["source_to_target", "target_to_source", "symmetric"]
TIERS = ["paragraph", "document", "corpus"]


def load_data():
    topology = records("hierarchy_nodes")
    docs = {n["id"]: n["filename"] for n in topology if n["type"] == "document"}
    assert len(docs) == len(SHORT_NAMES)
    sentences = {n["id"]: n["text"] for n in records("sentences")}
    edges = records("semantic_edges")
    counts = Counter(e["relation_type"] for e in edges)
    screenings = {}
    for tier in TIERS:
        for row in records(f"counterfactuals/{tier}"):
            assert row["pair_id"] not in screenings
            screenings[row["pair_id"]] = row
    coverage = json.loads((BUNDLE / "provenance/coverage.json").read_text(encoding="utf8"))
    assert len(screenings) == coverage["counterfactual"]["planned"]
    assert all(e["pair_id"] in screenings for e in edges)
    return docs, sentences, edges, counts, screenings, coverage


def polar(radius, angle):
    return (293 + radius * math.cos(angle), 413 + radius * math.sin(angle))


def network_positions(docs, sentences):
    by_doc = defaultdict(list)
    for sid in sentences:
        by_doc[sid.split(":")[0]].append(sid)
    gap = .034
    unit = (2 * math.pi - len(docs) * gap) / len(sentences)
    angle = -math.pi / 2
    positions, sectors = {}, {}
    for doc in docs:
        start = angle
        middle = start + unit * len(by_doc[doc]) / 2
        for number, sid in enumerate(by_doc[doc]):
            theta = angle + unit / 2
            funnel = middle + .17 * (theta-middle)
            points = (polar(191-2.6*(number%2),theta), polar(174,theta),
                      polar(141,funnel), polar(57,funnel))
            positions[sid] = [tuple(round(x,2) for x in point) for point in points]
            angle += unit
        sectors[doc] = (start, angle)
        angle += gap
    return positions, sectors


def edge_points(e, positions):
    a, b = e["source"], e["target"]
    p, q = positions[a], positions[b]
    if a[:3] == b[:3]:
        return [p[0],p[1],q[1],q[0]], [MplPath.MOVETO]+[MplPath.CURVE4]*3
    return ([p[0],p[1],p[2],p[3],q[3],q[2],q[1],q[0]],
            [MplPath.MOVETO]+[MplPath.CURVE3]*2+[MplPath.CURVE4]*3+[MplPath.CURVE3]*2)


def draw(docs, sentences, edges, counts, screenings, coverage, positions, sectors):
    mpl.rcParams.update({"font.family": "DejaVu Sans", "pdf.fonttype": 42, "svg.fonttype": "none"})
    fig = plt.figure(figsize=(WIDTH / 100, HEIGHT / 100), facecolor=PAPER)
    ax = fig.add_axes([0, 0, 1, 1], xlim=(0, WIDTH), ylim=(HEIGHT, 0))
    ax.axis("off")

    def txt(x, y, value, size=10, color=INK, weight="normal", align="left", **kwargs):
        return ax.text(x, y, str(value), fontsize=size, color=color, weight=weight,
                       ha=align, va="center", **kwargs)

    def line(x1, y1, x2, y2, color=RULE, lw=.8):
        ax.plot([x1, x2], [y1, y2], color=color, lw=lw, zorder=1)

    def hit(x, y, w, h, key):
        ax.add_patch(Rectangle((x, y), w, h, alpha=0, gid=key, zorder=12))

    def curves(rows, color, lw, alpha, gid):
        points, codes = [], []
        for e in rows:
            loc, instructions = edge_points(e,positions)
            points.extend(loc)
            codes.extend(instructions)
        ax.add_patch(PathPatch(MplPath(points, codes), facecolor="none", edgecolor=color,
                               linewidth=lw, alpha=alpha, gid=gid, zorder=2))

    dirs = Counter(e["direction"] for e in edges)
    tiers = Counter(e["tier"] for e in edges)
    pair_counts = Counter(tuple(sorted((e["source"][:3], e["target"][:3]))) for e in edges)
    docs_order = list(docs)
    cf_status = Counter(c["status"] for c in screenings.values())
    example = screenings[EXAMPLE]
    focus = [e for e in edges if e["relation_type"] == "condition"]
    incident = {e[k] for e in focus for k in ("source", "target")}
    unique_pairs = len({e["pair_id"] for e in edges})
    unresolved = sum(e["status"] == "unresolved" for e in edges)

    txt(48, 52, "Semantic relationships in the Shared negotiation corpus", 26, weight="bold")
    txt(49, 99, f"{len(docs)} source documents   /   {len(sentences):,} sentences and fragments   /   "
        f"{len(edges):,} semantic edges   /   {len(counts)} relation types", 13, MUTED)
    txt(1630, 54, "SHARED v3", 13, MUTED, "bold", "right")
    line(48, 126, 1632, 126)
    line(815, 147, 815, 1191)
    line(48, 677, 1632, 677)

    txt(48, 160, "The full sentence network", 17, weight="bold")
    txt(48, 186, "Each curve joins two source units. Cross-document edges are bundled by document.", 10, MUTED)
    bundles = defaultdict(list)
    for edge in edges:
        bundles[(edge["source"][:3],edge["target"][:3])].append(edge)
    for (a,b),rows in bundles.items():
        curves(rows, "#718b97", .29, .17, f"background-{a}-{b}")
    curves(focus, TEAL, .92, .90, "initial-edges")
    for sid, (p, *_) in positions.items():
        ax.add_patch(Circle(p, 1.24, facecolor="#647780", edgecolor="none", zorder=4))
        if sid in incident:
            ax.add_patch(Circle(p, 2.75, facecolor=TEAL, edgecolor=PAPER, lw=.25, zorder=5,
                                gid="initial-mark-"+sid))
        hit(p[0]-1, p[1]-1, 2, 2, "sentence-"+sid)
    for doc, (lo, hi) in sectors.items():
        points = [polar(198, lo+(hi-lo)*k/36) for k in range(37)]
        ax.plot(*zip(*points), color="#667c86", lw=1.7, zorder=4)
        txt(*polar(212, (lo+hi)/2), doc.upper(), 8.1, INK, "bold", "center")
    txt(545, 258, "Network selection", 10.5, MUTED)
    txt(545, 293, "Condition", 21, TEAL, "bold", gid="selection-name")
    txt(545, 326, f"{len(focus)} edges · {len(incident)} source units", 10.2, gid="selection-count")
    line(545, 352, 785, 352)
    txt(535, 378, "One source, three edge types", 10.8, weight="bold")
    txt(535, 405, "Form SV-3  ·  d09:p008:s001", 9.3, MUTED)
    hub_sid = "d09:p008:s001"
    for sid,kind,dest,color,y in [
        ("d02:p007:s002","condition","D02 · Meeting minutes",TEAL,444),
        ("d07:p008:s001","elaboration","D07 · Transfers report",BLUE,505),
        ("d09:p010:s001","topic_association","D09 · Processing time",OCHRE,566)]:
        idx,rec=next((i,e) for i,e in enumerate(edges) if e["relation_type"]==kind
                     and {hub_sid,sid}=={e["source"],e["target"]})
        symmetric=rec["direction"]=="symmetric"
        assert symmetric or (rec["source"] if rec["direction"]=="source_to_target" else rec["target"])==hub_sid
        ax.add_patch(FancyArrowPatch((548,505),(610,y),lw=1.55,color=color,
                                     arrowstyle="-" if symmetric else "-|>",mutation_scale=11,
                                     linestyle="--" if symmetric else "-"))
        ax.add_patch(Circle((615,y),2.7,fc=color,ec="none"))
        txt(627,y-5,kind.replace("_"," ").capitalize(),9.9,color,"bold")
        txt(627,y+13,dest,8.2,MUTED)
        hit(616,y-17,173,39,"mini-"+str(idx))
    ax.add_patch(Circle((548,505),4.3,fc=INK,ec="none"))
    txt(535, 616, "Dashed line = symmetric relation.",8.5,MUTED)
    txt(48, 646, "Dots are source units. Gray curves give corpus context. Arrows are resolved in the edge detail.", 9, MUTED)

    txt(852, 160, "How relation types vary by direction and scope", 16.2, weight="bold")
    txt(852, 193, "Forward and reverse follow the two endpoints’ stored source order.", 10, MUTED)
    header_y = 233
    txt(853, header_y, "Relation type", 9, MUTED, "bold")
    for x, label in [(1139,"Forward →"),(1245,"Reverse ←"),(1360,"Symmetric"),(1505,"Cross-doc²"),(1628,"Total")]:
        txt(x, header_y, label, 8.9, MUTED, "bold", "right")
    line(852, 251, 1632, 251)
    for j, (kind, n) in enumerate(counts.most_common()):
        selected = [e for e in edges if e["relation_type"] == kind]
        c = Counter(e["direction"] for e in selected)
        y = 266+j*23.2
        if kind == "condition":
            ax.add_patch(Rectangle((849,y-11),784,22,fc="#e1f3ed",ec="none", gid="initial-type-row"))
        txt(855, y, kind.replace("_"," ").capitalize(), 9.65, TEAL if kind=="condition" else INK)
        values = [c[d] for d in DIRECTIONS]+[sum(e["tier"]=="corpus" for e in selected),n]
        for i,(x, v) in enumerate(zip((1139,1245,1360,1505,1628),values)):
            txt(x, y, f"{v:,}" if v else "·", 9.6, INK if v else "#82939a",
                "bold" if i==4 else "normal", "right")
        hit(850,y-11,780,22,"kind-"+kind)
    line(852, 607, 1632, 607)
    txt(855, 624, "All relation types", 10, INK, "bold")
    for x,num in zip((1139,1245,1360,1505,1628),[dirs[d] for d in DIRECTIONS]+[tiers["corpus"],len(edges)]):
        txt(x, 624, f"{num:,}", 10, INK, "bold", "right")
    txt(853, 650, "² Cross-document counts are a subset of the total. A middle dot means zero.", 8.8, MUTED)

    txt(48, 711, "Which documents share edges?", 17, weight="bold")
    txt(48, 743, "One cell per document pair. The diagonal counts edges inside one document.", 10, MUTED)
    cmap = LinearSegmentedColormap.from_list("sea",["#edf5f4","#bdddd7","#70b3a7","#2a8279","#124a51"])
    max_count = max(pair_counts.values())
    x_start, y_start, cw, ch = 297, 791, 32.2, 23.6
    for i,doc in enumerate(docs_order):
        y = y_start+i*ch
        txt(48,y,doc.upper(),8.5,MUTED,"bold")
        txt(86,y,SHORT_NAMES[i],9.0)
        txt(x_start+i*cw, 766, doc[1:], 8.1, MUTED, "bold","center")
        for j in range(i,len(docs_order)):
            other=docs_order[j]
            value=pair_counts[(doc,other)]
            shade = math.log1p(value)/math.log1p(max_count)
            x=x_start+j*cw
            ax.add_patch(Rectangle((x-cw/2,y-ch/2),cw-.55,ch-.55,fc=to_hex(cmap(shade)),ec=PAPER,lw=.3))
            txt(x, y, value, 7.5, "white" if shade>.70 else INK, "normal","center")
            hit(x-cw/2,y-ch/2,cw,ch,"cell-"+doc+"-"+other)
    txt(48, 1162, "Each claim is counted once. Darker cells contain more claims (log color scale).", 8.9, MUTED)

    txt(852, 711, "From a reviewed pair to a text comparison", 16.2, weight="bold")
    txt(852, 743, "Each candidate has one screening. Several semantic claims may share that screening.", 10, MUTED)
    for x,label in [(852,"Enumeration scope"),(1238,"Assessed / possible pairs"),(1435,"Literal edits"),(1628,"Validated")]:
        txt(x, 780,label,9,MUTED,"bold","left" if x==852 else "right")
    line(852, 796, 1632, 796)
    for j,(tier,label) in enumerate(zip(TIERS,["Same paragraph","Same document¹","Cross-document"])):
        v=coverage[tier]
        y=815+26*j
        txt(852,y,label,10)
        txt(1238,y,f"{v['reviewed']:,} / {v['universe']:,}",10,align="right")
        txt(1435,y,f"{v['counterfactual']['constructed']:,}",10,align="right")
        txt(1628,y,f"{v['counterfactual']['validated']:,}",10,align="right")
    txt(852, 907, f"{len(screenings):,} screenings", 11.5, INK,"bold")
    txt(852, 933, "    ·    ".join(f"{cf_status[k]:,} {label}" for k,label in [
        ("validated","validated"),("unresolved","unresolved"),("invalid","invalid"),("not_applicable","not applicable")]), 10)
    line(852, 958, 1632, 958)
    txt(852, 984, "Worked edge", 11.3, TEAL, "bold")
    txt(989, 984, "D09  Form SV-3    →    D02  Referral meeting minutes", 12.1, INK, "bold")
    txt(852, 1016, "The form specifies when a patient’s entry request is suspended. The model linked", 10.1)
    txt(852, 1038, "this condition to the meeting’s discussion of permission to enter.", 10.1)
    txt(852, 1069, "Fixed probe", 9.3, MUTED, "bold")
    txt(977, 1069, example["probe"], 10.2)
    txt(852, 1098, "Text edit", 9.3, MUTED, "bold")
    txt(977, 1098, f'“{example["old_text"]}”   →   “{example["new_text"]}”', 11.4, TEAL, "bold")
    txt(852, 1130, "Support", 9.3, MUTED, "bold")
    txt(977, 1130, f'{example["original_support"]} → {example["edited_support"]}', 12, INK,"bold")
    txt(1130, 1130, "Refutation", 9.3, MUTED, "bold")
    txt(1260, 1130, f'{example["original_refutation"]} → {example["edited_refutation"]}', 12, INK,"bold")
    txt(852, 1162, "The two evidence labels are scored separately against the same probe and text packet.", 8.9, MUTED)
    line(48, 1193, 1632, 1193)
    txt(48, 1219, f"¹ Same document means separate paragraphs. The network contains {unique_pairs:,} distinct linked pairs and includes {unresolved} unresolved claims. Containment and sentence order are separate structural links.",9.4,MUTED)
    txt(48, 1245, "Source: shared_graded_release_v3  /  semantic_edges, sentences, source hierarchy, candidate coverage and counterfactual records. Text effects are model judgments about the supplied passages.",9.3,MUTED)
    return fig


def main():
    docs,sentences,edges,counts,screenings,coverage = load_data()
    positions,sectors = network_positions(docs, sentences)
    fig=draw(docs,sentences,edges,counts,screenings,coverage,positions,sectors)
    fig.savefig(OUT.with_suffix(".png"),dpi=300)
    fig.savefig(OUT.with_suffix(".pdf"),metadata={"Title":"Semantic relationships in the Shared negotiation corpus"})
    svg=io.StringIO()
    fig.savefig(svg,format="svg")
    plt.close(fig)
    slim_edges=[{k:e[k] for k in ("source","target","relation_type","direction","tier","pair_id","edge_id",
                                     "assertor","status","rationale","primary","evidence")} for e in edges]
    fields=("status","probe","old_text","new_text","edit_sentence_id","edit_axis","original_support",
            "original_refutation","edited_support","edited_refutation","raw_support_change",
            "raw_refutation_change","rationale","validation")
    cf={}
    for pid,record in screenings.items():
        row={k:record.get(k) for k in fields if k!="validation"}
        row["review"]=(record.get("validation") or {}).get("rationale","")
        cf[pid]=row
    data={"docs":docs,"titles":dict(zip(docs,SHORT_NAMES)),"sentences":sentences,"edges":slim_edges,
          "cf":cf,"positions":positions,"example":EXAMPLE,"types":list(dict(counts.most_common())),
          "functions":records("functions")}
    page=Path(__file__).with_name("shared_v3_atlas_en_viewer.html").read_text(encoding="utf8")
    encoded=json.dumps(data,ensure_ascii=False,separators=(",",":")).replace("<","\\u003c")
    page=page.replace("<!-- CHART -->","<svg"+svg.getvalue().split("<svg",1)[1]).replace("<!-- DATA -->",encoded)
    OUT.with_suffix(".html").write_text(page,encoding="utf8")


if __name__=="__main__":
    main()
