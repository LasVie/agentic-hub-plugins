"""构建与只读核验原生包、官方封装包；仅 refresh 可更新已有证据摘要。"""
import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import unicodedata
import zipfile
from pathlib import Path, PureWindowsPath

import yaml

ASSET = Path(__file__).resolve().parents[1]
PREFLIGHT = ASSET.parents[1] / 'tools/asset_release.py'
PIN = 'c8ee4ef44be0453470114aa5a19f4e1017462907'
DOCS = ('SOURCE_REVIEW.md', 'TEST_REPORT.md')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def valid(name):
    parts = name.split('/')
    require(not any(p in ('', '.', '..') or p.endswith(('.', ' ')) or PureWindowsPath(p).is_reserved() or
                    re.search(r'[<>:"\\|?*\x00-\x1f]', p) for p in parts), f'不安全的路径：{name!r}')
    return unicodedata.normalize('NFC', name).casefold()


def compare(path, expected):
    require(path.stat().st_size <= 95 * 1024**2, 'ZIP 过大')
    with zipfile.ZipFile(path) as z:
        items = z.infolist()
        require(0 < len(items) <= 1000 and sum(i.file_size for i in items) <= 512 * 1024**2, '超出 ZIP 限制')
        seen = set()
        for i in items:
            key = valid(i.orig_filename)
            require(key not in seen and i.filename in expected, f'多余或重复的路径：{i.filename}')
            seen.add(key)
            require(stat.S_IFMT(i.external_attr >> 16) in (0, stat.S_IFREG) and not i.external_attr & 0x410,
                    f'不是常规文件：{i.filename}')
            require(i.file_size <= 50 * max(1, i.compress_size), f'压缩比超限：{i.filename}')
            require(z.read(i) == expected[i.filename], f'内容不同：{i.filename}')
        require(len(items) == len(expected), '归档缺文件')


def snapshot(root):
    files = {}
    seen = set()
    require(root.is_dir() and not linked(root), '缺少原生目录或目录为链接')
    for p in sorted(root.rglob('*')):
        n = p.relative_to(root).as_posix()
        key = valid(n)
        require(key not in seen and not linked(p), f'重名或链接：{n}')
        seen.add(key)
        require(not any(x.startswith('.') or x in {'__pycache__', 'node_modules', 'dev', 'tests', 'release', 'test-packages'} for x in n.split('/'))
                and p.suffix.lower() not in {'.pyc', '.pyo', '.zip'}, f'不应打包：{n}')
        if not p.is_dir():
            require(p.is_file(), f'不是常规文件：{n}')
            files[n] = p.read_bytes()
    return files


def linked(p):
    return p.is_symlink() or bool(getattr(p.lstat(), 'st_file_attributes', 0) & 0x400)


def preflight(*paths):
    for path in paths:
        subprocess.run([sys.executable, '-B', str(PREFLIGHT), 'preflight', str(path)], check=True)


def official(stage, out):
    cli = Path(os.environ['RR_SKILLHUB']).resolve()
    git = ['git', '-C', str(cli)]
    head = subprocess.check_output([*git, 'rev-parse', 'HEAD'], text=True).strip()
    require(head == PIN, f'CLI 提交不匹配：{head}')
    require(not subprocess.check_output([*git, 'status', '--porcelain', '--untracked-files=all', '--', 'cli']), 'CLI 目录有本地修改')
    env = dict(os.environ, PYTHONPATH=str(cli / 'cli'), PYTHONUTF8='1', PYTHONDONTWRITEBYTECODE='1')
    cmd = [sys.executable, '-B', '-m', 'openjiuwen_agentichub.main']
    for args in (['validate', str(stage)], ['pack', str(stage), '--output', str(out)]):
        subprocess.run([*cmd, *args], env=env, cwd=stage.parent, check=True)


def encoded(obj):
    return (json.dumps(obj, indent=2, ensure_ascii=False) + '\n').encode()


