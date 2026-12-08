"""Put the published site together for the GitHub Pages workflow of fursman/ExplosionMachine
(pages/deploy.yml here; publish.py copies both into the public repository's .github/).

The public repository holds the page and its data, but no audio. Its audio.json (written by publish.py from the
archive records in site/audio/<id>.json) lists every episode the page links to: file, release tag, URL, bytes,
sha256. This script, run by the workflow on each push to main:

  1. copies the checkout to the site folder, leaving out .git, .github, audio.json and any audio/*.mp3 in the tree
     (the episodes served are always the ones this script checked, never whatever happens to be committed);
  2. takes each episode from the workflow's cache when its sha256 matches, otherwise downloads it from its release
     asset and checks its size and sha256;
  3. puts the checked episodes under audio/. If an episode cannot be had, the posting that links it loses its audio
     and audio_info fields in data.json, so the page never offers a Listen control for audio that is not there.
     data.json is left byte for byte as committed when nothing is missing;
  4. leaves out of feed.xml (the podcast feed, when there is one) the items whose enclosure is an episode this deploy
     does not serve, so no podcast app is sent to an address that would answer 404; feed.xml is otherwise untouched;
  5. reports a missing episode as a ::warning::, in the job summary, and as missing=<names> in $GITHUB_OUTPUT (the
     workflow's last job turns that into a failed run after the deploy, so GitHub's notice reaches the owner).

It never stops a deploy over an episode: the text always goes out. Standard library only (the runner's python3).

usage: assemble.py SRC OUT CACHE
"""
import hashlib
import json
import os
import re
import shutil
import sys
import time
import urllib.request
from pathlib import Path

TRIES = 3
TIMEOUT_S = 120


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def good(path, ep):
    """Is this file exactly the episode the manifest describes?"""
    try:
        return path.is_file() and path.stat().st_size == ep["bytes"] and sha256(path) == ep["sha256"]
    except OSError:
        return False


def linked(data):
    """The MP3 names the page links to: each digest's `audio` field ("audio/<id>.mp3?v=...")."""
    out = set()
    for dg in data.get("digests", []):
        a = dg.get("audio")
        if isinstance(a, str) and a.startswith("audio/"):
            out.add(a[len("audio/"):].split("?", 1)[0])
    return out


def strip(data, present):
    """data.json with the audio of every posting whose episode is not present removed. Returns (data, removed names)."""
    removed = []
    for dg in data.get("digests", []):
        a = dg.get("audio")
        if isinstance(a, str) and a.startswith("audio/"):
            name = a[len("audio/"):].split("?", 1)[0]
            if name not in present:
                dg.pop("audio", None)
                dg.pop("audio_info", None)
                removed.append(name)
    return data, sorted(set(removed))


def strip_feed(text, absent):
    """feed.xml without the items whose enclosure is <site>/audio/<name> for a name in absent. Items whose enclosure is
    a release address do not depend on this deploy and stay. Returns (text, names removed)."""
    removed = []

    def drop(m):
        enc = re.search(r'<enclosure url="[^"]*/audio/([^"/?]+\.mp3)(?:\?[^"]*)?"', m.group(0))
        if enc and enc.group(1) in absent and "/releases/download/" not in m.group(0):
            removed.append(enc.group(1))
            return ""
        return m.group(0)
    text = re.sub(r"[ \t]*<item>.*?</item>\n?", drop, text, flags=re.S)
    return text, sorted(set(removed))


def download(url, dest, log=print):
    """Fetch url to dest (through a temporary name). Raises after TRIES attempts."""
    part = dest.with_name(f".{dest.name}.part")
    err = None
    for attempt in range(TRIES):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "explosionmachine-pages-deploy"})
            with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r, open(part, "wb") as f:
                shutil.copyfileobj(r, f, 1 << 20)
            part.replace(dest)
            return
        except Exception as e:   # network, HTTP error, disk: try again, then give up on this episode
            err = e
            part.unlink(missing_ok=True)
            log(f"  {dest.name}: download try {attempt + 1} failed: {e}")
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"could not download {url}: {err}")


