"""Local, revision-scoped conversation history with cursor-based reads."""

from contextlib import contextmanager
from datetime import datetime, timezone
from hashlib import sha256
import json
import re
import sqlite3


PHOTO = re.compile(r'[0-9a-f]{64}\Z')
HISTORY_PAGE = 40
RECENT_MESSAGES = 12


def photo_scope(photos):
    keys = {photo for photo in photos if isinstance(photo, str) and PHOTO.fullmatch(photo)}
    return sha256('\n'.join(sorted(keys)).encode('ascii')).hexdigest() if keys else ''


def advice_entry(advice, findings):
    text = advice.get('explanation')
    if advice.get('state') != 'success' or advice.get('status') != 'advised' or not isinstance(text, str) or not text:
        return None
    known = {item['id'] for item in findings if isinstance(item, dict) and 'id' in item}
    refs = [identity for identity in advice.get('evidence_ids', []) if isinstance(identity, str)]
    targets = [{'kind': 'finding', 'id': identity} for identity in refs if identity in known]
    entry = {'id': 'recapture-advice', 'type': 'advice', 'phase': 'checkpoint', 'intent': advice.get('action'),
             'source': 'workswarm-app-role', 'textMode': 'verified-choice', 'text': text,
             'targets': targets or [{'kind': 'alignment'}], 'evidenceIds': refs}
    if advice.get('createdAt'):
        entry['createdAt'] = advice['createdAt']
    if advice.get('question'):
        entry['followUp'] = advice['question']
    return entry


