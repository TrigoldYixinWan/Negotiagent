"""Draw the Shared v3 semantic edge figure and its offline evidence viewer."""

import io
import json
from collections import Counter
from pathlib import Path

import matplotlib as mpl
mpl.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch, Rectangle


ROOT = Path(__file__).resolve().parents[1]
BUNDLE = ROOT / "semantic-graph-pipeline/exports/shared_negotiation_graph_v3"
OUTPUT = ROOT / "exports/shared_graded_v3_edge_types"
INK, MUTED, PAPER, LINE = "#19313a", "#50646b", "#fcfcf8", "#d5dedc"
TYPES = {
    "contextual_link": ("Contextual link", "#52677e"),
    "topic_association": ("Topic association", "#008269"),
    "elaboration": ("Elaboration", "#0072b2"),
    "temporal": ("Temporal relation", "#486677"),
    "explanation": ("Explanation", "#b65708"),
    "attribution": ("Attribution", "#98577f"),
    "agreement": ("Agreement", "#487d66"),
    "answer": ("Answer", "#62549c"),
    "incompatible_requirements": ("Incompatible reqs", "#985030"),
    "condition": ("Condition", "#72712f"),
    "requirement": ("Requirement", "#536e89"),
    "rejection": ("Rejection", "#a24d60"),
    "contradiction": ("Contradiction", "#953f37"),
    "correction": ("Correction", "#62678a"),
    "commitment": ("Commitment", "#59765c"),
}
# Short English paraphrases of the cited source units. Coordinates are for this
# editorial selection only. All links, directions, states and counts come from data.
NODES = {
    "d01:p001:s001": (0, 0, "Show Title", "Central City FM 98.4"),
    "d06:p002:s001": (1, 0, "Peer Local Outlet", "Northville Voice funding model"),
    "d01:p002:s001": (0, 1, "Station Overview", "Private radio funded by ads & sponsors"),
    "d01:p003:s002": (1, 1, "Host Takes Call", "Invites Line 2 caller on air"),
    "d01:p002:s002": (0, 2, "Caller Selection", "Producer screen; host guides chat"),
    "d01:p004:s001": (1, 2, "Caller Ms. E.", "Greets the show host"),
    "d01:p002:s003": (0, 3, "Representativeness", "Broadcast views are non-scientific"),
    "d01:p004:s004": (1, 3, "Ms. E. Account", "Pharmacy lacked inhaler twice"),
}
LINKS = [
    ("d01:p001:s001", "d06:p002:s001", "topic_association"),
    ("d01:p001:s001", "d01:p002:s001", "elaboration"),
    ("d01:p002:s001", "d01:p003:s002", "contextual_link"),
    ("d01:p002:s001", "d01:p002:s002", "elaboration"),
    ("d01:p003:s002", "d01:p004:s001", "answer"),
    ("d01:p002:s002", "d01:p002:s003", "explanation"),
    ("d01:p004:s001", "d01:p004:s004", "attribution"),
]


def records(name):
    with (BUNDLE / "data" / (name + ".jsonl")).open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream]


