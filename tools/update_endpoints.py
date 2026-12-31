#!/usr/bin/env python3
"""Rebuild src/generated/endpoints.json from a checkout of an SDK repository.

    python tools/update_endpoints.py ../scrapercompany-node

The SDK repositories own the OpenAPI snapshot and the resource names, so the CLI
reuses their generator instead of keeping a second copy of both. Run it after the
SDK's own ``tools/fetch_spec.py`` and ``tools/generate.py``.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

TARGET = Path(__file__).resolve().parent.parent / "src" / "generated" / "endpoints.json"


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    sdk = Path(sys.argv[1]).resolve()
    sys.path.insert(0, str(sdk / "tools"))
    import generate

    spec = json.loads((sdk / "spec" / "openapi.json").read_text())
    model = generate.Model(spec)
    model.build_all()
    ops, resources = generate.load_ops(model)
    text = generate.render_cli_endpoints_index(ops, resources)
    TARGET.write_text(text)
    print(f"wrote {TARGET.name}: {json.loads(text)['count']} endpoints")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
