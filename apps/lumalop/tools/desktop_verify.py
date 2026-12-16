"""Maintainer workflow for a dedicated native project and verified loopback App role."""

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import time
import uuid
import zipfile
from urllib.parse import quote, urljoin
from urllib.request import ProxyHandler, Request, build_opener

sys.dont_write_bytecode = True
ASSET = Path(__file__).resolve().parents[1]
REPO = ASSET.parents[1]
sys.path.insert(0, str(ASSET / "lumalop" / "scripts"))
from harnessless import Gateway, compatible, atomic


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "action",
        choices=[
            "prepare",
            "probe",
            "register",
            "start",
            "status",
            "stop",
            "sync",
            "verify-zip",
        ],
    )
    ap.add_argument("--gateway", required=True)
    ap.add_argument("--model-url", required=True)
    ap.add_argument("--builder", required=True)
    ap.add_argument("--runtime-home", type=Path, required=True)
    ap.add_argument("--zip", type=Path)
    ap.add_argument("--evidence", type=Path)
    opt = ap.parse_args()
    state = opt.runtime_home.resolve()
    project = state / "project"
    installed = project / "lumalop"
    state.mkdir(parents=True, exist_ok=True)
    project.mkdir(exist_ok=True)
    meta = state / "deployment.json"
    record = json.loads(meta.read_text()) if meta.is_file() else {}
    g = Gateway(opt.gateway)
    try:

        def save(**data):
            record.update(data)
            atomic(meta, record)

        def verify_project_current():
            p = g.rpc("project.list", {"include_hidden": True, "filter": "all"}).get(
                "projects", []
            )
            matches = [
                r
                for r in p
                if r["name"] == "绒光修图 · Main 4.0"
                or r["project_dir"] == str(project)
            ]
            if (
                len(matches) > 1
                or matches
                and (
                    matches[0]["name"] != "绒光修图 · Main 4.0"
                    or matches[0]["project_dir"] != str(project)
                    or matches[0].get("work_mode") != "code"
                    or matches[0].get("hidden")
                )
            ):
                raise ValueError("Project conflict")
            return matches[0] if matches else None

        def copy_payload():
            if installed.exists() and record.get("install") != str(installed):
                raise ValueError("Refusing to modify unverified staged directory")
            save(install=str(installed))
            shutil.copytree(
                ASSET / "lumalop",
                installed,
                dirs_exist_ok=True,
                ignore=shutil.ignore_patterns("__pycache__", "*.pyc", ".DS_Store"),
            )

        if opt.action == "prepare":
            model_url = opt.model_url.rstrip("/")
            local = "lumalop-local"
            alias = "LumaLop Local"
            from harnessless import loopback

            if not loopback(model_url, ("http", "https"), "/v1"):
                raise ValueError("Local endpoint required")
            opener = build_opener(ProxyHandler({}))
            ids = [
                m["id"]
                for m in json.load(opener.open(model_url + "/models", timeout=3))[
                    "data"
                ]
            ]
            if local not in ids:
                raise ValueError("Dedicated local provider identity mismatch")
            before = g.rpc("models.list", {})
            others = lambda x: sorted(
                [
                    {
                        "id": m["model_id"],
                        "name": m.get("model_name"),
                        "base": m.get("api_base"),
                        "default": m.get("is_default"),
                    }
                    for m in x["models"]
                    if m.get("alias") != alias
                ],
                key=lambda x: x["id"],
            )
            matches = [
                m
                for m in before["models"]
                if m.get("alias") == alias
                or m.get("model_name") == local
                or m.get("api_base") == model_url
            ]
            if (
                len(matches) > 1
                or matches
                and (
                    matches[0].get("alias") != alias
                    or matches[0].get("model_name") != local
                    or matches[0].get("api_base") != model_url
                )
            ):
                raise ValueError("Model route conflict")
            if not matches:
                g.rpc(
                    "models.upsert",
                    {
                        "model": {
                            "alias": alias,
                            "is_default": False,
                            "model_client_config": {
                                "model_name": local,
                                "api_base": model_url,
                                "client_provider": "OpenAI",
                                "api_key": "local-only",
                            },
                            "model_config_obj": {
                                "temperature": 0,
                                "context_window": 4096,
                                "max_tokens": 80,
                            },
                        }
                    },
                    15,
                )
            after = g.rpc("models.list", {})
            own = [
                m
                for m in after["models"]
                if compatible(m)
                and m.get("alias") == alias
                and m.get("model_name") == local
                and m.get("api_base") == model_url
            ]
            assert (
                len(own) == 1
                and before.get("active_model") == after.get("active_model")
                and after.get("active_model") not in (own[0]["model_id"], local)
                and before.get("model_groups") == after.get("model_groups")
                and others(before) == others(after)
            )
            p = verify_project_current() or g.rpc(
                "project.create",
                {
                    "name": "绒光修图 · Main 4.0",
                    "project_dir": str(project),
                    "work_mode": "code",
                },
            )
            p = p.get("project", p)
            assert verify_project_current()["project_id"] == p["project_id"]
            save(project=p["project_id"], model=own[0]["model_id"])
            copy_payload()
            if not record.get("source"):
                token = record.get("createToken") or uuid.uuid4().hex
                save(createToken=token)
                s = g.rpc(
                    "session.create",
                    {
                        "create_token": token,
                        "project_id": record["project"],
                        "work_mode": "code",
                        "mode": "agent.code.normal",
                        "persist_session": False,
                        "title": "绒光修图 · 本地登记",
                    },
                )
                save(source=s["session_id"])
            s = g.rpc("session.get_metadata", {"session_id": record["source"]})
            assert s["project_id"] == record["project"]
            print(
                json.dumps(
                    {
                        "project": record["project"],
                        "source": record["source"],
                        "model": record["model"],
                        "preservedOtherModels": len(others(before)),
                    }
                )
            )
            return
        if (
            not verify_project_current()
            or record.get("project") != verify_project_current()["project_id"]
        ):
            raise ValueError("Expected an already verified dedicated project")
        if opt.action == "sync":
            copy_payload()
            print("Staged source files")
            return
        if opt.action == "probe":
            from harnessless import PortraitRole

            role = PortraitRole(
                {
                    "WORKSWARM_GATEWAY_API_URL": opt.gateway,
                    "WORKSWARM_APP_PROJECT_ID": record["project"],
                    "WORKSWARM_APP_WORK_MODE": "code",
                    "LUMALOP_STATE_DIR": str(state / "preflight-role"),
                }
            )
            from PIL import Image, ImageEnhance, ImageStat

            fixture = ASSET / "lumalop" / "assets" / "flower-portrait.jpg"
            rgb = Image.open(fixture).convert("RGB")
            source = rgb.copy()
            source.thumbnail((420, 420))
            mu = round(ImageStat.Stat(source.convert("L")).mean[0], 2)
            req = {
                "documentId": "native-preflight",
                "revision": 1,
                "event": "导入原片",
                "intent": "希望画面稍亮一点，保留皮肤细节",
                "evidence": [
                    {"id": "lum", "label": "当前平均亮度", "value": mu, "unit": "/255"}
                ],
                "candidates": [
                    {
                        "id": "light",
                        "label": "轻提亮度",
                        "reason": "稍微提高画面亮度，保留细节。",
                        "region": "全图",
                        "edits": {"brightness": 10},
                        "evidence": ["lum"],
                    },
                    {
                        "id": "dark",
                        "label": "降低亮度",
                        "reason": "压低画面亮度。",
                        "region": "全图",
                        "edits": {"brightness": -10},
                        "evidence": ["lum"],
                    },
                ],
            }
            result = role.advise(req)
            role.close()
            value = result["edits"]["brightness"]
            edited = ImageEnhance.Brightness(source).enhance(1 + value / 100)
            assert source.tobytes() != edited.tobytes()
            e = ASSET / "test-packages" / "native"
            e.mkdir(parents=True, exist_ok=True)
            edited.save(e / "early-role-preview.png")
            result.update(
                sourceMeasuredLuma=mu,
                outputSHA256=hashlib.sha256(
                    (e / "early-role-preview.png").read_bytes()
                ).hexdigest(),
                roleJournalCleared=not (
                    state / "preflight-role" / "role.json"
                ).exists(),
            )
            atomic(e / "early-role-receipt.json", result)
            print(json.dumps(result, ensure_ascii=False))
            return
        if opt.action == "register":
            copy_payload()
            cmd = [
                "node",
                opt.builder,
                "--entry",
                str(installed / "index.html"),
                "--session-id",
                record["source"],
                "--gateway-url",
                opt.gateway,
                "--version",
                "1.0.0",
                "--confirmed",
            ]
            r = subprocess.run(
                cmd, capture_output=True, text=True, check=True, timeout=65
            )
            app_id = json.loads(r.stdout)["app_id"]
            rows = g.rpc("app_market.list", {})["apps"]
            match = [a for a in rows if a.get("app_id") == app_id]
            assert (
                len(match) == 1
                and "LumaLop" in match[0]["name"]
                and match[0]["version"] == "1.0.0"
            )
            groups = g.rpc("app_market.ai_roles", {"app_id": app_id})["session_groups"]
            assert groups[0]["id"] == "portrait_studio"
            save(app=app_id)
            print(
                json.dumps(
                    {
                        "app": app_id,
                        "name": match[0]["name"],
                        "version": match[0]["version"],
                        "roles": [
                            role["id"] for group in groups for role in group["roles"]
                        ],
                    },
                    ensure_ascii=False,
                )
            )
            return
        app = record["app"]
        assert any(
            a["app_id"] == app and "LumaLop" in a["name"]
            for a in g.rpc("app_market.list", {})["apps"]
        )
        instances = lambda: [
            r
            for r in g.rpc("app_market.instances", {})["instances"]
            if r.get("app_id") == app and r.get("state") == "running"
        ]
        live = instances()
        if opt.action == "start" and not live:
            g.rpc("app_market.start", {"app_id": app}, 30)
            live = instances()
        if opt.action == "stop" and len(live) == 1:
            g.rpc(
                "app_market.stop",
                {"app_id": app, "instance_id": live[0]["instance_id"]},
                20,
            )
            live = instances()
        fields = ("app_id", "instance_id", "port", "url", "state")
        rows = [{k: r[k] for k in fields if k in r} for r in live]
        save(running=rows)
        if opt.action == "verify-zip":
            if not opt.zip or not opt.evidence or len(rows) != 1:
                raise ValueError(
                    "Expected a ZIP, evidence destination and exactly one live LumaLop"
                )
            opener = build_opener(ProxyHandler({}))
            base = rows[0]["url"]

            def digest(data):
                return hashlib.sha256(data).hexdigest()

            with zipfile.ZipFile(opt.zip) as z:
                assert z.testzip() is None
                wrapper = PurePosixPath("lumalop-1.0.0")
                payload_root = wrapper / "lumalop"
                expected = {}
                served = []
                for zi in z.infolist():
                    path = PurePosixPath(zi.filename)
                    if not zi.is_dir() and path.is_relative_to(payload_root):
                        key = str(path.relative_to(payload_root))
                        if key in expected or any(p in (".", "..") for p in path.parts):
                            raise ValueError("Unexpected path in canonical ZIP")
                        value = digest(z.read(zi))
                        assert digest((installed / key).read_bytes()) == value, key
                        assert (
                            digest((ASSET / "lumalop" / key).read_bytes()) == value
                        ), key
                        expected[key] = value
                        if path.suffix in (
                            ".html",
                            ".js",
                            ".css",
                            ".jpg",
                            ".png",
                        ) and path.relative_to(payload_root).parts[0] not in ("scripts", "generative"):
                            with opener.open(urljoin(base, quote(key)), timeout=4) as r:
                                assert digest(r.read()) == value, key
                            served.append(key)
                assert "index.html" in expected and "app-ai-roles.json" in expected
                assert str(wrapper / "plugin.yaml") in z.namelist()
            owned = {
                str(p.relative_to(installed))
                for p in installed.rglob("*")
                if p.is_file()
            }
            extras = sorted(owned - set(expected))
            if set(extras) - {"app.log", "scripts/start.sh", "scripts/stop.sh"}:
                raise ValueError("Unaccounted deployed file(s): " + str(extras))
            source = {
                str(p.relative_to(ASSET / "lumalop"))
                for p in (ASSET / "lumalop").rglob("*")
                if p.is_file() and "__pycache__" not in p.parts
            }
            assert source == set(expected)
            match = next(
                a for a in g.rpc("app_market.list", {})["apps"] if a["app_id"] == app
            )
            groups = g.rpc("app_market.ai_roles", {"app_id": app})["session_groups"]
            journal = (
                Path.home()
                / ".lumalop"
                / "workswarm"
                / digest(record["project"].encode())[:24]
                / "role.json"
            )
            report = {
                "appId": app,
                "name": match["name"],
                "version": match["version"],
                "instance": rows[0],
                "packageName": opt.zip.name,
                "packageSHA256": digest(opt.zip.read_bytes()),
                "files": expected,
                "servedStatic": sorted(served),
                "hostGeneratedExtras": extras,
                "project": record["project"],
                "roleManifestReadback": [
                    r["id"] for grp in groups for r in grp["roles"]
                ],
                "roleJournalClear": not journal.exists(),
            }
            atomic(opt.evidence, report)
            print(
                json.dumps(
                    {
                        k: report[k]
                        for k in (
                            "appId",
                            "version",
                            "packageSHA256",
                            "roleJournalClear",
                        )
                    }
                )
            )
            return
        print(json.dumps(rows))
    finally:
        g.close()


if __name__ == "__main__":
    main()
