"""核对用户提供的培训记录与班次最低覆盖要求。"""
import argparse
from collections import Counter, defaultdict
import csv
from dataclasses import dataclass
from datetime import date
from hashlib import sha256
import io
import json
from pathlib import Path
import re
import sys
from typing import NoReturn


SHIFTS = 'shifts.csv'
ROSTER = 'roster.csv'
CREDENTIALS = 'credentials.csv'
QUALIFICATIONS = 'qualifications.json'
COVERAGE = 'coverage.json'
VERIFICATION = 'verification.json'
REPORT = '核验报告.md'
PREFLIGHT_PROTOCOL = 'training-qualification-preflight-v1'
PREREQUISITES = {
    'validate': (), 'qualify': (), 'coverage': (QUALIFICATIONS,),
    'verify': (QUALIFICATIONS, COVERAGE),
    'publish': (QUALIFICATIONS, COVERAGE, VERIFICATION),
}
LABELS = {
    'qualified': '有效', 'missing': '缺少所需培训记录', 'expired': '已过期',
    'future': '尚未生效', 'gap': '有效期存在空档',
}


class ReviewError(ValueError):
    def __init__(self, message, *, code='invalid_input', file=None, line=None, status='rejected'):
        super().__init__(message)
        self.code, self.file, self.line, self.status = code, file, line, status


@dataclass(frozen=True)
class Shift:
    code: str
    day: date
    role: str
    training: str
    minimum: int
    line: int


@dataclass(frozen=True)
class Assignment:
    shift: str
    worker: str
    line: int


@dataclass(frozen=True)
class Credential:
    worker: str
    training: str
    start: date
    end: date
    line: int


class Input:
    def __init__(self, directory):
        self.directory = directory
        self.hashes = {}
        self.shifts = {}
        self.assignments = []
        self.credentials = []
        for line, (code, day, role, training, minimum) in self.rows(
            SHIFTS, ('shift_id', 'work_date', 'role', 'qualification', 'min_staff'), 200
        ):
            code, role, training = self.tokens(SHIFTS, line, code, role, training)
            if code in self.shifts:
                self.fail(SHIFTS, line, '班次编号重复')
            if not re.fullmatch(r'[1-9][0-9]{0,2}', minimum):
                self.fail(SHIFTS, line, '最低合格人数必须为 1 至 999 的整数')
            self.shifts[code] = Shift(code, self.day(SHIFTS, line, day), role, training, int(minimum), line)
        if not self.shifts:
            raise ReviewError('shifts.csv 至少需要一个班次。')
        seen = set()
        for line, (shift, worker) in self.rows(ROSTER, ('shift_id', 'worker_id'), 3000):
            shift, worker = self.tokens(ROSTER, line, shift, worker)
            if shift not in self.shifts:
                self.fail(ROSTER, line, '排班引用了未知班次', code='unknown_shift')
            if (shift, worker) in seen:
                self.fail(ROSTER, line, '同一班次的人员编号重复', code='duplicate_assignment')
            seen.add((shift, worker))
            self.assignments.append(Assignment(shift, worker, line))
        seen.clear()
        for line, (worker, training, start, end) in self.rows(
            CREDENTIALS, ('worker_id', 'qualification', 'valid_from', 'valid_through'), 5000
        ):
            worker, training = self.tokens(CREDENTIALS, line, worker, training)
            start, end = (self.day(CREDENTIALS, line, v) for v in (start, end))
            if start > end:
                self.fail(CREDENTIALS, line, '生效日期晚于到期日期')
            key = (worker, training, start, end)
            if key in seen:
                self.fail(CREDENTIALS, line, '培训记录完全重复')
            seen.add(key)
            self.credentials.append(Credential(*key, line))

    @staticmethod
    def fail(name, line, reason, *, code='invalid_input') -> NoReturn:
        raise ReviewError(f'{name} 第 {line} 行：{reason}。', code=code, file=name, line=line)

    @classmethod
    def tokens(cls, name, line, *values):
        for value in values:
            if not 1 <= len(value) <= 64 or not all(c.isalnum() or c in ' _-' for c in value) or not value[0].isalnum():
                cls.fail(name, line, '编号、岗位及培训代码应使用字母、数字、下划线、连字符或空格，且不得以符号开头')
        return values

    @classmethod
    def day(cls, name, line, value):
        try:
            if re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', value):
                return date.fromisoformat(value)
        except ValueError:
            pass
        cls.fail(name, line, '日期必须为有效的 YYYY-MM-DD')

    def rows(self, name, header, limit):
        path = self.directory / name
        if not path.is_file() or path.is_symlink():
            raise ReviewError(f'缺少允许读取的输入文件：{name}。', code='missing_file', file=name)
        try:
            with path.open('rb') as stream:
                data = stream.read(2 * 1024 * 1024 + 1)
            if len(data) > 2 * 1024 * 1024:
                raise ReviewError(f'{name} 超出 2 MiB 大小限制。', file=name)
            reader = csv.reader(io.StringIO(data.decode('utf-8-sig'), newline=''), strict=True)
            if tuple(next(reader, ())) != header:
                raise ReviewError(f'{name} 表头必须为：{",".join(header)}。', file=name, line=1)
            previous_line = reader.line_num
            for index, row in enumerate(reader, 1):
                line, previous_line = previous_line + 1, reader.line_num
                if index > limit:
                    raise ReviewError(f'{name} 数据不得超过 {limit} 行。', file=name, line=line)
                if len(row) != len(header) or any(v != v.strip() or not v for v in row) or previous_line != line:
                    self.fail(name, line, '列数错误、跨行字段、空值或字段首尾空白')
                yield line, row
            self.hashes[name] = sha256(data).hexdigest()
        except OSError as exc:
            raise ReviewError(f'无法读取 {name}：请检查文件访问权限。',
                              code='io_error', file=name, status='unavailable') from exc
        except (UnicodeError, csv.Error) as exc:
            raise ReviewError(f'无法解析 {name}：请检查 UTF-8 CSV 格式。', file=name) from exc


