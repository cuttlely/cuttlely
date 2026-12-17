"""Build the starter with the pinned npm CLI or check the committed ZIP offline."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

version = '2.5.0'
site = Path(__file__).resolve().parents[1]
base = f'cuttlely-cli-primer-{version}'
archive = site / 'public' / 'downloads' / f'{base}.zip'
replay = site / 'src/data/cli-primer.json'
kinds = ('harness', 'chatflow', 'dashflow')
prompt_path = '/nodes/2/data/inputs/systemMessagePrompt'
patch = [
    {'op': 'test', 'path': '/nodes/2/data/name', 'value': 'chatPromptTemplate'},
    {'op': 'replace', 'path': prompt_path, 'value': (
        'Help the team plan a project using only the facts in the conversation. '
        'If the goal or deadline is unclear, ask one clarifying question before proposing a schedule.'
    )}
]
readme = f"""# Your first Cuttlely project · CLI {version}

Make one change to a project planner, check the result and keep the original intact.
Open this folder in your editor and run the commands in its terminal.
Use Node.js 20 or newer. The first `npx` run downloads the CLI from npm.
These exercises need no server, Docker, account or API key.

## 1. Check the three examples

| Open this file | What you can explore | Expected check |
| --- | --- | --- |
| [Chatflow](examples/chatflow.json) | A planner with a prompt, memory, model and chain | 4 nodes, 3 edges |
| [Harness](examples/harness.json) | A chief, two specialists, a model and a calculator | 5 nodes, 4 edges |
| [Dashflow](examples/dashflow.json) | A quarterly sales dashboard with sample bindings | 4 cards, bound |

```sh
npx --yes cuttlely@{version} project validate examples/chatflow.json
npx --yes cuttlely@{version} project validate examples/harness.json
npx --yes cuttlely@{version} project validate examples/dashflow.json
```

Try `npx --yes cuttlely@{version} project inspect examples/harness.json` to see the team members, IDs and connection count.

## 2. Teach the planner to ask a question

Open [clarify.json](clarify.json). Its first operation checks that you are editing the
prompt node. Its second changes the instructions so the planner asks about a missing
goal or deadline. Apply the patch to a **new** file, then compare the two versions.

```sh
npx --yes cuttlely@{version} project patch examples/chatflow.json --patch clarify.json --out planner.json
npx --yes cuttlely@{version} project validate planner.json
npx --yes cuttlely@{version} project diff examples/chatflow.json planner.json
```

Expect 4 nodes, 3 edges and exactly one change at `{prompt_path}`.
Open `planner.json` to read the new wording. If `planner.json` already exists,
choose another filename in all three commands. To start over, use the unchanged
`examples/chatflow.json`.

## 3. Try your own edit

Open [AGENTS.md](AGENTS.md) in your coding assistant and give it this task.

> Read AGENTS.md and schemas/chatflow.schema.json. Use planner.json as the starting
> point. Ask the planner to include an owner and a due date for each milestone.
> Keep the human input placeholder and every connection intact. Save a new file,
> validate it and show the diff. Stay offline and stop before any server call.

## 4. Connect when you are ready

Local checks confirm structure. Testing the answer, credentials and data requires
an authorized workspace. [Connect to your server](https://cuttlely.com/docs/how-to/connect-cli/)
using your Studio account. With a compatible server and scoped access-key enforcement on,
run `npx --yes cuttlely@{version} login --server https://studio.example.com` with your own origin.
Approve one private project for reading. Check `npx --yes cuttlely@{version} whoami` and revoke
access with `npx --yes cuttlely@{version} logout`. Keep secrets outside this folder and out
of prompts. Follow the [Studio project guide](https://cuttlely.com/docs/how-to/developer-cli/)
to choose approved components and save a private draft. Publishing needs separate approval.
"""


def check_files(command, root):
    def project(*args):
        output = subprocess.check_output([*command, 'project', *args], cwd=root, text=True)
        return json.loads(output)

    results = []
    for kind in kinds:
        result = project('validate', f'examples/{kind}.json')
        if result['kind'] != kind.upper():
            raise SystemExit(f'Unexpected validation output for {kind}')
        results.append(result)
    original = 'examples/chatflow.json'
    project('patch', original, '--patch', 'clarify.json', '--out', 'planner.json')
    if project('validate', 'planner.json') != results[1]:
        raise SystemExit('The practice edit changed the Chatflow structure.')
    diff = project('diff', original, 'planner.json')
    if diff['count'] != 1 or diff['paths'] != [prompt_path]:
        raise SystemExit('The exercise must only change the system prompt.')
    return {'version': version, 'results': results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Test the published archive with the repository CLI')
    args = parser.parse_args()
    guides = {'README.md': readme.encode(), 'clarify.json': (json.dumps(patch, indent=4) + '\n').encode()}
    members = ['AGENTS.md']
    for kind in kinds:
        members.extend([f'examples/{kind}.json', f'schemas/{kind}.schema.json'])
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp) / base
        if args.check:
            # Only open the expected files. Never execute commands from the archive.
            names = [*guides, *members]
            with ZipFile(archive) as bundle:
                if sorted(bundle.namelist()) != sorted(f'{base}/{name}' for name in names):
                    raise SystemExit('Unexpected primer contents.')
                for name in names:
                    data = bundle.read(f'{base}/{name}')
                    if name in guides and data != guides[name]:
                        raise SystemExit(f'Rebuild the primer to update {name}.')
                    if name.startswith('schemas/') and json.loads(data)['$schema'] != 'https://json-schema.org/draft/2020-12/schema':
                        raise SystemExit(f'Unexpected JSON Schema dialect for {name}.')
                    target = root / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(data)
            guide = (root / 'AGENTS.md').read_text(encoding='utf-8')
            if any(f'schemas/{kind}.schema.json' not in guide for kind in kinds):
                raise SystemExit('Missing a schema reference in AGENTS.md.')
            command = ['node', site.parent / 'packages/cli/bin/cuttlely.js']
            if check_files(command, root) != json.loads(replay.read_bytes()):
                raise SystemExit('Terminal replay output differs from the primer.')
            return

        if subprocess.check_output(['cuttlely', '--version'], text=True).strip() != version:
            raise SystemExit(f'Install cuttlely@{version} first.')
        subprocess.run(['cuttlely', 'project', 'setup', '--out', base], cwd=temp, check=True, stdout=subprocess.DEVNULL)
        for name, data in guides.items():
            (root / name).write_bytes(data)
        recording = check_files(['cuttlely'], root)
        archive.parent.mkdir(parents=True, exist_ok=True)
        with ZipFile(archive, 'w') as bundle:
            for name in [*guides, *members]:
                info = ZipInfo(f'{base}/{name}')
                info.create_system = 3
                bundle.writestr(info, (root / name).read_bytes(), compress_type=ZIP_DEFLATED)
        replay.write_text(json.dumps(recording, indent=4) + '\n')


if __name__ == '__main__':
    main()
