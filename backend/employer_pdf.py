"""Quarterly workplace report using only the suppressed aggregate projection."""
from html import escape
from io import BytesIO

from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def render_employer_report(data):
    plum = colors.HexColor("#572d63")
    lavender = colors.HexColor("#ede4fa")
    cream = colors.HexColor("#fff9ef")
    muted = colors.HexColor("#655568")
    styles = {
        "meta": ParagraphStyle("Meta", fontName="Helvetica", fontSize=9, leading=13, textColor=muted),
        "title": ParagraphStyle("Title", fontName="Times-Bold", fontSize=29, leading=34, textColor=plum),
        "section": ParagraphStyle("Section", fontName="Helvetica-Bold", fontSize=12, leading=18, textColor=plum,
                                  spaceBefore=14, spaceAfter=4, keepWithNext=True),
        "metric": ParagraphStyle("Metric", fontName="Helvetica-Bold", fontSize=17, leading=22, textColor=plum),
        "body": ParagraphStyle("Body", fontName="Helvetica", fontSize=10, leading=14, spaceAfter=4),
    }

    def paragraph(text, style="body"):
        return Paragraph(escape(str(text)), styles[style])

    def value(number, suffix=""):
        return "Withheld" if number is None else f"{number:g}{suffix}"

    def table(rows, widths, shade):
        result = Table(rows, colWidths=widths, hAlign="LEFT")
        result.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"), ("ROWBACKGROUNDS", (0, 0), (-1, -1), shade),
            ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ]))
        return result

    output = BytesIO()
    document = SimpleDocTemplate(output, title="Sol at Work | Quarterly wellness report", leftMargin=48,
                                 rightMargin=48, topMargin=50, bottomMargin=58)
    metrics = data["metrics"]
    current_month = metrics["month_start"].strftime("%B %Y")
    satisfaction = data["satisfaction"]
    story = [
        paragraph("HERCIRCLE AT WORK  /  SYNTHETIC DEMONSTRATION", "meta"), Spacer(1, 8),
        paragraph("Quarterly wellness report", "title"), paragraph(data["organization"]),
        paragraph(f"{data['quarter_start']:%b %d, %Y} to {data['quarter_end']:%b %d, %Y}", "meta"),
        paragraph("Program engagement", "section"),
        table([[paragraph(label, "meta") for label in ("Eligible", "Enrolled", "Engagement", "Satisfaction")],
               [paragraph(item, "metric") for item in (value(metrics["eligible"]), value(metrics["enrolled"]),
                value(metrics["engagement"], "%"), value(satisfaction["percent"], "%"))]], [125] * 4, [lavender]),
        Spacer(1, 5),
        paragraph(f"{current_month} snapshot. Adoption: {value(metrics['adoption'], '%')} of eligible employees enrolled. "
                  "Engagement: share of enrollees with a recorded program interaction that month.", "meta"),
        paragraph(f"Quarterly satisfaction: share of survey respondents who selected satisfied or very satisfied."
                  + (f" Responses: {satisfaction['respondents']}." if satisfaction["respondents"] else ""), "meta"),
        paragraph("Requested workplace support", "section"),
    ]
    support = data["survey"]["accommodations"]
    story.append(table([[paragraph(item["label"]), paragraph(value(item["percent"], "%"))] for item in support],
                       [400, 100], [cream, colors.white]))
    story.append(paragraph("Share of respondents who selected each option. Multiple options could be selected.", "meta"))
    story.append(paragraph("Example organizational actions", "section"))
    for item in data["recommendations"]:
        story.append(paragraph(f"{item['title']} - {item['action']}"))
    story.append(Spacer(1, 8))
    story.append(paragraph(f"Small groups are withheld using a minimum of {data['minimum_cohort']}. "
                           "This is one privacy safeguard within a fixed, organization-wide view.", "meta"))

    def page(canvas, doc):
        canvas.setFillColor(colors.white)
        canvas.rect(0, 0, *doc.pagesize, stroke=0, fill=1)
        canvas.setFillColor(plum)
        canvas.rect(0, doc.pagesize[1] - 8, doc.pagesize[0], 8, stroke=0, fill=1)
        canvas.setStrokeColor(lavender)
        canvas.line(48, 46, doc.pagesize[0] - 48, 46)
        canvas.setFont("Helvetica", 8)
        canvas.drawString(48, 31, "Sol at Work  |  Fictional statistics for demonstration")
        canvas.drawRightString(doc.pagesize[0] - 48, 31, str(doc.page))

    document.build(story, onFirstPage=page, onLaterPages=page)
    return output.getvalue()
