"""Offline capture and restore of the root bundled gateway's shared-state.db."""

import argparse
import hashlib
import os
import re
import sqlite3
import sys
import tempfile
from contextlib import closing, contextmanager
from pathlib import Path

# -I excludes the executable's directory. Only load the helper shipped beside this command.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from cuttlely_session_store import BLOCK, cipher, connect

SCOPE = 'gateway root/shared-state.db archive v1'


def require(test, message):
    if not test:
        raise RuntimeError(message)


def database_file():
    root = os.environ.get('CUTTLELY_HERMES_HOME') or (
        Path(os.environ['CUTTLELY_DATA_DIR']) / 'hermes' if os.environ.get('CUTTLELY_DATA_DIR') else None)
    require(root, 'Set the runtime home for this installation.')
    root = Path(root).absolute()
    require(root.resolve() == root, 'Use a runtime home without symbolic links.')
    return root / 'shared-state.db'


def check_family(file):
    for suffix in ('', '-wal', '-shm', '-journal'):
        item = file.with_name(file.name + suffix)
        require(not item.is_symlink() and (not item.exists() or item.is_file()),
                'Resolve the non-regular room database or SQLite sidecar.')


def local_receipt(file):
    return file.with_name('.cuttlely-room-archive-receipt')


def previous_receipt(file):
    marker = local_receipt(file)
    if not marker.exists() and not marker.is_symlink():
        return None
    require(not marker.is_symlink() and marker.is_file() and marker.stat().st_size == 65,
            'Resolve the invalid local room archive receipt.')
    value = marker.read_text(encoding='ascii').rstrip('\n')
    require(re.fullmatch(r'[a-f0-9]{64}', value), 'Resolve the invalid local room archive receipt.')
    return value


def commit_receipt(file, digest):
    with tempfile.TemporaryDirectory(prefix='.room-receipt-', dir=file.parent) as tmp:
        staged = Path(tmp) / 'receipt'
        with staged.open('xb') as stream:
            os.fchmod(stream.fileno(), 0o600)
            stream.write(digest.encode('ascii') + b'\n')
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(staged, local_receipt(file))
    # The PostgreSQL archive is already durable. Windows does not expose a directory fsync.
    if os.name == 'nt':
        return
    directory = os.open(file.parent, os.O_RDONLY | getattr(os, 'O_DIRECTORY', 0))
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


@contextmanager
def snapshot(file, staged):
    """Hold the write reservation until the archived revision commits or the comparison finishes."""
    check_family(file)
    require(file.is_file(), 'The root shared room database is missing.')
    with closing(sqlite3.connect(file.as_uri() + '?mode=rw', uri=True, timeout=0)) as fence:
        try:
            fence.execute('BEGIN IMMEDIATE')
        except sqlite3.OperationalError as error:
            if getattr(error, 'sqlite_errorcode', 0) & 255 in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
                raise RuntimeError('Stop the active SQLite room writer before the handoff.') from error
            raise
        with closing(sqlite3.connect(file.as_uri() + '?mode=ro', uri=True, timeout=0)) as source:
            with closing(sqlite3.connect(staged)) as destination:
                source.backup(destination, pages=128)
        yield


def checked_digest(file):
    with closing(sqlite3.connect(file.as_uri() + '?mode=ro&immutable=1', uri=True)) as db:
        db.execute('PRAGMA trusted_schema=OFF')
        db.execute('PRAGMA query_only=ON')
        require(db.execute('PRAGMA quick_check').fetchall() == [('ok',)], 'The room database failed verification.')
        # Check the typed room log and its import marker. An unrelated SQLite file is never archived as a room store.
        names = db.execute("""SELECT name FROM sqlite_schema WHERE type='table' AND
                           name IN ('hosted_rooms','hosted_room_events','hosted_room_legacy_imports')""").fetchall()
        require(len(names) == 3, 'Expected a migrated hosted-room SQLite store and its marker.')
        db.execute('SELECT room_id, members_json, authority_gateway_id, next_seq FROM hosted_rooms LIMIT 0')
        db.execute('SELECT room_id, event_id, seq, kind, actor_json, payload_json FROM hosted_room_events LIMIT 0')
        require(db.execute("SELECT count(*) FROM hosted_room_legacy_imports WHERE source='state.db'").fetchone()[0] == 1,
                'Let the stopped gateway finish its legacy room migration before capture.')
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def aad(digest, seq):
    return SCOPE.encode() + bytes.fromhex(digest) + seq.to_bytes(8, 'big')


def read_archive(pg, crypt, digest, size, target=None):
    h = hashlib.sha256()
    blocks = (size + BLOCK - 1) // BLOCK
    require(blocks > 0 and pg.run('SELECT count(*) FROM cuttlely_room_archive.blocks')[0][0] == blocks,
            'The PostgreSQL room archive is incomplete.')
    for seq in range(blocks):
        rows = pg.run('SELECT payload FROM cuttlely_room_archive.blocks WHERE seq=:seq', seq=seq)
        require(len(rows) == 1, 'The PostgreSQL room archive is incomplete.')
        payload = bytes(rows[0][0])
        block = crypt.decrypt(payload[:12], payload[12:], aad(digest, seq))
        require(len(block) == min(BLOCK, size - seq * BLOCK), 'The room archive block size differs.')
        h.update(block)
        if target:
            target.write(block)
    require(h.hexdigest() == digest, 'The PostgreSQL room archive digest differs.')


