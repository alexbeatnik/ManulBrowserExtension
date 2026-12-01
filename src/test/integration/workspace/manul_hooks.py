"""Hooks for the extension's integration suite.

before_all publishes what hunts/orders.hunt needs: the address of the local
page and a token. Without this script picked up, the hunt fails at its first
NAVIGATE, which the suite checks too.
"""

from pathlib import Path

import manul

SITE = (Path(__file__).resolve().parent / "site" / "index.html").as_uri()


@manul.before_all
def seed(ctx):
    ctx.variables["site"] = SITE
    ctx.variables["token"] = "seeded"


if __name__ == "__main__":
    manul.serve_hooks()
