"""Enrich a canonical graded graph in a new file without making model calls."""
import argparse
import json
from pathlib import Path

from semgraph.graded_argument_instances import project_argument_instances


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--graph", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--target-annotations", type=Path)
    args = parser.parse_args()

    if args.output.resolve() == args.graph.resolve() or args.output.exists():
        parser.error("--output must be a new file distinct from --graph")

    try:
        graph = json.loads(args.graph.read_text(encoding="utf-8"))
        annotations = None
        if args.target_annotations:
            data = json.loads(args.target_annotations.read_text(encoding="utf-8"))
            if not isinstance(data, dict) or not isinstance(data.get("targets"), list):
                raise ValueError("Target annotations must be an object with a targets array")
            annotations = data["targets"]
        graph["argument_instances"] = project_argument_instances(graph, annotations)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with args.output.open("x", encoding="utf-8") as output:
            json.dump(graph, output, ensure_ascii=False, indent=2)
            output.write("\n")
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
        parser.exit(1, f"{error}\n")
    print(f"Wrote {len(graph['argument_instances'])} argument instances to {args.output}")


if __name__ == "__main__":
    main()