class AssistantHistory:
    def __init__(self, path):
        self.path = path
        with self._database() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS messages (
                    sequence INTEGER PRIMARY KEY,
                    revision TEXT NOT NULL,
                    photo_scope TEXT NOT NULL,
                    lane TEXT NOT NULL,
                    item_key TEXT UNIQUE,
                    question_id TEXT,
                    question_status TEXT,
                    hidden INTEGER NOT NULL DEFAULT 0,
                    body TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS history_revision ON messages(revision, hidden, sequence);
                CREATE INDEX IF NOT EXISTS history_draft_scope ON messages(revision, photo_scope, hidden, sequence);
                CREATE INDEX IF NOT EXISTS history_questions ON messages(question_id, question_status, hidden);
            ''')
            self._interrupt_questions(db)
        self.path.chmod(0o600)

    @contextmanager
    def _database(self):
        if self.path.is_symlink():
            raise OSError('本机对话记录路径无效。')
        try:
            db = sqlite3.connect(self.path, timeout=2)
        except sqlite3.Error as exc:
            raise OSError('本机对话记录暂不可读写。') from exc
        try:
            with db:
                yield db
        except sqlite3.Error as exc:
            raise OSError('本机对话记录暂不可读写。') from exc
        finally:
            db.close()

    @staticmethod
    def _insert(db, revision, lane, entry, scope='', *, key=None, question=None, status=None):
        db.execute('''INSERT OR IGNORE INTO messages
                      (revision, photo_scope, lane, item_key, question_id, question_status, body)
                      VALUES (?, ?, ?, ?, ?, ?, ?)''',
                   (revision or '', scope, lane, key, question, status,
                    json.dumps(entry, ensure_ascii=False, separators=(',', ':'))))

    def migrate(self, data):
        candidates = []
        for container in [data, *data.get('runs', [])]:
            revision = container.get('id') if container is not data else None
            for lane, field in (('stage', 'aiFeed'), ('exploration', 'exploration')):
                state = container.get(field) or {}
                for slot, entry in enumerate(state.get('entries', [])):
                    if isinstance(entry, dict):
                        scope = photo_scope(entry.get('photoKey', [])) if revision is None else ''
                        key = f'legacy:{revision or "draft"}:{lane}:{slot}'
                        candidates.append((str(entry.get('createdAt', '')), revision, lane, entry, scope, key))
            advice = advice_entry(container.get('advice') or {}, container.get('findings') or [])
            if revision and advice:
                candidates.append((str(advice.get('createdAt', '')), revision, 'stage', advice, '', f'advice:{revision}'))
        with self._database() as db:
            for _, revision, lane, entry, scope, key in sorted(candidates, key=lambda row: row[0]):
                self._insert(db, revision, lane, entry, scope, key=key)

    def publish(self, revision, lane, entry, scope='', *, answered=None, key=None):
        with self._database() as db:
            self._insert(db, revision, lane, entry, scope, key=key)
            if answered is not None:
                db.execute('UPDATE messages SET hidden=1 WHERE question_id=? AND hidden=0', (answered,))

    def submit_question(self, revision, identity, question, scope=''):
        now = datetime.now(timezone.utc).isoformat(timespec='seconds')
        entry = {'id': f'{identity}:question', 'answerId': identity, 'type': 'question', 'source': 'user',
                 'createdAt': now, 'question': question, 'text': question, 'status': 'pending'}
        with self._database() as db:
            self._insert(db, revision, 'exploration', entry, scope, question=identity, status='pending')

    def _mark_question(self, db, identity, status):
        row = db.execute('''SELECT sequence, revision, photo_scope, body FROM messages
                             WHERE question_id=? AND question_status='pending' AND hidden=0''', (identity,)).fetchone()
        if row is None:
            return
        sequence, revision, scope, payload = row
        entry = json.loads(payload)
        entry['status'] = status
        entry['statusChangedAt'] = datetime.now(timezone.utc).isoformat(timespec='seconds')
        db.execute('UPDATE messages SET hidden=1 WHERE sequence=?', (sequence,))
        self._insert(db, revision, 'exploration', entry, scope, question=identity, status=status)

    def _interrupt_questions(self, db):
        pending = db.execute("SELECT question_id FROM messages WHERE question_status='pending' AND hidden=0").fetchall()
        for (identity,) in pending:
            self._mark_question(db, identity, 'interrupted')

    def close_question(self, identity, status):
        with self._database() as db:
            self._mark_question(db, identity, status)

    def has_draft_introduction(self, scope, identity):
        with self._database() as db:
            rows = db.execute("SELECT body FROM messages WHERE revision='' AND photo_scope=? AND hidden=0", (scope,))
            for (payload,) in rows:
                entry = json.loads(payload)
                if entry.get('id') == identity and entry.get('type') == 'intro' and entry.get('source') == 'workswarm-app-role':
                    return True
        return False

    @staticmethod
    def _scope(revision, scope):
        if revision and scope:
            return "hidden=0 AND (revision=? OR (revision='' AND photo_scope=?))", [revision, scope]
        return 'hidden=0 AND revision=?', [revision or '']

    @staticmethod
    def _entry(row):
        sequence, revision, lane, payload = row
        entry = json.loads(payload)
        entry.pop('photoKey', None)
        entry.pop('viewContext', None)
        return {**entry, 'sequence': sequence, 'lane': lane, 'revisionId': revision or None}

    def info(self, revision, scope=''):
        condition, args = self._scope(revision, scope)
        with self._database() as db:
            count, latest = db.execute(f'SELECT COUNT(*), MAX(sequence) FROM messages WHERE {condition}', args).fetchone()
        return {'total': count, 'latestSequence': latest}

    def page(self, revision, scope='', *, before=None, after=None, limit=HISTORY_PAGE):
        condition, args = self._scope(revision, scope)
        rule, order = (' AND sequence>?', 'ASC') if after is not None else (' AND sequence<?' if before is not None else '', 'DESC')
        marker = after if after is not None else before
        with self._database() as db:
            total, latest = db.execute(f'SELECT COUNT(*), MAX(sequence) FROM messages WHERE {condition}', args).fetchone()
            parameters = [*args, marker, limit + 1] if marker is not None else [*args, limit + 1]
            rows = db.execute(f'''SELECT sequence, revision, lane, body FROM messages
                                  WHERE {condition}{rule} ORDER BY sequence {order} LIMIT ?''', parameters).fetchall()
        entries = [self._entry(row) for row in rows[:limit]]
        next_marker = entries[-1]['sequence'] if len(rows) > limit else None
        if after is None:
            entries.reverse()
        return {'entries': entries, 'total': total, 'latestSequence': latest,
                'nextBefore': next_marker if after is None else None,
                'nextAfter': next_marker if after is not None else None}

    def export(self):
        with self._database() as db:
            rows = db.execute('SELECT sequence, revision, lane, body FROM messages WHERE hidden=0 ORDER BY sequence')
            return [self._entry(row) for row in rows]
