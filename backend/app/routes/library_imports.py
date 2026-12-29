"""Review and import portable bundles into an owned project folder."""
import base64
import json
import logging
from dataclasses import dataclass, field
from hashlib import sha256
from io import BytesIO
from typing import cast
from uuid import UUID
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile
from zlib import error as ZlibError

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool
from supabase_auth.types import User

from app.auth import get_current_user
from app.credits import refund_misc_credits, reserve_misc_credits
from app.routes.library_chats import _image_mime, _read_reference
from app.routes.project.folder_assets import IMAGE_LIMITS, Kind, asset_row, content, owned_folder, pack, save_asset
from app.routes.visual_sheets import MAX_IMAGE_BYTES

router = APIRouter(prefix="/folders/{folder_id}/library-imports", tags=["library imports"])
logger = logging.getLogger(__name__)
PRICE = 2
MAX_SHEETS = 40
MAX_BUNDLE = 80 * 1024 * 1024
MAX_MANIFEST = 1024 * 1024


@dataclass
class Sheet:
    kind: Kind
    name: str
    fields: dict
    images: list[bytes] = field(default_factory=list)
    asset_id: str | None = None


def _image(data: bytes) -> bytes:
    if len(data) > MAX_IMAGE_BYTES or not _image_mime(data):
        raise ValueError("Each image must be a PNG, JPEG or WebP of at most 10 MB.")
    return data


def _embedded(item: dict) -> bytes:
    if not isinstance(item, dict) or not isinstance(item.get("data"), str):
        raise ValueError("Missing embedded image data.")
    return _image(base64.b64decode(item["data"], validate=True))


def _sheet(raw: dict, archive: ZipFile | None = None, scope: Kind | None = None) -> Sheet:
    if not isinstance(raw, dict):
        raise ValueError("Each sheet must be a JSON object.")
    if archive is None:
        kind = ("character" if raw.get("kind") == "vgai2-character" else raw.get("kind")
                if raw.get("format") == "vgai2-visual-sheet" else "style" if "image_prompt" in raw else None)
    else:
        kind = raw.get("kind")
    if not isinstance(kind, str) or kind not in IMAGE_LIMITS or (scope and scope != kind):
        raise ValueError("This sheet type isn't accepted here. Use this project's Asset Library tab for mixed bundles.")
    fields = content(cast(Kind, kind), raw)
    asset_id = str(UUID(str(raw["asset_id"]))) if archive is not None and raw.get("asset_id") else None
    paths = raw.get("images", []) if archive is not None or kind in {"object", "location"} else (
        [raw["character_sheet"]] if kind == "character" and raw.get("character_sheet") else [])
    if not isinstance(paths, list) or len(paths) > IMAGE_LIMITS[kind] or (kind == "character" and len(paths) != 1):
        raise ValueError(f"A character requires one image; {kind} allows at most {IMAGE_LIMITS[kind]} image(s).")
    images: list[bytes] = []
    for path in paths:
        if archive is None:
            images.append(_embedded(path))
        else:
            if (not isinstance(path, str) or not path.startswith("images/") or
                    path.rsplit(".", 1)[-1].lower() not in {"png", "jpeg", "jpg", "webp"}):
                raise ValueError("Image paths must point to PNG, JPEG or WebP files under images/.")
            info = archive.getinfo(path)
            if info.file_size > MAX_IMAGE_BYTES:
                raise ValueError("Each image must be at most 10 MB.")
            images.append(_image(archive.read(info)))
    return Sheet(cast(Kind, kind), fields["name"], fields, images, asset_id)


def _parse(data: bytes, scope: Kind | None) -> tuple[dict[int, Sheet], list[dict]]:
    def collect(rows: list, archive: ZipFile | None = None) -> tuple[dict[int, Sheet], list[dict]]:
        sheets, issues = {}, []
        for index, row in enumerate(rows):
            try:
                sheets[index] = _sheet(row, archive, scope)
            except (ValueError, KeyError, BadZipFile, RuntimeError, ZlibError) as exc:
                message = exc.errors()[0]["msg"] if isinstance(exc, ValidationError) else str(exc)
                issues.append({"index": index, "message": message})
        return sheets, issues

    try:
        if not data.startswith(b"PK"):
            return collect([json.loads(data)])
        with ZipFile(BytesIO(data)) as archive:
            entries = archive.infolist()
            if len(entries) > 200 or sum(entry.file_size for entry in entries) > MAX_BUNDLE:
                raise ValueError("ZIP contents exceed the bundle limits.")
            seen = set()
            for entry in entries:
                path = entry.filename.rstrip("/")
                if (not path or set(path.split("/")) & {"", ".", ".."} or "\\" in path or ":" in path or
                        path in seen or entry.flag_bits & 1 or entry.compress_type not in {ZIP_STORED, ZIP_DEFLATED} or
                        (entry.external_attr >> 16) & 0o170000 == 0o120000):
                    raise ValueError("ZIP has unsafe, duplicate or unsupported entries.")
                seen.add(path)
            info = archive.getinfo("manifest.json")
            if info.file_size > MAX_MANIFEST:
                raise ValueError("manifest.json is too large.")
            manifest = json.loads(archive.read(info))
            if not isinstance(manifest, dict) or manifest.get("format") != "vgai2-library" or manifest.get("version") != 1:
                raise ValueError("Use a vgAI2 library ZIP with version 1 manifest.json at the root.")
            rows = manifest.get("sheets")
            if not isinstance(rows, list) or not 1 <= len(rows) <= MAX_SHEETS:
                raise ValueError(f"Include 1–{MAX_SHEETS} sheets per ZIP.")
            # Bound repeated references too, even if an image appears just once in the ZIP.
            referenced_bytes = sum(archive.getinfo(path).file_size for row in rows if isinstance(row, dict)
                                   and isinstance(row.get("images"), list) for path in row["images"]
                                   if isinstance(path, str) and path in seen)
            if referenced_bytes > MAX_BUNDLE:
                raise ValueError("Combined referenced images exceed 80 MB.")
            return collect(rows, archive)
    except (ValueError, KeyError, BadZipFile, RuntimeError, ZlibError, RecursionError) as exc:
        raise HTTPException(422, f"Could not read the bundle: {exc}") from exc


