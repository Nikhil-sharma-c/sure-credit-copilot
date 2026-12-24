"""Generate fictional, text-selectable sample bureau PDFs for the prototype.

Run from the project folder:
    python scripts/generate_sample_reports.py

The PDFs are deliberately simple so their text can be extracted in the browser
with pdf.js. They are not real credit reports and contain no real people.
"""

from pathlib import Path
import re
import textwrap

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parents[1]
SOURCE_DIR = ROOT / "src" / "data" / "reports"
OUT_DIR = ROOT / "public" / "sample-reports"

PAGE_W, PAGE_H = landscape(A4)
FOREST = HexColor("#10271F")
LIME = HexColor("#D6F36A")
INK = HexColor("#18241F")
MUTED = HexColor("#6B776F")
LINE = HexColor("#D8D5CB")


def wrap_record(block: str, width: int = 150) -> list[str]:
    block = re.sub(r"\s+", " ", block).strip()
    return textwrap.wrap(block, width=width, break_long_words=False, break_on_hyphens=False) or [""]


def generate(source: Path, destination: Path) -> None:
    raw = source.read_text(encoding="utf-8").strip()
    header_part, *account_blocks = re.split(r"(?=ACCOUNT\s*:)", raw, flags=re.IGNORECASE)
    header_lines = [line.strip() for line in header_part.splitlines() if line.strip()]
    accounts = [block.strip() for block in account_blocks if block.strip()]

    c = canvas.Canvas(str(destination), pagesize=landscape(A4))
    c.setTitle("Sample Credit Information Report")
    c.setAuthor("Sure Credit Co-Pilot prototype")
    c.setSubject("Fictional sample report for a product demo. Not a real bureau document.")

    # Header band
    c.setFillColor(FOREST)
    c.rect(0, PAGE_H - 72, PAGE_W, 72, stroke=0, fill=1)
    c.setFillColor(LIME)
    c.setFont("Helvetica-Bold", 18)
    c.drawString(48, PAGE_H - 39, "CREDIT INFORMATION REPORT")
    c.setFillColor(HexColor("#E7EFE9"))
    c.setFont("Helvetica", 8.5)
    c.drawString(
        48,
        PAGE_H - 55,
        "Fictional sample for the Sure Credit Co-Pilot demo. This is not a real CIBIL or bureau document.",
    )
    c.setFillColor(LIME)
    c.setFont("Helvetica-Bold", 7.5)
    c.drawRightString(PAGE_W - 48, PAGE_H - 39, "SAMPLE  /  DEMO DATA ONLY")

    y = PAGE_H - 100
    c.setFillColor(INK)
    c.setFont("Courier-Bold", 9.2)
    for line in header_lines:
        c.drawString(48, y, line)
        y -= 13.5

    y -= 4
    c.setStrokeColor(LINE)
    c.setLineWidth(0.8)
    c.line(48, y, PAGE_W - 48, y)
    y -= 19

    for index, block in enumerate(accounts):
        lines = wrap_record(block)
        for line_index, line in enumerate(lines):
            # Small section label above each trade line would add non-record noise,
            # so the wrapped ACCOUNT text stays self-contained for extraction.
            c.setFillColor(INK)
            c.setFont("Courier-Bold" if line_index == 0 else "Courier", 7.7)
            c.drawString(48, y, line)
            y -= 10.6
        y -= 5.0

    # Footer
    c.setStrokeColor(LINE)
    c.setLineWidth(0.6)
    c.line(48, 34, PAGE_W - 48, 34)
    c.setFillColor(MUTED)
    c.setFont("Helvetica", 7.2)
    c.drawString(48, 21, "Generated for product demonstration only. No real person, lender or bureau record is represented.")
    c.drawRightString(PAGE_W - 48, 21, "Sure Credit Co-Pilot  /  sample report")

    c.showPage()
    c.save()


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    names = {
        "arjun.txt": "arjun-cibil-report.pdf",
        "riya.txt": "riya-cibil-report.pdf",
        "vikram.txt": "vikram-cibil-report.pdf",
    }
    for source_name, destination_name in names.items():
        source = SOURCE_DIR / source_name
        if not source.exists():
            raise SystemExit(f"Missing source report: {source}")
        destination = OUT_DIR / destination_name
        generate(source, destination)
        print(f"wrote {destination.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