def item(row, status, related, valid):
    return dict(shift_id=row.shift, worker_id=row.worker, status=status, roster_line=row.line,
                credential_lines=[r.line for r in related], valid_lines=[r.line for r in valid])


def qualifications(data):
    history = defaultdict(list)
    for record in data.credentials:
        history[record.worker, record.training].append(record)
    results = []
    for row in data.assignments:
        shift = data.shifts[row.shift]
        records = history[row.worker, shift.training]
        valid = [r for r in records if r.start <= shift.day <= r.end]
        if valid:
            status = 'qualified'
        elif not records:
            status = 'missing'
        elif all(r.end < shift.day for r in records):
            status = 'expired'
        elif all(r.start > shift.day for r in records):
            status = 'future'
        else:
            status = 'gap'
        results.append(item(row, status, records, valid))
    return results


def shift_result(shift, total, passed):
    return dict(shift_id=shift.code, shift_line=shift.line, work_date=shift.day.isoformat(),
                role=shift.role, qualification=shift.training, assigned=total, qualified=passed,
                min_staff=shift.minimum, shortfall=max(shift.minimum - passed, 0))


def coverage(data, results):
    assigned = Counter(r['shift_id'] for r in results)
    qualified = Counter(r['shift_id'] for r in results if r['status'] == 'qualified')
    return [shift_result(s, assigned[s.code], qualified[s.code]) for s in data.shifts.values()]


def independent_results(data):
    by_shift = defaultdict(list)
    by_worker = defaultdict(list)
    for row in data.assignments:
        by_shift[row.shift].append(row)
    for record in data.credentials:
        by_worker[record.worker].append(record)
    people, shifts = [], []
    for shift in data.shifts.values():
        qualified = set()
        roster = by_shift[shift.code]
        for row in roster:
            matching, current, sides = [], [], set()
            for record in by_worker[row.worker]:
                if record.training != shift.training:
                    continue
                matching.append(record)
                if shift.day < record.start:
                    sides.add('future')
                elif shift.day > record.end:
                    sides.add('expired')
                else:
                    current.append(record)
            if current:
                status = 'qualified'
                qualified.add(row.worker)
            else:
                status = {0: 'missing', 2: 'gap'}.get(len(sides)) or next(iter(sides))
            people.append(item(row, status, matching, current))
        shifts.append(shift_result(shift, len(roster), len(qualified)))
    return sorted(people, key=lambda row: row['roster_line']), shifts


def canonical(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + '\n').encode('utf-8')


def handoff(data, results):
    return canonical({'input_sha256': data.hashes, 'results': results})


def check_bytes(out, name, expected):
    try:
        with (out / name).open('rb') as stream:
            observed = stream.read(len(expected) + 1)
    except OSError as exc:
        raise ReviewError(f'无法读取交接文件 {name}。') from exc
    if observed != expected:
        raise ReviewError(f'交接文件 {name} 与当前输入的核验结果不一致。')
    return observed


def verify(data, out):
    people, shifts = independent_results(data)
    expected = {QUALIFICATIONS: handoff(data, people), COVERAGE: handoff(data, shifts)}
    for name, content in expected.items():
        check_bytes(out, name, content)
    seal = canonical({'input_sha256': data.hashes, 'checked_sha256': {
        name: sha256(content).hexdigest() for name, content in expected.items()
    }, 'status': 'verified'})
    return seal, people, shifts


def literal(value):
    # Input.tokens rules out backticks, pipes, and newlines in all rendered identifiers.
    return f'`{value}`'


