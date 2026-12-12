"""Printable documentation from the authorized pre-visit projection."""
from html import escape
from io import BytesIO

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer


def render_pdf(data, brief):
    plum = colors.HexColor("#4b2549")
    muted = colors.HexColor("#5e5362")
    style = {
        "title": ParagraphStyle("Title", fontName="Times-Bold", fontSize=29, leading=33, textColor=plum, spaceAfter=12),
        "heading": ParagraphStyle("Heading", fontName="Helvetica-Bold", fontSize=11, leading=16, textColor=plum, spaceBefore=15, spaceAfter=6, keepWithNext=True),
        "body": ParagraphStyle("Body", fontName="Helvetica", fontSize=10, leading=15, alignment=TA_LEFT, spaceAfter=6),
        "meta": ParagraphStyle("Meta", fontName="Helvetica", fontSize=9, leading=13, textColor=muted, spaceAfter=6),
    }
    output = BytesIO()
    document = SimpleDocTemplate(output, title="Sol Clinical pre-visit report", leftMargin=54, rightMargin=54,
                                 topMargin=56, bottomMargin=56)
    story = []

    def line(text, kind="body"):
        story.append(Paragraph(escape(str(text)), style[kind]))

    line("Sol Clinical", "meta")
    line("Pre-visit summary", "title")
    line(data["patient"], "heading")
    line(f"{data['window_start']} to {data['window_end']}  |  Generated {brief['generated_at'][:10]} UTC", "meta")
    line("Synthetic demonstration data. Patient-reported observations for appointment preparation.", "meta")
    if data["stage"]:
        line(f"Patient-reported stage: {data['stage']}")
    story.append(Spacer(1, 5))
    line("Patient-reported observations", "heading")
    if not brief["facts"]:
        line("No authorized observations in this window.")
    for item in brief["facts"]:
        observed = ("Observed " + item["observed_on"] if item["observed_on"] else
                    "Confirmed " + item["created_at"][:10] + "; occurrence date not reported")
        line(f"{item['label']} - {observed} ({item['source']})")
        values = "; ".join(f"{key.replace('_', ' ')}: {value}" for key, value in item["details"].items() if value is not None)
        if values:
            line(values, "meta")
    if brief["trends"]:
        line("Calculated patterns", "heading")
        for trend in brief["trends"]:
            line(f"{trend['description']} {trend['window_start']} to {trend['window_end']}. Observed days: {trend['sample_size']}.")
        line("Observational comparisons do not establish treatment effects.", "meta")
    if brief["missing"]:
        line("Authorized sections with no observations", "heading")
        for item in brief["missing"]:
            line(item)
    if brief["topics"]:
        line("AI-selected discussion topics" if brief["ai"] else "Topics from shared records", "heading")
        for topic in brief["topics"]:
            line(topic)

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setFillColor(colors.white)
        canvas.rect(0, 0, *doc.pagesize, stroke=0, fill=1)
        canvas.restoreState()
        canvas.setStrokeColor(colors.HexColor("#dfd2df"))
        canvas.line(54, 45, doc.pagesize[0] - 54, 45)
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(muted)
        canvas.drawString(54, 32, "Sol Clinical | Patient-authorized")
        canvas.drawRightString(doc.pagesize[0] - 54, 32, str(doc.page))

    document.build(story, onFirstPage=footer, onLaterPages=footer)
    return output.getvalue()
