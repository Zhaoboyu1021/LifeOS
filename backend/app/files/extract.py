from __future__ import annotations

from io import BytesIO
from pathlib import Path

import pymupdf
from openpyxl import load_workbook

from app.files.ocr import OcrError, recognize_cells
from app.files.parse_schedule import (
    CandidateDraft,
    drafts_from_cells,
    parse_free_text,
    parse_table,
    text_from_cells,
)

PDF_TEXT_MINIMUM = 20


class ExtractError(RuntimeError):
    pass


def pdf_plain_text(data: bytes) -> str:
    if not data.startswith(b"%PDF"):
        return ""
    try:
        document = pymupdf.open(stream=data, filetype="pdf")
    except Exception:
        return ""
    try:
        return "\n".join(page.get_text("text") for page in document).strip()
    finally:
        document.close()


def extract_document(
    data: bytes,
    suffix: str,
    event_type: str,
    cache_dir: Path,
    work_dir: Path,
) -> tuple[str, list[CandidateDraft], str | None, str]:
    if suffix == ".pdf":
        return _pdf(data, event_type, cache_dir, work_dir)
    if suffix == ".xlsx":
        return _excel(data, event_type)
    if suffix in {".png", ".jpg", ".jpeg"}:
        return _image(data, suffix, event_type, cache_dir, work_dir)
    raise ExtractError("不支持的文件类型")


def _pdf(data: bytes, event_type: str, cache_dir: Path, work_dir: Path) -> tuple[str, list[CandidateDraft], str | None, str]:
    try:
        document = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:
        raise ExtractError("这个 PDF 无法打开") from exc
    try:
        if document.page_count == 0:
            raise ExtractError("这个 PDF 没有页面")
        pages = [page.get_text("text") for page in document]
        text = "\n".join(pages).strip()
        table_rows: list[list[object]] = []
        for page in document:
            try:
                finder = page.find_tables()
            except Exception:
                continue
            for table in finder.tables:
                extracted = table.extract()
                if extracted:
                    table_rows.extend(extracted)
        drafts = parse_table(table_rows, event_type) if table_rows else []
        warning = None
        extractor = "table" if drafts else "text"
        if not drafts and len(text) >= PDF_TEXT_MINIMUM:
            drafts = parse_free_text(text, event_type)
            extractor = "text"
        if not drafts and len(text) < PDF_TEXT_MINIMUM:
            image = work_dir / "page.png"
            pixmap = document[0].get_pixmap(matrix=pymupdf.Matrix(2, 2))
            pixmap.save(str(image))
            try:
                cells = recognize_cells(image, cache_dir)
            except OcrError as exc:
                raise ExtractError(str(exc)) from exc
            drafts = _drafts_from_ocr(cells, event_type)
            extractor = "ocr"
            warning = "这份 PDF 几乎没有文本层，候选来自本地 OCR。"
            text = "\n".join(cell[0] for cell in cells) or text
        return extractor, drafts, warning, text
    finally:
        document.close()


def _excel(data: bytes, event_type: str) -> tuple[str, list[CandidateDraft], str | None, str]:
    try:
        workbook = load_workbook(BytesIO(data), read_only=True, data_only=True)
    except Exception as exc:
        raise ExtractError("这个 Excel 无法打开") from exc
    try:
        sheet = workbook.active
        if sheet is None:
            raise ExtractError("这个 Excel 没有工作表")
        rows = [list(row) for row in sheet.iter_rows(values_only=True)]
    finally:
        workbook.close()
    drafts = parse_table(rows, event_type)
    lines = [" ".join("" if cell is None else str(cell) for cell in row) for row in rows]
    if not drafts:
        drafts = parse_free_text("\n".join(lines), event_type)
    return "table", drafts, None, "\n".join(lines)


def _image(
    data: bytes,
    suffix: str,
    event_type: str,
    cache_dir: Path,
    work_dir: Path,
) -> tuple[str, list[CandidateDraft], str | None, str]:
    image = work_dir / f"upload{suffix}"
    image.write_bytes(data)
    try:
        cells = recognize_cells(image, cache_dir)
    except OcrError as exc:
        raise ExtractError(str(exc)) from exc
    transcript = "\n".join(cell[0] for cell in cells)
    return "ocr", _drafts_from_ocr(cells, event_type), "候选来自本地 OCR，请对照原图核对。", transcript


def _drafts_from_ocr(
    cells: list[tuple[str, float, float, float, float]],
    event_type: str,
) -> list[CandidateDraft]:
    drafts = drafts_from_cells(cells, event_type)
    if any(item.event_date or item.start_time for item in drafts):
        return drafts
    ordered = sorted((cell for cell in cells if cell[0].strip()), key=lambda cell: (cell[2], cell[1]))
    clustered = parse_free_text(text_from_cells(ordered), event_type)
    if any(item.event_date or item.start_time for item in clustered):
        return clustered
    return parse_free_text(" ".join(cell[0] for cell in ordered), event_type)
