"""归档校验的负面回归测试（不写入资产）。"""
import tempfile
import unittest
import zipfile
from pathlib import Path
import package


class ArchiveChecks(unittest.TestCase):
    def verify_entries(self, entries, expected):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'sample.zip'
            with zipfile.ZipFile(path, 'w') as z:
                for name, data in entries:
                    z.writestr(name, data)
            package.compare(path, expected)

    def test_exact_bytes(self):
        self.verify_entries([('a/x', b'abc')], {'a/x': b'abc'})
        with self.assertRaises(ValueError):
            self.verify_entries([('a/x', b'ABC')], {'a/x': b'abc'})

    def test_changed_file_set(self):
        for n in ('extra', 'a/../x', 'a\\x', 'A/x', 'a/', 'a/x:notes', 'a/CON.txt'):
            with self.subTest(n=n), self.assertRaises(ValueError):
                self.verify_entries([('a/x', b'1'), (n, b'2')], {'a/x': b'1'})


if __name__ == '__main__':
    unittest.main()
