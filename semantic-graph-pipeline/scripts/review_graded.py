"""Launch the read-only full-pipeline artifact explorer; no extra dependencies."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from semgraph.review import main

if __name__ == "__main__":
    main()
