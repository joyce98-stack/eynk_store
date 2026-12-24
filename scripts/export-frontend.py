"""Export public, editable website files only. Not needed to run the site."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'frontend'
TARGET = ROOT / 'public' / 'eynk-frontend.zip'


def documents():
    yield ROOT / 'EYNK.code-workspace'
    yield ROOT / 'docs' / 'FRONTEND.md'
    yield WEB / 'app.js'
    yield WEB / 'style.css'
    yield from sorted(WEB.glob('*.html'))
    for folder, types in [('images', {'.jpg', '.png', '.svg', '.webp'}),
                          ('assets', {'.css', '.woff2', '.txt'})]:
        for path in sorted((WEB / folder).iterdir()):
            if path.suffix.lower() in types:
                yield path


def main():
    TARGET.parent.mkdir(exist_ok=True)
    with ZipFile(TARGET, 'w', compression=ZIP_DEFLATED) as archive:
        for path in documents():
            if path.is_file() and not path.is_symlink() and not path.name.startswith('.'):
                archive.write(path, path.relative_to(ROOT).as_posix())
    print(f'Exported {TARGET.name} ({TARGET.stat().st_size:,} bytes)')


if __name__ == '__main__':
    main()