def work(a, action, extract):
    m = json.loads((a / 'asset.json').read_bytes())
    name, version = m['name'], m['version']
    require(a.name == name and len(name) <= 64 and re.fullmatch(r'[a-z][a-z0-9]*(?:-[a-z0-9]+)*', name)
            and re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', version) and m['type'] == 'agent-group', '资产类型或标识不符')
    root = a / name
    files = snapshot(root)
    manifest = json.loads(files['manifest.json'])
    require((manifest['package_type'], manifest['name'], manifest['version']) == ('agent_group', name, version), '原生清单不符')
    require(manifest['display_name']['zh'] == m['display_name'] and manifest['agents'] == m['members'], '显示名称或成员不符')
    prefix = f'{name}-{version}'
    wrapper = {k: m[k] for k in ('name', 'version', 'display_name', 'description')}
    wrapper.update(runtime={'type': m['type']}, metadata={'author': m['publisher'], 'tags': m['tags']})
    yaml_bytes = yaml.safe_dump(wrapper, allow_unicode=True, sort_keys=False).encode()
    outer = {f'{prefix}/{name}/{n}': data for n, data in files.items()}
    outer[f'{prefix}/plugin.yaml'] = yaml_bytes
    release = a / 'release' / version
    native = a / 'test-packages' / f'{prefix}-native.zip'
    market = release / f'{prefix}-agent-group.zip'
    record = release / 'artifact.json'
    docs = {n: digest((a / n).read_bytes()) for n in DOCS}
    def evidence(n, w):
        return {'asset_id': f'repo:agent-group:{name}', 'version': version,
                'cli': {'version': '0.0.1', 'commit': PIN},
                'native': {'path': native.relative_to(a).as_posix(), 'sha256': digest(n.read_bytes())},
                'wrapped': {'path': market.relative_to(a).as_posix(), 'sha256': digest(w.read_bytes())},
                'payload_sha256': {p: digest(b) for p, b in sorted(files.items())}, 'documents_sha256': docs}
    if action == 'pack':
        require(not any(p.exists() for p in (native, market, record)), '拒绝覆盖已有归档或证据；请先核验现有包')
        preflight(root)
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            stage = base / 'stage'
            for n, data in files.items():
                p = stage / name / n
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(data)
            (stage / 'plugin.yaml').write_bytes(yaml_bytes)
            official(stage, base / 'out')
            w = base / 'out' / f'{prefix}.zip'
            nzip = base / 'native.zip'
            with zipfile.ZipFile(nzip, 'x') as z:
                for n, b in sorted(files.items()):
                    z.writestr(zipfile.ZipInfo(n), b)
            compare(nzip, files)
            compare(w, outer)
            preflight(nzip, w)
            facts = evidence(nzip, w)
            created = []
            try:
                for dest, data in ((native, nzip.read_bytes()), (market, w.read_bytes()), (record, encoded(facts))):
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    with dest.open('xb') as f:
                        created.append(dest)
                        f.write(data)
            except BaseException:
                for p in created:
                    p.unlink()
                raise
    compare(native, files)
    compare(market, outer)
    facts = evidence(native, market)
    old = json.loads(record.read_bytes())
    if action == 'refresh':
        # Only document hashes may change, never bless archive or payload drift.
        old['documents_sha256'] = docs
    require(old == facts, 'artifact.json 与当前归档、来源或报告不符')
    if action == 'refresh':
        with tempfile.NamedTemporaryFile(dir=release, delete=False) as f:
            f.write(encoded(facts))
        Path(f.name).replace(record)
    if extract:
        require(action == 'verify', '仅 verify 支持解包')
        target = extract.resolve() / name
        target.mkdir(parents=True, exist_ok=False)
        with zipfile.ZipFile(native) as z:
            z.extractall(target)
        require(snapshot(target) == files, '提取后的内容不符')
        print(target)
    print(json.dumps({k: facts[k] for k in ('native', 'wrapped', 'documents_sha256')}, ensure_ascii=False))


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('action', choices=['pack', 'verify', 'refresh'])
    ap.add_argument('--asset', type=Path, default=ASSET, help='默认当前资产；可对临时副本演练')
    ap.add_argument('--extract', type=Path, help='verify：提取到此目录下的新建同名子目录')
    args = ap.parse_args()
    if args.extract and args.action != 'verify':
        ap.error('--extract 仅用于 verify')
    work(args.asset.resolve(), args.action, args.extract)