def draw(edges, focus, counts):
    mpl.rcParams.update({"font.family": "DejaVu Sans", "pdf.fonttype": 42, "svg.fonttype": "path",
                         "axes.unicode_minus": False})
    fig = plt.figure(figsize=(14.2, 8.2), facecolor=PAPER)
    fig.text(.045, .930, "Semantic Edges in Shared Negotiation Corpus", size=25, weight="bold", color=INK)
    fig.text(.045, .887, f"15 Documents    /    {len(edges):,} Semantic Edges    /    {len(counts)} Relation Types",
             size=12.3, color=MUTED)
    fig.text(.957, .933, "SHARED  v3", ha="right", size=12, weight="bold", color=MUTED)
    fig.add_artist(plt.Line2D([.045, .96], [.855, .855], transform=fig.transFigure, color=LINE))
    fig.add_artist(plt.Line2D([.592, .592], [.14, .816], transform=fig.transFigure, color=LINE))
    fig.text(.045, .798, "Trace Source Units from Broadcast Title", size=16.5, weight="bold", color=INK)
    fig.text(.045, .760, "8 selected source units and 7 released edge records; sentence ID shown per node.", size=10.3, color=MUTED)
    fig.text(.623, .798, "Edge Counts Across Full Graph", size=16.5, weight="bold", color=INK)
    fig.text(.623, .760, "Positions plotted on log scale; exact counts shown on right.", size=10.3, color=MUTED)
    ax = fig.add_axes([.047, .137, .518, .592])
    ax.set(xlim=(0, 1), ylim=(0, 1))
    ax.axis("off")
    xy = {s: ((.213, .787)[c], (.910, .637, .364, .091)[r]) for s, (c, r, *_) in NODES.items()}
    w, h = .399, .171
    for i in focus:
        e = edges[i]
        a, b = e["source"], e["target"]
        if e["direction"] == "target_to_source":
            a, b = b, a
        x1, y1 = xy[a]
        x2, y2 = xy[b]
        color = TYPES[e["relation_type"]][1]
        if x1 == x2:
            sign = 1 if y2 > y1 else -1
            pos1, pos2 = (x1, y1 + sign*h/2), (x2, y2 - sign*h/2)
            label_x, label_y, align = x1+.025, (y1+y2)/2, "left"
        else:
            sign = 1 if x2 > x1 else -1
            pos1, pos2 = (x1 + sign*w/2, y1), (x2 - sign*w/2, y2)
            label_x, label_y, align = (x1+x2)/2, y1+.035, "center"
        symmetric = e["direction"] == "symmetric"
        ax.add_patch(FancyArrowPatch(pos1, pos2, arrowstyle="-" if symmetric else "-|>",
                                    shrinkA=1, shrinkB=1, mutation_scale=13, lw=2,
                                    linestyle=(0, (3, 2)) if symmetric else "-", color=color))
        ax.text(label_x, label_y, TYPES[e["relation_type"]][0], color=color, size=10.2,
                ha=align, va="center", weight="bold")
        xs, ys = (pos1[0], pos2[0], label_x), (pos1[1], pos2[1], label_y)
        low_x, high_x = min(xs), max(xs)
        low_y, high_y = min(ys), max(ys)
        ax.add_patch(Rectangle((low_x-.015, low_y-.012), high_x-low_x+.11 if x1==x2 else high_x-low_x+.03,
                               high_y-low_y+.029, facecolor="white", alpha=0, gid=f"hit-edge-{i}", zorder=6))
    for sid, (_, _, title, summary) in NODES.items():
        x, y = xy[sid]
        ax.add_patch(FancyBboxPatch((x-w/2, y-h/2), w, h, boxstyle="round,pad=0.001,rounding_size=0.014",
                                    lw=1.05, ec="#aebfbd", fc="white"))
        left=x-w/2+.016
        ax.text(left, y+.038, title, va="center", size=12, color=INK, weight="bold")
        ax.text(left, y-.003, summary, va="center", size=9.25, color=INK)
        ax.text(left, y-.047, sid, va="center", size=8.4, color=MUTED, family="DejaVu Sans Mono")
        ax.add_patch(Rectangle((x-w/2, y-h/2), w, h, facecolor="white", alpha=0,
                               gid="hit-node-"+sid, zorder=7))
    # Aligned log plot and labels, all based on the released non-none edge rows.
    axr=fig.add_axes([.624, .156, .326, .567])
    axr.set_xscale("log")
    axr.set(xlim=(.006, 31000), ylim=(14.65, -.65))
    axr.axis("off")
    for tick in (1, 10, 100, 1000):
        axr.plot([tick, tick], [-.32, 14.32], color=LINE, lw=.7, zorder=0)
        axr.text(tick, 14.86, f"{tick:,}", ha="center", va="top", size=8.3, color=MUTED, clip_on=False)
    for j, (kind, n) in enumerate(counts.most_common()):
        label, color = TYPES[kind]
        axr.text(.0065, j, label, va="center", size=10.6, color=INK)
        axr.plot([1,n], [j,j], lw=1.65, color=color, solid_capstyle="round")
        axr.scatter([n], [j], s=33, c=[color], zorder=3)
        axr.text(29500, j, f"{n:,}", ha="right", va="center", size=10.8, color=INK,
                 family="DejaVu Sans", weight="semibold")
        axr.add_patch(Rectangle((.006,j-.47), 30999, .94, facecolor="white", alpha=0,
                                gid="hit-type-"+kind, zorder=6))
    fig.add_artist(plt.Line2D([.045,.96], [.112,.112], transform=fig.transFigure,color=LINE))
    fig.text(.045, .071, "Solid arrows denote recorded semantic direction; dashed lines denote symmetric relations. Node text summarizes source units.",
             size=10.1, color=INK)
    pending=sum(e["status"]=="unresolved" for e in edges)
    fig.text(.045, .035, f"Data from shared_graded_release_v3 / semantic_edges.jsonl ({pending} unresolved edges). Hierarchy, functional bindings, and counterfactuals logged separately.",
             size=9, color=MUTED)
    return fig


def main():
    edges = records("semantic_edges")
    sentences = {s["id"]:s for s in records("sentences")}
    docs = {d["id"]:d["filename"] for d in records("hierarchy_nodes") if d["type"]=="document"}
    counts = Counter(e["relation_type"] for e in edges)
    assert set(counts) == set(TYPES)
    assert len({e["edge_id"] for e in edges}) == len(edges)
    lookup={(e["source"],e["target"],e["relation_type"]):i for i,e in enumerate(edges)}
    focus=[lookup[link] for link in LINKS]
    fig = draw(edges, focus, counts)
    fig.savefig(OUTPUT.with_suffix(".png"), dpi=300)
    fig.savefig(OUTPUT.with_suffix(".pdf"), metadata={"Title":"Shared v3 Semantic Edge Types"})
    svg=io.StringIO()
    fig.savefig(svg,format="svg")
    plt.close(fig)
    data={"types":TYPES,"focus":focus,"docs":docs,
          "sentences":{k:s["text"] for k,s in sentences.items()},
          "edges":[{k:e[k] for k in ("edge_id","pair_id","source","target","direction",
                                      "relation_type","rationale","status","assertor","primary")} for e in edges]}
    html=Path(__file__).with_name("shared_v3_edges_viewer.html").read_text(encoding="utf8")
    payload=json.dumps(data,ensure_ascii=False,separators=(",",":")).replace("<","\\u003c")
    graphic=svg.getvalue().split("<svg",1)[1]
    html=html.replace("<!-- figure -->","<svg"+graphic).replace("<!-- records -->",payload)
    OUTPUT.with_suffix(".html").write_text(html,encoding="utf8")


if __name__ == "__main__":
    main()
