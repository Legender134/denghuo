"""Add notices and corresponding source, then build a private-data-free desktop ZIP."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import sys
import tempfile
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from tools.build_release import build_release
from tools.build_desktop import native_resources
from tools.manifest import DESKTOP_DOCS, LOCAL_PROMO_IMAGES, WEB_ASSETS, __version__


def trusted_sha256(expected, name):
    if not isinstance(expected, str) or not re.fullmatch(r'[0-9a-fA-F]{64}', expected):
        raise ValueError(f'Missing or invalid SHA-256 for {name}')
    return expected.lower()


def verify_sha256(path, expected):
    expected = trusted_sha256(expected, path.name)
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    if digest.hexdigest() != expected:
        raise ValueError(f'SHA-256 mismatch for {path.name}')


def download(url, target, expected=None):
    """Verify cached and newly downloaded bytes before giving them to the builder."""
    expected = trusted_sha256(expected, target.name)
    if target.exists():
        verify_sha256(target, expected)
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as staging:
        candidate = Path(staging) / target.name
        with urlopen(url, timeout=30) as response, candidate.open('wb') as output:
            shutil.copyfileobj(response, output)
        verify_sha256(candidate, expected)
        candidate.replace(target)
    return target


def copy_player_assets(app, root=ROOT):
    """Copy the same reviewed documentation and web inputs as the source ZIP."""
    static = {p.relative_to(root).as_posix() for p in (root / 'web').rglob('*')
              if p.is_file() and (root / 'web/reference-images') not in p.parents}
    if static - set(WEB_ASSETS):
        raise ValueError(f'Unlisted desktop web assets: {sorted(static - set(WEB_ASSETS))}')
    for name in DESKTOP_DOCS:
        target = app / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(root / name, target)
    for name in WEB_ASSETS:
        target = app / '_internal' / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(root / name, target)


def package(app,python_root,build_env,inno,*,hashes=None):
    native_resources(app)
    hashes = hashes or {}
    for name in ('Tcl-license.terms', 'OpenSSL-LICENSE.txt', 'pystray-0.19.5-source.tar.gz'):
        trusted_sha256(hashes.get(name), name)
    notices=app/'licenses';notices.mkdir(exist_ok=True)
    site=build_env/'Lib/site-packages'
    inputs={
        'Python-LICENSE.txt':python_root/'LICENSE.txt',
        'Tk-license.terms':python_root/'tcl/tk8.6/license.terms',
        'Pillow-LICENSE.txt':site/'pillow-12.0.0.dist-info/licenses/LICENSE',
        'pystray-COPYING.txt':site/'pystray-0.19.5.dist-info/COPYING',
        'pystray-LGPL.txt':site/'pystray-0.19.5.dist-info/COPYING.LGPL',
        'six-LICENSE.txt':site/'six-1.17.0.dist-info/LICENSE',
        'PyInstaller-COPYING.txt':site/'pyinstaller-6.22.0.dist-info/licenses/COPYING.txt',
        'InnoSetup-LICENSE.txt':inno/'LICENSE.TXT',
    }
    for name,path in inputs.items():shutil.copy2(path,notices/name)
    download('https://raw.githubusercontent.com/tcltk/tcl/core-8-6-branch/license.terms',
             notices/'Tcl-license.terms', hashes.get('Tcl-license.terms'))
    download('https://raw.githubusercontent.com/openssl/openssl/openssl-3.0/LICENSE.txt',
             notices/'OpenSSL-LICENSE.txt', hashes.get('OpenSSL-LICENSE.txt'))
    sources=app/'corresponding-source';sources.mkdir(exist_ok=True)
    # Author's annotated v0.19.5 tag resolves to this immutable commit.
    download('https://codeload.github.com/moses-palmer/pystray/tar.gz/1907f8681d6d421517c63d94f425f9cdd74d0034',
             sources/'pystray-0.19.5-source.tar.gz', hashes.get('pystray-0.19.5-source.tar.gz'))
    upstream=ROOT/'.local/Shattered-Pixel-Dungeon-4.0.2-source.zip'
    if not upstream.is_file():raise ValueError('Pinned upstream git archive is required')
    shutil.copy2(upstream,sources/upstream.name)
    source_zip,digest=build_release()
    shutil.copy2(source_zip,sources/source_zip.name)
    copy_player_assets(app)
    target=ROOT/'dist'/f'灯火免安装-{__version__}.zip'
    manifest={}
    with ZipFile(target,'w',compression=ZIP_DEFLATED,compresslevel=6) as archive:
        for path in sorted(app.rglob('*')):
            if path.is_symlink():raise ValueError('Linked desktop package input')
            if path.is_file():
                name=path.relative_to(app).as_posix()
                if name.startswith('tools/promo/') or name in LOCAL_PROMO_IMAGES:
                    continue  # A reused desktop build directory can still contain old promo files.
                if name.startswith(('.local/','.research/','backups/')) or name.endswith('.dat'):
                    raise ValueError('Private desktop package input')
                manifest[name]=hashlib.sha256(path.read_bytes()).hexdigest()
                archive.write(path,'灯火/'+name)
        archive.writestr('灯火/DESKTOP-MANIFEST.json',json.dumps(manifest,ensure_ascii=False,indent=2))
    checksum=hashlib.sha256(target.read_bytes()).hexdigest()
    target.with_suffix('.zip.sha256').write_text(checksum+'  '+target.name+'\n',encoding='utf-8')
    print(str(target));print('SHA-256 '+checksum)
    return target


if __name__=='__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    if sys.argv[1:2] == ['fetch-dependency']:
        parser = argparse.ArgumentParser(description='Fetch or verify a cached embedded Python ZIP or wheel before use')
        parser.add_argument('url')
        parser.add_argument('cache_file', type=Path)
        parser.add_argument('--sha256', required=True)
        args = parser.parse_args(sys.argv[2:])
        print(download(args.url, args.cache_file, args.sha256))
        sys.exit(0)
    parser=argparse.ArgumentParser()
    parser.add_argument('application',type=Path)
    parser.add_argument('--python-root',type=Path,required=True)
    parser.add_argument('--build-env',type=Path,required=True)
    parser.add_argument('--inno',type=Path,required=True)
    parser.add_argument('--hashes', type=Path, required=True,
                        help='Trusted JSON mapping of downloaded license/source filenames to SHA-256')
    args=parser.parse_args()
    package(args.application.resolve(),args.python_root,args.build_env,args.inno,
            hashes=json.loads(args.hashes.read_bytes()))
