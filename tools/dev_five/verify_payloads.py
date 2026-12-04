"""Verify delivered bytes; optionally extract and compare a local host installation."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import zipfile

REPO = Path(__file__).resolve().parents[2]

def digest(data):
    return hashlib.sha256(data).hexdigest()

def files(root):
    return {p.relative_to(root).as_posix(): digest(p.read_bytes())
            for p in root.rglob('*') if p.is_file() and '__pycache__' not in p.parts}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--extract', type=Path)
    parser.add_argument('--installed-root', type=Path)
    parser.add_argument('--report', type=Path)
    parser.add_argument('--native-output', type=Path,
                        help='Generate local installation ZIPs from verified release payloads; keep this directory untracked')
    args = parser.parse_args()
    records = []
    for item in json.loads((REPO/'tools/dev_five_config.json').read_text()):
        slug = item['slug']
        outer = REPO/'plugins'/slug
        version = json.loads((outer/'asset.json').read_text())['version']
        canonical = REPO/'releases/agent-plugin'/slug/version/f'{slug}-{version}.zip'
        proof = json.loads((canonical.parent/'artifact.json').read_text())
        assert digest(canonical.read_bytes()) == proof['sha256'], slug
        native_sha256 = None
        with zipfile.ZipFile(canonical) as archive:
            prefix = f'{slug}/{slug}/'
            inner = {n[len(prefix):]: digest(archive.read(n)) for n in archive.namelist()
                     if n.startswith(prefix) and not n.endswith('/')}
            assert inner == proof['payload_sha256'] == files(outer/slug), slug
            if args.extract:
                for n in archive.namelist():
                    assert not Path(n).is_absolute() and '..' not in Path(n).parts
                archive.extractall(args.extract)
                assert files(args.extract/slug/slug) == inner
            if args.native_output:
                args.native_output.mkdir(parents=True, exist_ok=True)
                native = args.native_output/f'{slug}-{version}-workswarm.zip'
                buffer = io.BytesIO()
                with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_STORED) as generated:
                    for name in sorted(inner):
                        info = zipfile.ZipInfo(f'{slug}/{name}', date_time=(1980, 1, 1, 0, 0, 0))
                        info.external_attr = 0o100644 << 16
                        generated.writestr(info, archive.read(prefix+name))
                body = buffer.getvalue()
                if native.exists() and native.read_bytes() != body:
                    raise ValueError(f'Refuse to overwrite a different local test ZIP: {native}')
                if not native.exists():
                    with native.open('xb') as output:
                        output.write(body)
                with zipfile.ZipFile(native) as generated:
                    assert {n[len(slug)+1:]: digest(generated.read(n)) for n in generated.namelist()} == inner
                native_sha256 = digest(native.read_bytes())
        if args.installed_root:
            assert files(args.installed_root/slug) == inner, f'{slug}: installed files differ'
        records.append({'slug': slug, 'version': version, 'files': len(inner),
                        'source_canonical_equal': True,
                        'local_native_equal': True if args.native_output else None,
                        'installed_equal': True if args.installed_root else None,
                        'canonical_sha256': proof['sha256'],
                        'native_sha256': native_sha256})
    report = json.dumps(records, ensure_ascii=False, indent=2)+'\n'
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(report)
    print(report)

if __name__ == '__main__':
    main()