def fetch(episodes, cache, log=print, get=download):
    """Make the cache hold every episode, checked. Returns (ok: {name: path}, missing: {name: why}, fetched: [names])."""
    cache.mkdir(parents=True, exist_ok=True)
    ok, missing, fetched = {}, {}, []
    for ep in episodes:
        name = ep["file"]
        dest = cache / name
        if good(dest, ep):
            ok[name] = dest
            continue
        try:
            get(ep["url"], dest, log)
            fetched.append(name)
        except Exception as e:
            missing[name] = str(e)[:200]
            continue
        if good(dest, ep):
            ok[name] = dest
        else:
            got = dest.stat().st_size if dest.exists() else 0
            missing[name] = (f"the release asset ({got:,} bytes) does not match audio.json ({ep['bytes']:,} bytes, sha256 "
                             f"{ep['sha256'][:12]}...)")
            dest.unlink(missing_ok=True)
    for f in cache.iterdir():   # keep the cache to what the page uses now
        if f.is_file() and f.name not in ok:
            f.unlink()
    return ok, missing, fetched


def load_manifest(src):
    try:
        m = json.loads((src / "audio.json").read_text())
        return [e for e in m.get("episodes", []) if {"file", "url", "bytes", "sha256"} <= set(e)]
    except (OSError, ValueError, AttributeError):
        return []


def assemble(src, out, cache, log=print, get=download):
    src, out, cache = Path(src), Path(out), Path(cache)
    if out.exists():
        shutil.rmtree(out)

    def ignore(d, names):
        skip = set()
        if Path(d) == src:
            skip |= {".git", ".github", "audio.json"} & set(names)
        if Path(d) == src / "audio":
            skip |= {n for n in names if n.endswith(".mp3")}
        return skip
    shutil.copytree(src, out, ignore=ignore)
    raw = (src / "data.json").read_bytes()
    data = json.loads(raw)
    want = linked(data)
    episodes = [e for e in load_manifest(src) if e["file"] in want]   # only what the page links to
    ok, missing, fetched = fetch(episodes, cache, log, get)
    if ok:
        (out / "audio").mkdir(exist_ok=True)
    for name, path in ok.items():
        shutil.copyfile(path, out / "audio" / name)
    for name in sorted(want - set(ok) - set(missing)):
        missing[name] = "not in audio.json (no verified archive record when it was published)"
    if missing:
        data, removed = strip(data, set(ok))
        (out / "data.json").write_text(json.dumps(data, separators=(",", ":")))
    else:
        removed = []
        (out / "data.json").write_bytes(raw)   # untouched
    feed_dropped = []
    if missing and (out / "feed.xml").is_file():
        text, feed_dropped = strip_feed((out / "feed.xml").read_text(), set(missing))
        if feed_dropped:
            (out / "feed.xml").write_text(text)
    return {"linked": sorted(want), "served": sorted(ok), "fetched": sorted(fetched), "missing": missing,
            "stripped": removed, "feed_dropped": feed_dropped, "bytes": sum(p.stat().st_size for p in ok.values())}


def report(res):
    """Workflow annotations, job summary and outputs."""
    for name, why in sorted(res["missing"].items()):
        print(f"::warning title=Episode not deployed::{name}: {why}. Deployed without it; its posting shows no Listen control.")
    lines = [f"Episodes linked: {len(res['linked'])}; served: {len(res['served'])} ({res['bytes'] / 1e6:.1f} MB); "
             f"downloaded from releases this run: {len(res['fetched'])}; the rest came from the cache.", ""]
    if res["missing"]:
        lines += ["**Not deployed** (their postings show no Listen control until the next deploy has them):", ""]
        lines += [f"- `{n}`: {w}" for n, w in sorted(res["missing"].items())]
        if res.get("feed_dropped"):
            lines += ["", f"Left out of feed.xml for this deploy: {', '.join(res['feed_dropped'])}."]
    for var, text in (("GITHUB_STEP_SUMMARY", "\n".join(lines) + "\n"),
                      ("GITHUB_OUTPUT", f"missing={' '.join(sorted(res['missing']))}\nserved={len(res['served'])}\n")):
        if os.environ.get(var):
            with open(os.environ[var], "a") as f:
                f.write(text)
    print("\n".join(lines))


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    report(assemble(*sys.argv[1:4]))
