# LIFESPAN: permanent (a small reusable tool: adds or removes one tracking snippet on ONE unpublished theme through the Admin API; the Convert trial it was written for ends 15 days after 2026-12-02, the script stays)
"""Install or remove the Convert Experiences tracking snippet on an UNPUBLISHED theme of the development store.

  SHOPIFY_ADMIN_TOKEN=... python scripts/convert_snippet.py --theme 191664881885 --src 100110585-100111108 install
  SHOPIFY_ADMIN_TOKEN=... python scripts/convert_snippet.py --theme 191664881885 status
  SHOPIFY_ADMIN_TOKEN=... python scripts/convert_snippet.py --theme 191664881885 remove

What it changes, and only in the theme you name:
  1. creates snippets/convert-tracking.liquid (one script tag, the project's own public CDN address, nothing secret);
  2. adds one line, {% render 'convert-tracking' %}, to layout/theme.liquid just before </head>.
Before it touches layout/theme.liquid it saves the old file next to this script's output folder (--backup-dir, default docs/ab-tool-and-builder/)
so the change can be undone byte for byte; `remove` takes the line out and deletes the snippet. It refuses a theme whose role is main, because the
live theme must never carry a test tag from this lab. Needs write_themes on the token.
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request

API = "2025-07"
LINE = "{% render 'convert-tracking' %}"
MARK = "convert-tracking"


def call(shop, token, method, path, body=None):
    base = os.environ.get("SHOPIFY_API_BASE") or f"https://{shop}"  # SHOPIFY_API_BASE exists only so the test can point at a stand-in server
    req = urllib.request.Request(
        f"{base}/admin/api/{API}/{path}",
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        sys.exit(f"HTTP {e.code} on {method} {path}: {e.read().decode()[:300]}")


def get_asset(shop, token, theme, key):
    try:
        out = call(shop, token, "GET", f"themes/{theme}/assets.json?asset[key]={key}")
    except SystemExit:
        return None
    return out.get("asset", {}).get("value")


def snippet_text(src):
    return (
        "{%- comment -%}Convert Experiences tracking snippet. Added by scripts/convert_snippet.py; remove with its `remove` command.{%- endcomment -%}\n"
        f'<script type="text/javascript" src="//cdn-4.convertexperiments.com/v1/js/{src}.js?environment=production"></script>\n'
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("command", choices=["install", "remove", "status"])
    ap.add_argument("--shop", default="dac-dev-store.myshopify.com")
    ap.add_argument("--theme", required=True)
    ap.add_argument("--src", help="account-project id pair printed by Convert, e.g. 100110585-100111108 (install only)")
    ap.add_argument("--backup-dir", default=os.path.join(os.path.dirname(__file__), "..", "docs", "ab-tool-and-builder"))
    a = ap.parse_args()
    token = os.environ.get("SHOPIFY_ADMIN_TOKEN")
    if not token:
        sys.exit("set SHOPIFY_ADMIN_TOKEN (dev store admin token with write_themes)")

    theme = call(a.shop, token, "GET", f"themes/{a.theme}.json")["theme"]
    if theme["role"] == "main":
        sys.exit(f"refusing: theme {a.theme} ({theme['name']}) is the live theme")
    layout = get_asset(a.shop, token, a.theme, "layout/theme.liquid")
    if layout is None:
        sys.exit("layout/theme.liquid not found in that theme")
    has_line = LINE in layout
    snip = get_asset(a.shop, token, a.theme, "snippets/convert-tracking.liquid")
    print(f"theme {theme['name']} ({theme['role']}): layout has render line = {has_line}; snippet present = {snip is not None}")
    if a.command == "status":
        return

    if a.command == "install":
        if not a.src:
            sys.exit("--src is required for install")
        if not has_line:
            os.makedirs(a.backup_dir, exist_ok=True)
            backup = os.path.join(a.backup_dir, f"theme-liquid-before-convert-{a.theme}.liquid")
            with open(backup, "w", encoding="utf-8", newline="") as f:
                f.write(layout)
            print("saved the old layout/theme.liquid to", os.path.abspath(backup))
        call(a.shop, token, "PUT", f"themes/{a.theme}/assets.json", {"asset": {"key": "snippets/convert-tracking.liquid", "value": snippet_text(a.src)}})
        if not has_line:
            if "</head>" not in layout:
                sys.exit("no </head> in layout/theme.liquid")
            new = layout.replace("</head>", f"{LINE}\n</head>", 1)
            call(a.shop, token, "PUT", f"themes/{a.theme}/assets.json", {"asset": {"key": "layout/theme.liquid", "value": new}})
        after = get_asset(a.shop, token, a.theme, "layout/theme.liquid")
        print("read back: render line present =", LINE in after, "; snippet present =", get_asset(a.shop, token, a.theme, "snippets/convert-tracking.liquid") is not None)
        return

    # remove
    if has_line:
        new = layout.replace(f"{LINE}\n", "", 1)
        if LINE in new:
            new = new.replace(LINE, "", 1)
        call(a.shop, token, "PUT", f"themes/{a.theme}/assets.json", {"asset": {"key": "layout/theme.liquid", "value": new}})
    if snip is not None:
        call(a.shop, token, "DELETE", f"themes/{a.theme}/assets.json?asset[key]=snippets/convert-tracking.liquid")
    after = get_asset(a.shop, token, a.theme, "layout/theme.liquid")
    print("read back: render line present =", LINE in after)


if __name__ == "__main__":
    main()
