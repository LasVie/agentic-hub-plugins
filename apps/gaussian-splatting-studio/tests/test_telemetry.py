"""The telemetry admits measured samples and keeps unavailable values explicit."""

from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'gaussian-splatting-studio/scripts'))
from telemetry import cpu_percent, memory_reading, process_group_usage, training_performance


class TelemetryTests(unittest.TestCase):
    def test_mac_cpu_uses_idle_delta_and_handles_wrap(self):
        start = (2**32 - 5, 20, 40, 0)
        end = (5, 30, 100, 0)
        self.assertEqual(cpu_percent(start, end), 25)
        self.assertIsNone(cpu_percent(start, start))
        self.assertIsNone(cpu_percent(None, end))

    def test_memory_uses_physical_compressed_and_excludes_cache_pages(self):
        template = ('Mach Virtual Memory Statistics: (page size of 16384 bytes)\n'
                    'Pages active: 20.\nPages wired down: 10.\n'
                    'Pages inactive: 60.\nPages stored in compressor: 90.\n'
                    'Pages occupied by compressor: 10.\n')
        self.assertEqual(memory_reading(template, 100 * 16384), (40 * 16384, 60 * 16384))
        self.assertEqual(memory_reading(template, 30 * 16384), (None, None))
        self.assertEqual(memory_reading('missing counters', 100 * 16384), (None, None))

    def test_process_group_cpu_is_sum_in_single_core_units(self):
        rows = ['111 900 80.0', '222 2200 95.0', '111 800 45.0']
        self.assertEqual(process_group_usage(rows, 111), (1700 * 1024, 125.0))
        self.assertEqual(process_group_usage(rows, 333), (None, None))

    def test_rate_needs_advancing_recent_unique_samples(self):
        run = {'stage': 'training', 'steps': 1000, 'metrics': [
            {'step': 100, 'elapsedSeconds': 3}, {'step': 100, 'elapsedSeconds': 4},
            {'step': 200, 'elapsedSeconds': 8}, {'step': 300, 'elapsedSeconds': 13}]}
        self.assertEqual(training_performance(run, 14), {'stepsPerSecond': 20, 'etaSeconds': 34, 'sampleSeconds': 10})
        self.assertIsNone(training_performance(run, 26)['etaSeconds'])
        self.assertIsNone(training_performance(run, 32)['stepsPerSecond'])
        self.assertIsNone(training_performance({**run, 'stage': 'complete'}, 14)['etaSeconds'])


if __name__ == '__main__':
    unittest.main()