async def _read(request: Request) -> bytes:
    # Raw request body avoids parsing unbounded multipart uploads before the size check.
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BUNDLE:
            raise HTTPException(413, "Choose a bundle under 80 MB.")
        data.extend(chunk)
    return bytes(data)


async def _original(folder: str, owner: str, sheet: Sheet) -> dict | None:
    if not sheet.asset_id:
        return None
    try:
        return await run_in_threadpool(asset_row, folder, owner, sheet.asset_id, sheet.kind)
    except HTTPException as exc:
        if exc.status_code != 404:
            raise
        return None


async def _same_images(old: dict, sheet: Sheet) -> bool:
    urls = old["image_urls"]
    if len(urls) != len(sheet.images):
        return False
    if not urls:
        return True
    incoming = [sha256(image).hexdigest() for image in sheet.images]
    if old["image_hashes"] and incoming == old["image_hashes"]:
        return True
    try:
        # Migrated and copied assets have no stored hash. Compare only URLs of the owned
        # project asset, never anything supplied in the bundle.
        return all([sha256((await _read_reference(url))[0]).hexdigest() == digest
                    for url, digest in zip(urls, incoming)])
    except Exception:
        return False


def _same_text(old: dict, sheet: Sheet) -> bool:
    try:
        return content(sheet.kind, {**old["data"], "name": old["name"], "description": old["description"]}) == sheet.fields
    except ValueError:
        return False


@router.post("/preview")
async def preview(folder_id: UUID, request: Request, kind: Kind | None = None, user: User = Depends(get_current_user)):
    folder = str(folder_id)
    await run_in_threadpool(owned_folder, folder, user.id)
    sheets, issues = await run_in_threadpool(_parse, await _read(request), kind)
    rows = []
    for index, sheet in sheets.items():
        old = await _original(folder, user.id, sheet)
        status = "new" if not old else "unchanged" if _same_text(old, sheet) and await _same_images(old, sheet) else "modified"
        rows.append({"index": index, "kind": sheet.kind, "name": sheet.name, "images": len(sheet.images), "status": status,
                     "previous_name": old["name"] if old else None, "version": old["updated_at"] if old else None})
    return {"sheets": rows, "issues": issues, "unit_cost": PRICE}


@router.post("/commit")
async def commit(folder_id: UUID, request: Request, selected: list[int] = Query(min_length=1, max_length=MAX_SHEETS),
                 revise: list[int] = Query(default=[], max_length=MAX_SHEETS),
                 versions: list[str] = Query(default=[], max_length=MAX_SHEETS),
                 kind: Kind | None = None, user: User = Depends(get_current_user)):
    folder = str(folder_id)
    await run_in_threadpool(owned_folder, folder, user.id)
    sheets, _ = await run_in_threadpool(_parse, await _read(request), kind)
    if (len(set(selected)) != len(selected) or not set(selected) <= sheets.keys() or
            not set(revise) <= set(selected) or len(set(revise)) != len(versions) or len(revise) != len(versions)):
        raise HTTPException(422, "Review the bundle again before importing.")
    updates = dict(zip(revise, versions))
    jobs, failures, unchanged = [], [], []
    seen_ids = set()
    for index in selected:
        sheet = sheets[index]
        old = await _original(folder, user.id, sheet)
        version = updates.get(index)
        if version and (not old or old["updated_at"] != version or old["id"] in seen_ids):
            failures.append({"index": index, "message": "This asset changed. Review a fresh export before updating it."})
            continue
        same_images = bool(old and await _same_images(old, sheet))
        if old and same_images and _same_text(old, sheet):
            unchanged.append(index)
            continue
        if version and old:
            seen_ids.add(old["id"])
        jobs.append((index, sheet, old if version else None, None if version and same_images else sheet.images))
    if jobs:
        await run_in_threadpool(reserve_misc_credits, user.id, len(jobs) * PRICE, "importing project assets")
    saved = []
    try:
        for index, sheet, old, images in jobs:
            try:
                item = await save_asset(folder, user.id, sheet.kind, sheet.fields, images=images, existing=old, suffix=not old)
                saved.append({"index": index, "kind": sheet.kind, "item": pack(item)})
            except Exception as exc:
                logger.exception("Project asset import failed for type %s", sheet.kind)
                failures.append({"index": index, "message": str(exc.detail) if isinstance(exc, HTTPException) else "Could not save this sheet."})
    finally:
        unsaved = len(jobs) - len(saved)
        if unsaved:
            await run_in_threadpool(refund_misc_credits, user.id, unsaved * PRICE)
    return {"saved": saved, "issues": failures, "charged": len(saved) * PRICE, "unchanged": unchanged}
