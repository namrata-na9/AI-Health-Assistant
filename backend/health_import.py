"""Small, explicit provider boundary for synthetic file import."""
import csv
from hashlib import sha256
import io
import json
from typing import Protocol
from xml.etree import ElementTree as ET

from pydantic import ValidationError

from backend.health_models import EntryInput
from backend.repository import APIError

FIELDS = {"kind", "observed_on", "label", "details", "private", "source_ref"}


class ImportProvider(Protocol):
    def __call__(self, content: str) -> list[dict]: ...


def csv_records(content):
    reader = csv.DictReader(io.StringIO(content.lstrip("\ufeff")), strict=True)
    names = reader.fieldnames or []
    if len(names) != len(set(names)) or not {"kind", "observed_on", "label"} <= set(names) <= FIELDS:
        raise ValueError("Use the sample CSV header.")
    return list(reader)


def xml_records(content):
    if "<!" in content or len(content.encode()) > 100_000:
        raise ValueError("XML declarations for entities and document types are disabled.")
    root = ET.fromstring(content)
    if root.tag != "records" or root.attrib:
        raise ValueError("Expected a records root element.")
    rows = []
    for child in root:
        tags = [field.tag for field in child]
        if (child.tag != "record" or child.attrib or len(tags) != len(set(tags))
                or any(len(field) or field.attrib or field.tag not in FIELDS for field in child)):
            raise ValueError("Invalid XML record.")
        rows.append({field.tag: field.text or "" for field in child})
    return rows


PROVIDERS: dict[str, ImportProvider] = {"csv": csv_records, "xml": xml_records}


def parse_import(file_format, content):
    try:
        rows = PROVIDERS[file_format](content)
        if not 1 <= len(rows) <= 100:
            raise ValueError("Import 1–100 records at a time.")
    except (ET.ParseError, csv.Error, ValueError) as exc:
        raise APIError(422, "invalid_import", "Use the sample format with 1–100 synthetic records.") from exc

    entries = {}
    for line, row in enumerate(rows, start=1):
        try:
            ref = (row.pop("source_ref", "") or "").strip() or None
            if ref and len(ref) > 120:
                raise ValueError
            details = json.loads(row.pop("details", "") or "{}")
            private = (row.pop("private", "") or "").strip().lower()
            if private not in ("", "true", "false"):
                raise ValueError
            result = EntryInput.model_validate({"details": details, "private": private == "true", **row})
            normalized = result.model_dump(mode="json", exclude={"id"})
        except (TypeError, ValueError, ValidationError):
            raise APIError(422, "invalid_import_row", f"Record {line} is invalid. Check its date, fields and units.") from None
        identity = {"source_ref": ref} if ref else normalized
        digest = sha256(json.dumps(identity, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        if digest in entries and any(entries[digest].get(key) != value for key, value in normalized.items()):
            raise APIError(422, "import_conflict", f"Record {line} reuses a source reference with different data.")
        entries[digest] = {**normalized, "source": file_format, "source_key": digest, "source_ref": ref}
    return list(entries.values()), len(rows)