def put(pg, crypt, file, digest):
    pg.run('DELETE FROM cuttlely_room_archive.blocks')
    with file.open('rb') as src:
        for seq, block in enumerate(iter(lambda: src.read(BLOCK), b'')):
            nonce = os.urandom(12)
            pg.run('INSERT INTO cuttlely_room_archive.blocks VALUES (:seq,:data)', seq=seq,
                   data=nonce + crypt.encrypt(nonce, block, aad(digest, seq)))
    size = file.stat().st_size
    read_archive(pg, crypt, digest, size)
    pg.run('''INSERT INTO cuttlely_room_archive.head VALUES (1,:digest,:size)
        ON CONFLICT (id) DO UPDATE SET digest=excluded.digest,size=excluded.size''', digest=digest, size=size)


def handoff(action, expected=None):
    require(os.environ.get('DATABASE_TYPE', '').lower() == 'postgres', 'Configure the intended PostgreSQL installation.')
    require(expected is None or re.fullmatch(r'[a-f0-9]{64}', expected), 'Supply the complete archive SHA-256.')
    file = None if action == 'status' else database_file()
    crypt = cipher(SCOPE)
    with closing(connect()) as pg:
        pg.run('BEGIN ISOLATION LEVEL READ COMMITTED')
        pg.run('SET LOCAL synchronous_commit = on')
        require(pg.run("SELECT pg_try_advisory_lock(hashtextextended('cuttlely-side-store-instances',516))")[0][0],
                'Stop active Cuttlely API and worker instances before the room handoff.')
        relations = pg.run("""SELECT to_regclass('cuttlely_room_archive.head') IS NOT NULL,
                                  to_regclass('cuttlely_room_archive.blocks') IS NOT NULL""")[0]
        require(relations[0] == relations[1], 'Restore the complete PostgreSQL room archive schema.')
        if not relations[0]:
            require(action == 'capture', 'There is no captured room archive.')
            pg.run('CREATE SCHEMA IF NOT EXISTS cuttlely_room_archive')
            pg.run("""CREATE TABLE cuttlely_room_archive.head(
                id integer PRIMARY KEY CHECK(id=1), digest text NOT NULL, size bigint NOT NULL CHECK(size>0))""")
            pg.run("""CREATE TABLE cuttlely_room_archive.blocks(
                seq integer PRIMARY KEY CHECK(seq>=0), payload bytea NOT NULL)""")
        head = pg.run('SELECT digest,size FROM cuttlely_room_archive.head WHERE id=1')
        current, size = head[0] if head else (None, None)
        if not head:
            require(not pg.run('SELECT 1 FROM cuttlely_room_archive.blocks LIMIT 1'),
                    'Restore the missing PostgreSQL room archive header before continuing.')
        if expected is not None:
            require(current == expected, 'The current room archive differs from the supplied receipt.')
        if action == 'status':
            require(current, 'There is no captured room archive.')
            read_archive(pg, crypt, current, size)
            return current
        local = previous_receipt(file)
        if action == 'capture':
            with tempfile.TemporaryDirectory(prefix='room-capture-') as tmp:
                image = Path(tmp) / 'snapshot.db'
                with snapshot(file, image):
                    digest = checked_digest(image)
                    if current:
                        # Check the installation key, old bytes and receipt before accepting any replacement.
                        read_archive(pg, crypt, current, size)
                    if digest != current:
                        require(not current or expected == current, 'The room store changed. Supply the current receipt with --replace.')
                        require(current == local, 'The local room archive receipt belongs to a different generation or installation.')
                        put(pg, crypt, image, digest)
                    pg.run('COMMIT')
                    commit_receipt(file, digest)
                    return digest
        require(current and expected, 'Supply the current archive receipt for restore.')
        file.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        check_family(file)
        with tempfile.TemporaryDirectory(prefix='.room-restore-', dir=file.parent) as tmp:
            image = Path(tmp) / 'snapshot.db'
            if file.exists():
                with snapshot(file, image):
                    require(checked_digest(image) == current, 'A different local room database exists. It has been preserved.')
                    read_archive(pg, crypt, current, size)
            else:
                require(local is None, 'The room database disappeared from a previously archived disk. Restore on a fresh disk.')
                require(not any(file.with_name(file.name + x).exists() for x in ('-wal', '-journal', '-shm')),
                        'Preserve and reconcile the orphaned SQLite sidecars before restoring.')
                with image.open('xb') as target:
                    os.fchmod(target.fileno(), 0o600)
                    read_archive(pg, crypt, current, size, target)
                    target.flush()
                    os.fsync(target.fileno())
                require(checked_digest(image) == current, 'The restored room database failed verification.')
                os.link(image, file)
        pg.run('COMMIT')
        commit_receipt(file, current)
        return current


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    sub = cli.add_subparsers(dest='action', required=True)
    sub.add_parser('status')
    sub.add_parser('capture').add_argument('--replace', metavar='CURRENT_SHA256')
    sub.add_parser('restore').add_argument('receipt', metavar='CURRENT_SHA256')
    args = cli.parse_args()
    try:
        print(handoff(args.action, getattr(args, 'replace', None) or getattr(args, 'receipt', None)))
    except Exception as error:
        # Driver messages may contain private configuration. Print only our operator-facing decisions.
        print(str(error) if type(error) is RuntimeError else type(error).__name__ + ': room handoff failed.', file=sys.stderr)
        sys.exit(1)
