"""Compare indexed repository packages with the live public Hub, including its catalog images."""
import argparse
import io
import json
import time
import urllib.error
import urllib.request
import zipfile
from urllib.parse import quote, urlencode, urlsplit

from asset_release import MAX_BYTES, ROOT, read_json, relative_file, require, safe_zip_entries, sha

API = "https://agentichub.openjiuwen.com/api/v1/"


def download(url, limit):
    require(urlsplit(url).scheme == "https", "expected an HTTPS download")
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=60) as response:
                body = response.read(limit + 1)
            break
        except urllib.error.HTTPError as error:
            if attempt == 2 or error.code not in {429, 500, 502, 503, 504}:
                raise
        except (urllib.error.URLError, TimeoutError):
            if attempt == 2:
                raise
        time.sleep(2 ** attempt)
    require(len(body) <= limit, "download exceeds size limit")
    return body


def api(endpoint):
    # Both catalog images and artifact downloads use expiring signed URLs.
    separator = "&" if "?" in endpoint else "?"
    url = API + endpoint + separator + urlencode({"_ts": time.time_ns()})
    return json.loads(download(url, 16 * 1024 * 1024))["data"]


def current_listings(kind):
    items = {}
    page = 1
    while True:
        query = urlencode(dict(page=page, page_size=100, plugin_type=kind))
        result = api("plugins?" + query)
        for item in result["items"]:
            require(item["asset_id"] not in items, "catalog changed during pagination; retry verification")
            items[item["asset_id"]] = item
        if len(items) == result["total"]:
            return items
        require(result["items"] and len(items) < result["total"], "incomplete catalog page")
        page += 1


def payload_hashes(archive, prefix):
    return {f.filename[len(prefix):]: sha(archive.read(f)) for f in safe_zip_entries(archive)
            if not f.is_dir() and f.filename.startswith(prefix)}


def verify(slug, entry, listing):
    version, public_id = entry["version"], entry["hub_asset_id"]
    path = relative_file(ROOT, entry["zip"])
    receipt = read_json(path.parent / "artifact.json")
    require((listing["name"], listing["publisher_name"], listing["plugin_type"], listing["public_latest_version"])
            == (slug, receipt["hub_publisher"], entry["type"], version), f"{slug}: public identity/version changed")
    info = api(f"artifacts/{quote(public_id, safe='')}?" + urlencode({"version": version}))
    require((info["asset_id"], info["name"], info["version"]) == (public_id, slug, version),
            f"{slug}: official download identity mismatch")
    raw = download(info["download_url"], MAX_BYTES)
    require(sha(raw) == info["checksum_sha256"] == receipt["hub_download_sha256"],
            f"{slug}: official download checksum mismatch")
    icon = download(listing["icon_uri"], 5 * 1024 * 1024)
    require(icon.startswith(b"\x89PNG\r\n\x1a\n") and sha(icon) == receipt["hub_icon_sha256"],
            f"{slug}: catalog image changed")
    with zipfile.ZipFile(io.BytesIO(raw)) as official, zipfile.ZipFile(path) as repo:
        wrappers = [f.filename for f in safe_zip_entries(official)
                    if f.filename.count("/") == 1 and f.filename.endswith("/plugin.yaml")]
        require(len(wrappers) <= 1, f"{slug}: ambiguous official wrapper")
        prefix = wrappers[0].split("/")[0] + "/" + slug + "/" if wrappers else ""
        expected = payload_hashes(official, prefix)
        outer, = [f.filename.split("/")[0] + "/" for f in safe_zip_entries(repo)
                  if f.filename.count("/") == 1 and f.filename.endswith("/plugin.yaml")]
        require(expected and expected == receipt["payload_sha256"] == payload_hashes(repo, outer + slug + "/"),
                f"{slug}: public payload differs")
        require(repo.read(outer + "icon.png") == icon, f"{slug}: packaged market image differs")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("slugs", nargs="*", help="asset slugs (default: every published repository asset)")
    args = parser.parse_args()
    index = read_json(ROOT / "published/catalog.json")
    listings = {}
    for slug in args.slugs or index:
        entry = index[slug]
        kind = entry["type"]
        if kind not in listings:
            listings[kind] = current_listings(kind)
        try:
            verify(slug, entry, listings[kind][entry["hub_asset_id"]])
        except urllib.error.HTTPError as error:
            if error.code != 403:
                raise
            listings[kind] = current_listings(kind)
            verify(slug, entry, listings[kind][entry["hub_asset_id"]])
        print(f"Verified {slug} {entry['version']}", flush=True)


if __name__ == "__main__":
    main()
