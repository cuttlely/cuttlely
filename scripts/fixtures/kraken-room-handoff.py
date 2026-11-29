"""Verify the released room-store APIs and the operator's offline handoff command."""

import os
import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path

from gateway import hosted_room_discussion as discussion
from gateway import hosted_rooms as rooms

command, base = Path(sys.argv[1]), Path(sys.argv[2])
home, restored = base / 'one', base / 'two'
home.mkdir()
room_id, gateway = 'qa-orders', 'qa-authority'
members = [{'member_id': v, 'profile': v, 'handle': v} for v in ('reviewer', 'editor')]


def archive(root, *args, expected_error=None):
    result = subprocess.run([sys.executable, '-I', command, *args], capture_output=True, text=True,
                            env={**os.environ, 'CUTTLELY_HERMES_HOME': str(root)}, timeout=10)
    if expected_error:
        assert result.returncode == 1 and expected_error in result.stderr, result.stderr
    else:
        assert result.returncode == 0, result.stderr
        return result.stdout.strip()


def append(db, event_id, authority=gateway):
    actor = {'kind': 'member', 'id': 'reviewer', 'profile': 'reviewer'}
    payload = {'thread_id': 'thread', 'task_id': 'task', 'turn_id': 'turn', 'discussion_event_id': 'discussion',
               'member_id': 'reviewer', 'member_index': 0, 'round_index': 0, 'text': 'Reviewed the synthetic orders.'}
    return rooms.append_event(db, room_id=room_id, event_id=event_id, kind='message.member', actor=actor,
                              payload=payload, authority_gateway_id=authority, authority_epoch=1)


def read(db):
    room = next(r for r in rooms.list_rooms(db) if r['room_id'] == room_id)
    page = rooms.read_events(db, room_id=room_id)
    assert room['members'] == members and page['authority'] == {'gateway_id': gateway, 'epoch': 1}
    events = page['events']
    discussion.derive_member_watermarks(room, events, local_profiles=['reviewer', 'editor'])
    false_member = [{**events[0], 'actor': {**events[0]['actor'], 'id': 'another-reader'}}]
    try:
        discussion.derive_member_watermarks(room, false_member, local_profiles=['reviewer', 'editor'])
    except discussion.DiscussionValidationError:
        pass
    else:
        raise AssertionError('accepted an event inconsistent with the room roster')
    with closing(sqlite3.connect(db)) as conn:
        marker = conn.execute('SELECT source,rooms,imported_at FROM hosted_room_legacy_imports').fetchall()
    assert len(marker) == 1 and marker[0][:2] == ('state.db', 2)
    return [event['event_id'] for event in events], marker


old, shared = home / 'state.db', home / 'shared-state.db'
rooms.create_room(old, room_id=room_id, name='Orders', members=members, authority_gateway_id=gateway)
rooms.create_room(old, room_id='retired-room', name='Retired', members=members, authority_gateway_id=gateway)
assert append(old, 'old')['seq'] == 1
assert read(shared)[0] == ['old']
rooms.disband_room(shared, room_id='retired-room', expected_gateway_id=gateway, expected_epoch=1)
assert append(shared, 'current')['seq'] == 2
assert append(old, 'abandoned')['seq'] == 2
events, marker = read(shared)
assert events == ['old', 'current']
receipt = archive(home, 'capture')
assert archive(home, 'capture') == receipt == archive(home, 'status')
assert archive(restored, 'restore', receipt) == receipt
assert read(restored / 'shared-state.db') == (events, marker)
assert archive(restored, 'restore', receipt) == receipt
assert append(shared, 'updated')['seq'] == 3
archive(home, 'restore', receipt, expected_error='different local')
archive(home, 'capture', expected_error='--replace')
next_receipt = archive(home, 'capture', '--replace', receipt)
assert next_receipt != receipt
archive(restored, 'capture', '--replace', next_receipt, expected_error='different generation')
archive(restored, 'restore', receipt, expected_error='current room archive differs')
archive(restored, 'restore', next_receipt, expected_error='different local')
fresh = base / 'fresh'
assert archive(fresh, 'restore', next_receipt) == next_receipt
# Supply the abandoned root too, as on a real rollback after restoring both files.
with closing(sqlite3.connect(old)) as source, closing(sqlite3.connect(fresh / 'state.db')) as target:
    source.backup(target)
assert all(r['room_id'] != 'retired-room' for r in rooms.list_rooms(fresh / 'shared-state.db'))
assert read(fresh / 'shared-state.db') == (['old', 'current', 'updated'], marker)
assert read(fresh / 'shared-state.db') == read(shared)
