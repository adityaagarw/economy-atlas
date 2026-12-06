"""Shared helpers: cache-aware HTTP, deterministic JSON output, TSV IO.

Cache contract: every network artifact lives under pipeline/cache/<rel> with a
sidecar <rel>.meta.json holding {url, retrieved_at, size, sha256?}. A warm cache
never touches the network and reuses the original retrieved_at, so repeat runs
produce byte-identical output except `generated_at`.
"""
from __future__ import annotations

import hashlib
import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

PIPELINE_DIR = Path(__file__).resolve().parent          # .../EconomyAtlas/pipeline
REPO_ROOT = PIPELINE_DIR.parent                          # .../EconomyAtlas
CACHE_DIR = PIPELINE_DIR / "cache"
WAREHOUSE_DIR = PIPELINE_DIR / "warehouse"
TILES_DIR = REPO_ROOT / "tiles"
XWALK_DIR = PIPELINE_DIR / "xwalk"

USER_AGENT = "EconomyAtlas/0.1 (Phase 1 data pipeline; contact: adityaagarw)"


def utcnow_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def today_utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


# ---------------------------------------------------------------- cache paths
def cache_path(rel: str) -> Path:
    return CACHE_DIR / rel


def cache_meta_path(rel: str) -> Path:
    return CACHE_DIR / (rel + ".meta.json")


def _write_meta(p: Path, url: str, retrieved_at: str, extra: dict | None = None) -> None:
    meta = {"url": url, "retrieved_at": retrieved_at, "size": p.stat().st_size}
    if extra:
        meta.update(extra)
    cache_meta_path(str(p.relative_to(CACHE_DIR))).write_text(
        json.dumps(meta, sort_keys=True), encoding="utf-8")


def read_cache_meta(rel: str) -> dict | None:
    p = cache_meta_path(rel)
    if p.exists():
        return json.loads(p.read_text(encoding="utf-8"))
    return None


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------- HTTP helpers
def http_json(url: str, rel: str, params: dict | None = None,
              retries: int = 4, timeout: int = 180) -> tuple[object, str]:
    """GET a JSON endpoint with on-disk cache. Returns (parsed_json, retrieved_at)."""
    p = cache_path(rel)
    if p.exists():
        meta = read_cache_meta(rel)
        return json.loads(p.read_text(encoding="utf-8")), meta["retrieved_at"]
    p.parent.mkdir(parents=True, exist_ok=True)
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            r = requests.get(url, params=params, timeout=timeout,
                             headers={"User-Agent": USER_AGENT})
            if r.status_code in (429, 500, 502, 503, 504):
                raise requests.HTTPError(f"HTTP {r.status_code}", response=r)
            r.raise_for_status()
            data = r.json()
            tmp = p.with_suffix(p.suffix + ".tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, p)
            retrieved_at = today_utc()
            _write_meta(p, url, retrieved_at)
            return data, retrieved_at
        except Exception as e:  # noqa: BLE001 - retry any transient failure
            last_err = e
            time.sleep(2 ** attempt * 2)
    raise RuntimeError(f"WDI/API fetch failed after {retries} attempts: {url}: {last_err}")


def http_download(url: str, rel: str, expect_size: int | None = None,
                  retries: int = 3, timeout: int = 600,
                  progress_every_mb: int = 50) -> str:
    """Download a binary artifact with on-disk cache. Returns retrieved_at."""
    p = cache_path(rel)
    if p.exists():
        meta = read_cache_meta(rel)
        if meta is None:
            # file present but no sidecar (seeded outside the pipeline): backfill
            _write_meta(p, url, today_utc())
            return today_utc()
        if expect_size is None or meta["size"] == expect_size:
            return meta["retrieved_at"]
    p.parent.mkdir(parents=True, exist_ok=True)
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            with requests.get(url, stream=True, timeout=timeout,
                              headers={"User-Agent": USER_AGENT}) as r:
                r.raise_for_status()
                tmp = p.with_suffix(p.suffix + ".part")
                n = 0
                with open(tmp, "wb") as f:
                    for chunk in r.iter_content(chunk_size=1 << 20):
                        f.write(chunk)
                        n += len(chunk)
                        if progress_every_mb and n % (progress_every_mb << 20) < (1 << 20):
                            print(f"    ... {n / 1e6:.0f} MB", flush=True)
            if expect_size is not None and n != expect_size:
                raise RuntimeError(f"size mismatch: got {n}, expected {expect_size}")
            os.replace(tmp, p)
            retrieved_at = today_utc()
            _write_meta(p, url, retrieved_at)
            return retrieved_at
        except Exception as e:  # noqa: BLE001
            last_err = e
            time.sleep(2 ** attempt * 3)
    raise RuntimeError(f"download failed after {retries} attempts: {url}: {last_err}")


# ---------------------------------------------------------------- output helpers
def dump_json(path: Path, obj: object) -> None:
    """Deterministic JSON: sorted keys, fixed indent, LF, trailing newline."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        json.dump(obj, f, sort_keys=True, indent=1, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


def round_usd(x: float) -> float:
    return round(float(x), 2)


def round_share(x: float) -> float:
    return round(float(x), 6)


def round_coord(x: float) -> float:
    return round(float(x), 6)


def project_xy(lat: float, lon: float) -> tuple[float, float]:
    """Contract section 0 equirectangular projection: x in [0,1000], y in [0,500]."""
    return ((lon + 180.0) / 360.0 * 1000.0, (90.0 - lat) / 180.0 * 500.0)


# ---------------------------------------------------------------- TSV helpers
def read_tsv(path: Path, comment_char: str = "#") -> list[list[str]]:
    rows: list[list[str]] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.lstrip().startswith(comment_char):
            continue
        rows.append(line.split("\t"))
    return rows


def write_tsv(path: Path, header: list[str], rows: list[list[str]],
              comment_lines: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    lines = [f"# {c}" for c in comment_lines]
    lines.append("\t".join(header))
    lines.extend("\t".join(r) for r in rows)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")