"""Kiểm tra cách đọc bảng 'số nhóm | danh mục' trên bản scan. Chạy: python python/test_doccompare.py"""
import unittest

import doccompare as dc


def cell(y, x, text, width=300):
    return (x, y, x + width, y + 10, text)


def scan(*goods):
    return dc.Haystack([dc.Page(1, "\n\n".join(goods), "ocr", classes=[9, 12])])


class ClassTable(unittest.TestCase):
    def blocks(self, rows):
        return [[" ".join(it[4] for it in row) for row in block] for block in dc.class_blocks(rows)[0]]

    head = [cell(0, 0, "(Class", 50), cell(0, 100, "List of goods")]

    def test_number_in_the_middle_of_the_cell(self):
        rows = [self.head, [cell(20, 100, "a;")], [cell(40, 10, "9", 10), cell(40, 100, "b;")], [cell(60, 100, "c")],
                [cell(80, 100, "d;")], [cell(90, 10, "12", 10)], [cell(100, 100, "e")], [cell(120, 0, "7. OTHER")]]
        self.assertEqual(self.blocks(rows), [["(Class List of goods"], ["9", "a;", "b;", "c"], ["12", "d;", "e"], ["7. OTHER"]])

    def test_number_at_the_top_of_the_cell(self):
        rows = [self.head, [cell(20, 10, "9", 10), cell(20, 100, "a;")], [cell(40, 100, "b;")], [cell(60, 100, "c")],
                [cell(80, 10, "12", 10), cell(80, 100, "d;")], [cell(100, 100, "e")]]
        self.assertEqual(self.blocks(rows)[1:], [["9", "a;", "b;", "c"], ["12", "d;", "e"]])

    def test_label_value_page_is_left_alone(self):
        rows = [[cell(0, 0, "Class", 50), cell(0, 100, "20")], [cell(20, 0, "Address", 50), cell(20, 100, "x")]]
        self.assertEqual(dc.class_blocks(rows), ([rows], [], rows))


class Colons(unittest.TestCase):
    def test_majority_decides(self):
        self.assertEqual(dc.settle_colons("a; b: c", ["a; b; c", "a;b; c", "a; b: c"]), "a; b: c")       # hoà thì giữ ':'
        self.assertEqual(dc.settle_colons("a; b: c", ["a; b; c", "a;b; c", "a; b; c"]), "a; b; c")
        self.assertEqual(dc.settle_colons("Note: b; c", ["Note: b; c", "Note: b; c"]), "Note: b; c")
        self.assertEqual(dc.settle_colons("a: b", ["x; b", "y; b"]), "a: b")                             # đọc khác chữ thì không tính


class Compare(unittest.TestCase):
    def check(self, key, value, hay):
        return dc.compare_field(dc.Field(key, value, 1), hay)

    def test_colon_read_for_semicolon(self):
        hay = scan("vehicle washing; battery charging: service stations; tire balancing")
        self.assertEqual(self.check("Class 37", "vehicle washing; battery charging; service stations; tire balancing", hay).status, "format")
        self.assertEqual(self.check("Class 37", "vehicle washing; service stations; tire balancing", hay).extra, ["battery charging"])
        self.assertEqual(self.check("Class 37", "vehicle washing; battery charging; service stations; tire balancing; retreading", hay).missing, ["retreading"])

    def test_class_numbers(self):
        self.assertEqual(self.check("Class", "09 and 12", scan("x")).status, "format")
        self.assertEqual(self.check("Class", "09, 12 and 35", scan("x")).status, "review")


if __name__ == "__main__":
    unittest.main()
