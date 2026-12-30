import re
import unicodedata
from dataclasses import dataclass
from io import BytesIO
from typing import Literal

from docx import Document
from openpyxl import Workbook
from openpyxl.styles import Font
from pptx import Presentation
from pydantic import BaseModel, ConfigDict, Field, model_validator


class StructuredDocument(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    heading: str = Field(min_length=1, max_length=200)
    paragraphs: list[str] = Field(default_factory=list, max_length=80)
    table: list[list[str]] = Field(default_factory=list, max_length=80)

    @model_validator(mode="after")
    def validate_table(self) -> "StructuredDocument":
        if any(len(row) > 20 for row in self.table):
            raise ValueError("Cədvəl sətirində ən çox 20 sütun ola bilər.")
        return self


class SpreadsheetSheet(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    name: str = Field(min_length=1, max_length=31)
    headers: list[str] = Field(min_length=1, max_length=50)
    rows: list[list[str]] = Field(default_factory=list, max_length=1000)

    @model_validator(mode="after")
    def validate_rows(self) -> "SpreadsheetSheet":
        if any(len(row) > len(self.headers) for row in self.rows):
            raise ValueError("Excel sətirlərində başlıq sayından artıq xana ola bilməz.")
        return self


class DocumentPayload(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    format: Literal["docx", "xlsx", "pptx"]
    title: str = Field(min_length=1, max_length=200)
    sections: list[StructuredDocument] = Field(default_factory=list, max_length=40)
    sheets: list[SpreadsheetSheet] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def validate_format_content(self) -> "DocumentPayload":
        if self.format == "xlsx" and not self.sheets:
            raise ValueError("XLSX faylı üçün ən azı bir iş vərəqi verilməlidir.")
        if self.format in ("docx", "pptx") and not self.sections:
            raise ValueError("DOCX və PPTX faylı üçün ən azı bir bölmə verilməlidir.")
        cell_count = sum(
            len(sheet.headers) + sum(len(row) for row in sheet.rows)
            for sheet in self.sheets
        )
        paragraph_count = sum(len(section.paragraphs) for section in self.sections)
        table_cell_count = sum(sum(len(row) for row in section.table) for section in self.sections)
        if cell_count + paragraph_count + table_cell_count > 10000:
            raise ValueError("Sənəd həcmi çox böyükdür (ən çox 10 000 xana və mətn sahəsi).")
        return self


@dataclass(frozen=True)
class GeneratedDocument:
    content: bytes
    filename: str
    media_type: str


_MEDIA_TYPES = {
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}
_AZERBAIJANI_FILENAME_TRANSLATION = str.maketrans(
    {
        "ə": "e", "Ə": "E",
        "ğ": "g", "Ğ": "G",
        "ı": "i", "I": "I", "İ": "I",
        "ö": "o", "Ö": "O",
        "ş": "s", "Ş": "S",
        "ç": "c", "Ç": "C",
        "ü": "u", "Ü": "U",
    }
)


def _safe_filename(title: str, extension: str) -> str:
    transliterated = title.translate(_AZERBAIJANI_FILENAME_TRANSLATION)
    ascii_title = unicodedata.normalize("NFKD", transliterated).encode("ascii", "ignore").decode("ascii")
    stem = re.sub(r"[^A-Za-z0-9_-]+", "-", ascii_title).strip("-_").lower()[:70]
    if not stem:
        stem = "myplanner-document"
    return f"{stem}.{extension}"


def _safe_cell(value: str) -> str:
    cleaned = value[:20000]
    if cleaned.lstrip().startswith(("=", "+", "-", "@", "\t", "\r")):
        return f"'{cleaned}"
    return cleaned


def _generate_docx(payload: DocumentPayload) -> bytes:
    document = Document()
    document.add_heading(payload.title, level=0)
    for section in payload.sections:
        document.add_heading(section.heading, level=1)
        for paragraph in section.paragraphs:
            document.add_paragraph(paragraph)
        if section.table:
            column_count = max(len(row) for row in section.table)
            table = document.add_table(rows=0, cols=column_count)
            table.style = "Light Shading Accent 1"
            for row in section.table:
                cells = table.add_row().cells
                for index, value in enumerate(row):
                    cells[index].text = value
    stream = BytesIO()
    document.save(stream)
    return stream.getvalue()


def _sheet_name(name: str, used: set[str]) -> str:
    safe = re.sub(r"[\[\]:*?/\\]", "-", name).strip("'")[:31] or "Vərəq"
    candidate = safe
    suffix = 2
    while candidate.casefold() in used:
        tail = f" ({suffix})"
        candidate = f"{safe[:31 - len(tail)]}{tail}"
        suffix += 1
    used.add(candidate.casefold())
    return candidate


def _generate_xlsx(payload: DocumentPayload) -> bytes:
    workbook = Workbook()
    workbook.remove(workbook.active)
    used_names: set[str] = set()
    for sheet_data in payload.sheets:
        sheet = workbook.create_sheet(_sheet_name(sheet_data.name, used_names))
        sheet.append([_safe_cell(payload.title)])
        sheet["A1"].font = Font(bold=True, size=14)
        sheet.append([])
        sheet.append([_safe_cell(header) for header in sheet_data.headers])
        for cell in sheet[3]:
            cell.font = Font(bold=True)
        for row in sheet_data.rows:
            sheet.append([_safe_cell(value) for value in row])
        sheet.freeze_panes = "A4"
        for column in sheet.columns:
            values = [len(str(cell.value or "")) for cell in column]
            width = min(max(max(values, default=8) + 2, 10), 48)
            sheet.column_dimensions[column[0].column_letter].width = width
    stream = BytesIO()
    workbook.save(stream)
    return stream.getvalue()


def _generate_pptx(payload: DocumentPayload) -> bytes:
    presentation = Presentation()
    title_slide = presentation.slides.add_slide(presentation.slide_layouts[0])
    title_slide.shapes.title.text = payload.title
    if len(title_slide.placeholders) > 1:
        title_slide.placeholders[1].text = "MyPlanner · plan sənədi"

    for section in payload.sections:
        slide = presentation.slides.add_slide(presentation.slide_layouts[1])
        slide.shapes.title.text = section.heading
        frame = slide.placeholders[1].text_frame
        frame.clear()
        items = list(section.paragraphs)
        items.extend(" · ".join(row) for row in section.table)
        if not items:
            items = [section.heading]
        for index, text in enumerate(items):
            paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
            paragraph.text = text[:20000]
            paragraph.level = 0

    stream = BytesIO()
    presentation.save(stream)
    return stream.getvalue()


def generate_document(payload: DocumentPayload) -> GeneratedDocument:
    generators = {
        "docx": _generate_docx,
        "xlsx": _generate_xlsx,
        "pptx": _generate_pptx,
    }
    content = generators[payload.format](payload)
    return GeneratedDocument(
        content=content,
        filename=_safe_filename(payload.title, payload.format),
        media_type=_MEDIA_TYPES[payload.format],
    )
