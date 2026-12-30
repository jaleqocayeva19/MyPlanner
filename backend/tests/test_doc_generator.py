import unittest
from io import BytesIO
from zipfile import is_zipfile

from openpyxl import load_workbook

from app.services.doc_generator import DocumentPayload, generate_document


class DocumentGeneratorTests(unittest.TestCase):
    def test_creates_openxml_files_in_memory(self) -> None:
        for file_format in ("docx", "pptx"):
            payload = DocumentPayload.model_validate(
                {
                    "format": file_format,
                    "title": "Yol Xəritəsi",
                    "sections": [{"heading": "Hədəflər", "paragraphs": ["Birinci addım"]}],
                }
            )
            generated = generate_document(payload)
            self.assertTrue(is_zipfile(BytesIO(generated.content)))
            self.assertTrue(generated.filename.endswith(f".{file_format}"))

    def test_spreadsheet_cells_are_safe_from_formula_injection(self) -> None:
        payload = DocumentPayload.model_validate(
            {
                "format": "xlsx",
                "title": "Hədəflər",
                "sheets": [{
                    "name": "Plan",
                    "headers": ["Məqsəd"],
                    "rows": [["=HYPERLINK(\"https://example.com\")"]],
                }],
            }
        )
        generated = generate_document(payload)
        workbook = load_workbook(BytesIO(generated.content), data_only=False)
        self.assertEqual(workbook["Plan"]["A4"].value[:1], "'")
        self.assertEqual(generated.filename, "hedefler.xlsx")

    def test_xlsx_requires_sheet_data(self) -> None:
        with self.assertRaises(ValueError):
            DocumentPayload.model_validate({"format": "xlsx", "title": "Empty"})


if __name__ == "__main__":
    unittest.main()
