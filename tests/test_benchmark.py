import unittest

from sinwa.benchmark import characters, edit_distance


class BenchmarkTests(unittest.TestCase):
    def test_cer_normalization_preserves_numbers_and_thai_diacritics(self):
        self.assertEqual(characters(" 100 บาท, A."), characters("100บาทa"))
        self.assertEqual(edit_distance(characters("ราคา 100 บาท"), characters("ราคา 200 บาท")), 1)
        self.assertEqual(edit_distance(characters("ป่า"), characters("ปา")), 1)