def render(data, people, shifts):
    gaps = sum(row['shortfall'] > 0 for row in shifts)
    lines = ['# 岗位培训资质核验报告', '', f'有缺口班次：{gaps} / {len(shifts)}。',
             '培训资质结果与班次合计已按原始输入独立复核。', '',
             '| 班次 | 班次要求行 | 日期 | 岗位 | 培训代码 | 已排 | 合格 | 最低要求 | 缺口 |',
             '|---|---:|---|---|---|---:|---:|---:|---:|']
    for row in shifts:
        keys = ('shift_id', 'shift_line', 'work_date', 'role', 'qualification', 'assigned', 'qualified', 'min_staff', 'shortfall')
        identifiers = {'shift_id', 'role', 'qualification'}
        lines.append('| ' + ' | '.join(literal(row[k]) if k in identifiers else str(row[k]) for k in keys) + ' |')
    lines += ['', '## 人员培训记录（仅显示用户提供的人员编号）', '',
              '| 班次 | 人员编号 | 名单行 | 结果 | 相关培训记录行 | 当日有效记录行 |',
              '|---|---|---:|---|---|---|']
    for row in people:
        values = [literal(row['shift_id']), literal(row['worker_id']), str(row['roster_line']), LABELS[row['status']]]
        values += [', '.join(map(str, row[k])) or '—' for k in ('credential_lines', 'valid_lines')]
        lines.append('| ' + ' | '.join(values) + ' |')
    lines += ['', '班次行来自 `shifts.csv`；名单行来自 `roster.csv`；培训记录行来自 `credentials.csv`。',
              '日期包含生效和到期当天；同一班次同一人员只计一次。零排班与有名单但无人通过资质分别列示。',
              '仅按所交文件和班次要求复核，不验证外部证书真伪，不检查跨班次冲突，不作人员安排或合规判定。',
              '', '## 输入文件 SHA-256', '']
    lines += [f'- `{name}`：`{digest}`' for name, digest in data.hashes.items()]
    return ('\n'.join(lines) + '\n').encode('utf-8')


def checked_input(stage, source, out):
    if not source.is_dir() or not out.is_dir() or source.resolve() == out.resolve():
        raise ReviewError('请输入现有输入目录与单独的现有输出目录。',
                          code='invalid_workspace', status='unavailable')
    entries = tuple(out.iterdir())
    if {p.name for p in entries} != set(PREREQUISITES[stage]) or any(not p.is_file() or p.is_symlink() for p in entries):
        raise ReviewError('输出目录必须为空或仅含本阶段要求的前序文件；不会覆盖现有结果。',
                          code='invalid_output', status='unavailable')
    return Input(source)


def preflight_document(source, out):
    try:
        checked_input('validate', source, out)
    except ReviewError as exc:
        status, code, file, line, message = exc.status, exc.code, exc.file, exc.line, str(exc)
    except OSError:
        status, code, file, line, message = 'unavailable', 'io_error', None, None, '无法访问输入或输出目录；请检查权限。'
    else:
        status, code, file, line, message = 'ok', 'validated', None, None, '输入与空输出目录预检通过；未写入文件。'
    return dict(protocol=PREFLIGHT_PROTOCOL, status=status, code=code, file=file, line=line, message=message)


def run(stage, source, out):
    data = checked_input(stage, source, out)
    if stage == 'validate':
        return None
    if stage == 'qualify':
        name, payload = QUALIFICATIONS, handoff(data, qualifications(data))
    elif stage == 'coverage':
        observed = check_bytes(out, QUALIFICATIONS, handoff(data, qualifications(data)))
        results = json.loads(observed)['results']
        name, payload = COVERAGE, handoff(data, coverage(data, results))
    else:
        seal, people, shifts = verify(data, out)
        if stage == 'verify':
            name, payload = VERIFICATION, seal
        else:
            check_bytes(out, VERIFICATION, seal)
            name, payload = REPORT, render(data, people, shifts)
    destination = out / name
    with destination.open('xb') as stream:
        stream.write(payload)
    return destination


class ChineseParser(argparse.ArgumentParser):
    def error(self, message):
        self.exit(2, '错误：请提供合法阶段、输入目录和输出目录；使用 --help 查看用法。\n')


def main():
    for stream in (sys.stdout, sys.stderr):
        if isinstance(stream, io.TextIOWrapper):
            stream.reconfigure(encoding='utf-8')
    parser = ChineseParser(add_help=False, prog='review.py', usage=argparse.SUPPRESS)
    if sys.argv[1:] in (['--help'], ['-h']):
        print('用法：review.py <阶段> <输入目录> <输出目录>\n'
              '阶段：validate 文本预检，validate-json JSON 预检，qualify 资质，coverage 覆盖，verify 复核，publish 报告。')
        return 0
    parser.add_argument('stage', choices=(*PREREQUISITES, 'validate-json'))
    parser.add_argument('input', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if args.stage == 'validate-json':
        # Escape non-ASCII so a host decoding subprocess output with a legacy code page cannot corrupt it.
        # The exit code confirms transport only; callers must inspect the structured verdict.
        print(json.dumps(preflight_document(args.input, args.output), ensure_ascii=True))
        return 0
    try:
        destination = run(args.stage, args.input, args.output)
    except ReviewError as exc:
        print(f'错误：{exc}', file=sys.stderr)
        return 2
    except OSError:
        print('错误：无法访问输入或安全写入输出文件；请检查权限与目录状态。', file=sys.stderr)
        return 2
    print(f'已写入：{destination.name}' if destination else '输入与空输出目录预检通过；未写入文件。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
