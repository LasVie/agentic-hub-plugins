"""从已验证的交付包还原本机测试 ZIP；不覆盖文件，不修改交付包或记录。"""
import io
import json
import zipfile

from package import ASSET, digest, require


def derive():
    asset = json.loads((ASSET / 'asset.json').read_bytes())
    slug, version = asset['name'], asset['version']
    record = json.loads((ASSET / 'release' / version / 'artifact.json').read_bytes())
    release = ASSET / 'release' / version / f'{slug}-{version}-agent-group.zip'
    data = release.read_bytes()
    require(digest(data) == record['wrapped']['sha256'], '交付包摘要不符')
    buf = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as src, zipfile.ZipFile(buf, 'w') as out:
        for name, expected in sorted(record['payload_sha256'].items()):
            raw = src.read(f'{slug}-{version}/{slug}/{name}')
            require(digest(raw) == expected, '内层文件摘要不符')
            out.writestr(zipfile.ZipInfo(name), raw)
    data = buf.getvalue()
    require(digest(data) == record['native']['sha256'], '原生包摘要不符')
    dest = ASSET / 'test-packages' / f'{slug}-{version}-native.zip'
    dest.parent.mkdir(exist_ok=True)
    if dest.exists():
        require(dest.read_bytes() == data, '已有文件不同，拒绝覆盖')
    else:
        with dest.open('xb') as f:
            f.write(data)
    print(dest)


if __name__ == '__main__':
    derive()
