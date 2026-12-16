"""Build a reproducible, offline starter from an installed, pinned CLI."""
import json
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

version = '2.4.0'
site = Path(__file__).resolve().parents[1]
base = f'cuttlely-cli-primer-{version}'
archive = site / 'public' / 'downloads' / f'{base}.zip'
readme = f"""# Cuttlely CLI {version}

Open this directory in your editor. The three JSON examples are independent.
Give your coding agent AGENTS.md and ask it to edit the chat prompt, show
the diff and validate the edited file locally. Keep all work offline for now.

With Node.js 20 or later, run these from this directory.

```sh
npx --yes cuttlely@{version} project validate examples/harness.json
npx --yes cuttlely@{version} project validate examples/chatflow.json
npx --yes cuttlely@{version} project validate examples/dashflow.json
```

The first npx run downloads the CLI. Local validation checks structure.
It does not check your model, data sources, permissions or server.
To work with approved bindings and create a private draft, follow the
[CLI guide](https://cuttlely.com/docs/how-to/developer-cli/).
Keep keys outside this directory. Publication requires separate approval.
"""

if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as work:
        def cli(*args):
            return subprocess.check_output(['cuttlely', *args], cwd=work, text=True).strip()

        if cli('--version') != version:
            raise SystemExit(f'Install cuttlely@{version} first.')
        cli('project', 'setup', '--out', 'studio')
        root = Path(work) / 'studio'
        files = {'README.md': readme.encode(), 'AGENTS.md': (root / 'AGENTS.md').read_bytes()}
        results = []
        for kind in ('harness', 'chatflow', 'dashflow'):
            example = f'examples/{kind}.json'
            output = cli('project', 'validate', f'studio/{example}')
            if json.loads(output)['kind'] != kind.upper():
                raise SystemExit('Unexpected validation output')
            results.append(json.loads(output))
            for name in [example, f'schemas/{kind}.schema.json']:
                files[name] = (root / name).read_bytes()
        archive.parent.mkdir(parents=True, exist_ok=True)
        with ZipFile(archive, 'w') as bundle:
            for name, data in files.items():
                bundle.writestr(ZipInfo(f'{base}/{name}'), data, compress_type=ZIP_DEFLATED)
        (site / 'src/data/cli-primer.json').write_text(
            json.dumps({'version': version, 'results': results}, indent=4) + '\n'
        )
